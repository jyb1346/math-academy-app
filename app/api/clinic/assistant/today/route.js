import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { loadScoreStore, enrichStudentsWithProfiles } from '@/lib/scoreStore';
import { ensureUpcomingAutoClinicSchedules } from '@/lib/clinicAutoEnsure';
import { parseEvaluationRecord } from '@/lib/evalUtils';
import {
  getNowKSTDateAndTime,
  normalizeClinicSchedule,
  parseBookingMeta,
  formatDateWithDayKo,
  generateHourlyOccupancySummary,
} from '@/lib/clinicUtils';

// GET /api/clinic/assistant/today — 조교 전용: 오늘 요일(당일 KST) 클리닉 일정, 출결, 연락처(학생+학부모), 미완료 숙제 조회
export async function GET(req) {
  const { user, error } = requireRole(req, ['ASSISTANT', 'TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;

  try {
    const db = getSupabaseAdmin(req);
    const { todayStr, currentTimeStr } = getNowKSTDateAndTime();
    const preStore = await loadScoreStore(db).catch(() => ({}));
    await ensureUpcomingAutoClinicSchedules(db, preStore);

    // 1. 오늘 날짜(KST) 클리닉 일정만 조회 (일반 강사는 본인 개설 일정만, 조교/원장/관리자는 전체)
    let schedQuery = db
      .from('clinic_schedules')
      .select('*')
      .eq('date', todayStr)
      .order('start_time', { ascending: true });

    if (user.role === 'TEACHER') {
      schedQuery = schedQuery.eq('teacher_id', user.id);
    }

    const { data: rawSchedules, error: schedErr } = await schedQuery;

    if (schedErr) {
      return NextResponse.json({ error: schedErr.message }, { status: 500 });
    }

    const schedules = (rawSchedules || []).map((s) => normalizeClinicSchedule(s));
    const scheduleIds = schedules.map((s) => s.id);

    // 2. 오늘 일정 예약, 재원생/반/담당교사, 학생 프로필 병렬 조회
    const [bookingsRes, studentsRes, classesRes, csRes, teachersRes, scoreStore] = await Promise.all([
      scheduleIds.length > 0
        ? db
            .from('clinic_bookings')
            .select('*')
            .in('schedule_id', scheduleIds)
            .order('start_time', { ascending: true })
        : Promise.resolve({ data: [], error: null }),
      db
        .from('users')
        .select('id, name, parent_phone, teacher_id')
        .eq('role', 'STUDENT'),
      db.from('classes').select('id, name, teacher_id'),
      db.from('class_students').select('student_id, class_id'),
      db
        .from('users')
        .select('id, name, role')
        .in('role', ['TEACHER', 'HEAD_TEACHER', 'ADMIN']),
      loadScoreStore(db).catch(() => ({ studentProfiles: {} })),
    ]);

    if (bookingsRes.error) {
      return NextResponse.json({ error: bookingsRes.error.message }, { status: 500 });
    }

    const rawBookings = (bookingsRes.data || []).filter((b) => b.status !== 'CANCELLED');
    const enrichedStudents = enrichStudentsWithProfiles(
      studentsRes.data || [],
      scoreStore?.studentProfiles || {}
    );

    const teacherNameMap = new Map((teachersRes.data || []).map((t) => [t.id, t.name]));
    const classMap = new Map((classesRes.data || []).map((c) => [c.id, c]));

    const studentClassesMap = new Map();
    (csRes.data || []).forEach((cs) => {
      const cls = classMap.get(cs.class_id);
      if (!cls) return;
      if (!studentClassesMap.has(cs.student_id)) {
        studentClassesMap.set(cs.student_id, []);
      }
      studentClassesMap.get(cs.student_id).push(cls);
    });

    const studentMap = new Map();
    enrichedStudents.forEach((st) => {
      const myClasses = studentClassesMap.get(st.id) || [];
      const classNames = myClasses.map((c) => c.name);
      const teacherName =
        teacherNameMap.get(st.teacher_id) ||
        (myClasses[0] ? teacherNameMap.get(myClasses[0].teacher_id) : '') ||
        '';
      studentMap.set(st.id, {
        id: st.id,
        name: st.name,
        student_phone: st.student_phone || '',
        parent_phone: st.parent_phone || '',
        grade_label: st.grade_label || '',
        school_name: st.school_name || '',
        class_names: classNames,
        teacher_name: teacherName,
        is_withdrawn: st.is_withdrawn,
        is_deleted: st.is_deleted,
      });
    });

    // 3. 오늘 예약된 학생들의 최근 60일 미완료 숙제 조회 (읽기 전용)
    const bookedStudentIds = [...new Set(rawBookings.map((b) => b.student_id).filter(Boolean))];
    const incompleteHomeworkMap = new Map();

    if (bookedStudentIds.length > 0) {
      const cutoffDate = new Date(Date.now() + 9 * 60 * 60 * 1000 - 60 * 86400000)
        .toISOString()
        .slice(0, 10);
      const { data: evalRows } = await db
        .from('daily_evaluations')
        .select('id, student_id, eval_date, teacher_comment')
        .in('student_id', bookedStudentIds)
        .gte('eval_date', cutoffDate)
        .order('eval_date', { ascending: false });

      (evalRows || []).forEach((ev) => {
        const parsed = parseEvaluationRecord(ev);
        const books = Array.isArray(parsed?.homeworkBooks) ? parsed.homeworkBooks : [];
        books.forEach((bk) => {
          const st = bk?.status || '미체크';
          if (st === '완료') return;
          if (!incompleteHomeworkMap.has(ev.student_id)) {
            incompleteHomeworkMap.set(ev.student_id, []);
          }
          const list = incompleteHomeworkMap.get(ev.student_id);
          if (list.length < 12) {
            list.push({
              eval_date: ev.eval_date,
              name: bk.name || bk.book || '과제',
              range: bk.range || bk.pages || '',
              status: st,
            });
          }
        });
      });
    }

    const scheduleMap = new Map(schedules.map((s) => [s.id, s]));

    const bookings = rawBookings.map((b) => {
      const meta = parseBookingMeta(b);
      const st = studentMap.get(b.student_id) || {
        id: b.student_id,
        name: '학생',
        student_phone: '',
        parent_phone: '',
        grade_label: '',
        school_name: '',
        class_names: [],
        teacher_name: '',
      };
      const sched = scheduleMap.get(b.schedule_id);
      return {
        id: b.id,
        schedule_id: b.schedule_id,
        schedule_title: sched?.title || '클리닉',
        schedule_start_time: sched?.start_time || '',
        schedule_end_time: sched?.end_time || '',
        student_id: b.student_id,
        start_time: b.start_time,
        end_time: b.end_time,
        status: b.status || 'BOOKED',
        attended_at: meta.attended_at,
        departed_at: meta.departed_at,
        paused_at: meta.paused_at,
        total_pause_minutes: meta.total_pause_minutes,
        assistant_memo: meta.assistant_memo,
        assistant_memo_by: meta.assistant_memo_by,
        assistant_memo_at: meta.assistant_memo_at,
        purpose: meta.purpose,
        is_main: meta.is_main,
        test_score: meta.test_score,
        test_note: meta.test_note,
        wrong_variant_done: meta.wrong_variant_done,
        scored_by: meta.scored_by,
        scored_at: meta.scored_at,
        student: st,
        incomplete_homeworks: incompleteHomeworkMap.get(b.student_id) || [],
      };
    });

    // 시간순 -> 가나다순 정렬
    bookings.sort((a, b) => {
      const tDiff = (a.start_time || '').localeCompare(b.start_time || '');
      if (tDiff !== 0) return tDiff;
      return (a.student?.name || '').localeCompare(b.student?.name || '', 'ko');
    });

    // 오늘 전체 시간당 재실 인원 요약 계산
    const minStart = schedules.length > 0 ? schedules.map((s) => s.start_time).sort()[0] : '14:00';
    const maxEnd = schedules.length > 0 ? schedules.map((s) => s.end_time).sort().slice(-1)[0] : '22:00';
    const hourlyOccupancy =
      schedules.length > 0 ? generateHourlyOccupancySummary(minStart, maxEnd, bookings) : [];

    // 현장 대리 등록용 재원생 최소 명단 (민감정보 제외)
    const activeStudents = Array.from(studentMap.values())
      .filter((s) => !s.is_withdrawn && !s.is_deleted)
      .map((s) => ({
        id: s.id,
        name: s.name,
        grade_label: s.grade_label,
        class_names: s.class_names,
        teacher_name: s.teacher_name,
      }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));

    return NextResponse.json({
      today: todayStr,
      todayLabel: formatDateWithDayKo(todayStr),
      currentTime: currentTimeStr,
      assistantName: user.name || '조교',
      schedules: schedules.map((s) => ({
        id: s.id,
        date: s.date,
        title: s.title,
        start_time: s.start_time,
        end_time: s.end_time,
        max_capacity: s.max_capacity,
        teacher_name: teacherNameMap.get(s.teacher_id) || '',
      })),
      hourlyOccupancy,
      bookings,
      activeStudents,
    });
  } catch (err) {
    console.error('GET /api/clinic/assistant/today error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
