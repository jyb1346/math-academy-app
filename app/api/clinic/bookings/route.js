import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { sendPushToUsers } from '@/lib/pushService';
import {
  timeToMinutes,
  minutesToTime,
  blocksToRanges,
  formatRangesSummary,
  formatDurationLabel,
  checkMultipleRangesCapacity,
  getWeekRange,
  getNowKSTDateAndTime,
  MIN_WEEKLY_CLINIC_MINUTES,
  normalizeClinicPurpose,
  getClinicPurposeInfo,
  computeArrivalEndTime,
  mergeBookingMeta,
} from '@/lib/clinicUtils';

// POST /api/clinic/bookings — 클리닉 시간 예약 신청 (다중 분리 구간 + 주간 다중 요일 일괄 신청 지원)
export async function POST(req) {
  const { user, error } = requireRole(req, ['STUDENT', 'TEACHER', 'HEAD_TEACHER', 'ADMIN', 'ASSISTANT']);
  if (error) return error;

  try {
    const body = await req.json();
    const {
      mode = 'SINGLE', // 'SINGLE' | 'WEEKLY'
      weeklySelections = [], // WEEKLY 모드: [{ scheduleId, selectedBlocks }, ...]
      scheduleId,
      studentId,
      ranges: inputRanges,
      selectedBlocks,
      startTime,
      endTime,
      subject = '',
      purpose = '',
      isMain = false,
      memo = '',
    } = body;

    const db = getSupabaseAdmin(req);
    const isStudent = user.role === 'STUDENT';
    const isAssistant = user.role === 'ASSISTANT';
    const targetStudentId = isStudent ? user.id : studentId || user.id;
    const { todayStr, nowTimeStr } = getNowKSTDateAndTime();

    // =========================================================================
    // 🎯 개편 모드 ('ARRIVAL'): 요일 + 도착 시간(30분 단위) + 방문 목적(테스트/보충/자습) 단일 신청
    // =========================================================================
    if (mode === 'ARRIVAL') {
      if (!scheduleId || !startTime) {
        return NextResponse.json({ error: '클리닉 요일과 도착 시간을 선택해 주세요.' }, { status: 400 });
      }
      const { data: sched, error: schedErr } = await db
        .from('clinic_schedules')
        .select('*')
        .eq('id', scheduleId)
        .single();
      if (schedErr || !sched) {
        return NextResponse.json({ error: '존재하지 않는 클리닉 일정입니다.' }, { status: 404 });
      }
      if (isStudent && !sched.is_active) {
        return NextResponse.json({ error: '마감된 클리닉 일정입니다.' }, { status: 400 });
      }
      if (isAssistant && sched.date !== todayStr) {
        return NextResponse.json({ error: '조교는 오늘 날짜의 클리닉만 등록할 수 있습니다.' }, { status: 403 });
      }
      if (
        user.role === 'TEACHER' &&
        sched.teacher_id &&
        String(sched.teacher_id) !== String(user.id) &&
        sched.target_type !== 'ALL'
      ) {
        return NextResponse.json({ error: '본인이 개설한 클리닉 일정만 배정할 수 있습니다.' }, { status: 403 });
      }

      const startMins = timeToMinutes(startTime);
      const schedStartMins = timeToMinutes(sched.start_time);
      const schedEndMins = timeToMinutes(sched.end_time);
      if (startMins < schedStartMins || startMins >= schedEndMins) {
        return NextResponse.json(
          { error: `운영 시간(${sched.start_time}~${sched.end_time}) 내의 도착 시간을 선택해 주세요.` },
          { status: 400 }
        );
      }
      if (isStudent && sched.date === todayStr && startMins < timeToMinutes(nowTimeStr)) {
        return NextResponse.json(
          { error: '이미 지나간 시간은 신청할 수 없습니다. 현재 시각 이후의 시간을 선택해 주세요.' },
          { status: 400 }
        );
      }

      const computedEndTime = computeArrivalEndTime(startTime, sched.end_time);
      const { data: existingBookings } = await db
        .from('clinic_bookings')
        .select('*')
        .eq('schedule_id', scheduleId)
        .neq('status', 'CANCELLED');

      const alreadySameDay = (existingBookings || []).find(
        (b) => String(b.student_id) === String(targetStudentId) && b.start_time === startTime
      );
      if (alreadySameDay) {
        return NextResponse.json(
          { error: '이미 해당 요일·시간에 신청되어 있습니다.' },
          { status: 400 }
        );
      }

      if (sched.max_capacity && sched.max_capacity > 0) {
        const cap = checkMultipleRangesCapacity(
          [{ startTime, endTime: computedEndTime }],
          existingBookings || [],
          sched.max_capacity,
          targetStudentId
        );
        if (cap.isFull) {
          return NextResponse.json(
            { error: `선택하신 시간대(${startTime})는 정원(${sched.max_capacity}명) 마감되었습니다.` },
            { status: 400 }
          );
        }
      }

      const purposeCode = normalizeClinicPurpose(purpose || subject);
      const purposeInfo = getClinicPurposeInfo(purposeCode);
      const insertPayload = {
        schedule_id: scheduleId,
        student_id: targetStudentId,
        start_time: startTime,
        end_time: computedEndTime,
        status: 'BOOKED',
        subject: purposeInfo.label,
        memo: mergeBookingMeta(null, {
          purpose: purposeCode,
          is_main: Boolean(isMain),
          ...(memo ? { note: String(memo).trim() } : {}),
        }),
      };

      const { data: inserted, error: insErr } = await db
        .from('clinic_bookings')
        .insert([insertPayload])
        .select('*')
        .single();
      if (insErr) {
        return NextResponse.json({ error: insErr.message }, { status: 500 });
      }

      return NextResponse.json({
        ok: true,
        booking: inserted,
        bookings: [inserted],
      });
    }

    // =========================================================================
    // 📅 주간 다중 요일 일괄 신청 모드 (학생이 월~일 중 여러 요일에 걸쳐 주 2시간 이상 신청)
    // =========================================================================
    if (mode === 'WEEKLY' && Array.isArray(weeklySelections)) {
      const nonEmpty = weeklySelections.filter(
        (item) => item && item.scheduleId && Array.isArray(item.selectedBlocks) && item.selectedBlocks.length > 0
      );
      if (nonEmpty.length === 0) {
        return NextResponse.json({ error: '예약할 시간 블록을 선택해 주세요.' }, { status: 400 });
      }

      const schedIds = nonEmpty.map((s) => s.scheduleId);
      const { data: schedRows, error: schedErr } = await db
        .from('clinic_schedules')
        .select('*')
        .in('id', schedIds);

      if (schedErr || !schedRows || schedRows.length === 0) {
        return NextResponse.json({ error: '선택한 클리닉 일정을 찾을 수 없습니다.' }, { status: 404 });
      }

      const schedMap = new Map(schedRows.map((s) => [s.id, s]));
      const firstDate = schedRows[0].date;
      const { weekStart, weekEnd } = getWeekRange(firstDate);

      // 여러 주에 걸친 일정 혼합 신청 차단 (주차별 최소 시간·정원 우회 방지)
      const outOfWeek = schedRows.find((s) => s.date < weekStart || s.date > weekEnd);
      if (outOfWeek) {
        return NextResponse.json(
          { error: '같은 주(월~일)에 속한 클리닉 일정만 함께 신청할 수 있습니다.' },
          { status: 400 }
        );
      }

      // 일반 강사는 본인 개설 일정만 대리 예약 가능
      if (user.role === 'TEACHER') {
        const forbidden = schedRows.find(
          (s) => s.teacher_id && String(s.teacher_id) !== String(user.id) && s.target_type !== 'ALL'
        );
        if (forbidden) {
          return NextResponse.json(
            { error: '본인이 개설한 클리닉 일정만 배정할 수 있습니다.' },
            { status: 403 }
          );
        }
      }

      // 같은 주(월~일)에 이미 예약된 다른 요일 일정 시간 합산
      const { data: weekSchedules } = await db
        .from('clinic_schedules')
        .select('id, date')
        .gte('date', weekStart)
        .lte('date', weekEnd);
      const weekScheduleIds = (weekSchedules || []).map((s) => s.id);

      let existingWeekBookings = [];
      if (weekScheduleIds.length > 0) {
        const { data: wb } = await db
          .from('clinic_bookings')
          .select('*')
          .in('schedule_id', weekScheduleIds);
        existingWeekBookings = wb || [];
      }

      // 기존 예약 중 이번 요청에 포함되지 않은 요일의 학생 예약 분 계산
      const requestedIdSet = new Set(schedIds);
      const alreadyBookedOtherDaysMins = existingWeekBookings
        .filter(
          (b) =>
            b.student_id === targetStudentId &&
            b.status !== 'CANCELLED' &&
            !requestedIdSet.has(b.schedule_id)
        )
        .reduce((acc, b) => acc + Math.max(0, timeToMinutes(b.end_time) - timeToMinutes(b.start_time)), 0);

      let newSelectedMins = 0;
      const preparedInserts = [];

      for (const item of nonEmpty) {
        const sched = schedMap.get(item.scheduleId);
        if (!sched) continue;
        if (isStudent && !sched.is_active) {
          return NextResponse.json({ error: `${sched.date} 일정은 마감되었습니다.` }, { status: 400 });
        }
        if (isAssistant && sched.date !== todayStr) {
          return NextResponse.json({ error: '조교는 오늘 날짜의 클리닉만 등록/수정할 수 있습니다.' }, { status: 403 });
        }

        const schedBookings = existingWeekBookings.filter((b) => b.schedule_id === sched.id);
        const alreadyBookedThisDay = schedBookings.some(
          (b) => b.student_id === targetStudentId && b.status !== 'CANCELLED'
        );
        if (isStudent && alreadyBookedThisDay) {
          return NextResponse.json(
            {
              error: `${sched.date}에 이미 예약된 내역이 있습니다. 기존 예약 변경은 [시간 변경 요청]을 이용해 주세요.`,
            },
            { status: 400 }
          );
        }

        const ranges = blocksToRanges(item.selectedBlocks);
        const schedStartMins = timeToMinutes(sched.start_time);
        const schedEndMins = timeToMinutes(sched.end_time);

        for (const r of ranges) {
          if (r.startMins < schedStartMins || r.endMins > schedEndMins) {
            return NextResponse.json(
              { error: `${sched.date} 운영 시간(${sched.start_time}~${sched.end_time}) 내에서만 선택 가능합니다.` },
              { status: 400 }
            );
          }
          newSelectedMins += r.durationMinutes;
        }

        if (sched.max_capacity && sched.max_capacity > 0) {
          const cap = checkMultipleRangesCapacity(ranges, schedBookings, sched.max_capacity, targetStudentId);
          if (cap.isFull) {
            return NextResponse.json(
              { error: `${sched.date} 선택한 시간대 중 일부가 정원(${sched.max_capacity}명) 마감되었습니다.` },
              { status: 400 }
            );
          }
        }

        ranges.forEach((r) => {
          preparedInserts.push({
            schedule_id: sched.id,
            student_id: targetStudentId,
            start_time: r.startTime,
            end_time: r.endTime,
            status: 'BOOKED',
            subject: subject ? subject.trim() : null,
            memo: memo ? memo.trim() : null,
          });
        });
      }

      const totalWeeklyMins = alreadyBookedOtherDaysMins + newSelectedMins;
      if (isStudent && totalWeeklyMins < MIN_WEEKLY_CLINIC_MINUTES) {
        return NextResponse.json(
          {
            error: `클리닉은 주 2시간 이상 신청해야 합니다. (현재 주간 합계: ${formatDurationLabel(totalWeeklyMins)})`,
          },
          { status: 400 }
        );
      }

      // 기존 예약 삭제 (비학생 대리 등록 시) 후 신규 일괄 삽입
      if (!isStudent) {
        await db
          .from('clinic_bookings')
          .delete()
          .in('schedule_id', schedIds)
          .eq('student_id', targetStudentId);
      }

      const { data: insertedList, error: insertErr } = await db
        .from('clinic_bookings')
        .insert(preparedInserts)
        .select('*');

      if (insertErr) {
        return NextResponse.json({ error: insertErr.message }, { status: 500 });
      }

      return NextResponse.json({
        bookings: insertedList || [],
        totalWeeklyMinutes: totalWeeklyMins,
      });
    }

    if (!scheduleId) {
      return NextResponse.json({ error: '필수 예약 정보(일정 ID)가 누락되었습니다.' }, { status: 400 });
    }

    // 1. 해당 클리닉 일정 조회
    const { data: schedule, error: schedErr } = await db
      .from('clinic_schedules')
      .select('*')
      .eq('id', scheduleId)
      .single();

    if (schedErr || !schedule) {
      return NextResponse.json({ error: '존재하지 않는 클리닉 일정입니다.' }, { status: 404 });
    }

    if (isStudent && !schedule.is_active) {
      return NextResponse.json({ error: '현재 마감되었거나 비활성화된 클리닉 일정입니다.' }, { status: 400 });
    }

    if (isAssistant && schedule.date !== todayStr) {
      return NextResponse.json({ error: '조교는 오늘 날짜의 클리닉만 등록/수정할 수 있습니다.' }, { status: 403 });
    }

    if (
      user.role === 'TEACHER' &&
      schedule.teacher_id &&
      String(schedule.teacher_id) !== String(user.id) &&
      schedule.target_type !== 'ALL'
    ) {
      return NextResponse.json({ error: '본인이 개설한 클리닉 일정만 배정할 수 있습니다.' }, { status: 403 });
    }

    // 2. 예약 구간(ranges) 정규화
    let targetRanges = [];

    if (inputRanges && Array.isArray(inputRanges) && inputRanges.length > 0) {
      targetRanges = inputRanges.map((r) => {
        const startM = timeToMinutes(r.startTime);
        const endM = timeToMinutes(r.endTime);
        return {
          startTime: r.startTime,
          endTime: r.endTime,
          startMins: startM,
          endMins: endM,
          durationMinutes: endM - startM,
          subject: r.subject || subject || null,
          memo: r.memo || memo || null,
        };
      });
    } else if (selectedBlocks && Array.isArray(selectedBlocks) && selectedBlocks.length > 0) {
      targetRanges = blocksToRanges(selectedBlocks).map((r) => ({
        ...r,
        subject: subject || null,
        memo: memo || null,
      }));
    } else if (startTime) {
      const duration = schedule.duration_minutes || 120;
      const startMins = timeToMinutes(startTime);
      const endMins = endTime ? timeToMinutes(endTime) : startMins + duration;
      targetRanges = [
        {
          startTime,
          endTime: minutesToTime(endMins),
          startMins,
          endMins,
          durationMinutes: endMins - startMins,
          subject: subject || null,
          memo: memo || null,
        },
      ];
    }

    if (targetRanges.length === 0) {
      return NextResponse.json({ error: '예약할 시간 블록을 1개 이상 선택해 주세요.' }, { status: 400 });
    }

    // 운영 시간 범위 검증
    const schedStartMins = timeToMinutes(schedule.start_time);
    const schedEndMins = timeToMinutes(schedule.end_time);

    for (const r of targetRanges) {
      if (r.endMins <= r.startMins) {
        return NextResponse.json({ error: `종료 시간(${r.endTime})은 시작 시간(${r.startTime})보다 늦어야 합니다.` }, { status: 400 });
      }
      if (r.startMins < schedStartMins || r.endMins > schedEndMins) {
        return NextResponse.json({
          error: `클리닉 운영 시간(${schedule.start_time} ~ ${schedule.end_time}) 내에서만 예약 가능합니다.`,
        }, { status: 400 });
      }
    }

    // 3. 기존 예약 목록 조회 및 정원/중복 체크 (본인 기존 예약은 제외하고 계산)
    const { data: existingBookings, error: bookErr } = await db
      .from('clinic_bookings')
      .select('*')
      .eq('schedule_id', scheduleId);

    if (bookErr) {
      return NextResponse.json({ error: bookErr.message }, { status: 500 });
    }

    const allBookings = existingBookings || [];

    // 대상 학생의 기존 활성 예약 확인
    const targetStudentBookings = allBookings.filter(
      (b) => b.student_id === targetStudentId && b.status !== 'CANCELLED'
    );
    const hasExisting = targetStudentBookings.length > 0;

    // [보안/규칙] 학생 본인의 직접 예약인 경우: 이미 활성 예약이 있다면 신규 예약(덮어쓰기) 차단!
    if (isStudent && hasExisting) {
      return NextResponse.json(
        {
          error:
            '이미 예약된 클리닉 내역이 있습니다. 시간 변경이 필요한 경우 [시간 변경 요청] 기능을 이용해 주세요.',
        },
        { status: 400 }
      );
    }

    // [규칙] 학생 신청 시 해당 주(월~일) 누적 클리닉 시간 2시간(120분) 이상 필수 검증
    if (isStudent) {
      const { weekStart, weekEnd } = getWeekRange(schedule.date);
      const { data: weekScheds } = await db
        .from('clinic_schedules')
        .select('id')
        .gte('date', weekStart)
        .lte('date', weekEnd);
      const otherSchedIds = (weekScheds || []).map((s) => s.id).filter((id) => id !== scheduleId);
      let otherDaysMins = 0;
      if (otherSchedIds.length > 0) {
        const { data: otherBookings } = await db
          .from('clinic_bookings')
          .select('start_time, end_time, status')
          .in('schedule_id', otherSchedIds)
          .eq('student_id', targetStudentId);
        otherDaysMins = (otherBookings || [])
          .filter((b) => b.status !== 'CANCELLED')
          .reduce((acc, b) => acc + Math.max(0, timeToMinutes(b.end_time) - timeToMinutes(b.start_time)), 0);
      }
      const thisDayMins = targetRanges.reduce((acc, r) => acc + (r.durationMinutes || 0), 0);
      const totalWeeklyMins = otherDaysMins + thisDayMins;
      if (totalWeeklyMins < MIN_WEEKLY_CLINIC_MINUTES) {
        return NextResponse.json(
          {
            error: `클리닉은 주 2시간 이상 신청해야 합니다. (현재 주간 합계: ${formatDurationLabel(totalWeeklyMins)})`,
          },
          { status: 400 }
        );
      }
    }

    // 다중 구간 전체 정원 체크
    if (schedule.max_capacity && schedule.max_capacity > 0) {
      const capacityValidation = checkMultipleRangesCapacity(
        targetRanges,
        allBookings,
        schedule.max_capacity,
        targetStudentId
      );

      if (capacityValidation.isFull) {
        return NextResponse.json({
          error: `선택하신 시간대 중 일부가 이미 최대 정원(${schedule.max_capacity}명)으로 마감되었습니다. 다른 시간대를 선택해 주세요.`,
        }, { status: 400 });
      }
    }

    // 4. 기존 예약 교체 (기존 학생 예약 삭제 후 신규 구간들 일괄 생성)
    // 기존 활성 예약 삭제
    await db
      .from('clinic_bookings')
      .delete()
      .eq('schedule_id', scheduleId)
      .eq('student_id', targetStudentId);

    // 선생님이 학생 예약을 직접 재배정/수정하는 경우, 해당 일정의 대기 중인 변경 요청 자동 취소(해소)
    if (!isStudent) {
      await db
        .from('clinic_reschedule_requests')
        .update({
          status: 'CANCELLED',
          reject_reason: '선생님이 일정을 직접 변경/재배정하여 자동 취소되었습니다.',
          updated_at: new Date().toISOString(),
        })
        .eq('schedule_id', scheduleId)
        .eq('student_id', targetStudentId)
        .eq('status', 'PENDING');
    }

    // 신규 구간들 삽입
    const insertRows = targetRanges.map((r) => ({
      schedule_id: scheduleId,
      student_id: targetStudentId,
      start_time: r.startTime,
      end_time: r.endTime,
      status: 'BOOKED',
      subject: r.subject ? r.subject.trim() : subject ? subject.trim() : null,
      memo: r.memo ? r.memo.trim() : memo ? memo.trim() : null,
    }));

    const { data: insertedList, error: insertErr } = await db
      .from('clinic_bookings')
      .insert(insertRows)
      .select('*');

    if (insertErr) {
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }

    // 5. 푸시 알림 발송
    try {
      const rangesSummary = formatRangesSummary(targetRanges);
      let studentName = user.name || '학생';
      if (!isStudent && targetStudentId !== user.id) {
        const { data: sUser } = await db
          .from('users')
          .select('name')
          .eq('id', targetStudentId)
          .single();
        if (sUser?.name) studentName = sUser.name;
      }

      if (isStudent && schedule.teacher_id) {
        // 학생이 예약했을 때 -> 담당 선생님께 알림
        sendPushToUsers(req, [schedule.teacher_id], {
          title: `[품수학 클리닉] ⏰ ${studentName} 예약 완료`,
          message: `${studentName} 학생이 ${schedule.date} ${rangesSummary} 클리닉을 예약했습니다.`,
          url: '/teacher/dashboard',
        }).catch((e) => console.warn('clinic booking teacher push warn:', e));
      } else if (!isStudent && targetStudentId !== user.id) {
        // 선생님이 대리 예약/수정했을 때 -> 학생에게 알림
        const actionTitle = hasExisting
          ? `[품수학 클리닉] ⏰ 예약 시간 변경 안내`
          : `[품수학 클리닉] ⏰ 예약 완료 안내`;
        const actionMessage = hasExisting
          ? `${schedule.date} ${rangesSummary} 주말 클리닉 시간이 변경/조정되었습니다.`
          : `${schedule.date} ${rangesSummary} 주말 클리닉이 배정되었습니다.`;

        sendPushToUsers(req, [targetStudentId], {
          title: actionTitle,
          message: actionMessage,
          url: '/student/dashboard',
        }).catch((e) => console.warn('clinic booking student push warn:', e));
      }
    } catch (pushErr) {
      console.warn('clinic booking push failed:', pushErr);
    }

    return NextResponse.json({
      bookings: insertedList,
      booking: insertedList[0] || null,
      ranges: targetRanges,
      schedule,
    });
  } catch (err) {
    console.error('clinic booking POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

