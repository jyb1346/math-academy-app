import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import {
  loadScoreStore,
  saveScoreStore,
  normalizeSchoolLevelAndGrade,
  getNextPromotedGrade,
} from '@/lib/scoreStore';

// POST /api/admin/students/promote — 새 학기 학년 일괄 진급 (원장 전용)
// 고1(5등급제) -> 고2 진급 시 기존 5등급제 자동 유지
export async function POST(req) {
  const { error } = requireRole(req, ['HEAD_TEACHER', 'ADMIN']);
  if (error) return error;

  try {
    const body = await req.json();
    const { studentIds = [] } = body;
    if (!Array.isArray(studentIds) || studentIds.length === 0) {
      return NextResponse.json({ error: '진급할 학생을 선택해 주세요.' }, { status: 400 });
    }

    const db = getSupabaseAdmin(req);
    const store = await loadScoreStore(db);
    const nowIso = new Date().toISOString();

    let promotedCount = 0;
    const promotedList = [];

    for (const rawId of studentIds) {
      const id = String(rawId || '').trim();
      if (!id) continue;
      const prev = store.studentProfiles[id] || {};
      if (prev.is_withdrawn || prev.is_deleted) continue;

      const beforeNorm = normalizeSchoolLevelAndGrade(prev);
      const next = getNextPromotedGrade(prev);
      if (!next) continue; // 고3(H3)은 자동 진급 제외

      const isSchoolLevelChanged = beforeNorm.school_level !== next.school_level;

      store.studentProfiles[id] = {
        ...prev,
        school_level: next.school_level,
        school_grade: next.school_grade,
        grade_code: next.grade_code,
        grade_system: next.grade_system,
        ...(isSchoolLevelChanged ? { school_name: '' } : {}),
        updated_at: nowIso,
      };
      promotedCount++;
      promotedList.push({
        studentId: id,
        from: beforeNorm.grade_label,
        to: next.grade_label,
        gradeSystem: next.grade_system,
        schoolCleared: isSchoolLevelChanged,
      });
    }

    if (promotedCount > 0) {
      await saveScoreStore(db, store);
    }

    return NextResponse.json({
      ok: true,
      promotedCount,
      promotedList,
    });
  } catch (err) {
    console.error('POST /api/admin/students/promote error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
