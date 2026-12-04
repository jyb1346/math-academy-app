import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { parseEvaluationRecord } from '@/lib/evalUtils';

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
  const syncClassEvals = body.syncClassEvals !== undefined ? Boolean(body.syncClassEvals) : false;
  const explicitFromTeacherId =
    typeof body.fromTeacherId === 'string' && body.fromTeacherId.trim() !== ''
      ? body.fromTeacherId.trim()
      : null;

  if (!hasName && !hasTeacherId) {
    return NextResponse.json({ error: '변경할 반 이름 또는 담당 선생님을 입력해 주세요.' }, { status: 400 });
  }
  if (hasName && !cleanName) {
    return NextResponse.json({ error: '변경할 반 이름을 입력해 주세요.' }, { status: 400 });
  }

  const db = getSupabaseAdmin(req);

  // 변경 전 기존 반 정보 조회 (이전 담당 선생님 확인용)
  const { data: prevClass, error: prevClassErr } = await db
    .from('classes')
    .select('id, teacher_id')
    .eq('id', id)
    .maybeSingle();
  if (prevClassErr) return NextResponse.json({ error: prevClassErr.message }, { status: 500 });
  if (!prevClass) return NextResponse.json({ error: '반을 찾을 수 없습니다.' }, { status: 404 });

  const oldTeacherId = explicitFromTeacherId || prevClass.teacher_id || null;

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
  let syncedEvalCount = 0;

  if (hasTeacherId && (syncStudentsTeacher || syncClassEvals)) {
    const { data: csRows, error: csErr } = await db
      .from('class_students')
      .select('student_id')
      .eq('class_id', id);
    if (csErr) return NextResponse.json({ error: csErr.message }, { status: 500 });

    const studentIds = Array.from(new Set((csRows || []).map((r) => r.student_id).filter(Boolean)));

    if (syncStudentsTeacher && studentIds.length > 0) {
      const { error: stUpdateErr } = await db
        .from('users')
        .update({ teacher_id: targetTeacherId })
        .in('id', studentIds)
        .eq('role', 'STUDENT');
      if (stUpdateErr) return NextResponse.json({ error: stUpdateErr.message }, { status: 500 });
      syncedStudentCount = studentIds.length;
    }

    // 해당 반의 기존 숙제·평가 기록을 새 담당 선생님으로 인계 (미완료 숙제 이어서 체크 가능)
    if (syncClassEvals && studentIds.length > 0) {
      const { data: evalRows, error: evFetchErr } = await db
        .from('daily_evaluations')
        .select('id, teacher_id, student_id, teacher_comment')
        .in('student_id', studentIds);
      if (evFetchErr) return NextResponse.json({ error: evFetchErr.message }, { status: 500 });

      const evalIdsToTransfer = (evalRows || [])
        .filter((ev) => {
          if (String(ev.teacher_id || '') === String(targetTeacherId)) return false;
          const parsed = parseEvaluationRecord(ev);
          // 1) 이 반([CLASS_INFO])으로 기록된 평가
          if (parsed?.classId && String(parsed.classId) === String(id)) return true;
          // 2) 반 태그가 없는 구버전 기록 중 이전 담당 선생님이 작성한 기록
          if (!parsed?.classId && oldTeacherId && String(ev.teacher_id || '') === String(oldTeacherId)) {
            return true;
          }
          return false;
        })
        .map((ev) => ev.id);

      if (evalIdsToTransfer.length > 0) {
        const { error: evUpdateErr } = await db
          .from('daily_evaluations')
          .update({ teacher_id: targetTeacherId })
          .in('id', evalIdsToTransfer);
        if (evUpdateErr) return NextResponse.json({ error: evUpdateErr.message }, { status: 500 });
        syncedEvalCount = evalIdsToTransfer.length;
      }
    }
  }

  return NextResponse.json({
    ok: true,
    ...(hasName ? { name: cleanName } : {}),
    ...(hasTeacherId ? { teacher_id: targetTeacherId, syncedStudentCount, syncedEvalCount } : {}),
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
