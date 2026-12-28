import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { loadScoreStore } from '@/lib/scoreStore';

// GET /api/clinic/scores — 교사/원장/조교 전용 내부 클리닉 테스트 점수 조회 (학부모·학생 비공개)
export async function GET(req) {
  const { error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN', 'ASSISTANT']);
  if (error) return error;

  try {
    const db = getSupabaseAdmin(req);
    const store = await loadScoreStore(db);
    return NextResponse.json(
      { clinicTestScores: store.clinicTestScores || {} },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('GET /api/clinic/scores error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
