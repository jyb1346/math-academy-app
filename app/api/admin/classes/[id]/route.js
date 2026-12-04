import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';

// PATCH /api/admin/classes/[id] — 반 이름 수정 및 담당 선생님 변경 (원장 전용)
export async function PATCH(req, { params }) {
  const { error } = requireRole(req, ['HEAD_TEACHER']);
  if (error) return error;

  const { id } = await params;
  const body = await req.json();
  const hasName = typeof body.name === 'string';
  const cleanName = hasName ? body.name.trim() : '';
  const hasTeacherId = typeof body.teacherId === 'string' && body.teacherId.trim() !== '';
  const targetTeacherId = hasTeacherId ? body.teacherId.trim() : null;
  const syncStudentsTeacher = Boolean(body.syncStudentsTeacher);

  if (!hasName && !hasTeacherId) {
    return NextResponse.json({ error: '변경할 반 이름 또는 담당 선생님을 입력해 주세요.' }, { status: 400 });
  }
  if (hasName && !cleanName) {
    return NextResponse.json({ error: '변경할 반 이름을 입력해 주세요.' }, { status: 400 });
  }

  const db = getSupabaseAdmin(req);
  const updatePayload = {};
  if (hasName) updatePayload.name = cleanName;

  if (hasTeacherId) {
    const { data: teacherRow, error: tErr } = await db
      .from('users')
      .select('id, name, role')
      .eq('id', targetTeacherId)
      .in('role', ['TEACHER', 'HEAD_TEACHER', 'ADMIN'])
      .maybeSingle();

    if (tErr) return NextResponse.json({ error: tErr.message }, { status: 500 });
    if (!teacherRow) {
      return NextResponse.json({ error: '선택한 선생님을 찾을 수 없습니다.' }, { status: 404 });
    }
    updatePayload.teacher_id = targetTeacherId;
  }

  const { error: updateErr } = await db
    .from('classes')
    .update(updatePayload)
    .eq('id', id);

  if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 });

  let syncedStudentCount = 0;
  if (hasTeacherId && syncStudentsTeacher) {
    const { data: csRows, error: csErr } = await db
      .from('class_students')
      .select('student_id')
      .eq('class_id', id);
    if (csErr) return NextResponse.json({ error: csErr.message }, { status: 500 });

    const studentIds = Array.from(new Set((csRows || []).map((r) => r.student_id).filter(Boolean)));
    if (studentIds.length > 0) {
      const { error: stUpdateErr } = await db
        .from('users')
        .update({ teacher_id: targetTeacherId })
        .in('id', studentIds)
        .eq('role', 'STUDENT');
      if (stUpdateErr) return NextResponse.json({ error: stUpdateErr.message }, { status: 500 });
      syncedStudentCount = studentIds.length;
    }
  }

  return NextResponse.json({
    ok: true,
    ...(hasName ? { name: cleanName } : {}),
    ...(hasTeacherId ? { teacher_id: targetTeacherId, syncedStudentCount } : {}),
  });
}

// DELETE /api/admin/classes/[id] — 반 삭제 (원장 전용, 배정 정보도 함께 정리)
export async function DELETE(req, { params }) {
  const { error } = requireRole(req, ['HEAD_TEACHER']);
  if (error) return error;

  const { id } = await params;
  const db = getSupabaseAdmin(req);

  await db.from('class_students').delete().eq('class_id', id);
  const { error: deleteErr } = await db.from('classes').delete().eq('id', id);
  if (deleteErr) return NextResponse.json({ error: deleteErr.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
