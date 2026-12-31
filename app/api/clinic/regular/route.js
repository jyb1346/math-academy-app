import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { loadScoreStore, saveScoreStore } from '@/lib/scoreStore';
import { getEffectiveOperatingHours } from '@/lib/clinicAutoEnsure';
import { isStudentInTeacherScope } from '@/lib/teacherScope';
import { sendPushToUsers } from '@/lib/pushService';
import {
  getNowKSTDateAndTime,
  normalizeClinicSchedule,
  isClinicScheduleActiveAndUpcoming,
  normalizeClinicPurpose,
  getClinicPurposeInfo,
  computeArrivalEndTime,
  getWeekdayIndexFromDate,
  getWeekRange,
  formatDateWithDayKo,
  WEEKDAY_LABELS_KO,
  parseBookingMeta,
  mergeBookingMeta,
  timeToMinutes,
  NEW_CLINIC_START_DATE,
} from '@/lib/clinicUtils';

function validateOperatingSlot(store, weekday, startTime) {
  const wd = Number(weekday);
  if (!Number.isInteger(wd) || wd < 0 || wd > 6 || !startTime) {
    return '요일과 도착 시간을 선택해 주세요.';
  }
  const opHours = getEffectiveOperatingHours(store);
  const cfg = opHours[wd];
  if (!cfg || !cfg.enabled) {
    return `${WEEKDAY_LABELS_KO[wd] || ''}요일은 클리닉 미운영 요일입니다. 운영 중인 요일을 선택해 주세요.`;
  }
  const startMins = timeToMinutes(String(startTime).trim());
  const openMins = timeToMinutes(cfg.startTime);
  const closeMins = timeToMinutes(cfg.endTime);
  if (startMins < openMins || startMins >= closeMins) {
    return `${WEEKDAY_LABELS_KO[wd]}요일 운영 시간(${cfg.startTime}~${cfg.endTime}) 내의 도착 시간을 선택해 주세요.`;
  }
  return null;
}

function isScheduleEligibleForStudent(sched, studentMeta) {
  const targetType = sched.target_type || (sched.target_class_id ? 'CLASS' : 'TEACHER_STUDENTS');
  if (targetType === 'ALL') return true;
  if (targetType === 'CLASS') {
    const classIds = Array.isArray(sched.target_class_ids) ? sched.target_class_ids.map(String) : [];
    if (sched.target_class_id && !classIds.includes(String(sched.target_class_id))) {
      classIds.push(String(sched.target_class_id));
    }
    return (studentMeta.class_ids || []).some((cid) => classIds.includes(String(cid)));
  }
  if (targetType === 'STUDENTS') {
    const targetIds = Array.isArray(sched.target_student_ids) ? sched.target_student_ids.map(String) : [];
    return targetIds.includes(String(studentMeta.id));
  }
  if (targetType === 'TEACHER_STUDENTS') {
    return !sched.teacher_id || (studentMeta.teacher_ids || []).includes(String(sched.teacher_id));
  }
  return true;
}

async function getStudentMeta(db, studentId) {
  const [{ data: studentRow }, { data: csRows }] = await Promise.all([
    db.from('users').select('id, name, teacher_id').eq('id', studentId).maybeSingle(),
    db.from('class_students').select('class_id').eq('student_id', studentId),
  ]);
  const classIds = (csRows || []).map((r) => String(r.class_id));
  let classTeacherIds = [];
  if (classIds.length > 0) {
    const { data: cRows } = await db.from('classes').select('teacher_id').in('id', classIds);
    classTeacherIds = (cRows || []).map((c) => c.teacher_id).filter(Boolean).map(String);
  }
  return {
    id: studentId,
    name: studentRow?.name || '학생',
    class_ids: classIds,
    teacher_ids: [...new Set([studentRow?.teacher_id, ...classTeacherIds].filter(Boolean).map(String))],
  };
}

/**
 * 학생의 고정 클리닉(weekday, startTime, purpose)을 현재 열려있는 다가오는 일정들에 자동 반영
 * - 기존 미출석(BOOKED) 메인(is_main) 예약이 다른 요일/시간에 있다면 정리하고 새 요일에 등록
 */
async function syncUpcomingMainBookings(db, studentId, regularConfig) {
  const { todayStr } = getNowKSTDateAndTime();
  const minSyncDate = todayStr < NEW_CLINIC_START_DATE ? NEW_CLINIC_START_DATE : todayStr;
  const { data: schedRows } = await db
    .from('clinic_schedules')
    .select('*')
    .eq('is_active', true)
    .gte('date', minSyncDate)
    .order('date', { ascending: true });

  const upcomingSchedules = (schedRows || [])
    .map((s) => normalizeClinicSchedule(s))
    .filter((s) => isClinicScheduleActiveAndUpcoming(s));

  if (upcomingSchedules.length === 0) return;

  const upcomingIds = upcomingSchedules.map((s) => s.id);
  const { data: existingBookings } = await db
    .from('clinic_bookings')
    .select('*')
    .in('schedule_id', upcomingIds)
    .eq('student_id', studentId)
    .eq('status', 'BOOKED');

  // 기존 미출석 메인 예약 제거 (추가 방문 예약은 그대로 보존!)
  const oldMainIds = (existingBookings || [])
    .filter((b) => parseBookingMeta(b).is_main)
    .map((b) => b.id);
  if (oldMainIds.length > 0) {
    await db.from('clinic_bookings').delete().in('id', oldMainIds);
  }

  if (!regularConfig) return;

  const studentMeta = await getStudentMeta(db, studentId);
  const purposeCode = normalizeClinicPurpose(regularConfig.purpose);
  const purposeInfo = getClinicPurposeInfo(purposeCode);

  const inserts = [];
  for (const sched of upcomingSchedules) {
    if (!isScheduleEligibleForStudent(sched, studentMeta)) continue;
    if (getWeekdayIndexFromDate(sched.date) !== Number(regularConfig.weekday)) continue;

    // 이미 해당 날짜에 출석(ATTENDED) 또는 다른 예약이 있으면 중복 삽입 방지
    const alreadyOnDay = (existingBookings || []).some(
      (b) => b.schedule_id === sched.id && !oldMainIds.includes(b.id)
    );
    if (alreadyOnDay) continue;

    const endTime = computeArrivalEndTime(regularConfig.startTime, sched.end_time);
    inserts.push({
      schedule_id: sched.id,
      student_id: studentId,
      start_time: regularConfig.startTime,
      end_time: endTime,
      status: 'BOOKED',
      subject: purposeInfo.label,
      memo: mergeBookingMeta(null, {
        purpose: purposeCode,
        is_main: true,
      }),
    });
  }

  if (inserts.length > 0) {
    await db.from('clinic_bookings').insert(inserts);
  }
}

// GET /api/clinic/regular — 고정 클리닉 정보 및 변경 요청 조회
export async function GET(req) {
  const { user, error } = requireRole(req, ['STUDENT', 'TEACHER', 'HEAD_TEACHER', 'ADMIN', 'KIOSK']);
  if (error) return error;

  try {
    const db = getSupabaseAdmin(req);
    const store = await loadScoreStore(db);

    if (user.role === 'STUDENT') {
      return NextResponse.json({
        regular: store.clinicRegulars?.[user.id] || null,
        pendingRequest: store.clinicRegularRequests?.[user.id] || null,
      });
    }

    const regulars = store.clinicRegulars || {};
    const requestsMap = store.clinicRegularRequests || {};
    let pendingRequests = Object.values(requestsMap).filter((r) => r && r.status === 'PENDING');

    if (user.role === 'TEACHER') {
      const [{ data: directSt }, { data: myClasses }] = await Promise.all([
        db.from('users').select('id').eq('role', 'STUDENT').eq('teacher_id', user.id),
        db.from('classes').select('id').eq('teacher_id', user.id),
      ]);
      const allowedIds = new Set((directSt || []).map((s) => String(s.id)));
      const myClassIds = (myClasses || []).map((c) => c.id);
      if (myClassIds.length > 0) {
        const { data: csRows } = await db
          .from('class_students')
          .select('student_id')
          .in('class_id', myClassIds);
        (csRows || []).forEach((r) => allowedIds.add(String(r.student_id)));
      }
      pendingRequests = pendingRequests.filter((r) => allowedIds.has(String(r.studentId)));
    }

    return NextResponse.json({
      regulars,
      pendingRequests,
    });
  } catch (err) {
    console.error('GET /api/clinic/regular error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// POST /api/clinic/regular — 고정 클리닉 최초 등록 / 변경 요청 / 선생님 승인·반려·직접 설정
export async function POST(req) {
  const { user, error } = requireRole(req, ['STUDENT', 'TEACHER', 'HEAD_TEACHER', 'ADMIN', 'KIOSK']);
  if (error) return error;

  try {
    const body = await req.json();
    const { action, studentId: bodyStudentId, weekday, startTime, purpose, reason = '' } = body;
    const db = getSupabaseAdmin(req);
    const store = await loadScoreStore(db);
    if (!store.clinicRegulars) store.clinicRegulars = {};
    if (!store.clinicRegularRequests) store.clinicRegularRequests = {};
    const nowIso = new Date().toISOString();

    const isStaff = ['TEACHER', 'HEAD_TEACHER', 'ADMIN'].includes(user.role);
    const targetStudentId =
      user.role === 'STUDENT' ? user.id : String(bodyStudentId || '').trim();

    if (!targetStudentId) {
      return NextResponse.json({ error: '학생 정보가 필요합니다.' }, { status: 400 });
    }

    // 1. 학생(또는 로비 키오스크) 최초 고정 클리닉 등록
    if (action === 'SET_INITIAL') {
      const existing = store.clinicRegulars?.[targetStudentId];
      if (existing && !isStaff) {
        return NextResponse.json(
          { error: '이미 고정 클리닉 시간이 등록되어 있습니다. 변경은 담당 선생님께 요청해 주세요.' },
          { status: 400 }
        );
      }
      const wd = Number(weekday);
      const slotErr = validateOperatingSlot(store, wd, startTime);
      if (slotErr) {
        return NextResponse.json({ error: slotErr }, { status: 400 });
      }
      const nextRegular = {
        weekday: wd,
        startTime: String(startTime).trim(),
        purpose: normalizeClinicPurpose(purpose || 'TEST'),
        updated_at: nowIso,
        setBy: user.name || '학생',
      };
      store.clinicRegulars[targetStudentId] = nextRegular;
      await saveScoreStore(db, store);
      await syncUpcomingMainBookings(db, targetStudentId, nextRegular);

      return NextResponse.json({ ok: true, regular: nextRegular });
    }

    // 2. 학생 고정 클리닉 시간 변경 요청 (담당 선생님 확인 후 변경)
    if (action === 'REQUEST_CHANGE') {
      if (user.role !== 'STUDENT' && user.role !== 'KIOSK') {
        return NextResponse.json({ error: '학생만 변경 요청을 보낼 수 있습니다.' }, { status: 403 });
      }
      const wd = Number(weekday);
      const slotErr = validateOperatingSlot(store, wd, startTime);
      if (slotErr) {
        return NextResponse.json({ error: slotErr }, { status: 400 });
      }
      if (!String(reason || '').trim()) {
        return NextResponse.json({ error: '변경 사유를 입력해 주세요.' }, { status: 400 });
      }

      const purposeCode = normalizeClinicPurpose(purpose || store.clinicRegulars?.[targetStudentId]?.purpose || 'TEST');
      const studentMeta = await getStudentMeta(db, targetStudentId);
      const reqItem = {
        studentId: targetStudentId,
        studentName: studentMeta.name,
        requestType: 'PERMANENT',
        current: store.clinicRegulars?.[targetStudentId] || null,
        requested: {
          weekday: wd,
          startTime: String(startTime).trim(),
          purpose: purposeCode,
        },
        reason: String(reason).trim(),
        status: 'PENDING',
        created_at: nowIso,
      };
      store.clinicRegularRequests[targetStudentId] = reqItem;
      await saveScoreStore(db, store);

      // 담당 선생님께 푸시 알림
      if (studentMeta.teacher_ids.length > 0) {
        const dayLabel = WEEKDAY_LABELS_KO[wd] || '';
        const pInfo = getClinicPurposeInfo(purposeCode);
        sendPushToUsers(req, studentMeta.teacher_ids, {
          title: `🔄 [클리닉 고정시간 변경 요청] ${studentMeta.name} 학생`,
          message: `${dayLabel}요일 ${startTime} (${pInfo.label}) 변경 요청 · 사유: ${reqItem.reason}`,
          url: '/teacher/dashboard',
        }).catch(() => {});
      }

      return NextResponse.json({ ok: true, pendingRequest: reqItem });
    }

    // 2-B. 학생 '이번 주만 하루 이동 (1회 변경)' 요청 (담당 선생님 승인 후 이동, 다음 주는 원래 고정 유지)
    if (action === 'REQUEST_ONE_TIME_MOVE') {
      if (user.role !== 'STUDENT' && user.role !== 'KIOSK') {
        return NextResponse.json({ error: '학생만 1회 이동 요청을 보낼 수 있습니다.' }, { status: 403 });
      }
      const { toScheduleId, toStartTime } = body;
      const cleanStart = String(toStartTime || startTime || '').trim();
      if (!toScheduleId || !cleanStart) {
        return NextResponse.json({ error: '이동할 날짜와 도착 시간을 선택해 주세요.' }, { status: 400 });
      }
      if (!String(reason || '').trim()) {
        return NextResponse.json({ error: '이동 사유를 입력해 주세요.' }, { status: 400 });
      }
      const existingReg = store.clinicRegulars?.[targetStudentId];
      if (!existingReg) {
        return NextResponse.json({ error: '먼저 매주 고정 클리닉을 등록해 주세요.' }, { status: 400 });
      }

      const { data: toSchedRaw } = await db
        .from('clinic_schedules')
        .select('*')
        .eq('id', toScheduleId)
        .maybeSingle();
      if (!toSchedRaw || !toSchedRaw.is_active) {
        return NextResponse.json({ error: '선택한 날짜의 클리닉 일정이 마감되었거나 존재하지 않습니다.' }, { status: 404 });
      }
      const toSched = normalizeClinicSchedule(toSchedRaw);
      const { todayStr, currentTimeStr } = getNowKSTDateAndTime();
      const startMins = timeToMinutes(cleanStart);
      if (startMins < timeToMinutes(toSched.start_time) || startMins >= timeToMinutes(toSched.end_time)) {
        return NextResponse.json(
          { error: `운영 시간(${toSched.start_time}~${toSched.end_time}) 내의 도착 시간을 선택해 주세요.` },
          { status: 400 }
        );
      }
      if (toSched.date === todayStr && startMins < timeToMinutes(currentTimeStr)) {
        return NextResponse.json(
          { error: '이미 지나간 시간으로는 이동 요청할 수 없습니다.' },
          { status: 400 }
        );
      }

      // 같은 주(월~일)의 기존 미출석 고정(is_main) 예약 찾기
      const { weekStart, weekEnd } = getWeekRange(toSched.date);
      const { data: weekScheds } = await db
        .from('clinic_schedules')
        .select('id, date')
        .gte('date', weekStart)
        .lte('date', weekEnd);
      const weekSchedMap = new Map((weekScheds || []).map((s) => [s.id, s.date]));
      const weekSchedIds = (weekScheds || []).map((s) => s.id);

      let fromBooking = null;
      if (weekSchedIds.length > 0) {
        const { data: myWeekBookings } = await db
          .from('clinic_bookings')
          .select('*')
          .in('schedule_id', weekSchedIds)
          .eq('student_id', targetStudentId)
          .eq('status', 'BOOKED');
        fromBooking = (myWeekBookings || []).find((b) => parseBookingMeta(b).is_main) || null;
      }

      const purposeCode = normalizeClinicPurpose(existingReg.purpose || 'TEST');
      const studentMeta = await getStudentMeta(db, targetStudentId);
      const reqItem = {
        studentId: targetStudentId,
        studentName: studentMeta.name,
        requestType: 'ONE_TIME',
        fromBookingId: fromBooking?.id || null,
        fromDate: fromBooking ? weekSchedMap.get(fromBooking.schedule_id) || null : null,
        fromStartTime: fromBooking?.start_time || existingReg.startTime,
        toScheduleId: toSched.id,
        toDate: toSched.date,
        toStartTime: cleanStart,
        purpose: purposeCode,
        current: existingReg,
        reason: String(reason).trim(),
        status: 'PENDING',
        created_at: nowIso,
      };
      store.clinicRegularRequests[targetStudentId] = reqItem;
      await saveScoreStore(db, store);

      if (studentMeta.teacher_ids.length > 0) {
        sendPushToUsers(req, studentMeta.teacher_ids, {
          title: `📅 [이번 주 클리닉 1회 이동 요청] ${studentMeta.name} 학생`,
          message: `${formatDateWithDayKo(toSched.date)} ${cleanStart}으로 1회 이동 요청 · 사유: ${reqItem.reason}`,
          url: '/teacher/dashboard',
        }).catch(() => {});
      }

      return NextResponse.json({ ok: true, pendingRequest: reqItem });
    }

    // 3. 이하 액션은 교사/원장/관리자 전용 (일반 강사는 본인 담당 학생만 허용)
    if (!isStaff) {
      return NextResponse.json({ error: '담당 선생님 권한이 필요합니다.' }, { status: 403 });
    }
    if (user.role === 'TEACHER') {
      const allowed = await isStudentInTeacherScope(db, user.id, targetStudentId);
      if (!allowed) {
        return NextResponse.json(
          { error: '본인 담당 학생의 고정 클리닉만 관리할 수 있습니다.' },
          { status: 403 }
        );
      }
    }

    if (action === 'ADMIN_SET') {
      const wd = Number(weekday);
      const slotErr = validateOperatingSlot(store, wd, startTime);
      if (slotErr) {
        return NextResponse.json({ error: slotErr }, { status: 400 });
      }
      const nextRegular = {
        weekday: wd,
        startTime: String(startTime).trim(),
        purpose: normalizeClinicPurpose(purpose || store.clinicRegulars?.[targetStudentId]?.purpose || 'TEST'),
        updated_at: nowIso,
        setBy: user.name || '선생님',
      };
      store.clinicRegulars[targetStudentId] = nextRegular;
      delete store.clinicRegularRequests[targetStudentId];
      await saveScoreStore(db, store, {
        deletedClinicRegularRequestIds: [targetStudentId],
      });
      await syncUpcomingMainBookings(db, targetStudentId, nextRegular);
      return NextResponse.json({ ok: true, regular: nextRegular });
    }

    if (action === 'ADMIN_REMOVE') {
      delete store.clinicRegulars[targetStudentId];
      delete store.clinicRegularRequests[targetStudentId];
      await saveScoreStore(db, store, {
        deletedClinicRegularIds: [targetStudentId],
        deletedClinicRegularRequestIds: [targetStudentId],
      });
      await syncUpcomingMainBookings(db, targetStudentId, null);
      return NextResponse.json({ ok: true });
    }

    if (action === 'APPROVE') {
      const pending = store.clinicRegularRequests?.[targetStudentId];
      if (!pending) {
        return NextResponse.json({ error: '대기 중인 변경 요청이 없습니다.' }, { status: 404 });
      }

      // 📅 이번 주만 1회 이동 승인 (고정 요일 설정은 그대로 두고 이번 주 예약만 이동!)
      if (pending.requestType === 'ONE_TIME') {
        const { data: toSchedRaw } = await db
          .from('clinic_schedules')
          .select('*')
          .eq('id', pending.toScheduleId)
          .maybeSingle();
        if (!toSchedRaw) {
          return NextResponse.json({ error: '이동 대상 클리닉 일정을 찾을 수 없습니다.' }, { status: 404 });
        }
        const toSched = normalizeClinicSchedule(toSchedRaw);

        // 기존 이번 주 미출석 고정 예약 제거
        if (pending.fromBookingId) {
          await db
            .from('clinic_bookings')
            .delete()
            .eq('id', pending.fromBookingId)
            .eq('status', 'BOOKED');
        }

        // 이동할 날짜에 1회 이동 예약 삽입 (이미 같은 시각 예약이 있으면 중복 방지)
        const { data: existingTarget } = await db
          .from('clinic_bookings')
          .select('id')
          .eq('schedule_id', toSched.id)
          .eq('student_id', targetStudentId)
          .eq('start_time', pending.toStartTime)
          .neq('status', 'CANCELLED');

        if (!existingTarget || existingTarget.length === 0) {
          const purposeCode = normalizeClinicPurpose(pending.purpose || 'TEST');
          const purposeInfo = getClinicPurposeInfo(purposeCode);
          await db.from('clinic_bookings').insert([
            {
              schedule_id: toSched.id,
              student_id: targetStudentId,
              start_time: pending.toStartTime,
              end_time: computeArrivalEndTime(pending.toStartTime, toSched.end_time),
              status: 'BOOKED',
              subject: purposeInfo.label,
              memo: mergeBookingMeta(null, {
                purpose: purposeCode,
                is_main: true,
                one_time_moved: true,
                moved_from_date: pending.fromDate || null,
              }),
            },
          ]);
        }

        delete store.clinicRegularRequests[targetStudentId];
        await saveScoreStore(db, store, {
          deletedClinicRegularRequestIds: [targetStudentId],
        });

        sendPushToUsers(req, [targetStudentId], {
          title: '✅ [품수학] 이번 주 클리닉 1회 이동 승인!',
          message: `${formatDateWithDayKo(toSched.date)} ${pending.toStartTime}으로 이동되었습니다. (다음 주는 원래 고정 요일 유지)`,
          url: '/student/dashboard',
        }).catch(() => {});

        return NextResponse.json({ ok: true, movedOneTime: true });
      }

      if (!pending.requested) {
        return NextResponse.json({ error: '대기 중인 변경 요청이 없습니다.' }, { status: 404 });
      }
      const nextRegular = {
        weekday: Number(pending.requested.weekday),
        startTime: pending.requested.startTime,
        purpose: normalizeClinicPurpose(pending.requested.purpose || 'TEST'),
        updated_at: nowIso,
        setBy: user.name || '선생님',
      };
      store.clinicRegulars[targetStudentId] = nextRegular;
      delete store.clinicRegularRequests[targetStudentId];
      await saveScoreStore(db, store, {
        deletedClinicRegularRequestIds: [targetStudentId],
      });
      await syncUpcomingMainBookings(db, targetStudentId, nextRegular);

      const dayLabel = WEEKDAY_LABELS_KO[nextRegular.weekday] || '';
      sendPushToUsers(req, [targetStudentId], {
        title: '✅ [품수학] 고정 클리닉 시간 변경 승인!',
        message: `매주 ${dayLabel}요일 ${nextRegular.startTime}으로 변경이 승인되었습니다.`,
        url: '/student/dashboard',
      }).catch(() => {});

      return NextResponse.json({ ok: true, regular: nextRegular });
    }

    if (action === 'REJECT') {
      delete store.clinicRegularRequests[targetStudentId];
      await saveScoreStore(db, store, {
        deletedClinicRegularRequestIds: [targetStudentId],
      });

      sendPushToUsers(req, [targetStudentId], {
        title: '❌ [품수학] 고정 클리닉 시간 변경 반려',
        message: reason ? `사유: ${reason}` : '선생님께 확인 후 다시 신청해 주세요.',
        url: '/student/dashboard',
      }).catch(() => {});

      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: '알 수 없는 action입니다.' }, { status: 400 });
  } catch (err) {
    console.error('POST /api/clinic/regular error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
