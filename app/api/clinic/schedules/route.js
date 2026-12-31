import { NextResponse } from 'next/server';
import { requireSession, requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { sendPushToUsers } from '@/lib/pushService';
import { loadScoreStore } from '@/lib/scoreStore';
import {
  ensureUpcomingAutoClinicSchedules,
  getEffectiveOperatingHours,
  getEffectiveDutySchedule,
} from '@/lib/clinicAutoEnsure';
import {
  generateIntervalsWithAvailability,
  generateTeacherTimetableGrid,
  generateHourlyOccupancySummary,
  normalizeClinicSchedule,
  serializeTargetMeta,
  getNowKSTDateAndTime,
  isClinicScheduleActiveAndUpcoming,
  parseBookingMeta,
  mergeBookingMeta,
  formatDateWithDayKo,
  getWeekdayIndexFromDate,
  normalizeClinicPurpose,
  getClinicPurposeInfo,
  computeArrivalEndTime,
} from '@/lib/clinicUtils';

// GET /api/clinic/schedules — 클리닉 일정 및 예약 현황 조회
export async function GET(req) {
  const { user, error } = requireSession(req);
  if (error) return error;

  const db = getSupabaseAdmin(req);
  const isStudent = user.role === 'STUDENT';
  const isAssistant = user.role === 'ASSISTANT';

  try {
    const { todayStr, currentTimeStr } = getNowKSTDateAndTime();
    const sharedScoreStore = await loadScoreStore(db).catch(() => ({
      studentProfiles: {},
      clinicRegulars: {},
      clinicRegularRequests: {},
      clinicOperatingHours: null,
    }));

    // 🗓️ 상시 자동 운영: 향후 14일 기본 운영 요일 일정 자동 보장 (휴무 닫기한 날은 건드리지 않음)
    await ensureUpcomingAutoClinicSchedules(db, sharedScoreStore);

    // 1. 활성 클리닉 일정 조회 (최근 및 향후 일정 중심)
    let query = db
      .from('clinic_schedules')
      .select('*')
      .order('date', { ascending: false })
      .order('start_time', { ascending: true });

    // 학생인 경우 활성화된 오늘 이후 일정만 조회
    if (isStudent) {
      query = query.eq('is_active', true).gte('date', todayStr);
    } else if (isAssistant) {
      // 조교는 오늘 요일(당일) 클리닉 일정만 조회 가능
      query = query.eq('date', todayStr);
    }

    const { data: schedules, error: schedErr } = await query;
    if (schedErr) {
      // 테이블이 아직 없는 경우를 위해 친절한 에러 처리
      if (schedErr.code === 'PGRST205' || schedErr.message?.includes('schema cache')) {
        return NextResponse.json({
          schedules: [],
          bookings: [],
          myBookings: [],
          tableNotCreated: true,
        });
      }
      return NextResponse.json({ error: schedErr.message }, { status: 500 });
    }

    // ⏰ 이미 날짜(또는 당일 종료 시각)가 지난 활성 일정은 자동으로 마감(is_active: false) 처리
    const expiredActiveIds = [];
    let rawSchedules = (schedules || []).map((raw) => {
      const norm = normalizeClinicSchedule(raw);
      const isExpired =
        norm.is_active &&
        (norm.date < todayStr ||
          (norm.date === todayStr && norm.end_time && norm.end_time <= currentTimeStr));
      if (isExpired) {
        expiredActiveIds.push(norm.id);
        return { ...norm, is_active: false };
      }
      return norm;
    });

    if (expiredActiveIds.length > 0) {
      db.from('clinic_schedules')
        .update({ is_active: false })
        .in('id', expiredActiveIds)
        .then(() => {})
        .catch((err) => console.warn('Auto-deactivate expired clinic schedules warning:', err));
    }

    // 🎯 학생인 경우: 아직 지나지 않은 활성 일정 중 대상(내 담당 교사 / 소속 반 / 지정 학생 / 전체)에 맞는 일정만 필터링
    if (isStudent) {
      // 세션 쿠키에는 teacher_id가 없으므로 DB에서 직접 조회 + 소속 반 동시 조회
      const [{ data: studentRow }, { data: myClasses }] = await Promise.all([
        db.from('users').select('teacher_id').eq('id', user.id).maybeSingle(),
        db.from('class_students').select('class_id').eq('student_id', user.id),
      ]);

      const directTeacherId = studentRow?.teacher_id ? String(studentRow.teacher_id) : null;
      const myClassIds = (myClasses || []).map((c) => String(c.class_id));

      // 소속 반의 담당 교사 목록 조회
      let classTeacherIds = [];
      if (myClassIds.length > 0) {
        const { data: cRows } = await db
          .from('classes')
          .select('teacher_id')
          .in('id', myClassIds);
        classTeacherIds = (cRows || []).map((c) => c.teacher_id).filter(Boolean).map(String);
      }

      const allMyTeacherIds = new Set([directTeacherId, ...classTeacherIds].filter(Boolean));

      rawSchedules = rawSchedules.filter((sched) => {
        if (!isClinicScheduleActiveAndUpcoming(sched)) return false;

        const targetType = sched.target_type || (sched.target_class_id ? 'CLASS' : 'TEACHER_STUDENTS');

        if (targetType === 'ALL') {
          return true;
        }
        if (targetType === 'CLASS') {
          let classIds = [];
          if (Array.isArray(sched.target_class_ids)) {
            classIds = sched.target_class_ids.map(String);
          } else if (typeof sched.target_class_ids === 'string') {
            try {
              classIds = JSON.parse(sched.target_class_ids).map(String);
            } catch {
              classIds = [String(sched.target_class_ids)];
            }
          }
          if (sched.target_class_id && !classIds.includes(String(sched.target_class_id))) {
            classIds.push(String(sched.target_class_id));
          }
          return myClassIds.some((cid) => classIds.includes(cid));
        }
        if (targetType === 'STUDENTS') {
          let targetIds = [];
          if (Array.isArray(sched.target_student_ids)) {
            targetIds = sched.target_student_ids.map(String);
          } else if (typeof sched.target_student_ids === 'string') {
            try {
              targetIds = JSON.parse(sched.target_student_ids).map(String);
            } catch {
              targetIds = [String(sched.target_student_ids)];
            }
          }
          return targetIds.includes(String(user.id));
        }
        if (targetType === 'TEACHER_STUDENTS') {
          // 내 담당 교사(직접 배정 또는 소속 반 담당 교사)가 개설했거나, 교사 미지정(학원 전체) 일정인 경우
          return !sched.teacher_id || allMyTeacherIds.has(String(sched.teacher_id));
        }

        return true;
      });
    }

    const scheduleList = rawSchedules;
    const scheduleIds = scheduleList.map((s) => s.id);

    if (scheduleIds.length === 0) {
      return NextResponse.json(
        {
          schedules: [],
          bookings: [],
          myBookings: [],
          regularClinic: isStudent ? sharedScoreStore.clinicRegulars?.[user.id] || null : null,
          pendingRegularRequest: isStudent
            ? sharedScoreStore.clinicRegularRequests?.[user.id] || null
            : null,
          clinicRegulars: isStudent ? undefined : sharedScoreStore.clinicRegulars || {},
          pendingRegularRequests: isStudent
            ? undefined
            : Object.values(sharedScoreStore.clinicRegularRequests || {}).filter(
                (r) => r && r.status === 'PENDING'
              ),
          operatingHours: getEffectiveOperatingHours(sharedScoreStore),
          dutySchedule: getEffectiveDutySchedule(sharedScoreStore),
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    // 2. 예약 데이터 조회
    const { data: rawBookings, error: bookErr } = await db
      .from('clinic_bookings')
      .select('*')
      .in('schedule_id', scheduleIds)
      .order('start_time', { ascending: true });

    if (bookErr) {
      return NextResponse.json({ error: bookErr.message }, { status: 500 });
    }

    const initialBookings = rawBookings || [];
    const studentIds = [...new Set(initialBookings.map((b) => b.student_id).filter(Boolean))];

    let userMap = {};
    if (studentIds.length > 0) {
      const { data: userData } = await db
        .from('users')
        .select('id, name, email, parent_phone, teacher_id')
        .in('id', studentIds);
      const profMap = sharedScoreStore?.studentProfiles || {};
      (userData || []).forEach((u) => {
        const prof = profMap[u.id] || {};
        userMap[u.id] = {
          ...u,
          student_phone: prof.student_phone || '',
          school_name: prof.school_name || '',
          grade_code: prof.grade_code || '',
        };
      });
    }

    const bookingList = initialBookings.map((b) => {
      const meta = parseBookingMeta(b);
      return {
        ...b,
        attended_at: meta.attended_at,
        departed_at: meta.departed_at,
        paused_at: meta.paused_at,
        total_pause_minutes: meta.total_pause_minutes,
        assistant_memo: meta.assistant_memo,
        assistant_memo_by: meta.assistant_memo_by,
        assistant_memo_at: meta.assistant_memo_at,
        purpose: meta.purpose,
        is_main: meta.is_main,
        one_time_moved: meta.one_time_moved,
        moved_from_date: meta.moved_from_date,
        test_score: meta.test_score,
        test_note: meta.test_note,
        wrong_variant_done: meta.wrong_variant_done,
        scored_by: meta.scored_by,
        scored_at: meta.scored_at,
        users: userMap[b.student_id] || { id: b.student_id, name: '학생' },
      };
    });

    // 🎯 동일 시간대 예약 학생 가나다 순 정렬
    bookingList.sort((a, b) => {
      const timeDiff = (a.start_time || '').localeCompare(b.start_time || '');
      if (timeDiff !== 0) return timeDiff;
      return (a.users?.name || '').localeCompare(b.users?.name || '', 'ko');
    });

    // 2-B. 시간 변경 승인 요청 데이터 조회 (안전 처리)
    let rescheduleRequests = [];
    try {
      let rQuery = db
        .from('clinic_reschedule_requests')
        .select('*')
        .in('schedule_id', scheduleIds)
        .eq('status', 'PENDING');

      if (isStudent) {
        rQuery = rQuery.eq('student_id', user.id);
      }
      const { data: rData } = await rQuery;
      rescheduleRequests = rData || [];
    } catch {
      rescheduleRequests = [];
    }

    // 3. 학생 뷰 가공
    if (isStudent) {
      const enrichedSchedules = scheduleList.map((sched) => {
        const schedBookings = bookingList.filter((b) => b.schedule_id === sched.id);
        const myBookings = schedBookings.filter(
          (b) => b.student_id === user.id && b.status !== 'CANCELLED'
        );
        const myBooking = myBookings[0] || null;
        const pendingReschedule = rescheduleRequests.find((r) => r.schedule_id === sched.id) || null;

        const intervals = generateIntervalsWithAvailability(
          sched.start_time,
          sched.end_time,
          schedBookings,
          sched.max_capacity,
          user.id
        );

        return {
          ...sched,
          myBooking,
          myBookings,
          pendingReschedule,
          intervals,
          totalBookingsCount: schedBookings.filter((b) => b.status !== 'CANCELLED').length,
        };
      });

      return NextResponse.json(
        {
          schedules: enrichedSchedules,
          myBookings: bookingList.filter((b) => b.student_id === user.id),
          regularClinic: sharedScoreStore.clinicRegulars?.[user.id] || null,
          pendingRegularRequest: sharedScoreStore.clinicRegularRequests?.[user.id] || null,
          operatingHours: getEffectiveOperatingHours(sharedScoreStore),
          dutySchedule: getEffectiveDutySchedule(sharedScoreStore),
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    // 4. 교사 / 관리자 뷰 가공
    const teacherIdsInSchedules = [
      ...new Set(scheduleList.map((s) => s.teacher_id).filter(Boolean).map(String)),
    ];
    const teacherNameMap = {};
    if (teacherIdsInSchedules.length > 0) {
      const { data: tRows } = await db
        .from('users')
        .select('id, name')
        .in('id', teacherIdsInSchedules);
      (tRows || []).forEach((t) => {
        teacherNameMap[String(t.id)] = t.name;
      });
    }

    const isDirectorOrAdmin = user.role === 'HEAD_TEACHER' || user.role === 'ADMIN';
    const visibleSchedulesForStaff = isDirectorOrAdmin
      ? scheduleList
      : scheduleList.filter(
          (s) =>
            !s.teacher_id ||
            String(s.teacher_id) === String(user.id) ||
            s.target_type === 'ALL'
        );

    const enrichedSchedules = visibleSchedulesForStaff.map((sched) => {
      const schedBookings = bookingList.filter((b) => b.schedule_id === sched.id);
      const schedReschedules = rescheduleRequests.filter((r) => r.schedule_id === sched.id);

      const timetableGrid = generateTeacherTimetableGrid(
        sched.start_time,
        sched.end_time,
        schedBookings
      );
      const hourlyOccupancy = generateHourlyOccupancySummary(
        sched.start_time,
        sched.end_time,
        schedBookings
      );

      const activeBookings = schedBookings.filter((b) => b.status !== 'CANCELLED');
      const uniqueStudentIds = new Set(activeBookings.map((b) => b.student_id));

      return {
        ...sched,
        teacher_name: sched.teacher_id ? teacherNameMap[String(sched.teacher_id)] || '' : '',
        bookings: schedBookings,
        rescheduleRequests: schedReschedules,
        timetableGrid,
        hourlyOccupancy,
        stats: {
          total: uniqueStudentIds.size,
          uniqueStudents: uniqueStudentIds.size,
          totalBookings: schedBookings.length,
          booked: schedBookings.filter((b) => b.status === 'BOOKED').length,
          attended: schedBookings.filter((b) => b.status === 'ATTENDED').length,
          absent: schedBookings.filter((b) => b.status === 'ABSENT').length,
          cancelled: schedBookings.filter((b) => b.status === 'CANCELLED').length,
        },
      };
    });

    let pendingRegularRequests = Object.values(sharedScoreStore.clinicRegularRequests || {}).filter(
      (r) => r && r.status === 'PENDING'
    );

    // 🔄 고정 시간 변경 요청: 일반 강사는 본인 담당 학생 요청만 표시
    if (pendingRegularRequests.length > 0 && user.role === 'TEACHER') {
      const [{ data: directSt }, { data: myCls }] = await Promise.all([
        db.from('users').select('id').eq('role', 'STUDENT').eq('teacher_id', user.id),
        db.from('classes').select('id').eq('teacher_id', user.id),
      ]);
      const allowedSet = new Set((directSt || []).map((s) => String(s.id)));
      const myClsIds = (myCls || []).map((c) => c.id);
      if (myClsIds.length > 0) {
        const { data: csRows } = await db
          .from('class_students')
          .select('student_id')
          .in('class_id', myClsIds);
        (csRows || []).forEach((r) => allowedSet.add(String(r.student_id)));
      }
      pendingRegularRequests = pendingRegularRequests.filter((r) =>
        allowedSet.has(String(r.studentId))
      );
    }

    return NextResponse.json({
      schedules: enrichedSchedules,
      bookings: bookingList,
      rescheduleRequests,
      clinicRegulars: sharedScoreStore.clinicRegulars || {},
      pendingRegularRequests,
      operatingHours: getEffectiveOperatingHours(sharedScoreStore),
      dutySchedule: getEffectiveDutySchedule(sharedScoreStore),
    });
  } catch (err) {
    console.error('clinic schedules GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// POST /api/clinic/schedules — 신규 클리닉 일정 개설 (교사/원장 전용, 하루 지정 & 주간 일괄 개설 모두 지원)
export async function POST(req) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;

  try {
    const body = await req.json();
    const {
      mode = 'SINGLE', // 'SINGLE' | 'WEEKLY'
      days = [], // WEEKLY 모드: [{ date, startTime, endTime }, ...]
      date,
      title = '클리닉 시간',
      startTime = '10:00',
      endTime = '18:00',
      slotIntervalMinutes = 30,
      durationMinutes = 120,
      maxCapacity = null, // null: 무제한
      targetType = 'TEACHER_STUDENTS', // 'TEACHER_STUDENTS' | 'CLASS' | 'STUDENTS' | 'ALL'
      targetClassId = null,
      targetClassIds = [],
      targetStudentIds = [],
      notice = '',
      sendPush = false,
    } = body;

    const targetDays =
      mode === 'WEEKLY' && Array.isArray(days) && days.length > 0
        ? days
            .filter((d) => d && d.date)
            .map((d) => ({
              date: d.date,
              startTime: d.startTime || startTime,
              endTime: d.endTime || endTime,
              title: d.title || title,
            }))
        : date
        ? [{ date, startTime, endTime, title }]
        : [];

    if (targetDays.length === 0) {
      return NextResponse.json({ error: '개설할 날짜를 1개 이상 선택해 주세요.' }, { status: 400 });
    }

    const db = getSupabaseAdmin(req);

    const classIdsArray = Array.isArray(targetClassIds) && targetClassIds.length > 0
      ? targetClassIds
      : targetClassId
      ? [targetClassId]
      : [];

    const insertedSchedules = [];

    for (const dayItem of targetDays) {
      const scheduleData = {
        teacher_id: user.id,
        date: dayItem.date,
        title: (dayItem.title || title || '클리닉 시간').trim(),
        start_time: dayItem.startTime,
        end_time: dayItem.endTime,
        slot_interval_minutes: Number(slotIntervalMinutes) || 30,
        duration_minutes: Number(durationMinutes) || 120,
        max_capacity: maxCapacity && Number(maxCapacity) > 0 ? Number(maxCapacity) : null,
        target_type: targetType || 'TEACHER_STUDENTS',
        target_class_id: targetType === 'CLASS' ? classIdsArray[0] || null : null,
        target_class_ids: targetType === 'CLASS' ? classIdsArray : [],
        target_student_ids: targetType === 'STUDENTS' ? targetStudentIds || [] : [],
        notice: notice ? notice.trim() : null,
        is_active: true,
      };

      let { data: inserted, error: insertErr } = await db
        .from('clinic_schedules')
        .insert([scheduleData])
        .select('*')
        .single();

      if (
        insertErr &&
        (insertErr.message?.includes('target_type') ||
          insertErr.message?.includes('target_class_ids') ||
          insertErr.message?.includes('target_student_ids') ||
          insertErr.code === '42703')
      ) {
        const fallbackData = { ...scheduleData };
        delete fallbackData.target_type;
        delete fallbackData.target_class_ids;
        delete fallbackData.target_student_ids;

        const metaTag = serializeTargetMeta(targetType, classIdsArray, targetStudentIds);
        fallbackData.notice = notice ? `${notice.trim()}\n${metaTag}` : metaTag;

        const fallbackRes = await db
          .from('clinic_schedules')
          .insert([fallbackData])
          .select('*')
          .single();
        inserted = fallbackRes.data;
        insertErr = fallbackRes.error;
      }

      if (insertErr) {
        return NextResponse.json({ error: insertErr.message }, { status: 500 });
      }

      insertedSchedules.push(normalizeClinicSchedule(inserted));
    }

    // ⭐ 고정 클리닉(clinicRegulars)이 등록된 대상 학생들은 새 일정에 자동으로 고정 예약 생성
    try {
      const store = await loadScoreStore(db).catch(() => ({ clinicRegulars: {} }));
      const regulars = store?.clinicRegulars || {};
      const regularStudentIds = Object.keys(regulars);
      if (regularStudentIds.length > 0 && insertedSchedules.length > 0) {
        const [{ data: stRows }, { data: csRows }, { data: clsRows }] = await Promise.all([
          db.from('users').select('id, teacher_id').in('id', regularStudentIds).eq('role', 'STUDENT'),
          db.from('class_students').select('student_id, class_id').in('student_id', regularStudentIds),
          db.from('classes').select('id, teacher_id'),
        ]);
        const clsTeacherMap = new Map((clsRows || []).map((c) => [String(c.id), c.teacher_id ? String(c.teacher_id) : null]));
        const stClassesMap = new Map();
        (csRows || []).forEach((r) => {
          const sid = String(r.student_id);
          if (!stClassesMap.has(sid)) stClassesMap.set(sid, []);
          stClassesMap.get(sid).push(String(r.class_id));
        });

        const autoInserts = [];
        for (const sched of insertedSchedules) {
          const schedWeekday = getWeekdayIndexFromDate(sched.date);
          const tType = sched.target_type || (sched.target_class_id ? 'CLASS' : 'TEACHER_STUDENTS');
          const tClassSet = new Set(
            [...(sched.target_class_ids || []), sched.target_class_id].filter(Boolean).map(String)
          );
          const tStudentSet = new Set((sched.target_student_ids || []).map(String));

          for (const st of stRows || []) {
            const reg = regulars[st.id];
            if (!reg || Number(reg.weekday) !== schedWeekday || !reg.startTime) continue;

            const myCids = stClassesMap.get(String(st.id)) || [];
            const myTids = new Set(
              [st.teacher_id ? String(st.teacher_id) : null, ...myCids.map((cid) => clsTeacherMap.get(cid))].filter(Boolean)
            );
            let eligible = true;
            if (tType === 'CLASS') eligible = myCids.some((cid) => tClassSet.has(cid));
            else if (tType === 'STUDENTS') eligible = tStudentSet.has(String(st.id));
            else if (tType === 'TEACHER_STUDENTS') eligible = !sched.teacher_id || myTids.has(String(sched.teacher_id));
            if (!eligible) continue;

            const purposeCode = normalizeClinicPurpose(reg.purpose);
            const purposeInfo = getClinicPurposeInfo(purposeCode);
            autoInserts.push({
              schedule_id: sched.id,
              student_id: st.id,
              start_time: reg.startTime,
              end_time: computeArrivalEndTime(reg.startTime, sched.end_time),
              status: 'BOOKED',
              subject: purposeInfo.label,
              memo: mergeBookingMeta(null, { purpose: purposeCode, is_main: true }),
            });
          }
        }
        if (autoInserts.length > 0) {
          await db.from('clinic_bookings').insert(autoInserts);
        }
      }
    } catch (autoErr) {
      console.warn('Auto-populate regular clinic bookings warning:', autoErr);
    }

    // 푸시 알림 전송 옵션이 켜진 경우
    if (sendPush) {
      try {
        let targetIdsToSend = [];

        if (targetType === 'CLASS' && classIdsArray.length > 0) {
          const { data: cs } = await db
            .from('class_students')
            .select('student_id')
            .in('class_id', classIdsArray);
          targetIdsToSend = (cs || []).map((c) => c.student_id);
        } else if (targetType === 'STUDENTS' && Array.isArray(targetStudentIds) && targetStudentIds.length > 0) {
          targetIdsToSend = targetStudentIds;
        } else if (targetType === 'TEACHER_STUDENTS') {
          const { data: directStudents } = await db
            .from('users')
            .select('id')
            .eq('role', 'STUDENT')
            .eq('teacher_id', user.id);
          const directIds = (directStudents || []).map((s) => s.id);

          const { data: myClasses } = await db
            .from('classes')
            .select('id')
            .eq('teacher_id', user.id);
          const classIds = (myClasses || []).map((c) => c.id);

          let classStudentIds = [];
          if (classIds.length > 0) {
            const { data: csRows } = await db
              .from('class_students')
              .select('student_id')
              .in('class_id', classIds);
            classStudentIds = (csRows || []).map((c) => c.student_id);
          }

          targetIdsToSend = [...new Set([...directIds, ...classStudentIds])];
        } else {
          const { data: allSt } = await db
            .from('users')
            .select('id')
            .eq('role', 'STUDENT');
          targetIdsToSend = (allSt || []).map((s) => s.id);
        }

        if (targetIdsToSend.length > 0) {
          const isWeeklyPush = insertedSchedules.length > 1;
          const sortedDates = insertedSchedules.map((s) => s.date).sort();
          const rangeLabel = isWeeklyPush
            ? `${formatDateWithDayKo(sortedDates[0])} ~ ${formatDateWithDayKo(sortedDates[sortedDates.length - 1])}`
            : `${formatDateWithDayKo(sortedDates[0])}`;

          sendPushToUsers(req, targetIdsToSend, {
            title: isWeeklyPush
              ? `[품수학] ⏰ 주간 클리닉 신청 오픈! (${rangeLabel})`
              : `[품수학] ⏰ ${sortedDates[0]} 클리닉 시간 선택 오픈!`,
            message: isWeeklyPush
              ? `${rangeLabel} 클리닉이 열렸습니다. 주 2시간 이상 원하는 요일·시간을 선택해 주세요!`
              : `${sortedDates[0]} (${targetDays[0].startTime}~${targetDays[0].endTime}) 클리닉 일정이 열렸습니다. 원하는 시간을 선택하세요!`,
            url: '/student/dashboard',
          }).catch((e) => console.warn('clinic open push warn:', e));
        }
      } catch (pushErr) {
        console.warn('clinic push dispatch failed:', pushErr);
      }
    }

    return NextResponse.json({
      schedule: insertedSchedules[0],
      schedules: insertedSchedules,
      createdCount: insertedSchedules.length,
    });
  } catch (err) {
    console.error('clinic schedules POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
