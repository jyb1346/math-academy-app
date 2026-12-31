import {
  getNowKSTDateAndTime,
  getWeekdayIndexFromDate,
  computeArrivalEndTime,
  mergeBookingMeta,
  WEEKDAY_LABELS_KO,
  normalizeClinicSchedule,
  normalizeClinicPurpose,
  getClinicPurposeInfo,
  DEFAULT_CLINIC_DUTY_SCHEDULE,
  NEW_CLINIC_START_DATE,
} from '@/lib/clinicUtils';

export const DEFAULT_CLINIC_OPERATING_HOURS = WEEKDAY_LABELS_KO.map((label, idx) => ({
  dayIdx: idx,
  label,
  enabled: idx < 5, // 평일(월~금) 기본 상시 ON, 토/일은 OFF
  startTime: idx < 5 ? '15:00' : '10:00',
  endTime: idx < 5 ? '22:00' : '18:00',
}));

export function getEffectiveOperatingHours(scoreStore) {
  if (Array.isArray(scoreStore?.clinicOperatingHours) && scoreStore.clinicOperatingHours.length === 7) {
    return scoreStore.clinicOperatingHours.map((cfg, idx) => ({
      dayIdx: idx,
      label: WEEKDAY_LABELS_KO[idx],
      enabled: Boolean(cfg.enabled),
      startTime: cfg.startTime || (idx < 5 ? '15:00' : '10:00'),
      endTime: cfg.endTime || (idx < 5 ? '22:00' : '18:00'),
    }));
  }
  return DEFAULT_CLINIC_OPERATING_HOURS;
}

export function getEffectiveDutySchedule(scoreStore) {
  if (Array.isArray(scoreStore?.clinicDutySchedule) && scoreStore.clinicDutySchedule.length > 0) {
    return scoreStore.clinicDutySchedule
      .filter((s) => s && s.staffName && s.startTime && s.endTime)
      .map((s) => ({
        dayIdx: Number(s.dayIdx),
        startTime: String(s.startTime).trim(),
        endTime: String(s.endTime).trim(),
        staffName: String(s.staffName).trim(),
      }));
  }
  return DEFAULT_CLINIC_DUTY_SCHEDULE;
}

// 짧은 중복 실행 방지 캐시 (같은 날짜에 동시 다중 요청 시 중복 INSERT 방지)
const lastAutoEnsureAtByKey = new Map();
const AUTO_ENSURE_COOLDOWN_MS = 60 * 1000;

/**
 * 🗓️ 클리닉 상시 자동 운영 보장 헬퍼
 * - 오늘(KST)부터 앞으로 14일(이번 주 + 다음 주) 중 기본 운영 요일(월~금 등)에
 *   아직 일정 행이 없는 날짜만 자동으로 개설(target_type: 'ALL', is_active: true)
 * - 이미 원장님이 휴무 처리(is_active: false)한 날짜는 건드리지 않고 그대로 존중!
 * - 새로 생성된 날짜에는 고정 클리닉(clinicRegulars) 등록 학생들을 자동으로 📝 테스트 고정 예약 배치
 */
export async function ensureUpcomingAutoClinicSchedules(db, scoreStore, { force = false } = {}) {
  try {
    const { todayStr } = getNowKSTDateAndTime();
    const cacheKey = `${todayStr}`;
    const now = Date.now();
    if (!force && lastAutoEnsureAtByKey.has(cacheKey) && now - lastAutoEnsureAtByKey.get(cacheKey) < AUTO_ENSURE_COOLDOWN_MS) {
      return;
    }
    lastAutoEnsureAtByKey.set(cacheKey, now);

    const operatingHours = getEffectiveOperatingHours(scoreStore);
    const enabledByDay = new Map(operatingHours.map((c) => [c.dayIdx, c]));

    // 오늘부터 14일 날짜 목록 생성 & 2일 지난 과거 일정 자동 삭제 기준일 계산
    const [y, m, d] = todayStr.split('-').map(Number);
    const baseUtc = Date.UTC(y, m - 1, d);
    const purgeCutoffStr = new Date(baseUtc - 2 * 86400000).toISOString().slice(0, 10);

    // 🧹 당일이 지난 뒤 2일까지만 보관하고 그 이전 과거 일정은 자동 삭제 (과제표 테스트 점수는 별도 저장되어 보존됨)
    try {
      const { data: oldScheds } = await db
        .from('clinic_schedules')
        .select('id')
        .lt('date', purgeCutoffStr);
      const oldIds = (oldScheds || []).map((s) => s.id);
      if (oldIds.length > 0) {
        await db.from('clinic_bookings').delete().in('schedule_id', oldIds);
        await db.from('clinic_schedules').delete().in('id', oldIds);
      }
    } catch (purgeErr) {
      console.warn('Auto-purge old clinic schedules warning:', purgeErr);
    }

    // 병행 기간(todayStr < NEW_CLINIC_START_DATE)에는 1/11(월) 첫 주까지 미리 생성되도록 21일 확보, 이후에는 14일 유지
    const horizonDays = todayStr < NEW_CLINIC_START_DATE ? 21 : 14;
    const horizonDates = [];
    for (let i = 0; i < horizonDays; i++) {
      const dateStr = new Date(baseUtc + i * 86400000).toISOString().slice(0, 10);
      if (dateStr < NEW_CLINIC_START_DATE) continue;
      horizonDates.push(dateStr);
    }
    if (horizonDates.length === 0) return;
    const startHorizonStr = horizonDates[0];
    const endHorizonStr = horizonDates[horizonDates.length - 1];

    // 이미 존재하는 '학원 공용(teacher_id IS NULL)' 날짜만 조회 (본 서버 호환: target_type 컬럼 대신 notice 메타 파싱 사용)
    const { data: existingScheds, error: fetchErr } = await db
      .from('clinic_schedules')
      .select('id, date, teacher_id, notice')
      .gte('date', startHorizonStr)
      .lte('date', endHorizonStr);

    if (fetchErr) return;

    const existingPublicDateSet = new Set(
      (existingScheds || [])
        .map((s) => normalizeClinicSchedule(s))
        .filter((s) => !s.teacher_id || s.target_type === 'ALL')
        .map((s) => s.date)
    );
    const missingRows = [];
    const allTargetMetaTag = `[TARGET_META:${encodeURIComponent(
      JSON.stringify({ targetType: 'ALL', targetClassIds: [], targetStudentIds: [] })
    )}]`;

    for (const dateStr of horizonDates) {
      if (existingPublicDateSet.has(dateStr)) continue;
      const dayIdx = getWeekdayIndexFromDate(dateStr);
      const cfg = enabledByDay.get(dayIdx);
      if (!cfg || !cfg.enabled) continue;

      missingRows.push({
        teacher_id: null,
        date: dateStr,
        title: dayIdx < 5 ? '평일 클리닉' : '주말 클리닉',
        start_time: cfg.startTime,
        end_time: cfg.endTime,
        slot_interval_minutes: 30,
        duration_minutes: 90,
        max_capacity: null,
        target_class_id: null,
        notice: allTargetMetaTag,
        is_active: true,
      });
    }

    if (missingRows.length === 0) return;

    const { data: insertedRaw, error: insErr } = await db
      .from('clinic_schedules')
      .insert(missingRows)
      .select('*');

    if (insErr || !insertedRaw || insertedRaw.length === 0) return;

    const insertedSchedules = insertedRaw.map((s) => normalizeClinicSchedule(s));

    // 고정 클리닉 등록 학생들을 새로 생성된 날짜에 자동 배치 (무조건 📝 테스트 고정)
    const regulars = scoreStore?.clinicRegulars || {};
    const regularStudentIds = Object.keys(regulars);
    if (regularStudentIds.length === 0) return;

    const { data: activeStudents } = await db
      .from('users')
      .select('id')
      .eq('role', 'STUDENT')
      .in('id', regularStudentIds);

    const activeSet = new Set((activeStudents || []).map((s) => String(s.id)));
    const profiles = scoreStore?.studentProfiles || {};
    const autoBookings = [];

    for (const sched of insertedSchedules) {
      const schedDayIdx = getWeekdayIndexFromDate(sched.date);
      for (const stId of regularStudentIds) {
        if (!activeSet.has(String(stId))) continue;
        const prof = profiles[stId];
        if (prof?.is_withdrawn || prof?.is_deleted) continue;
        const reg = regulars[stId];
        if (!reg || Number(reg.weekday) !== schedDayIdx || !reg.startTime) continue;

        const purposeCode = normalizeClinicPurpose(reg.purpose || 'TEST');
        const purposeInfo = getClinicPurposeInfo(purposeCode);
        autoBookings.push({
          schedule_id: sched.id,
          student_id: stId,
          start_time: reg.startTime,
          end_time: computeArrivalEndTime(reg.startTime, sched.end_time),
          status: 'BOOKED',
          subject: purposeInfo.label,
          memo: mergeBookingMeta(null, { purpose: purposeCode, is_main: true }),
        });
      }
    }

    if (autoBookings.length > 0) {
      await db.from('clinic_bookings').insert(autoBookings);
    }
  } catch (err) {
    console.warn('ensureUpcomingAutoClinicSchedules warning:', err);
  }
}
