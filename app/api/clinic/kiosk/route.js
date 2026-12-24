import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { loadScoreStore, enrichStudentsWithProfiles } from '@/lib/scoreStore';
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

// GET /api/clinic/kiosk — 로비 태블릿 키오스크 전용: 재원생 최소 명단 + 열려있는 클리닉 일정 조회
export async function GET(req) {
  const { error } = requireRole(req, ['KIOSK', 'TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;

  try {
    const db = getSupabaseAdmin(req);
    const { todayStr } = getNowKSTDateAndTime();

    const [schedRes, studentsRes, classesRes, csRes, scoreStore] = await Promise.all([
      db
        .from('clinic_schedules')
        .select('*')
        .eq('is_active', true)
        .gte('date', todayStr)
        .order('date', { ascending: true })
        .order('start_time', { ascending: true }),
      db.from('users').select('id, name, teacher_id').eq('role', 'STUDENT'),
      db.from('classes').select('id, name, teacher_id'),
      db.from('class_students').select('student_id, class_id'),
      loadScoreStore(db).catch(() => ({ studentProfiles: {} })),
    ]);

    if (schedRes.error) {
      return NextResponse.json({ error: schedRes.error.message }, { status: 500 });
    }

    const activeSchedules = (schedRes.data || [])
      .map((s) => normalizeClinicSchedule(s))
      .filter((s) => isClinicScheduleActiveAndUpcoming(s));

    const scheduleIds = activeSchedules.map((s) => s.id);
    let allBookings = [];
    if (scheduleIds.length > 0) {
      const { data: bRows } = await db
        .from('clinic_bookings')
        .select('id, schedule_id, student_id, start_time, end_time, status')
        .in('schedule_id', scheduleIds);
      allBookings = (bRows || []).filter((b) => b.status !== 'CANCELLED');
    }

    const classMap = new Map((classesRes.data || []).map((c) => [String(c.id), c]));
    const studentClassesMap = new Map();
    (csRes.data || []).forEach((cs) => {
      const cls = classMap.get(String(cs.class_id));
      if (!cls) return;
      const sid = String(cs.student_id);
      if (!studentClassesMap.has(sid)) studentClassesMap.set(sid, []);
      studentClassesMap.get(sid).push(cls);
    });

    const enrichedStudents = enrichStudentsWithProfiles(
      studentsRes.data || [],
      scoreStore?.studentProfiles || {}
    )
      .filter((s) => !s.is_withdrawn && !s.is_deleted)
      .map((s) => {
        const myClasses = studentClassesMap.get(String(s.id)) || [];
        const teacherIds = [
          ...new Set([s.teacher_id, ...myClasses.map((c) => c.teacher_id)].filter(Boolean).map(String)),
        ];
        return {
          id: s.id,
          name: s.name,
          grade_label: s.grade_label || '',
          school_level: s.school_level || 'HIGH',
          class_ids: myClasses.map((c) => String(c.id)),
          class_names: myClasses.map((c) => c.name),
          teacher_ids: teacherIds,
        };
      })
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));

    // 각 일정의 기본 intervals(전체 예약 기준 잔여석)와 학생별 예약 맵 구성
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
        if (!bookingsByStudent[b.student_id]) bookingsByStudent[b.student_id] = [];
        bookingsByStudent[b.student_id].push({
          id: b.id,
          start_time: b.start_time,
          end_time: b.end_time,
          status: b.status,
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
      students: enrichedStudents,
      schedules: schedulesPayload,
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
    const { studentId, weeklySelections = [] } = body;

    if (!studentId) {
      return NextResponse.json({ error: '학생을 선택해 주세요.' }, { status: 400 });
    }

    const nonEmpty = (weeklySelections || []).filter(
      (item) => item && item.scheduleId && Array.isArray(item.selectedBlocks) && item.selectedBlocks.length > 0
    );
    if (nonEmpty.length === 0) {
      return NextResponse.json({ error: '신청할 시간 블록을 선택해 주세요.' }, { status: 400 });
    }

    const db = getSupabaseAdmin(req);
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
