import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';

// PATCH /api/board/[id] — 게시글 수정 (일반 강사는 본인 작성 글만, 원장/관리자는 전체 가능)
export async function PATCH(req, { params }) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;

  const { id } = await params;
  const body = await req.json();
  const { title, content, category, classId, dueDate, postDate } = body;

  if (!title || !title.trim()) {
    return NextResponse.json({ error: '제목을 입력해 주세요.' }, { status: 400 });
  }

  const db = getSupabaseAdmin(req);
  const { data: existing } = await db
    .from('posts')
    .select('author_id, created_at')
    .eq('id', id)
    .maybeSingle();

  if (user.role === 'TEACHER') {
    if (!existing || String(existing.author_id) !== String(user.id)) {
      return NextResponse.json({ error: '본인이 작성한 게시글만 수정할 수 있습니다.' }, { status: 403 });
    }
    if (classId) {
      const { data: cls } = await db.from('classes').select('teacher_id').eq('id', classId).maybeSingle();
      if (!cls || String(cls.teacher_id) !== String(user.id)) {
        return NextResponse.json({ error: '본인 담당 반으로만 게시글을 이동할 수 있습니다.' }, { status: 403 });
      }
    }
  }

  const updateData = {
    title: title.trim(),
    content: content || '',
    category,
    class_id: classId || null,
    due_date: category === 'HOMEWORK' ? dueDate || null : null,
  };

  if (postDate && /^\d{4}-\d{2}-\d{2}$/.test(String(postDate).trim())) {
    const cleanDate = String(postDate).trim();
    const existingKstDate = existing?.created_at
      ? new Date(new Date(existing.created_at).getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)
      : '';
    if (cleanDate !== existingKstDate) {
      updateData.created_at = `${cleanDate}T12:00:00+09:00`;
    }
  }

  const { error: updateErr } = await db.from('posts').update(updateData).eq('id', id);
  if (updateErr) return NextResponse.json({ error: updateErr.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}

// DELETE /api/board/[id]
export async function DELETE(req, { params }) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;

  const { id } = await params;
  const db = getSupabaseAdmin(req);

  if (user.role === 'TEACHER') {
    const { data: existing } = await db.from('posts').select('author_id').eq('id', id).maybeSingle();
    if (!existing || String(existing.author_id) !== String(user.id)) {
      return NextResponse.json({ error: '본인이 작성한 게시글만 삭제할 수 있습니다.' }, { status: 403 });
    }
  }

  const { error: deleteErr } = await db.from('posts').delete().eq('id', id);
  if (deleteErr) return NextResponse.json({ error: deleteErr.message }, { status: 500 });

  return NextResponse.json({ ok: true });
}
