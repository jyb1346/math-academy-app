import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { hashPassword } from '@/lib/securityUtils';
import {
  loadScoreStore,
  saveScoreStore,
  normalizeSchoolLevelAndGrade,
  getTodayKSTDate,
} from '@/lib/scoreStore';

// POST /api/teacher/students/batch — 학생 계정 일괄 등록 (본인 담당으로 생성 + 학년/학교 프로필 저장)
export async function POST(req) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER']);
  if (error) return error;

  const body = await req.json();
  const { students } = body; // [{ name, phone, grade_code, school_name }]
  if (!Array.isArray(students) || students.length === 0) {
    return NextResponse.json({ error: 'students가 필요합니다.' }, { status: 400 });
  }

  const db = getSupabaseAdmin(req);

  const payloads = students.map(({ name, phone }) => {
    const cleanPhone = (phone || '').replace(/[^0-9]/g, '');
    const randomNum = Math.floor(1000 + Math.random() * 9000);
    return {
      name,
      email: `${name.toLowerCase()}${randomNum}@poom.com`,
      password: hashPassword('1234'),
      role: 'STUDENT',
      teacher_id: user.id,
      parent_phone: cleanPhone,
    };
  });

  const { data: insertedRows, error: insertErr } = await db
    .from('users')
    .insert(payloads)
    .select('id, name, email');
  if (insertErr) return NextResponse.json({ error: insertErr.message }, { status: 500 });

  // 첫 등록일(enrolled_date) 및 학년·학교 프로필을 scoreStore.studentProfiles에 항상 저장
  if (Array.isArray(insertedRows) && insertedRows.length > 0) {
    try {
      const store = await loadScoreStore(db);
      const now = new Date().toISOString();
      const todayKst = getTodayKSTDate();
      insertedRows.forEach((createdUser, idx) => {
        const src = students[idx] || {};
        const prev = store.studentProfiles[createdUser.id] || {};
        const cleanEnrolledDate =
          typeof src.enrolled_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(src.enrolled_date.trim())
            ? src.enrolled_date.trim()
            : prev.enrolled_date || todayKst;
        const nextProf = {
          ...prev,
          enrolled_date: cleanEnrolledDate,
          updated_at: now,
        };
        if (src.grade_code || src.school_name || src.school_grade) {
          const cleanSchool = (src.school_name || '').trim();
          const norm = normalizeSchoolLevelAndGrade({
            school_name: cleanSchool,
            grade_code: src.grade_code,
            school_level: src.school_level,
            school_grade: src.school_grade,
          });
          nextProf.school_name = cleanSchool;
          nextProf.school_level = norm.school_level;
          nextProf.school_grade = norm.school_grade;
          nextProf.grade_code = norm.grade_code;
          nextProf.grade_system = norm.grade_system;
        }
        store.studentProfiles[createdUser.id] = nextProf;
      });
      await saveScoreStore(db, store);
    } catch (e) {
      console.error('Failed to save initial student profiles:', e);
    }
  }

  return NextResponse.json({ ok: true, count: payloads.length });
}
