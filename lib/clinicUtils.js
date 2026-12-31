/**
 * ⏰ 주말 클리닉 시간 계산 및 타임테이블 유틸리티 (30분 단위 자유 선택제)
 */

// "14:30" -> 870분
export function timeToMinutes(timeStr) {
  if (!timeStr) return 0;
  const [h, m] = timeStr.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

// 870분 -> "14:30"
export function minutesToTime(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// 분 -> "2시간 30분" 포맷
export function formatDurationLabel(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h > 0 && m > 0) return `${h}시간 ${m}분`;
  if (h > 0) return `${h}시간`;
  return `${m}분`;
}

/**
 * 30분 단위 시간 목록 생성 (시작~종료)
 * e.g. "10:00" ~ "18:00" -> ["10:00", "10:30", "11:00", ..., "18:00"]
 */
export function generateTimePoints(startTime, endTime, intervalMinutes = 30) {
  const startMins = timeToMinutes(startTime);
  const endMins = timeToMinutes(endTime);
  const points = [];

  for (let s = startMins; s <= endMins; s += intervalMinutes) {
    points.push(minutesToTime(s));
  }

  return points;
}

/**
 * 30분 단위 기본 구간(Intervals) 생성
 */
export function generateTimeIntervals(startTime, endTime, intervalMinutes = 30) {
  const startMins = timeToMinutes(startTime);
  const endMins = timeToMinutes(endTime);
  const intervals = [];

  for (let s = startMins; s < endMins; s += intervalMinutes) {
    intervals.push({
      startMins: s,
      endMins: s + intervalMinutes,
      startTime: minutesToTime(s),
      endTime: minutesToTime(s + intervalMinutes),
      label: `${minutesToTime(s)} ~ ${minutesToTime(s + intervalMinutes)}`,
    });
  }

  return intervals;
}

/**
 * 특정 시간 범위 [startTime, endTime]에 대한 정원 및 잔여석 검증
 */
export function checkRangeCapacity(
  startTime,
  endTime,
  bookings = [],
  maxCapacity = null,
  excludeStudentId = null,
  excludeBookingId = null
) {
  const startMins = timeToMinutes(startTime);
  const endMins = timeToMinutes(endTime);

  const activeBookings = (bookings || []).filter(
    (b) =>
      (b.status === 'BOOKED' || b.status === 'ATTENDED') &&
      (!excludeStudentId || b.student_id !== excludeStudentId) &&
      (!excludeBookingId || b.id !== excludeBookingId)
  );

  const isUnlimited = maxCapacity === null || maxCapacity === undefined || Number(maxCapacity) <= 0;
  const capacityLimit = isUnlimited ? null : Number(maxCapacity);

  let peakCount = 0;
  const intervalMinutes = 30;

  for (let t = startMins; t < endMins; t += intervalMinutes) {
    const segStart = t;
    const segEnd = t + intervalMinutes;

    const countInSegment = activeBookings.filter((b) => {
      const bStart = timeToMinutes(b.start_time);
      const bEnd = timeToMinutes(b.end_time);
      return bStart < segEnd && bEnd > segStart;
    }).length;

    if (countInSegment > peakCount) {
      peakCount = countInSegment;
    }
  }

  const isFull = !isUnlimited && peakCount >= capacityLimit;
  const remainingCapacity = isUnlimited ? null : Math.max(0, capacityLimit - peakCount);

  return {
    isUnlimited,
    maxCapacity: capacityLimit,
    peakCount,
    isFull,
    remainingCapacity,
    isAvailable: !isFull,
  };
}

/**
 * 30분 단위 블록 시작 시간 목록을 연속된 시간 범위(구간) 목록으로 변환
 * e.g. ["13:00", "13:30", "16:00", "16:30", "17:00"]
 *   -> [
 *        { startTime: "13:00", endTime: "14:00", durationMinutes: 60, startMins: 780, endMins: 840 },
 *        { startTime: "16:00", endTime: "17:30", durationMinutes: 90, startMins: 960, endMins: 1050 }
 *      ]
 */
export function blocksToRanges(blockStartTimes = []) {
  if (!blockStartTimes || blockStartTimes.length === 0) return [];

  const sortedMins = [...new Set(blockStartTimes.map(timeToMinutes))].sort((a, b) => a - b);
  if (sortedMins.length === 0) return [];

  const ranges = [];
  let currentStart = sortedMins[0];
  let currentEnd = sortedMins[0] + 30;

  for (let i = 1; i < sortedMins.length; i++) {
    const min = sortedMins[i];
    if (min === currentEnd) {
      currentEnd = min + 30;
    } else {
      ranges.push({
        startTime: minutesToTime(currentStart),
        endTime: minutesToTime(currentEnd),
        startMins: currentStart,
        endMins: currentEnd,
        durationMinutes: currentEnd - currentStart,
        label: `${minutesToTime(currentStart)} ~ ${minutesToTime(currentEnd)}`,
      });
      currentStart = min;
      currentEnd = min + 30;
    }
  }

  ranges.push({
    startTime: minutesToTime(currentStart),
    endTime: minutesToTime(currentEnd),
    startMins: currentStart,
    endMins: currentEnd,
    durationMinutes: currentEnd - currentStart,
    label: `${minutesToTime(currentStart)} ~ ${minutesToTime(currentEnd)}`,
  });

  return ranges;
}

/**
 * 다중 구간 요약 텍스트 포맷팅 (1차, 2차 접두사 제거 및 깔끔한 표현)
 * e.g. "10:00~12:00 (2시간) + 13:30~14:00 (30분) [총 2시간 30분]"
 */
export function formatRangesSummary(ranges = []) {
  if (!ranges || ranges.length === 0) return '';
  const totalMins = ranges.reduce((acc, r) => acc + (r.durationMinutes || 0), 0);

  if (ranges.length === 1) {
    return `${ranges[0].startTime} ~ ${ranges[0].endTime} (${formatDurationLabel(ranges[0].durationMinutes)})`;
  }

  const parts = ranges.map(
    (r) => `${r.startTime}~${r.endTime} (${formatDurationLabel(r.durationMinutes)})`
  );
  return `${parts.join(' + ')} [총 ${formatDurationLabel(totalMins)}]`;
}

/**
 * 버튼용 컴팩트 텍스트 포맷팅 (모바일 버튼 줄바꿈/과밀 방지)
 * e.g. "총 4시간 (5개 타임) 예약 신청하기"
 */
export function formatRangesButtonLabel(ranges = [], actionType = 'BOOK') {
  if (!ranges || ranges.length === 0) return '시간대를 선택해 주세요';
  const totalMins = ranges.reduce((acc, r) => acc + (r.durationMinutes || 0), 0);
  const durStr = formatDurationLabel(totalMins);
  const countStr = ranges.length > 1 ? ` (${ranges.length}개 타임)` : '';

  if (actionType === 'RESCHEDULE_REQUEST') {
    return `총 ${durStr}${countStr} 시간 변경 승인 요청`;
  }
  if (actionType === 'CHANGE') {
    return `총 ${durStr}${countStr} 예약 변경 저장하기`;
  }
  if (actionType === 'PROXY') {
    return `배정 완료 (총 ${durStr})`;
  }
  return `총 ${durStr}${countStr} 클리닉 예약 신청하기`;
}

/**
 * 대시보드 카드용 컴팩트 요약 텍스트
 * e.g. "총 4시간 (10:00~12:00, 13:30~14:00 외 3개)"
 */
export function formatBookingsCompact(bookings = []) {
  if (!bookings || bookings.length === 0) return '';
  const ranges = bookings[0]?.start_time
    ? bookings.map((b) => ({
        startTime: b.start_time,
        endTime: b.end_time,
        durationMinutes: timeToMinutes(b.end_time) - timeToMinutes(b.start_time),
      }))
    : bookings;

  const totalMins = ranges.reduce((acc, r) => acc + (r.durationMinutes || 0), 0);
  const durStr = formatDurationLabel(totalMins);

  if (ranges.length === 1) {
    return `총 ${durStr} (${ranges[0].startTime}~${ranges[0].endTime})`;
  }
  if (ranges.length <= 2) {
    return `총 ${durStr} (${ranges.map((r) => `${r.startTime}~${r.endTime}`).join(', ')})`;
  }
  return `총 ${durStr} (${ranges[0].startTime}~${ranges[0].endTime}, ${ranges[1].startTime}~${ranges[1].endTime} 외 ${ranges.length - 2}개)`;
}

/**
 * 다중 구간 전체에 대한 정원 초과 여부 검증
 */
export function checkMultipleRangesCapacity(
  ranges = [],
  bookings = [],
  maxCapacity = null,
  excludeStudentId = null,
  excludeBookingId = null
) {
  if (!ranges || ranges.length === 0) {
    return { isAvailable: false, isFull: false, minRemainingCapacity: null, isUnlimited: true };
  }

  const isUnlimited = maxCapacity === null || maxCapacity === undefined || Number(maxCapacity) <= 0;
  let isAnyFull = false;
  let minRemaining = isUnlimited ? null : Infinity;

  for (const range of ranges) {
    const check = checkRangeCapacity(
      range.startTime,
      range.endTime,
      bookings,
      maxCapacity,
      excludeStudentId,
      excludeBookingId
    );

    if (check.isFull) {
      isAnyFull = true;
    }
    if (!isUnlimited && check.remainingCapacity !== null && check.remainingCapacity < minRemaining) {
      minRemaining = check.remainingCapacity;
    }
  }

  return {
    isUnlimited,
    maxCapacity: isUnlimited ? null : Number(maxCapacity),
    isFull: isAnyFull,
    isAvailable: !isAnyFull,
    remainingCapacity: isUnlimited ? null : (minRemaining === Infinity ? 0 : minRemaining),
  };
}

/**
 * 30분 단위 구간별 실시간 예약 가능 상태 목록 반환
 */
export function generateIntervalsWithAvailability(
  startTime,
  endTime,
  bookings = [],
  maxCapacity = null,
  excludeStudentId = null,
  excludeBookingId = null
) {
  const intervals = generateTimeIntervals(startTime, endTime, 30);
  return intervals.map((interval) => {
    const check = checkRangeCapacity(
      interval.startTime,
      interval.endTime,
      bookings,
      maxCapacity,
      excludeStudentId,
      excludeBookingId
    );
    return {
      ...interval,
      ...check,
    };
  });
}

/**
 * 선생님 타임테이블 뷰용 데이터 생성
 * 도착 시간(start_time) 기준으로 해당 30분 구간에 오는 학생 목록만 깔끔하게 1번씩 표시
 */
export function generateTeacherTimetableGrid(startTime, endTime, bookings = []) {
  const intervals = generateTimeIntervals(startTime, endTime, 30);
  const activeBookings = (bookings || []).filter((b) => b.status !== 'CANCELLED');

  return intervals.map((interval) => {
    const arrivingBookings = activeBookings.filter((b) => {
      const bStart = timeToMinutes(b.start_time);
      return bStart >= interval.startMins && bStart < interval.endMins;
    });

    return {
      ...interval,
      bookings: arrivingBookings,
      count: arrivingBookings.length,
    };
  });
}

/**
 * 🎯 클리닉 일정 대상 정보(target_type, target_class_ids, target_student_ids) 메타 태그 생성
 */
export function serializeTargetMeta(targetType, targetClassIds = [], targetStudentIds = []) {
  const jsonStr = JSON.stringify({
    targetType: targetType || 'TEACHER_STUDENTS',
    targetClassIds: Array.isArray(targetClassIds) ? targetClassIds : [],
    targetStudentIds: Array.isArray(targetStudentIds) ? targetStudentIds : [],
  });
  return `[TARGET_META:${encodeURIComponent(jsonStr)}]`;
}

/**
 * 🎯 클리닉 일정의 notice에서 메타 태그를 제거한 순수 공지사항 텍스트 반환
 */
export function cleanNoticeText(notice) {
  if (!notice) return null;
  const cleaned = notice
    .replace(/\[TARGET_META:%7B[\s\S]*?%7D\]/gi, '')
    .replace(/\[TARGET_META:\{[\s\S]*?\}\]/g, '')
    .trim();
  return cleaned || null;
}

/**
 * 🎯 DB 컬럼이 없거나 호환 모드로 저장된 클리닉 일정을 완벽히 정규화
 * notice에 인코딩된 [TARGET_META:...] 가 있으면 복원하고,
 * 배열 타입 필드(target_class_ids, target_student_ids)를 안전하게 정규화
 */
export function normalizeClinicSchedule(sched) {
  if (!sched) return sched;

  let target_type = sched.target_type || null;
  let target_class_ids = sched.target_class_ids || null;
  let target_student_ids = sched.target_student_ids || null;
  let notice = sched.notice || null;

  // notice에 TARGET_META 태그가 있으면 파싱하여 우선 복원
  if (notice && typeof notice === 'string' && notice.includes('[TARGET_META:')) {
    try {
      let meta = null;
      // 1) URL-encoded 형식 우선 매칭: [TARGET_META:%7B...%7D]
      const matchEncoded = notice.match(/\[TARGET_META:(%7B[\s\S]*?%7D)\]/i);
      if (matchEncoded && matchEncoded[1]) {
        try {
          meta = JSON.parse(decodeURIComponent(matchEncoded[1]));
        } catch (e) {
          console.warn('Failed to parse encoded TARGET_META:', e);
        }
      }

      // 2) 일반 JSON 형식 대체 매칭: [TARGET_META:{...}]
      if (!meta) {
        const matchRaw = notice.match(/\[TARGET_META:(\{[\s\S]*?\})\]/);
        if (matchRaw && matchRaw[1]) {
          try {
            meta = JSON.parse(matchRaw[1]);
          } catch (e) {
            console.warn('Failed to parse raw TARGET_META:', e);
          }
        }
      }

      if (meta) {
        if (!target_type) {
          target_type = meta.targetType || meta.target_type || null;
        }
        if (!target_class_ids || (Array.isArray(target_class_ids) && target_class_ids.length === 0)) {
          target_class_ids = meta.targetClassIds || meta.target_class_ids || [];
        }
        if (!target_student_ids || (Array.isArray(target_student_ids) && target_student_ids.length === 0)) {
          target_student_ids = meta.targetStudentIds || meta.target_student_ids || [];
        }
      }
    } catch (e) {
      console.warn('Failed to parse clinic schedule TARGET_META:', e);
    }
    // 프론트엔드 및 알림 UI에 노출되지 않도록 공지사항에서 메타 태그 제거
    notice = cleanNoticeText(notice);
  }

  // target_class_ids 배열 정규화
  if (typeof target_class_ids === 'string') {
    try {
      target_class_ids = JSON.parse(target_class_ids);
    } catch {
      target_class_ids = [target_class_ids];
    }
  }
  if (!Array.isArray(target_class_ids)) {
    target_class_ids = sched.target_class_id ? [sched.target_class_id] : [];
  }

  // target_student_ids 배열 정규화
  if (typeof target_student_ids === 'string') {
    try {
      target_student_ids = JSON.parse(target_student_ids);
    } catch {
      target_student_ids = [target_student_ids];
    }
  }
  if (!Array.isArray(target_student_ids)) {
    target_student_ids = [];
  }

  // target_type 결정
  if (!target_type) {
    if (target_student_ids.length > 0) {
      target_type = 'STUDENTS';
    } else if (target_class_ids.length > 0 || sched.target_class_id) {
      target_type = 'CLASS';
    } else {
      target_type = 'TEACHER_STUDENTS';
    }
  }

  return {
    ...sched,
    notice,
    target_type,
    target_class_ids,
    target_student_ids,
  };
}

/**
 * ⏰ 한국 표준시(KST, UTC+9) 기준 오늘 날짜('YYYY-MM-DD')와 현재 시각('HH:MM') 반환
 */
export function getNowKSTDateAndTime() {
  const nowKST = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const todayStr = nowKST.toISOString().slice(0, 10);
  const currentTimeStr = nowKST.toISOString().slice(11, 16);
  return { todayStr, currentTimeStr, nowTimeStr: currentTimeStr };
}

/**
 * 🎯 클리닉 일정이 현재 시점(KST) 기준으로 아직 지나지 않은 유효한 활성 일정인지 판별
 * - 날짜가 이미 지난 일정(sched.date < todayStr)은 자동 제외
 * - 오늘 일정이라도 종료 시각(sched.end_time)이 지났으면 자동 제외
 */
export function isClinicScheduleActiveAndUpcoming(sched) {
  if (!sched || !sched.is_active || !sched.date) return false;
  const { todayStr, currentTimeStr } = getNowKSTDateAndTime();
  if (sched.date < todayStr) return false;
  if (sched.date === todayStr && sched.end_time && sched.end_time <= currentTimeStr) {
    return false;
  }
  return true;
}

/**
 * 📅 클리닉 방문 목적 3종 (테스트 / 보충 / 자습)
 */
export const CLINIC_PURPOSES = {
  TEST: {
    code: 'TEST',
    label: '테스트',
    emoji: '📝',
    desc: '주간 테스트 + 틀린문항·변형문제',
    badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  },
  SUPPLEMENT: {
    code: 'SUPPLEMENT',
    label: '보충·질문',
    emoji: '📚',
    desc: '밀린 숙제 · 질문 및 개별 보충',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
  },
  SELF_STUDY: {
    code: 'SELF_STUDY',
    label: '자습',
    emoji: '✏️',
    desc: '학원 자습 / 개인 공부',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  },
};

export const CLINIC_PURPOSE_LIST = [
  CLINIC_PURPOSES.TEST,
  CLINIC_PURPOSES.SUPPLEMENT,
  CLINIC_PURPOSES.SELF_STUDY,
];

export function normalizeClinicPurpose(raw) {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'SUPPLEMENT' || s.includes('보충') || s.includes('질문')) return 'SUPPLEMENT';
  if (s === 'SELF_STUDY' || s.includes('자습') || s.includes('공부')) return 'SELF_STUDY';
  return 'TEST';
}

export function getClinicPurposeInfo(raw) {
  return CLINIC_PURPOSES[normalizeClinicPurpose(raw)] || CLINIC_PURPOSES.TEST;
}

/**
 * 도착 시간만 선택 (귀가 시간은 당일 분량 완료 시 조교가 하원 처리 -> 타임라인에는 도착 슬롯 1칸만 표시)
 */
export const DEFAULT_CLINIC_STAY_MINUTES = 30;

export function computeArrivalEndTime(startTime, scheduleEndTime = null, stayMinutes = DEFAULT_CLINIC_STAY_MINUTES) {
  const startMins = timeToMinutes(startTime);
  let endMins = startMins + stayMinutes;
  if (scheduleEndTime) {
    const schedEnd = timeToMinutes(scheduleEndTime);
    if (schedEnd > startMins && endMins > schedEnd) {
      endMins = schedEnd;
    }
  }
  if (endMins <= startMins) endMins = startMins + 30;
  return minutesToTime(endMins);
}

/**
 * 'YYYY-MM-DD' -> 요일 인덱스 (0=월, 1=화, ..., 6=일)
 */
export function getWeekdayIndexFromDate(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) return 0;
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const jsDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun, 1=Mon..6=Sat
  return jsDay === 0 ? 6 : jsDay - 1;
}

/**
 * 시간대별 등원 예정 인원 요약 계산 (예: 15시 3명, 16시 6명, 17시 5명)
 */
export function generateHourlyOccupancySummary(startTime, endTime, bookings = []) {
  const startMins = timeToMinutes(startTime);
  const endMins = timeToMinutes(endTime);
  if (endMins <= startMins) return [];

  const activeBookings = (bookings || []).filter((b) => b.status !== 'CANCELLED');
  const startHour = Math.floor(startMins / 60);
  const endHour = Math.ceil(endMins / 60);
  const rows = [];

  for (let h = startHour; h < endHour; h++) {
    const hStart = h * 60;
    const hEnd = (h + 1) * 60;
    const arrivals = activeBookings.filter((b) => {
      const bStart = timeToMinutes(b.start_time);
      return bStart >= hStart && bStart < hEnd;
    }).length;
    rows.push({
      hour: h,
      hourLabel: `${h}시`,
      peakCount: arrivals,
      arrivals,
    });
  }
  return rows;
}

/**
 * 📅 주간 클리닉 최소 신청 시간 (호환 유지용 — 개편 후 도착시간 단일 선택제에서는 제한 없음)
 */
export const MIN_WEEKLY_CLINIC_MINUTES = 0;

export const WEEKDAY_LABELS_KO = ['월', '화', '수', '목', '금', '토', '일'];

/**
 * 🗓️ 신규 상시 클리닉(주 1회 고정 + 추가 방문) 정식 시작일 (KST YYYY-MM-DD)
 * - 이 날짜 이전(~2027-01-10): 기존 클리닉 방식 병행 (공용 상시 일정 미생성, 기존 일정과 충돌 0%)
 * - 이 날짜 이후(2027-01-11~): 신규 상시 클리닉 자동 생성 및 고정 예약 자동 배치
 */
export const NEW_CLINIC_START_DATE = '2027-01-11';

/**
 * 👨‍🏫 자습실 질문가능 담당 선생님/조교 기본 시간표 (요일별 0=월 .. 6=일)
 */
export const DEFAULT_CLINIC_DUTY_SCHEDULE = [
  // 월요일 (0)
  { dayIdx: 0, startTime: '14:00', endTime: '17:00', staffName: '진성우' },
  { dayIdx: 0, startTime: '17:00', endTime: '20:00', staffName: '이병경' },
  { dayIdx: 0, startTime: '20:00', endTime: '22:00', staffName: '장영배' },
  // 화요일 (1)
  { dayIdx: 1, startTime: '13:30', endTime: '17:30', staffName: '백혜선' },
  { dayIdx: 1, startTime: '17:30', endTime: '22:00', staffName: '장영배' },
  // 수요일 (2)
  { dayIdx: 2, startTime: '14:00', endTime: '18:00', staffName: '이병경' },
  { dayIdx: 2, startTime: '20:00', endTime: '22:00', staffName: '장영배' },
  // 목요일 (3)
  { dayIdx: 3, startTime: '13:30', endTime: '17:30', staffName: '백혜선' },
  { dayIdx: 3, startTime: '17:30', endTime: '22:00', staffName: '장영배' },
  // 금요일 (4)
  { dayIdx: 4, startTime: '14:00', endTime: '20:00', staffName: '이병경' },
  { dayIdx: 4, startTime: '20:00', endTime: '22:00', staffName: '장영배' },
];

export function getDutyStaffAtTime(dutySchedule = DEFAULT_CLINIC_DUTY_SCHEDULE, dayIdx, hhmm) {
  const list = Array.isArray(dutySchedule) && dutySchedule.length > 0 ? dutySchedule : DEFAULT_CLINIC_DUTY_SCHEDULE;
  const mins = timeToMinutes(hhmm);
  const found = list.find(
    (slot) =>
      Number(slot.dayIdx) === Number(dayIdx) &&
      mins >= timeToMinutes(slot.startTime) &&
      mins < timeToMinutes(slot.endTime)
  );
  return found?.staffName || '';
}

export function getDutyStaffBadgeStyle(staffName) {
  const name = String(staffName || '').trim();
  if (name.includes('진성우')) {
    return {
      pill: 'bg-emerald-100 text-emerald-900 border-emerald-200',
      cell: 'bg-emerald-100/90 text-emerald-950',
    };
  }
  if (name.includes('백혜선')) {
    return {
      pill: 'bg-pink-100 text-pink-900 border-pink-200',
      cell: 'bg-pink-100/90 text-pink-950',
    };
  }
  if (name.includes('이병경')) {
    return {
      pill: 'bg-sky-100 text-sky-900 border-sky-200',
      cell: 'bg-sky-100/90 text-sky-950',
    };
  }
  if (name.includes('장영배')) {
    return {
      pill: 'bg-amber-100 text-amber-950 border-amber-200',
      cell: 'bg-amber-100/90 text-amber-950',
    };
  }
  if (name.includes('문나라')) {
    return {
      pill: 'bg-purple-100 text-purple-900 border-purple-200',
      cell: 'bg-purple-100/90 text-purple-950',
    };
  }
  if (name.includes('하동희')) {
    return {
      pill: 'bg-teal-100 text-teal-900 border-teal-200',
      cell: 'bg-teal-100/90 text-teal-950',
    };
  }
  return {
    pill: 'bg-indigo-100 text-indigo-900 border-indigo-200',
    cell: 'bg-indigo-100/80 text-indigo-950',
  };
}

/**
 * 'YYYY-MM-DD' -> 해당 날짜가 속한 주(월~일) 범위 및 7일 날짜 배열 반환
 */
export function getWeekRange(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) {
    const { todayStr } = getNowKSTDateAndTime();
    return getWeekRange(todayStr);
  }
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const jsDay = dt.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const diffToMon = jsDay === 0 ? -6 : 1 - jsDay;
  const monday = new Date(Date.UTC(y, m - 1, d + diffToMon));

  const dates = [];
  for (let i = 0; i < 7; i++) {
    const cur = new Date(monday.getTime() + i * 86400000);
    dates.push(cur.toISOString().slice(0, 10));
  }
  return {
    weekStart: dates[0],
    weekEnd: dates[6],
    dates,
  };
}

/**
 * 'YYYY-MM-DD' -> 요일 한글 1글자 ('월'~'일')
 */
export function getDayOfWeekKo(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) return '';
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const jsDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const ko = ['일', '월', '화', '수', '목', '금', '토'];
  return ko[jsDay] || '';
}

/**
 * 'YYYY-MM-DD' -> '12/21 (월)'
 */
export function formatDateWithDayKo(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) return dateStr || '';
  const [, mm, dd] = String(dateStr).split('-');
  return `${Number(mm)}/${Number(dd)} (${getDayOfWeekKo(dateStr)})`;
}

/**
 * 전화번호 포맷팅 ('01012345678' -> '010-1234-5678')
 */
export function formatPhoneDisplay(phone) {
  const digits = String(phone || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return phone;
}

/**
 * 클리닉 예약의 memo JSON 및 타임스탬프/조교 인계 메모 통합 파싱
 */
export function parseBookingMeta(booking) {
  if (!booking) {
    return {
      attended_at: null,
      departed_at: null,
      paused_at: null,
      total_pause_minutes: 0,
      assistant_memo: '',
      assistant_memo_by: '',
      assistant_memo_at: null,
      purpose: 'TEST',
      is_main: false,
      one_time_moved: false,
      moved_from_date: null,
      test_score: '',
      test_note: '',
      wrong_variant_done: false,
      scored_by: '',
      scored_at: null,
    };
  }
  let meta = {};
  if (typeof booking.memo === 'string' && booking.memo.trim().startsWith('{')) {
    try {
      meta = JSON.parse(booking.memo);
    } catch {
      meta = {};
    }
  }
  return {
    attended_at: booking.attended_at || meta.attended_at || null,
    departed_at: booking.departed_at || meta.departed_at || null,
    paused_at: booking.paused_at || meta.paused_at || null,
    total_pause_minutes:
      booking.total_pause_minutes !== undefined && booking.total_pause_minutes !== null
        ? Number(booking.total_pause_minutes) || 0
        : Number(meta.total_pause_minutes) || 0,
    assistant_memo: meta.assistant_memo || '',
    assistant_memo_by: meta.assistant_memo_by || '',
    assistant_memo_at: meta.assistant_memo_at || null,
    purpose: normalizeClinicPurpose(meta.purpose || booking.subject),
    is_main: Boolean(meta.is_main),
    one_time_moved: Boolean(meta.one_time_moved),
    moved_from_date: meta.moved_from_date || null,
    test_score: meta.test_score !== undefined && meta.test_score !== null ? String(meta.test_score) : '',
    test_note: meta.test_note || '',
    wrong_variant_done: Boolean(meta.wrong_variant_done),
    scored_by: meta.scored_by || '',
    scored_at: meta.scored_at || null,
  };
}

/**
 * 기존 memo JSON에 타임스탬프/조교 인계 메모를 안전하게 병합
 */
export function mergeBookingMeta(existingMemo, patch = {}) {
  let meta = {};
  if (typeof existingMemo === 'string' && existingMemo.trim().startsWith('{')) {
    try {
      meta = JSON.parse(existingMemo);
    } catch {
      meta = {};
    }
  } else if (typeof existingMemo === 'string' && existingMemo.trim()) {
    meta.note = existingMemo.trim();
  }

  Object.entries(patch).forEach(([k, v]) => {
    if (v === null || v === undefined || v === '') {
      delete meta[k];
    } else {
      meta[k] = v;
    }
  });

  return Object.keys(meta).length > 0 ? JSON.stringify(meta) : null;
}
