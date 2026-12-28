import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { loadScoreStore, saveScoreStore } from '@/lib/scoreStore';
import {
  getEffectiveOperatingHours,
  ensureUpcomingAutoClinicSchedules,
} from '@/lib/clinicAutoEnsure';
import { WEEKDAY_LABELS_KO } from '@/lib/clinicUtils';

// GET /api/clinic/operating-hours — 요일별 상시 클리닉 운영 시간 조회
export async function GET(req) {
  const { error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN', 'ASSISTANT']);
  if (error) return error;

  try {
    const db = getSupabaseAdmin(req);
    const store = await loadScoreStore(db);
    return NextResponse.json({
      operatingHours: getEffectiveOperatingHours(store),
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// POST /api/clinic/operating-hours — 요일별 상시 클리닉 운영 시간 저장 (원장/관리자 전용)
export async function POST(req) {
  const { error } = requireRole(req, ['HEAD_TEACHER', 'ADMIN']);
  if (error) return error;

  try {
    const body = await req.json();
    const { operatingHours } = body;
    if (!Array.isArray(operatingHours) || operatingHours.length !== 7) {
      return NextResponse.json({ error: '월~일 7일 운영 시간 설정이 필요합니다.' }, { status: 400 });
    }

    const normalized = operatingHours.map((cfg, idx) => ({
      dayIdx: idx,
      label: WEEKDAY_LABELS_KO[idx],
      enabled: Boolean(cfg.enabled),
      startTime: cfg.startTime || (idx < 5 ? '15:00' : '10:00'),
      endTime: cfg.endTime || (idx < 5 ? '22:00' : '18:00'),
    }));

    const db = getSupabaseAdmin(req);
    const store = await loadScoreStore(db);
    store.clinicOperatingHours = normalized;
    await saveScoreStore(db, store);

    // 변경된 운영 시간 기준으로 향후 14일 누락 일정 즉시 자동 생성
    await ensureUpcomingAutoClinicSchedules(db, store, { force: true });

    return NextResponse.json({ ok: true, operatingHours: normalized });
  } catch (err) {
    console.error('POST /api/clinic/operating-hours error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
