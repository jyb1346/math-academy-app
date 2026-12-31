import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { loadScoreStore, enrichStudentsWithProfiles } from '@/lib/scoreStore';
import {
  ensureUpcomingAutoClinicSchedules,
  getEffectiveOperatingHours,
  getEffectiveDutySchedule,
} from '@/lib/clinicAutoEnsure';
import {
  getNowKSTDateAndTime,
  normalizeClinicSchedule,
  isClinicScheduleActiveAndUpcoming,
  generateIntervalsWithAvailability,
  blocksToRanges,
  timeToMinutes,
  formatDurationLabel,
  checkMultipleRangesCapacity,
  getWeekRange,
  MIN_WEEKLY_CLINIC_MINUTES,
  normalizeClinicPurpose,
  getClinicPurposeInfo,
  computeArrivalEndTime,
  parseBookingMeta,
  mergeBookingMeta,
} from '@/lib/clinicUtils';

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

function digitsOnly(phone) {
  return String(phone || '').replace(/\D/g, '');
}

function getLast4Digits(phone) {
  const d = digitsOnly(phone);
  return d.length >= 4 ? d.slice(-4) : '';
}

// 서버 메모리 단기 캐시 (2분 TTL, DB별 분리) — 매 4자리 입력마다 학생/반/스토리지를 다시 읽지 않도록 고속화
const DIRECTORY_CACHE_TTL_MS = 2 * 60 * 1000;
const directoryCacheByHost = new Map();

async function getStudentDirectoryByLast4(req, db, forceRefresh = false) {
  const hostKey =
    (req.headers?.get?.('host') || 'default') +
    '|' +
    (process.env.NEXT_PUBLIC_SUPABASE_URL || '');
  const now = Date.now();
  const cached = directoryCacheByHost.get(hostKey);
  if (!forceRefresh && cached && cached.expiresAt > now) {
    return cached.byLast4;
  }

  const [studentsRes, classesRes, csRes, scoreStore] = await Promise.all([
    db.from('users').select('id, name, teacher_id, parent_phone').eq('role', 'STUDENT'),
    db.from('classes').select('id, name, teacher_id'),
    db.from('class_students').select('student_id, class_id'),
    loadScoreStore(db).catch(() => ({ studentProfiles: {} })),
  ]);

  const classMap = new Map((classesRes.data || []).map((c) => [String(c.id), c]));
  const studentClassesMap = new Map();
  (csRes.data || []).forEach((cs) => {
    const cls = classMap.get(String(cs.class_id));
    if (!cls) return;
    const sid = String(cs.student_id);
    if (!studentClassesMap.has(sid)) studentClassesMap.set(sid, []);
    studentClassesMap.get(sid).push(cls);
  });

  const activeStudents = enrichStudentsWithProfiles(
    studentsRes.data || [],
    scoreStore?.studentProfiles || {}
  ).filter((s) => !s.is_withdrawn && !s.is_deleted);

  const byLast4 = new Map();
  activeStudents.forEach((s) => {
    const studentLast4 = getLast4Digits(s.student_phone);
    const key = studentLast4 || getLast4Digits(s.parent_phone);
    if (!key) return;

    const myClasses = studentClassesMap.get(String(s.id)) || [];
    const teacherIds = [
      ...new Set([s.teacher_id, ...myClasses.map((c) => c.teacher_id)].filter(Boolean).map(String)),
    ];
    const entry = {
      id: s.id,
      name: s.name,
      grade_label: s.grade_label || '',
      school_level: s.school_level || 'HIGH',
      class_ids: myClasses.map((c) => String(c.id)),
      class_names: myClasses.map((c) => c.name),
      teacher_ids: teacherIds,
    };
    if (!byLast4.has(key)) byLast4.set(key, []);
    byLast4.get(key).push(entry);
  });

  byLast4.forEach((list) => {
    list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));
  });

  directoryCacheByHost.set(hostKey, {
    byLast4,
    expiresAt: now + DIRECTORY_CACHE_TTL_MS,
  });

  return byLast4;
}

// GET /api/clinic/kiosk
// - ?pin=1234 없음: 열려있는 클리닉 일정 존재 여부만 반환 (학생 명단 일절 미노출 + 서버 캐시 예열)
// - ?pin=1234 있음: 본인 핸드폰 번호 뒷자리 4자리(미등록 시 학부모 번호 뒷자리 보조)가 일치하는 학생과 해당 학생의 신청 가능 일정만 반환
export async function GET(req) {
  const { error } = requireRole(req, ['KIOSK', 'TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;

  try {
    const db = getSupabaseAdmin(req);
    const { todayStr } = getNowKSTDateAndTime();
    const { searchParams } = new URL(req.url);
    const pin = String(searchParams.get('pin') || '').trim();
    const forceRefresh = searchParams.get('refresh') === '1';

    // pin 파라미터가 없으면 일정 오픈 여부만 반환 (개인정보·명단 노출 0) + 서버 캐시 병렬 예열 + 상시 일정 자동 보장
    if (!pin) {
      const preStore = await loadScoreStore(db).catch(() => ({}));
      await ensureUpcomingAutoClinicSchedules(db, preStore);
      const [schedRes] = await Promise.all([
        db
          .from('clinic_schedules')
          .select('id, date, start_time, end_time, is_active')
          .eq('is_active', true)
          .gte('date', todayStr),
        getStudentDirectoryByLast4(req, db, forceRefresh).catch(() => null),
      ]);

      if (schedRes.error) {
        return NextResponse.json({ error: schedRes.error.message }, { status: 500 });
      }

      const activeSchedules = (schedRes.data || [])
        .map((s) => normalizeClinicSchedule(s))
        .filter((s) => isClinicScheduleActiveAndUpcoming(s));

      return NextResponse.json({
        hasActiveSchedules: activeSchedules.length > 0,
        activeScheduleCount: activeSchedules.length,
      });
    }

    if (!/^\d{4}$/.test(pin)) {
      return NextResponse.json(
        { error: '핸드폰 번호 뒷자리 4자리 숫자를 입력해 주세요.' },
        { status: 400 }
      );
    }

    // 일정 조회와 학생 디렉토리(대부분 캐시 히트 = 0ms)를 병렬 실행
    const [schedRes, byLast4] = await Promise.all([
      db
        .from('clinic_schedules')
        .select('*')
        .eq('is_active', true)
        .gte('date', todayStr)
        .order('date', { ascending: true })
        .order('start_time', { ascending: true }),
      getStudentDirectoryByLast4(req, db, forceRefresh),
    ]);

    if (schedRes.error) {
      return NextResponse.json({ error: schedRes.error.message }, { status: 500 });
    }

    const activeSchedules = (schedRes.data || [])
      .map((s) => normalizeClinicSchedule(s))
      .filter((s) => isClinicScheduleActiveAndUpcoming(s));

    const matchedStudents = byLast4.get(pin) || [];

    if (matchedStudents.length === 0) {
      return NextResponse.json({
        hasActiveSchedules: activeSchedules.length > 0,
        matches: [],
        schedules: [],
      });
    }

    const matchedIdSet = new Set(matchedStudents.map((s) => String(s.id)));
    const scheduleIds = activeSchedules.map((s) => s.id);
    const [bRes, scoreStore] = await Promise.all([
      scheduleIds.length > 0
        ? db
            .from('clinic_bookings')
            .select('id, schedule_id, student_id, start_time, end_time, status, subject, memo')
            .in('schedule_id', scheduleIds)
        : Promise.resolve({ data: [] }),
      loadScoreStore(db).catch(() => ({ clinicRegulars: {}, clinicRegularRequests: {} })),
    ]);
    const allBookings = (bRes.data || []).filter((b) => b.status !== 'CANCELLED');

    const matchesWithRegular = matchedStudents.map((st) => ({
      ...st,
      regularClinic: scoreStore?.clinicRegulars?.[st.id] || null,
      pendingRegularRequest: scoreStore?.clinicRegularRequests?.[st.id] || null,
    }));

    // 일치한 학생(들)에게 해당하는 일정과 본인 예약 내역만 포함
    const schedulesPayload = activeSchedules.map((sched) => {
      const schedBookings = allBookings.filter((b) => b.schedule_id === sched.id);
      const intervals = generateIntervalsWithAvailability(
        sched.start_time,
        sched.end_time,
        schedBookings,
        sched.max_capacity,
        null
      );
      const bookingsByStudent = {};
      schedBookings.forEach((b) => {
        if (!matchedIdSet.has(String(b.student_id))) return;
        const meta = parseBookingMeta(b);
        if (!bookingsByStudent[b.student_id]) bookingsByStudent[b.student_id] = [];
        bookingsByStudent[b.student_id].push({
          id: b.id,
          start_time: b.start_time,
          end_time: b.end_time,
          status: b.status,
          purpose: meta.purpose,
          is_main: meta.is_main,
        });
      });

      return {
        id: sched.id,
        date: sched.date,
        title: sched.title,
        start_time: sched.start_time,
        end_time: sched.end_time,
        max_capacity: sched.max_capacity,
        notice: sched.notice || '',
        teacher_id: sched.teacher_id || null,
        target_type: sched.target_type || 'TEACHER_STUDENTS',
        target_class_id: sched.target_class_id || null,
        target_class_ids: sched.target_class_ids || [],
        target_student_ids: sched.target_student_ids || [],
        intervals,
        bookingsByStudent,
      };
    });

    return NextResponse.json({
      hasActiveSchedules: activeSchedules.length > 0,
      matches: matchesWithRegular,
      schedules: schedulesPayload,
      operatingHours: getEffectiveOperatingHours(scoreStore),
      dutySchedule: getEffectiveDutySchedule(scoreStore),
    });
  } catch (err) {
    console.error('GET /api/clinic/kiosk error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// POST /api/clinic/kiosk — 로비 태블릿에서 학생 선택 후 주간(주 2시간 이상 필수) 클리닉 신청
export async function POST(req) {
  const { error } = requireRole(req, ['KIOSK', 'TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;

  try {
    const body = await req.json();
    const { studentId, mode = 'ARRIVAL', scheduleId, startTime, purpose = 'TEST', weeklySelections = [] } = body;

    if (!studentId) {
      return NextResponse.json({ error: '학생을 선택해 주세요.' }, { status: 400 });
    }

    const db = getSupabaseAdmin(req);

    // 🎯 개편 모드: 요일 + 도착 시간(30분 단위) + 방문 목적 단일 추가 방문 신청
    if (mode === 'ARRIVAL' && scheduleId && startTime) {
      const [{ data: schedRow }, { data: studentRow }] = await Promise.all([
        db.from('clinic_schedules').select('*').eq('id', scheduleId).maybeSingle(),
        db.from('users').select('id, name, teacher_id').eq('id', studentId).maybeSingle(),
      ]);
      if (!schedRow || !schedRow.is_active) {
        return NextResponse.json({ error: '신청 가능한 클리닉 일정이 아닙니다.' }, { status: 404 });
      }
      if (!studentRow) {
        return NextResponse.json({ error: '학생 정보를 찾을 수 없습니다.' }, { status: 404 });
      }
      const sched = normalizeClinicSchedule(schedRow);
      const { todayStr, nowTimeStr } = getNowKSTDateAndTime();
      const startMins = timeToMinutes(startTime);
      const schedStartMins = timeToMinutes(sched.start_time);
      const schedEndMins = timeToMinutes(sched.end_time);
      if (startMins < schedStartMins || startMins >= schedEndMins) {
        return NextResponse.json(
          { error: `운영 시간(${sched.start_time}~${sched.end_time}) 내의 도착 시간을 선택해 주세요.` },
          { status: 400 }
        );
      }
      if (sched.date === todayStr && startMins < timeToMinutes(nowTimeStr)) {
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
        (b) => String(b.student_id) === String(studentId) && b.start_time === startTime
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
          studentId
        );
        if (cap.isFull) {
          return NextResponse.json(
            { error: `선택한 시간(${startTime})은 정원(${sched.max_capacity}명) 마감되었습니다.` },
            { status: 400 }
          );
        }
      }

      const purposeCode = normalizeClinicPurpose(purpose);
      const purposeInfo = getClinicPurposeInfo(purposeCode);
      const { data: inserted, error: insErr } = await db
        .from('clinic_bookings')
        .insert([
          {
            schedule_id: scheduleId,
            student_id: studentId,
            start_time: startTime,
            end_time: computedEndTime,
            status: 'BOOKED',
            subject: purposeInfo.label,
            memo: mergeBookingMeta(null, { purpose: purposeCode, is_main: false }),
          },
        ])
        .select('*')
        .single();
      if (insErr) {
        return NextResponse.json({ error: insErr.message }, { status: 500 });
      }
      return NextResponse.json({
        ok: true,
        studentName: studentRow.name,
        booking: inserted,
        bookings: [inserted],
      });
    }

    const nonEmpty = (weeklySelections || []).filter(
      (item) => item && item.scheduleId && Array.isArray(item.selectedBlocks) && item.selectedBlocks.length > 0
    );
    if (nonEmpty.length === 0) {
      return NextResponse.json({ error: '신청할 시간을 선택해 주세요.' }, { status: 400 });
    }

    const schedIds = nonEmpty.map((s) => s.scheduleId);
    const { data: schedRows, error: schedErr } = await db
      .from('clinic_schedules')
      .select('*')
      .in('id', schedIds);

    if (schedErr || !schedRows || schedRows.length === 0) {
      return NextResponse.json({ error: '선택한 클리닉 일정을 찾을 수 없습니다.' }, { status: 404 });
    }

    const normalizedScheds = schedRows.map((s) => normalizeClinicSchedule(s));
    const schedMap = new Map(normalizedScheds.map((s) => [s.id, s]));

    // 학생 소속 반 확인 (대상 자격 체크)
    const [{ data: studentRow }, { data: csRows }] = await Promise.all([
      db.from('users').select('id, name, teacher_id').eq('id', studentId).maybeSingle(),
      db.from('class_students').select('class_id').eq('student_id', studentId),
    ]);
    if (!studentRow) {
      return NextResponse.json({ error: '학생 정보를 찾을 수 없습니다.' }, { status: 404 });
    }

    const enrolledClassIds = (csRows || []).map((r) => String(r.class_id));
    let classTeacherIds = [];
    if (enrolledClassIds.length > 0) {
      const { data: cRows } = await db.from('classes').select('teacher_id').in('id', enrolledClassIds);
      classTeacherIds = (cRows || []).map((c) => c.teacher_id).filter(Boolean).map(String);
    }
    const studentMeta = {
      id: studentRow.id,
      class_ids: enrolledClassIds,
      teacher_ids: [...new Set([studentRow.teacher_id, ...classTeacherIds].filter(Boolean).map(String))],
    };

    const { weekStart, weekEnd } = getWeekRange(normalizedScheds[0].date);
    const { data: weekScheds } = await db
      .from('clinic_schedules')
      .select('id')
      .gte('date', weekStart)
      .lte('date', weekEnd);
    const weekSchedIds = (weekScheds || []).map((s) => s.id);

    let existingWeekBookings = [];
    if (weekSchedIds.length > 0) {
      const { data: wb } = await db
        .from('clinic_bookings')
        .select('*')
        .in('schedule_id', weekSchedIds);
      existingWeekBookings = wb || [];
    }

    const requestedIdSet = new Set(schedIds);
    const alreadyBookedOtherDaysMins = existingWeekBookings
      .filter(
        (b) =>
          b.student_id === studentId &&
          b.status !== 'CANCELLED' &&
          !requestedIdSet.has(b.schedule_id)
      )
      .reduce((acc, b) => acc + Math.max(0, timeToMinutes(b.end_time) - timeToMinutes(b.start_time)), 0);

    let newSelectedMins = 0;
    const preparedInserts = [];

    for (const item of nonEmpty) {
      const sched = schedMap.get(item.scheduleId);
      if (!sched) continue;
      if (!sched.is_active) {
        return NextResponse.json({ error: `${sched.date} 일정은 마감되었습니다.` }, { status: 400 });
      }
      if (!isScheduleEligibleForStudent(sched, studentMeta)) {
        return NextResponse.json({ error: `${sched.date} 일정은 신청 대상이 아닙니다.` }, { status: 403 });
      }

      const schedBookings = existingWeekBookings.filter((b) => b.schedule_id === sched.id);
      const alreadyBookedThisDay = schedBookings.some(
        (b) => b.student_id === studentId && b.status !== 'CANCELLED'
      );
      if (alreadyBookedThisDay) {
        return NextResponse.json(
          { error: `${sched.date}에 이미 신청된 기록이 있습니다. 시간 변경은 선생님께 문의해 주세요.` },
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
        const cap = checkMultipleRangesCapacity(ranges, schedBookings, sched.max_capacity, studentId);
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
          student_id: studentId,
          start_time: r.startTime,
          end_time: r.endTime,
          status: 'BOOKED',
          subject: null,
          memo: null,
        });
      });
    }

    const totalWeeklyMins = alreadyBookedOtherDaysMins + newSelectedMins;
    if (totalWeeklyMins < MIN_WEEKLY_CLINIC_MINUTES) {
      return NextResponse.json(
        {
          error: `클리닉은 주 2시간 이상 신청해야 합니다. (현재 주간 합계: ${formatDurationLabel(totalWeeklyMins)})`,
        },
        { status: 400 }
      );
    }

    const { data: insertedList, error: insertErr } = await db
      .from('clinic_bookings')
      .insert(preparedInserts)
      .select('*');

    if (insertErr) {
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      studentName: studentRow.name,
      bookings: insertedList || [],
      totalWeeklyMinutes: totalWeeklyMins,
    });
  } catch (err) {
    console.error('POST /api/clinic/kiosk error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// DELETE /api/clinic/kiosk — 로비 태블릿에서 본인이 신청한 추가 방문(비고정·미출석) 취소
export async function DELETE(req) {
  const { error } = requireRole(req, ['KIOSK', 'TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;

  try {
    const { searchParams } = new URL(req.url);
    const bookingId = String(searchParams.get('bookingId') || '').trim();
    const studentId = String(searchParams.get('studentId') || '').trim();

    if (!bookingId || !studentId) {
      return NextResponse.json({ error: '예약 및 학생 정보가 필요합니다.' }, { status: 400 });
    }

    const db = getSupabaseAdmin(req);
    const { data: booking } = await db
      .from('clinic_bookings')
      .select('id, student_id, status, memo, subject')
      .eq('id', bookingId)
      .maybeSingle();

    if (!booking) {
      return NextResponse.json({ error: '예약 내역을 찾을 수 없습니다.' }, { status: 404 });
    }
    if (String(booking.student_id) !== studentId) {
      return NextResponse.json({ error: '본인의 예약만 취소할 수 있습니다.' }, { status: 403 });
    }
    if (parseBookingMeta(booking).is_main) {
      return NextResponse.json(
        { error: '매주 고정 클리닉은 로비에서 취소할 수 없습니다. 담당 선생님께 문의해 주세요.' },
        { status: 400 }
      );
    }
    if (booking.status !== 'BOOKED') {
      return NextResponse.json(
        { error: '이미 출석·완료 처리된 예약은 취소할 수 없습니다.' },
        { status: 400 }
      );
    }

    const { error: delErr } = await db.from('clinic_bookings').delete().eq('id', bookingId);
    if (delErr) {
      return NextResponse.json({ error: delErr.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/clinic/kiosk error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
