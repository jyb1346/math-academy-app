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
  WEEKDAY_LABELS_KO,
  parseBookingMeta,
  mergeBookingMeta,
  timeToMinutes,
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
  const { data: schedRows } = await db
    .from('clinic_schedules')
    .select('*')
    .eq('is_active', true)
    .gte('date', todayStr)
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
        purpose: 'TEST', // 메인 고정 클리닉은 무조건 테스트 고정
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

      const studentMeta = await getStudentMeta(db, targetStudentId);
      const reqItem = {
        studentId: targetStudentId,
        studentName: studentMeta.name,
        current: store.clinicRegulars?.[targetStudentId] || null,
        requested: {
          weekday: wd,
          startTime: String(startTime).trim(),
          purpose: 'TEST',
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
        const pInfo = getClinicPurposeInfo(purpose);
        sendPushToUsers(req, studentMeta.teacher_ids, {
          title: `🔄 [클리닉 고정시간 변경 요청] ${studentMeta.name} 학생`,
          message: `${dayLabel}요일 ${startTime} (${pInfo.label}) 변경 요청 · 사유: ${reqItem.reason}`,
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
        purpose: 'TEST',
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
      if (!pending || !pending.requested) {
        return NextResponse.json({ error: '대기 중인 변경 요청이 없습니다.' }, { status: 404 });
      }
      const nextRegular = {
        weekday: Number(pending.requested.weekday),
        startTime: pending.requested.startTime,
        purpose: 'TEST',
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
