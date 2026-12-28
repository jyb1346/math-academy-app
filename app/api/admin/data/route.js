import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { loadScoreStore, enrichStudentsWithProfiles, purgeExpiredDeletedStudents } from '@/lib/scoreStore';

// GET /api/admin/data — 관리자 대시보드 초기 데이터 일괄 조회 (원장 전용)
export async function GET(req) {
  const { error } = requireRole(req, ['HEAD_TEACHER']);
  if (error) return error;

  const db = getSupabaseAdmin(req);

  const [teachersRes, classesRes, studentsRes, csRes, scoreStore] = await Promise.all([
    db.from('users').select('id, name, email, role, parent_phone, teacher_id, created_at').in('role', ['TEACHER', 'HEAD_TEACHER', 'ASSISTANT']),
    db.from('classes').select('*'),
    db.from('users').select('id, name, email, role, parent_phone, teacher_id, created_at').eq('role', 'STUDENT'),
    db.from('class_students').select('*'),
    loadScoreStore(db),
  ]);

  const firstError = teachersRes.error || classesRes.error || studentsRes.error || csRes.error;
  if (firstError) return NextResponse.json({ error: firstError.message }, { status: 500 });

  await purgeExpiredDeletedStudents(db, scoreStore);
  // 폐지된 띠부씰 장터 스토리지 파일 자동 정리 (멱등)
  db.storage.from('attachments').remove(['system_store/sticker_trades_v1.json']).catch(() => {});

  const staffRoles = scoreStore?.staffRoles || {};
  const teachers = (teachersRes.data || [])
    .map((t) =>
      staffRoles[t.id] === 'ASSISTANT' || staffRoles[t.id] === 'KIOSK'
        ? { ...t, role: staffRoles[t.id] }
        : t
    )
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));
  const classes = (classesRes.data || []).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));
  const sortedStudents = (studentsRes.data || []).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));
  const students = enrichStudentsWithProfiles(sortedStudents, scoreStore?.studentProfiles || {});

  return NextResponse.json({
    teachers,
    classes,
    students,
    classStudents: csRes.data || [],
  });
}
