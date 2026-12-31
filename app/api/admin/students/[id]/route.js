import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import {
  loadScoreStore,
  saveScoreStore,
  normalizeSchoolLevelAndGrade,
  getTodayKSTDate,
  getFutureKSTDate,
} from '@/lib/scoreStore';

// PATCH /api/admin/students/[id] — 원생 상세 정보 수정, 담당 강사 원클릭 변경, 퇴원 처리 및 재원생 복구 (원장 전용)
export async function PATCH(req, { params }) {
  const { error } = requireRole(req, ['HEAD_TEACHER']);
  if (error) return error;

  const { id } = await params;
  const body = await req.json();
  const db = getSupabaseAdmin(req);

  // 퇴원 처리: 데이터(피드백/과제/성적/Q&A)는 100% 보존하고 반 배정 및 푸시 구독만 해제
  if (body.action === 'withdraw') {
    const withdrawnDate =
      typeof body.withdrawnDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.withdrawnDate.trim())
        ? body.withdrawnDate.trim()
        : getTodayKSTDate();
    const withdrawnReason = typeof body.reason === 'string' ? body.reason.trim() : '';

    const store = await loadScoreStore(db);
    const prev = store.studentProfiles[id] || {};
    store.studentProfiles[id] = {
      ...prev,
      is_withdrawn: true,
      withdrawn_date: withdrawnDate,
      withdrawn_at: new Date().toISOString(),
      withdrawn_reason: withdrawnReason,
      updated_at: new Date().toISOString(),
    };
    await saveScoreStore(db, store);

    await db.from('class_students').delete().eq('student_id', id);
    await db.from('push_subscriptions').delete().eq('user_id', id);

    return NextResponse.json({
      ok: true,
      is_withdrawn: true,
      withdrawn_date: withdrawnDate,
    });
  }

  // 재원생 복구: 기존 계정 및 과거 데이터 그대로 활성 학생으로 복귀
  if (body.action === 'restore') {
    const store = await loadScoreStore(db);
    const prev = store.studentProfiles[id] || {};
    store.studentProfiles[id] = {
      ...prev,
      is_withdrawn: false,
      is_deleted: false,
      withdrawn_date: '',
      withdrawn_at: null,
      withdrawn_reason: '',
      deleted_date: '',
      delete_scheduled_date: '',
      restored_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    await saveScoreStore(db, store);

    return NextResponse.json({ ok: true, is_withdrawn: false });
  }

  // 🗑️ 휴지통 이동 (30일 보관 후 자동 영구 삭제)
  if (body.action === 'trash') {
    const deletedDate = getTodayKSTDate();
    const deleteScheduledDate = getFutureKSTDate(30);
    const store = await loadScoreStore(db);
    const prev = store.studentProfiles[id] || {};
    store.studentProfiles[id] = {
      ...prev,
      is_deleted: true,
      deleted_date: deletedDate,
      delete_scheduled_date: deleteScheduledDate,
      updated_at: new Date().toISOString(),
    };
    await saveScoreStore(db, store);

    await db.from('class_students').delete().eq('student_id', id);
    await db.from('push_subscriptions').delete().eq('user_id', id);

    return NextResponse.json({
      ok: true,
      is_deleted: true,
      deleted_date: deletedDate,
      delete_scheduled_date: deleteScheduledDate,
    });
  }

  // ♻️ 휴지통에서 복원 (원래의 퇴원생 보관함 또는 재원생 상태로 복구)
  if (body.action === 'restore_from_trash') {
    const store = await loadScoreStore(db);
    const prev = store.studentProfiles[id] || {};
    store.studentProfiles[id] = {
      ...prev,
      is_deleted: false,
      deleted_date: '',
      delete_scheduled_date: '',
      updated_at: new Date().toISOString(),
    };
    await saveScoreStore(db, store);

    return NextResponse.json({ ok: true, is_deleted: false });
  }

  // 담당 강사만 변경하는 경우
  if (body.teacherId !== undefined && body.name === undefined) {
    const { error: updateErr } = await db.from('users').update({ teacher_id: body.teacherId }).eq('id', id);
    if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  const { name, email, parentPhone, studentPhone, teacherId, schoolName, gradeCode, schoolLevel, schoolGrade, enrolledDate } = body;
  const { error: updateErr } = await db
    .from('users')
    .update({
      name,
      email,
      parent_phone: parentPhone ? parentPhone.replace(/[^0-9]/g, '') : '',
      teacher_id: teacherId,
    })
    .eq('id', id);

  if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 });

  if (
    studentPhone !== undefined ||
    schoolName !== undefined ||
    gradeCode !== undefined ||
    schoolLevel !== undefined ||
    schoolGrade !== undefined ||
    enrolledDate !== undefined
  ) {
    try {
      const store = await loadScoreStore(db);
      const prev = store.studentProfiles[id] || {};
      const cleanSchool =
        schoolName !== undefined ? String(schoolName).trim() : prev.school_name || '';
      const cleanStudentPhone =
        studentPhone !== undefined
          ? String(studentPhone || '').replace(/[^0-9]/g, '')
          : prev.student_phone || '';
      const cleanEnrolledDate =
        enrolledDate !== undefined
          ? /^\d{4}-\d{2}-\d{2}$/.test(String(enrolledDate || '').trim())
            ? String(enrolledDate).trim()
            : ''
          : prev.enrolled_date || '';
      const norm = normalizeSchoolLevelAndGrade({
        school_name: cleanSchool,
        grade_code: gradeCode ?? prev.grade_code,
        school_level: schoolLevel ?? prev.school_level,
        school_grade: schoolGrade ?? prev.school_grade,
        grade_system: prev.grade_system,
      });
      store.studentProfiles[id] = {
        ...prev,
        enrolled_date: cleanEnrolledDate,
        student_phone: cleanStudentPhone,
        school_name: cleanSchool,
        school_level: norm.school_level,
        school_grade: norm.school_grade,
        grade_code: norm.grade_code,
        grade_system: norm.grade_system,
        updated_at: new Date().toISOString(),
      };
      await saveScoreStore(db, store);
    } catch (e) {
      console.error('Failed to update student profile in admin PATCH:', e);
    }
  }

  return NextResponse.json({ ok: true });
}

// DELETE /api/admin/students/[id] — 원생 삭제 (반 배정/구독 정보까지 정리, 원장 전용)
export async function DELETE(req, { params }) {
  const { error } = requireRole(req, ['HEAD_TEACHER']);
  if (error) return error;

  const { id } = await params;
  const db = getSupabaseAdmin(req);

  await db.from('class_students').delete().eq('student_id', id);
  await db.from('push_subscriptions').delete().eq('user_id', id);
  const { error: deleteErr } = await db.from('users').delete().eq('id', id);
  if (deleteErr) return NextResponse.json({ error: deleteErr.message }, { status: 500 });

  try {
    const store = await loadScoreStore(db);
    if (store?.studentProfiles?.[id]) {
      delete store.studentProfiles[id];
      await saveScoreStore(db, store);
    }
  } catch (e) {
    console.warn('Failed to clean up studentProfile on delete:', e);
  }

  return NextResponse.json({ ok: true });
}
