import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { loadScoreStore, saveScoreStore } from '@/lib/scoreStore';
import {
  getEffectiveOperatingHours,
  getEffectiveDutySchedule,
  ensureUpcomingAutoClinicSchedules,
} from '@/lib/clinicAutoEnsure';
import {
  WEEKDAY_LABELS_KO,
  getNowKSTDateAndTime,
  getWeekdayIndexFromDate,
} from '@/lib/clinicUtils';

// GET /api/clinic/operating-hours — 요일별 상시 클리닉 운영 시간 조회
export async function GET(req) {
  const { error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN', 'ASSISTANT']);
  if (error) return error;

  try {
    const db = getSupabaseAdmin(req);
    const store = await loadScoreStore(db);
    return NextResponse.json({
      operatingHours: getEffectiveOperatingHours(store),
      dutySchedule: getEffectiveDutySchedule(store),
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
    const { operatingHours, dutySchedule } = body;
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
    if (Array.isArray(dutySchedule)) {
      store.clinicDutySchedule = dutySchedule
        .filter((s) => s && s.staffName && String(s.staffName).trim() && s.startTime && s.endTime)
        .map((s) => ({
          dayIdx: Number(s.dayIdx),
          startTime: String(s.startTime).trim(),
          endTime: String(s.endTime).trim(),
          staffName: String(s.staffName).trim(),
        }));
    }
    await saveScoreStore(db, store);

    // 이미 생성되어 있던 오늘 이후 공용 상시 일정(teacher_id IS NULL)의 운영 시간도 즉시 동기화
    const { todayStr } = getNowKSTDateAndTime();
    const { data: existingPublic } = await db
      .from('clinic_schedules')
      .select('id, date, start_time, end_time, is_active, teacher_id')
      .is('teacher_id', null)
      .gte('date', todayStr);

    for (const sched of existingPublic || []) {
      const dayIdx = getWeekdayIndexFromDate(sched.date);
      const cfg = normalized[dayIdx];
      if (!cfg) continue;

      if (!cfg.enabled) {
        if (sched.is_active) {
          await db
            .from('clinic_schedules')
            .update({ is_active: false })
            .eq('id', sched.id);
        }
      } else if (sched.start_time !== cfg.startTime || sched.end_time !== cfg.endTime) {
        await db
          .from('clinic_schedules')
          .update({
            start_time: cfg.startTime,
            end_time: cfg.endTime,
          })
          .eq('id', sched.id);
      }
    }

    // 변경된 운영 시간 기준으로 향후 14일 누락 일정 즉시 자동 생성
    await ensureUpcomingAutoClinicSchedules(db, store, { force: true });

    return NextResponse.json({
      ok: true,
      operatingHours: normalized,
      dutySchedule: getEffectiveDutySchedule(store),
    });
  } catch (err) {
    console.error('POST /api/clinic/operating-hours error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
