import { NextResponse } from 'next/server';
import { requireSession, requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { sendPushToUsers } from '@/lib/pushService';

function filterVisiblePosts(posts, user, myClassIds, myTeacherIds = []) {
  const myClassSet = new Set(myClassIds.map(String));
  const myTeacherSet = new Set(myTeacherIds.map(String));

  return posts.filter((p) => {
    try {
      const m = JSON.parse(p.content || '{}');
      if (m.isLuckyEvent) return false;
    } catch (e) {
      // ignore parse error, treat as normal post
    }
    if (p.class_id !== null && !myClassSet.has(String(p.class_id))) return false;
    // 학생인 경우: class_id가 null(내 담당반 전체)인 글은 본인의 담당 선생님(또는 원장/관리자)이 작성한 글만 표시
    if (user.role === 'STUDENT' && p.class_id === null) {
      const authorRole = p.users?.role;
      if (authorRole === 'HEAD_TEACHER' || authorRole === 'ADMIN') {
        return true;
      }
      if (!myTeacherSet.has(String(p.author_id))) {
        return false;
      }
    }
    // 일반 교사인 경우: class_id가 null인 글도 본인 작성 또는 원장/관리자 글만 표시 (다른 강사 글 차단)
    if (user.role === 'TEACHER' && p.class_id === null) {
      const authorRole = p.users?.role;
      if (
        String(p.author_id) !== String(user.id) &&
        authorRole !== 'HEAD_TEACHER' &&
        authorRole !== 'ADMIN'
      ) {
        return false;
      }
    }
    return true;
  });
}

// 2026-12-22 게시판 분리(숙제 / 공지사항) 이전의 기존 NOTICE 게시물은 모두 HOMEWORK로 일괄 이전
const LEGACY_NOTICE_MIGRATION_CUTOFF = '2026-12-22T02:00:00.000Z';

// GET /api/board — 게시글 + 반/학생/읽음확인 초기 데이터 일괄 조회 (역할별로 범위 제한)
export async function GET(req) {
  const { user, error } = requireRole(req, ['STUDENT', 'TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;

  const db = getSupabaseAdmin(req);
  const isStudent = user.role === 'STUDENT';

  // 기존 '숙제·공지' 통합 탭에 있던 이전 NOTICE 게시글을 1회성으로 HOMEWORK로 자동 이전 (멱등성 보장)
  try {
    await db
      .from('posts')
      .update({ category: 'HOMEWORK' })
      .eq('category', 'NOTICE')
      .lt('created_at', LEGACY_NOTICE_MIGRATION_CUTOFF);
  } catch (migErr) {
    console.warn('Legacy notice-to-homework migration skipped:', migErr);
  }

  // 서로 의존관계가 없는 조회는 병렬로 실행하고 필요한 컬럼만 한정하여 지연을 대폭 단축
  const [classesRes, csRes, postsRes, confirmRes, studentsRes, studentSelfRes] = await Promise.all([
    db.from('classes').select('id, name, teacher_id'),
    db.from('class_students').select('class_id, student_id'),
    db
      .from('posts')
      .select('id, title, content, category, author_id, class_id, due_date, created_at, users!posts_author_id_fkey(name, role), classes(name, teacher_id)')
      .order('created_at', { ascending: false })
      .limit(80),
    db.from('post_confirmations').select('post_id, student_id, created_at'),
    isStudent ? Promise.resolve({ data: [] }) : db.from('users').select('id, name, email, teacher_id').eq('role', 'STUDENT'),
    isStudent ? db.from('users').select('teacher_id').eq('id', user.id).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  if (postsRes.error) return NextResponse.json({ error: postsRes.error.message }, { status: 500 });

  const allClasses = classesRes.data || [];
  const classStudents = csRes.data || [];

  let myClasses = [];
  let myClassIds = [];
  let myTeacherIds = [];
  let allStudents = [];

  if (isStudent) {
    myClassIds = classStudents.filter((cs) => String(cs.student_id) === String(user.id)).map((cs) => cs.class_id);
    const myClassSet = new Set(myClassIds.map(String));
    myClasses = allClasses.filter((c) => myClassSet.has(String(c.id)));
    const directTeacherId = studentSelfRes?.data?.teacher_id || null;
    myTeacherIds = Array.from(
      new Set([directTeacherId, ...myClasses.map((c) => c.teacher_id)].filter(Boolean).map(String))
    );
  } else {
    myClasses = allClasses.filter((c) => String(c.teacher_id) === String(user.id));
    myClassIds = myClasses.map((c) => c.id);
    if (user.role === 'TEACHER') {
      const myClassSet = new Set(myClassIds.map(String));
      const myStudentIds = new Set(
        classStudents
          .filter((cs) => myClassSet.has(String(cs.class_id)))
          .map((cs) => String(cs.student_id))
      );
      allStudents = (studentsRes.data || [])
        .filter((s) => myStudentIds.has(String(s.id)) || String(s.teacher_id) === String(user.id))
        .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));
    } else {
      allStudents = (studentsRes.data || []).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));
    }
  }

  const visiblePosts = filterVisiblePosts(postsRes.data || [], user, myClassIds, myTeacherIds);
  const visiblePostIds = new Set(visiblePosts.map((p) => p.id));
  const confirmations = (confirmRes.data || []).filter((c) => visiblePostIds.has(c.post_id));

  const isTeacherOnly = user.role === 'TEACHER';
  const myClassSet = new Set(myClassIds.map(String));

  return NextResponse.json({
    posts: visiblePosts,
    classes: isStudent || isTeacherOnly ? myClasses : allClasses,
    myClasses,
    myClassIds,
    classStudents:
      isStudent || isTeacherOnly
        ? classStudents.filter((cs) => myClassSet.has(String(cs.class_id)))
        : classStudents,
    allStudents,
    confirmations,
  });
}

// POST /api/board — 게시글 생성 (교사/원장만 가능)
export async function POST(req) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;

  const body = await req.json();
  const { title, content, category, classId, dueDate, postDate, pushTargetUserIds, pushTitle, pushMessage } = body;

  if (!title || !title.trim()) {
    return NextResponse.json({ error: '제목을 입력해 주세요.' }, { status: 400 });
  }

  const db = getSupabaseAdmin(req);

  // 일반 강사는 본인 담당 반에만 게시글 작성 가능
  if (user.role === 'TEACHER' && classId) {
    const { data: cls } = await db.from('classes').select('teacher_id').eq('id', classId).maybeSingle();
    if (!cls || String(cls.teacher_id) !== String(user.id)) {
      return NextResponse.json({ error: '본인 담당 반에만 게시글을 등록할 수 있습니다.' }, { status: 403 });
    }
  }

  const todayKst = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const postData = {
    title: title.trim(),
    content: content || '',
    category,
    author_id: user.id,
    class_id: classId || null,
    due_date: category === 'HOMEWORK' ? dueDate || null : null,
  };
  if (postDate && /^\d{4}-\d{2}-\d{2}$/.test(String(postDate).trim()) && String(postDate).trim() !== todayKst) {
    postData.created_at = `${String(postDate).trim()}T12:00:00+09:00`;
  }

  const { data: inserted, error: insertErr } = await db.from('posts').insert([postData]).select('id').single();
  if (insertErr) return NextResponse.json({ error: insertErr.message }, { status: 500 });

  if (Array.isArray(pushTargetUserIds) && pushTargetUserIds.length > 0) {
    sendPushToUsers(req, pushTargetUserIds, {
      title: pushTitle || `[품수학] ${title.trim()}`,
      message: pushMessage || '새로운 게시글이 등록되었습니다.',
      url: '/board',
    }).catch((err) => console.warn('board create push warning:', err));
  }

  return NextResponse.json({ id: inserted.id });
}
