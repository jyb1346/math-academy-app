import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { parseEvaluationRecord } from '@/lib/evalUtils';

async function loadOwnedEval(db, id, userId) {
  const { data: existing, error } = await db
    .from('daily_evaluations')
    .select('id, teacher_id, student_id, teacher_comment')
    .eq('id', id)
    .maybeSingle();

  if (error) return { error: NextResponse.json({ error: error.message }, { status: 500 }) };
  if (!existing) return { error: NextResponse.json({ error: '기록을 찾을 수 없습니다.' }, { status: 404 }) };

  // 1) 최초 작성자 본인은 항상 허용
  if (existing.teacher_id === userId) {
    return { existing };
  }

  // 2) 반 인계 또는 학생 반 이동으로 담당 선생님이 바뀐 경우 허용 (원장 일괄 예외 없음)
  const parsed = parseEvaluationRecord(existing);
  if (parsed?.classId) {
    const { data: cls } = await db
      .from('classes')
      .select('id, teacher_id')
      .eq('id', parsed.classId)
      .maybeSingle();
    if (cls && String(cls.teacher_id) === String(userId)) {
      return { existing };
    }
    // 학생이 이전 반(parsed.classId)에서 다른 반으로 이동한 경우: 현재 학생이 속한 반의 담당 선생님에게 이전 반 숙제 체크 허용
    if (existing.student_id) {
      const { data: csRows } = await db
        .from('class_students')
        .select('class_id')
        .eq('student_id', existing.student_id);
      const enrolledClassIds = (csRows || []).map((r) => String(r.class_id)).filter(Boolean);
      const stillInEvalClass = enrolledClassIds.includes(String(parsed.classId));
      if (!stillInEvalClass && enrolledClassIds.length > 0) {
        const { data: currentClasses } = await db
          .from('classes')
          .select('id, teacher_id')
          .in('id', enrolledClassIds);
        if ((currentClasses || []).some((c) => String(c.teacher_id) === String(userId))) {
          return { existing };
        }
      }
    }
  } else if (existing.student_id) {
    // 구버전(반 태그 없음) 기록: 현재 이 학생의 반을 맡고 있고, 기존 작성자가 더 이상 이 학생의 어떤 반도 맡지 않을 때 허용
    const { data: csRows } = await db
      .from('class_students')
      .select('class_id')
      .eq('student_id', existing.student_id);
    const classIds = (csRows || []).map((r) => r.class_id).filter(Boolean);
    if (classIds.length > 0) {
      const { data: clsRows } = await db
        .from('classes')
        .select('id, teacher_id')
        .in('id', classIds);
      const teacherIds = new Set((clsRows || []).map((c) => String(c.teacher_id || '')));
      if (teacherIds.has(String(userId)) && !teacherIds.has(String(existing.teacher_id || ''))) {
        return { existing };
      }
    }
  }

  return { error: NextResponse.json({ error: '본인이 작성했거나 현재 담당 중인 반의 기록만 수정/삭제할 수 있습니다.' }, { status: 403 }) };
}

// PATCH /api/eval/[id] — 과제 상태 인라인 변경 / 진도·교재 수정 (teacher_comment 갱신)
export async function PATCH(req, { params }) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER']);
  if (error) return error;

  const { id } = await params;
  const db = getSupabaseAdmin(req);

  const { error: ownershipError } = await loadOwnedEval(db, id, user.id);
  if (ownershipError) return ownershipError;

  const body = await req.json();
  const updatePayload = {};

  if (typeof body.teacherComment === 'string') {
    updatePayload.teacher_comment = body.teacherComment;
  }
  if (body.attendance_status) {
    updatePayload.attendance_status = body.attendance_status;
  }
  if (body.lateness_minutes !== undefined) {
    updatePayload.lateness_minutes = parseInt(body.lateness_minutes, 10) || 0;
  }

  if (Object.keys(updatePayload).length === 0) {
    return NextResponse.json({ error: '수정할 데이터가 없습니다.' }, { status: 400 });
  }

  const { error: updateError } = await db
    .from('daily_evaluations')
    .update(updatePayload)
    .eq('id', id);

  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

// DELETE /api/eval/[id]
export async function DELETE(req, { params }) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER']);
  if (error) return error;

  const { id } = await params;
  const db = getSupabaseAdmin(req);

  const { error: ownershipError } = await loadOwnedEval(db, id, user.id);
  if (ownershipError) return ownershipError;

  const { error: deleteError } = await db.from('daily_evaluations').delete().eq('id', id);
  if (deleteError) return NextResponse.json({ error: deleteError.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
