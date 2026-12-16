/**
 * 📈 고등학교 수학 내신 & 모의고사 성적 추이 및 오답 체질 분석 유틸리티
 */

// 시험 구분 상수
export const EXAM_CATEGORIES = [
  { id: 'INTERNAL', label: '학교 내신 (정기고사)', shortLabel: '내신' },
  { id: 'MOCK', label: '전국 모의고사 / 학력평가', shortLabel: '모의고사' },
];

// 내신 세부 시험 시기 (중간/기말 + 학기 합산 최종 등급 지원)
export const INTERNAL_EXAM_PERIODS = [
  { id: '1_MID', label: '1학기 중간고사', shortLabel: '1-1 중간', order: 2 },
  { id: '1_FINAL', label: '1학기 기말고사', shortLabel: '1-1 기말', order: 4 },
  {
    id: '1_SEMESTER',
    label: '1학기 최종 (중간+기말 합산)',
    shortLabel: '1학기 최종',
    order: 4.5,
    isSemesterTotal: true,
  },
  { id: '2_MID', label: '2학기 중간고사', shortLabel: '2-2 중간', order: 7 },
  { id: '2_FINAL', label: '2학기 기말고사', shortLabel: '2-2 기말', order: 9 },
  {
    id: '2_SEMESTER',
    label: '2학기 최종 (중간+기말 합산)',
    shortLabel: '2학기 최종',
    order: 9.5,
    isSemesterTotal: true,
  },
];

// 모의고사 세부 시행월
export const MOCK_EXAM_PERIODS = [
  { id: 'MOCK_03', label: '3월 학력평가', shortLabel: '3월 모평', order: 1 },
  { id: 'MOCK_04', label: '4월 학력평가', shortLabel: '4월 학평', order: 2.5 },
  { id: 'MOCK_06', label: '6월 모의평가/학평', shortLabel: '6월 모평', order: 3 },
  { id: 'MOCK_07', label: '7월 학력평가', shortLabel: '7월 학평', order: 5 },
  { id: 'MOCK_09', label: '9월 모의평가/학평', shortLabel: '9월 모평', order: 6 },
  { id: 'MOCK_10', label: '10월 학력평가', shortLabel: '10월 학평', order: 8 },
  { id: 'MOCK_11', label: '11월 학평 / 수능', shortLabel: '11월/수능', order: 10 },
];

// 고등 수학 과목 목록 (2022 개정 + 2015 개정 모두 호환)
export const MATH_SUBJECTS = [
  '공통수학1',
  '공통수학2',
  '수학(상)',
  '수학(하)',
  '대수 (수학Ⅰ)',
  '미적분Ⅰ (수학Ⅱ)',
  '확률과 통계',
  '미적분 (미적분Ⅱ)',
  '기하',
  '인공지능 수학',
  '경제 수학',
  '모의고사 (공통)',
  '모의고사 (확통)',
  '모의고사 (미적분)',
  '모의고사 (기하)',
];

// 중등 수학 과목 목록 (중1~중3 내신 및 고등 선행 평가 호환)
export const MIDDLE_MATH_SUBJECTS = [
  '중1-1',
  '중1-2',
  '중2-1',
  '중2-2',
  '중3-1',
  '중3-2',
  '공통수학1',
  '공통수학2',
  '대수 (수학Ⅰ)',
];

export const ALL_MATH_SUBJECTS = Array.from(
  new Set([...MIDDLE_MATH_SUBJECTS, ...MATH_SUBJECTS])
);

// 초·중·고등 통합 학년 선택 옵션 (기존 1,2,3 데이터는 HIGH로 100% 하위 호환)
export const ELEMENTARY_GRADE_OPTIONS = [
  { code: 'E4', id: 'E4', level: 'ELEMENTARY', school_level: 'ELEMENTARY', grade: 4, school_grade: 4, label: '초4', fullLabel: '초4 (초등부)', defaultSystem: 5 },
  { code: 'E5', id: 'E5', level: 'ELEMENTARY', school_level: 'ELEMENTARY', grade: 5, school_grade: 5, label: '초5', fullLabel: '초5 (초등부)', defaultSystem: 5 },
  { code: 'E6', id: 'E6', level: 'ELEMENTARY', school_level: 'ELEMENTARY', grade: 6, school_grade: 6, label: '초6', fullLabel: '초6 (초등부)', defaultSystem: 5 },
];

export const SCHOOL_GRADE_OPTIONS = [
  { code: 'M1', id: 'M1', level: 'MIDDLE', school_level: 'MIDDLE', grade: 1, school_grade: 1, label: '중1', fullLabel: '중1 (성취평가)', defaultSystem: 5 },
  { code: 'M2', id: 'M2', level: 'MIDDLE', school_level: 'MIDDLE', grade: 2, school_grade: 2, label: '중2', fullLabel: '중2 (성취평가)', defaultSystem: 5 },
  { code: 'M3', id: 'M3', level: 'MIDDLE', school_level: 'MIDDLE', grade: 3, school_grade: 3, label: '중3', fullLabel: '중3 (성취평가)', defaultSystem: 5 },
  { code: 'H1', id: 'H1', level: 'HIGH', school_level: 'HIGH', grade: 1, school_grade: 1, label: '고1', fullLabel: '고1 (5등급제 기본)', defaultSystem: 5 },
  { code: 'H2', id: 'H2', level: 'HIGH', school_level: 'HIGH', grade: 2, school_grade: 2, label: '고2', fullLabel: '고2 (9등급제 기본)', defaultSystem: 9 },
  { code: 'H3', id: 'H3', level: 'HIGH', school_level: 'HIGH', grade: 3, school_grade: 3, label: '고3', fullLabel: '고3 (9등급제 기본)', defaultSystem: 9 },
];

export const ALL_GRADE_OPTIONS = [...ELEMENTARY_GRADE_OPTIONS, ...SCHOOL_GRADE_OPTIONS];

export function parseGradeCode(val, fallbackLevel = 'HIGH', fallbackGrade = 1) {
  if (val) {
    const s = String(val).trim().toUpperCase();
    const matched = ALL_GRADE_OPTIONS.find(
      (opt) => opt.code === s || opt.label === s || `${opt.level}_${opt.grade}` === s
    );
    if (matched) {
      return {
        grade_code: matched.code,
        school_level: matched.level,
        school_grade: matched.grade,
        label: matched.label,
        defaultSystem: matched.defaultSystem,
      };
    }
    const num = Number(val);
    const fbUpper = String(fallbackLevel || 'HIGH').toUpperCase();
    if (fbUpper === 'ELEMENTARY' && num >= 1 && num <= 6) {
      return {
        grade_code: `E${num}`,
        school_level: 'ELEMENTARY',
        school_grade: num,
        label: `초${num}`,
        defaultSystem: 5,
      };
    }
    if (num === 1 || num === 2 || num === 3) {
      const lvl = fbUpper === 'MIDDLE' ? 'MIDDLE' : 'HIGH';
      return {
        grade_code: `${lvl === 'MIDDLE' ? 'M' : 'H'}${num}`,
        school_level: lvl,
        school_grade: num,
        label: `${lvl === 'MIDDLE' ? '중' : '고'}${num}`,
        defaultSystem: lvl === 'MIDDLE' || num === 1 ? 5 : 9,
      };
    }
  }
  const fbUpper = String(fallbackLevel || 'HIGH').toUpperCase();
  if (fbUpper === 'ELEMENTARY') {
    const grd = Math.max(1, Math.min(6, Number(fallbackGrade) || 4));
    return {
      grade_code: `E${grd}`,
      school_level: 'ELEMENTARY',
      school_grade: grd,
      label: `초${grd}`,
      defaultSystem: 5,
    };
  }
  const lvl = fbUpper === 'MIDDLE' ? 'MIDDLE' : 'HIGH';
  const grd = [1, 2, 3].includes(Number(fallbackGrade)) ? Number(fallbackGrade) : 1;
  const derivedCode = `${lvl === 'MIDDLE' ? 'M' : 'H'}${grd}`;
  return {
    grade_code: derivedCode,
    school_level: lvl,
    school_grade: grd,
    label: `${lvl === 'MIDDLE' ? '중' : '고'}${grd}`,
    defaultSystem: lvl === 'MIDDLE' || grd === 1 ? 5 : 9,
  };
}

// 고등 학년 목록 (기존 호환 유지)
export const HIGH_SCHOOL_GRADES = [
  { id: 1, label: '고1' },
  { id: 2, label: '고2' },
  { id: 3, label: '고3' },
];

/**
 * 레코드 또는 프로필이 중학생(중등 시험)인지 판별
 */
export function isMiddleSchoolRecord(record) {
  if (!record) return false;
  if (record.school_level === 'MIDDLE') return true;
  if (record.school_level === 'HIGH') return false;
  if (typeof record.grade_code === 'string' && record.grade_code.toUpperCase().startsWith('M')) {
    return true;
  }
  if (typeof record.subject === 'string' && /^중[123]/.test(record.subject.trim())) {
    return true;
  }
  const schoolName = (record.school_name || '').trim();
  if (schoolName.endsWith('중') || schoolName.endsWith('중학교')) {
    return true;
  }
  return false;
}

/**
 * 중학교 성취평가제(A~E) 원점수 기준 판정
 */
export function getMiddleSchoolAchievement(rawScore) {
  if (rawScore === '' || rawScore === null || rawScore === undefined) return null;
  const s = Number(rawScore);
  if (isNaN(s)) return null;
  if (s >= 90) return 'A';
  if (s >= 80) return 'B';
  if (s >= 70) return 'C';
  if (s >= 60) return 'D';
  return 'E';
}

/**
 * 🎯 7대 오답 패인(감점 요인) 분류
 * - recoverable: true 인 항목은 '풀이 습관·실전 운영 감점'으로 분류
 * - recoverable: false 인 항목은 '개념·유형·심화 감점'으로 분류
 */
export const ERROR_REASON_CATEGORIES = [
  {
    key: 'mistake_calc',
    label: '계산·부호 실수',
    shortLabel: '계산·부호 실수',
    description: '풀이 식은 맞았으나 사칙연산, 부호, 옮겨 적기 등에서 실수한 감점',
    recoverable: true,
    groupLabel: '풀이 습관·실전 운영 감점',
    color: 'rose',
  },
  {
    key: 'mistake_cond',
    label: '문제 조건 누락',
    shortLabel: '문제 조건 누락',
    description: '정수/자연수 조건, 정의역 범위, 구하는 값 등을 놓쳐서 틀린 감점',
    recoverable: true,
    groupLabel: '풀이 습관·실전 운영 감점',
    color: 'amber',
  },
  {
    key: 'mistake_essay',
    label: '서술형 감점',
    shortLabel: '서술형 감점',
    description: '정답은 맞았거나 풀이 방향은 맞았으나 서술형 답안 작성 과정에서 감점된 점수',
    recoverable: true,
    groupLabel: '풀이 습관·실전 운영 감점',
    color: 'orange',
  },
  {
    key: 'mistake_time',
    label: '시간 배분 실패 (풀이 가능 문항)',
    shortLabel: '시간 배분 실패',
    description: '충분히 맞힐 수 있는 실력이었으나 앞 번호 시간 소모로 인해 손대지 못한 문항 감점',
    recoverable: true,
    groupLabel: '풀이 습관·실전 운영 감점',
    color: 'yellow',
  },
  {
    key: 'skill_concept',
    label: '기본 개념·공식 미숙',
    shortLabel: '기본 개념·공식 미숙',
    description: '기본 정의나 공식이 정확히 기억나지 않아 접근하지 못한 감점',
    recoverable: false,
    groupLabel: '개념·유형·심화 감점',
    color: 'indigo',
  },
  {
    key: 'skill_approach',
    label: '기본 유형 접근법 막힘',
    shortLabel: '기본 유형 접근법 막힘',
    description: '개념은 알지만 필수 유형 문제에서 어떤 식을 세워야 할지 발상을 못한 감점',
    recoverable: false,
    groupLabel: '개념·유형·심화 감점',
    color: 'blue',
  },
  {
    key: 'skill_killer',
    label: '최고난도 문제 한계',
    shortLabel: '최고난도 문제 한계',
    description: '1~2등급 변별용 최고난도 심화 추론 문항에서의 감점',
    recoverable: false,
    groupLabel: '개념·유형·심화 감점',
    color: 'purple',
  },
];

// 9등급제 누적 백분율 커트라인 (%)
export const GRADE_9_CUTOFFS = [
  { grade: 1, maxPct: 4.0, minPct: 0.0 },
  { grade: 2, maxPct: 11.0, minPct: 4.0 },
  { grade: 3, maxPct: 23.0, minPct: 11.0 },
  { grade: 4, maxPct: 40.0, minPct: 23.0 },
  { grade: 5, maxPct: 60.0, minPct: 40.0 },
  { grade: 6, maxPct: 77.0, minPct: 60.0 },
  { grade: 7, maxPct: 89.0, minPct: 77.0 },
  { grade: 8, maxPct: 96.0, minPct: 89.0 },
  { grade: 9, maxPct: 100.0, minPct: 96.0 },
];

// 5등급제 (2022 개정 고교학점제 내신) 누적 백분율 커트라인 (%)
export const GRADE_5_CUTOFFS = [
  { grade: 1, maxPct: 10.0, minPct: 0.0 },
  { grade: 2, maxPct: 34.0, minPct: 10.0 },
  { grade: 3, maxPct: 66.0, minPct: 34.0 },
  { grade: 4, maxPct: 90.0, minPct: 66.0 },
  { grade: 5, maxPct: 100.0, minPct: 90.0 },
];

/**
 * 표준정규분포 Z-점수 계산
 * Z = (원점수 - 평균) / 표준편차
 */
export function calculateZScore(rawScore, mean, stdDev) {
  if (rawScore === '' || rawScore === null || rawScore === undefined) return null;
  if (mean === '' || mean === null || mean === undefined) return null;
  if (stdDev === '' || stdDev === null || stdDev === undefined) return null;
  const s = Number(rawScore);
  const m = Number(mean);
  const sd = Number(stdDev);
  if (isNaN(s) || isNaN(m) || isNaN(sd) || sd <= 0) return null;
  return Number(((s - m) / sd).toFixed(2));
}

/**
 * 표준정규분포 Z-점수를 상위 누적 백분율(Top %)로 변환
 * (Abramowitz & Stegun 근사식 사용, 오차 < 7.5e-8)
 * 예: Z = +2.0 -> 상위 2.28%, Z = 0 -> 상위 50.0%
 */
export function zScoreToTopPercent(z) {
  if (z === null || z === undefined || isNaN(Number(z))) return null;
  const x = Number(z);
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.sqrt(2.0);

  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;

  const t = 1.0 / (1.0 + p * absX);
  const y =
    1.0 -
    (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t) *
      Math.exp(-absX * absX);

  const erf = sign * y;
  const cdf = 0.5 * (1.0 + erf); // 하위 누적 확률
  const topPercent = (1.0 - cdf) * 100; // 상위 누적 백분율(%)
  return Number(Math.max(0.01, Math.min(99.99, topPercent)).toFixed(2));
}

/**
 * 상위 누적 백분율(Top %)로 예상 등급 계산
 */
export function topPercentToGrade(topPct, gradeSystem = 9) {
  if (topPct === null || topPct === undefined || isNaN(Number(topPct))) return null;
  const pct = Number(topPct);
  const cutoffs = Number(gradeSystem) === 5 ? GRADE_5_CUTOFFS : GRADE_9_CUTOFFS;
  for (const c of cutoffs) {
    if (pct <= c.maxPct) return c.grade;
  }
  return cutoffs[cutoffs.length - 1].grade;
}

/**
 * 🎯 등수(석차)/전교생수 또는 백분위/Z점수를 기반으로 등급(Grade) 자동 산출
 * + 동점자(중간석차) 예외 또는 등수 미발표 시 선생님의 수동/예상 등급(manual_grade) 보정 지원
 */
export function calculateAutoGrade(examInput, gradeSystem = 9) {
  if (!examInput) return { grade: null, autoGrade: null, topPct: null, source: null, isManualOverride: false };

  const isMock = examInput.exam_category === 'MOCK';
  const sys = isMock ? 9 : Number(gradeSystem) === 5 ? 5 : 9;
  const cutoffs = sys === 5 ? GRADE_5_CUTOFFS : GRADE_9_CUTOFFS;

  const rank =
    examInput.rank !== '' && examInput.rank !== null && examInput.rank !== undefined
      ? Number(examInput.rank)
      : null;
  const tiedCountRaw =
    examInput.tied_count !== '' && examInput.tied_count !== null && examInput.tied_count !== undefined
      ? Number(examInput.tied_count)
      : null;
  const tiedCount = tiedCountRaw !== null && !isNaN(tiedCountRaw) && tiedCountRaw > 1 ? Math.floor(tiedCountRaw) : null;
  const effectiveRank =
    rank !== null && !isNaN(rank) && rank > 0
      ? tiedCount
        ? Number((rank + (tiedCount - 1) / 2).toFixed(1))
        : rank
      : null;
  const totalStudents =
    examInput.total_students !== '' &&
    examInput.total_students !== null &&
    examInput.total_students !== undefined
      ? Number(examInput.total_students)
      : null;

  let autoGrade = null;
  let topPct = null;
  let maxRankForGrade = null;
  let autoSource = null;

  // 1) 내신: 등수(rank, 동석차수 중간석차 보정 포함)와 전교생수(total_students)가 입력된 경우 즉시 등급 자동 계산
  if (
    !isMock &&
    effectiveRank !== null &&
    totalStudents !== null &&
    effectiveRank > 0 &&
    totalStudents > 0 &&
    rank <= totalStudents
  ) {
    topPct = Number(((effectiveRank / totalStudents) * 100).toFixed(2));
    for (const c of cutoffs) {
      const cutRank = Math.round((totalStudents * c.maxPct) / 100);
      if (effectiveRank <= cutRank || topPct <= c.maxPct) {
        autoGrade = c.grade;
        maxRankForGrade = cutRank;
        autoSource = tiedCount ? 'RANK_TIED' : 'RANK';
        break;
      }
    }
    if (!autoGrade) {
      autoGrade = cutoffs[cutoffs.length - 1].grade;
      autoSource = tiedCount ? 'RANK_TIED' : 'RANK';
    }
  }

  // 2) 모의고사: 백분위(percentile)가 입력된 경우 자동 등급 계산
  const percentile =
    examInput.percentile !== '' && examInput.percentile !== null && examInput.percentile !== undefined
      ? Number(examInput.percentile)
      : null;
  if (autoGrade === null && isMock && percentile !== null && !isNaN(percentile) && percentile > 0 && percentile <= 100) {
    topPct = Number(Math.max(0.1, 100 - percentile).toFixed(2));
    autoGrade = topPercentToGrade(topPct, 9);
    autoSource = 'PERCENTILE';
  }

  // 3) 내신에서 등수는 아직 없지만 원점수 + 평균 + 표준편차가 모두 입력된 경우 Z점수 기반 예상 등급 산출
  if (autoGrade === null) {
    const z = calculateZScore(examInput.raw_score, examInput.school_mean, examInput.school_std_dev);
    if (z !== null) {
      topPct = zScoreToTopPercent(z);
      autoGrade = topPercentToGrade(topPct, sys);
      autoSource = 'Z_SCORE';
    }
  }

  // 4) 선생님 수동/예상 등급 보정값(manual_grade)이 명시적으로 설정된 경우 우선 적용
  //    (동점자 중간석차로 인해 자동 등급과 실제 성적표 등급이 다르거나, 등수 발표 전 가채점 예상 등급을 지정한 경우)
  const manualGrade =
    examInput.manual_grade !== '' &&
    examInput.manual_grade !== null &&
    examInput.manual_grade !== undefined
      ? Number(examInput.manual_grade)
      : null;

  if (manualGrade !== null && !isNaN(manualGrade) && manualGrade >= 1 && manualGrade <= 9) {
    return {
      grade: manualGrade,
      autoGrade,
      topPct,
      maxRankForGrade,
      tiedCount,
      effectiveRank,
      source: autoGrade && autoGrade !== manualGrade ? 'MANUAL_OVERRIDE' : 'MANUAL_ESTIMATE',
      isManualOverride: true,
    };
  }

  if (autoGrade !== null) {
    return {
      grade: autoGrade,
      autoGrade,
      topPct,
      maxRankForGrade,
      tiedCount,
      effectiveRank,
      source: autoSource,
      isManualOverride: false,
    };
  }

  // 5) 기존에 저장된 등급이 있는 경우 fallback
  const fallbackGrade =
    examInput.grade !== '' && examInput.grade !== null && examInput.grade !== undefined
      ? Number(examInput.grade)
      : null;

  return {
    grade: fallbackGrade,
    autoGrade: null,
    topPct: null,
    maxRankForGrade: null,
    source: fallbackGrade ? 'MANUAL' : null,
    isManualOverride: false,
  };
}

/**
 * 🎯 잠재 실력 점수(실수 보정 점수) 및 잠재 등급 분석
 */
export function analyzePotentialPerformance(examRecord, gradeSystem = 9) {
  if (
    examRecord?.raw_score === '' ||
    examRecord?.raw_score === null ||
    examRecord?.raw_score === undefined
  ) {
    return null;
  }
  const rawScore = Number(examRecord.raw_score);
  if (isNaN(rawScore)) return null;

  const breakdown = examRecord?.error_breakdown || {};
  const mistakeCalc = Number(breakdown.mistake_calc) || 0;
  const mistakeCond = Number(breakdown.mistake_cond) || 0;
  const mistakeEssay = Number(breakdown.mistake_essay) || 0;
  const mistakeTime = Number(breakdown.mistake_time) || 0;

  const skillConcept = Number(breakdown.skill_concept) || 0;
  const skillApproach = Number(breakdown.skill_approach) || 0;
  const skillKiller = Number(breakdown.skill_killer) || 0;

  // 풀이 습관·실전 운영 감점 합계
  const recoverableLost = Number(
    (mistakeCalc + mistakeCond + mistakeEssay + mistakeTime).toFixed(1)
  );
  // 개념·유형·심화 감점 합계
  const skillLost = Number((skillConcept + skillApproach + skillKiller).toFixed(1));
  const totalRecordedLost = Number((recoverableLost + skillLost).toFixed(1));

  // 실제 100점 만점 대비 총 감점 및 미분류 감점
  const totalActualLost = Number(Math.max(0, 100 - rawScore).toFixed(1));
  const unclassifiedLost = Number((totalActualLost - totalRecordedLost).toFixed(1));

  // 잠재 실력 점수 (최대 100점)
  const potentialScore = Number(Math.min(100, rawScore + recoverableLost).toFixed(1));

  // 평균·표준편차가 있으면 잠재 Z점수 및 잠재 등급 시뮬레이션
  const potentialZ = calculateZScore(
    potentialScore,
    examRecord?.school_mean,
    examRecord?.school_std_dev
  );
  let potentialTopPct = null;
  let potentialGrade = examRecord?.grade ? Number(examRecord.grade) : null;

  if (potentialZ !== null) {
    potentialTopPct = zScoreToTopPercent(potentialZ);
    const estGrade = topPercentToGrade(
      potentialTopPct,
      examRecord?.exam_category === 'MOCK' ? 9 : gradeSystem
    );
    if (estGrade !== null) {
      potentialGrade = examRecord?.grade
        ? Math.min(Number(examRecord.grade), estGrade)
        : estGrade;
    }
  }

  return {
    rawScore,
    potentialScore,
    recoverableLost,
    skillLost,
    totalRecordedLost,
    totalActualLost,
    unclassifiedLost,
    potentialZ,
    potentialTopPct,
    potentialGrade,
    breakdown: {
      mistake_calc: mistakeCalc,
      mistake_cond: mistakeCond,
      mistake_essay: mistakeEssay,
      mistake_time: mistakeTime,
      skill_concept: skillConcept,
      skill_approach: skillApproach,
      skill_killer: skillKiller,
    },
  };
}

/**
 * 🎯 '꽉 찬 등급 vs 턱걸이 등급' 정밀 위치 분석기
 */
export function analyzeGradePosition(examRecord, gradeSystem = 9) {
  if (!examRecord) return null;

  const isMiddle = isMiddleSchoolRecord(examRecord);
  const isMock = examRecord.exam_category === 'MOCK';
  const effectiveSystem = isMiddle ? 5 : isMock ? 9 : Number(gradeSystem) === 5 ? 5 : 9;
  const cutoffs = effectiveSystem === 5 ? GRADE_5_CUTOFFS : GRADE_9_CUTOFFS;

  const rank =
    examRecord.rank !== '' && examRecord.rank !== null && examRecord.rank !== undefined
      ? Number(examRecord.rank)
      : null;
  const tiedCountRaw =
    examRecord.tied_count !== '' &&
    examRecord.tied_count !== null &&
    examRecord.tied_count !== undefined
      ? Number(examRecord.tied_count)
      : null;
  const tiedCount =
    tiedCountRaw !== null && !isNaN(tiedCountRaw) && tiedCountRaw > 1
      ? Math.floor(tiedCountRaw)
      : null;
  const effectiveRank =
    rank !== null && !isNaN(rank) && rank > 0
      ? tiedCount
        ? Number((rank + (tiedCount - 1) / 2).toFixed(1))
        : rank
      : null;
  const totalStudents =
    examRecord.total_students !== '' &&
    examRecord.total_students !== null &&
    examRecord.total_students !== undefined
      ? Number(examRecord.total_students)
      : null;
  const gradeCutoffRanks = getGradeCutoffRanks(totalStudents, effectiveSystem);
  const percentile =
    examRecord.percentile !== '' &&
    examRecord.percentile !== null &&
    examRecord.percentile !== undefined
      ? Number(examRecord.percentile)
      : null;

  const zScore = calculateZScore(
    examRecord.raw_score,
    examRecord.school_mean,
    examRecord.school_std_dev
  );

  // 1순위: 실제 석차(동석차 중간석차 보정 포함)/수강자수 기반 상위 %
  // 2순위: 모의고사 백분위 기반 상위 % (100 - 백분위)
  // 3순위: Z점수 기반 정규분포 상위 %
  let topPct = null;
  let pctSource = '';

  if (
    effectiveRank !== null &&
    totalStudents !== null &&
    effectiveRank > 0 &&
    totalStudents > 0 &&
    rank <= totalStudents
  ) {
    topPct = Number(((effectiveRank / totalStudents) * 100).toFixed(2));
    pctSource = tiedCount ? `중간석차(${effectiveRank}등) 기준` : '실제 석차 기준';
  } else if (isMock && percentile !== null && !isNaN(percentile) && percentile > 0 && percentile <= 100) {
    topPct = Number(Math.max(0.1, 100 - percentile).toFixed(2));
    pctSource = '모의고사 백분위 기준';
  } else if (zScore !== null) {
    topPct = zScoreToTopPercent(zScore);
    pctSource = '표준편차(Z점수) 추정';
  }

  // ============================================================================
  // 🏫 중학교 내신(지필·단원평가) 전용: 성취도(A~E) + 고교 5등급제 진학 예상 등급 진단
  // ============================================================================
  if (isMiddle && !isMock) {
    const rawScoreNum =
      examRecord.raw_score !== '' &&
      examRecord.raw_score !== null &&
      examRecord.raw_score !== undefined
        ? Number(examRecord.raw_score)
        : null;
    const achievement = getMiddleSchoolAchievement(rawScoreNum);
    const projectedHighGrade =
      topPct !== null
        ? topPercentToGrade(topPct, 5)
        : examRecord.grade
        ? Number(examRecord.grade)
        : null;

    if (!achievement) {
      return {
        isMiddle: true,
        isMiddleSchool: true,
        achievement: null,
        projectedHighGrade,
        topPct,
        pctSource,
        zScore,
        actualGrade: projectedHighGrade,
        statusBadge: null,
        message: null,
        progressInBand: 50,
      };
    }

    let statusType = 'STABLE';
    let statusBadge = `성취도 ${achievement}`;
    let message = '';
    let progressInBand = 65;

    if (achievement === 'A') {
      if (topPct !== null) {
        progressInBand = Math.round(Math.max(10, Math.min(98, 100 - topPct * 2.2)));
        if (topPct <= 10) {
          statusType = 'FULL';
          statusBadge = `성취도 A · 고교 1등급권 (상위 ${topPct}%)`;
          message = `중학교 성취도 A 중에서도 최상위권(상위 ${topPct}%)인 '꽉 찬 A'입니다. 현재 실력을 유지하면 고등학교(5등급제) 진학 시에도 1등급(상위 10% 이내) 진입이 유력합니다.`;
        } else if (topPct <= 24) {
          statusType = 'STABLE';
          statusBadge = `성취도 A · 고교 2등급권 (상위 ${topPct}%)`;
          message = `성취도 A를 달성했으나 고등학교 5등급제 기준으로는 2등급권(상위 ${topPct}%)입니다. 고교 1등급(상위 10% 이내) 진입을 위해 실수 감점을 줄여 96~100점을 목표로 해야 합니다.`;
        } else {
          statusType = 'EDGE';
          statusBadge = `턱걸이 A · 고교 ${projectedHighGrade || 3}등급 주의`;
          message = `중학교 절대평가 기준은 A(90점 이상)이나, 상대적 석차는 상위 ${topPct}%로 고등학교 진학 시 ${
            projectedHighGrade || 3
          }등급으로 하락할 수 있는 '턱걸이 A' 구간입니다. 90점대 안주에 주의하고 감점 요인을 반드시 잡아야 합니다.`;
        }
      } else {
        if (rawScoreNum >= 96) {
          statusType = 'FULL';
          progressInBand = 88;
          statusBadge = '성취도 A (최상위 안정권)';
          message =
            '96점 이상의 안정적인 성취도 A입니다. 학교 평균·표준편차를 입력하면 고교 진학 시 예상 등급(상위 %)이 정밀 산출됩니다.';
        } else {
          statusType = 'EDGE';
          progressInBand = 45;
          statusBadge = '성취도 A (고교 진학 대비 점검)';
          message =
            '성취도 A(90점 이상)이나 중학교 A 비율(통상 30% 내외) 특성상 90점 초반은 고교 진학 시 2~3등급이 될 수 있습니다. 학교 평균·표준편차를 입력하면 정확한 상대 위치가 분석됩니다.';
        }
      }
    } else {
      const ptsToA = rawScoreNum !== null ? Number(Math.max(0, 90 - rawScoreNum).toFixed(1)) : 0;
      statusType = 'EDGE';
      progressInBand = Math.round(Math.max(10, Math.min(80, (rawScoreNum || 50) - 10)));
      statusBadge =
        topPct !== null && projectedHighGrade
          ? `성취도 ${achievement} · 고교 ${projectedHighGrade}등급권`
          : `성취도 ${achievement} (A까지 -${ptsToA}점)`;
      message = `중학교 1차 목표인 성취도 A(90점)까지 ${ptsToA}점 부족합니다.${
        topPct !== null && projectedHighGrade
          ? ` (현재 상위 ${topPct}%, 고교 5등급제 환산 ${projectedHighGrade}등급권)`
          : ''
      } 기본 개념·유형 완성과 풀이습관 교정으로 우선 90점(A) 이상 진입이 필요합니다.`;
    }

    return {
      isMiddle: true,
      isMiddleSchool: true,
      achievement,
      projectedHighGrade,
      topPct,
      pctSource,
      zScore,
      actualGrade: projectedHighGrade,
      statusType,
      statusBadge,
      message,
      progressInBand,
      bandMinPct: 0,
      bandMaxPct: 30,
    };
  }

  // ============================================================================
  // 🎓 고등학교 내신·모의고사 (및 중학생의 고교 모의고사 응시)
  // ============================================================================
  const autoRes = calculateAutoGrade(examRecord, effectiveSystem);
  const actualGrade =
    Number(examRecord.grade) ||
    autoRes.grade ||
    (topPct !== null ? topPercentToGrade(topPct, effectiveSystem) : null);

  if (!actualGrade) {
    return {
      isMiddle: false,
      isMiddleSchool: false,
      topPct,
      pctSource,
      zScore,
      actualGrade: null,
      statusBadge: null,
      message: null,
      progressInBand: 50,
    };
  }

  const band = cutoffs.find((c) => c.grade === actualGrade);
  if (!band || topPct === null) {
    return {
      isMiddle: false,
      isMiddleSchool: false,
      topPct,
      pctSource,
      zScore,
      actualGrade,
      statusType: 'STABLE',
      statusBadge: autoRes.isManualOverride
        ? `${actualGrade}등급 (직접 지정)`
        : `${actualGrade}등급`,
      message:
        '석차(전교생 수) 또는 학교 평균·표준편차를 입력하면 등급 내 상세 위치(꽉 찬 등급/턱걸이)가 정밀 분석됩니다.',
      progressInBand: 50,
      bandMinPct: band ? band.minPct : 0,
      bandMaxPct: band ? band.maxPct : 100,
    };
  }

  // 동점자(중간석차) 예외로 인해 등수 비율상 등급과 실제 성적표 등급이 다른 경우 별도 안내
  if (autoRes.isManualOverride && autoRes.autoGrade && autoRes.autoGrade !== actualGrade) {
    return {
      isMiddle: false,
      isMiddleSchool: false,
      topPct,
      pctSource,
      zScore,
      actualGrade,
      statusType: 'EDGE',
      statusBadge: `성적표 ${actualGrade}등급 (석차 상위 ${topPct}%)`,
      message: `단순 석차 비율(상위 ${topPct}%)은 ${autoRes.autoGrade}등급 구간이나, 동점자(중간석차) 반영 등으로 실제 성적표 기준 ${actualGrade}등급으로 보정되었습니다.`,
      progressInBand: 85,
      bandMinPct: band.minPct,
      bandMaxPct: band.maxPct,
    };
  }

  const bandWidth = band.maxPct - band.minPct;
  const clampedPct = Math.max(band.minPct, Math.min(band.maxPct, topPct));
  const positionRatio = bandWidth > 0 ? ((band.maxPct - clampedPct) / bandWidth) * 100 : 50;
  const progressInBand = Math.round(Math.max(5, Math.min(98, positionRatio)));

  // 상위 등급 컷까지 남은 % 및 인원수
  const upperGrade = actualGrade > 1 ? actualGrade - 1 : null;
  const upperCutPct = band.minPct;
  const pctToUpper = upperGrade ? Number(Math.max(0, topPct - upperCutPct).toFixed(2)) : 0;

  let ranksToUpper = null;
  if (upperGrade && effectiveRank > 0 && totalStudents > 0) {
    const upperCutRank = Math.round((upperCutPct / 100) * totalStudents);
    ranksToUpper = Math.max(1, Math.ceil(effectiveRank - upperCutRank));
  }

  let statusType = 'STABLE'; // FULL (꽉 찬), STABLE (안정), EDGE (턱걸이)
  let statusBadge = `안정권 ${actualGrade}등급`;
  let message = '';

  if (actualGrade === 1) {
    if (topPct <= band.maxPct * 0.4) {
      statusType = 'FULL';
      statusBadge = `최상위 1등급 (상위 ${topPct}%)`;
      message = `전교 최상위권의 안정적인 1등급입니다.`;
    } else {
      statusType = 'STABLE';
      statusBadge = `1등급 유지 (상위 ${topPct}%)`;
      message = `1등급 커트라인(${band.maxPct}%) 안쪽에 안정적으로 진입해 있습니다.`;
    }
  } else if (positionRatio >= 68) {
    statusType = 'FULL';
    statusBadge = `상위권 ${actualGrade}등급 (${upperGrade}등급 근접)`;
    if (ranksToUpper !== null) {
      message = `${upperGrade}등급 커트라인(상위 ${upperCutPct}%)까지 단 ${ranksToUpper}명(${pctToUpper}%) 차이입니다. 1~2문항 추가 득점 시 ${upperGrade}등급 진입이 가능합니다.`;
    } else {
      message = `상위 ${topPct}%로 ${actualGrade}등급 중 최상단입니다. ${upperGrade}등급 컷(${upperCutPct}%)까지 ${pctToUpper}% 남았습니다.`;
    }
  } else if (positionRatio <= 28) {
    statusType = 'EDGE';
    statusBadge = `턱걸이 ${actualGrade}등급 (유지 주의)`;
    const marginToLower = Number(Math.max(0, band.maxPct - topPct).toFixed(2));
    message = `${actualGrade}등급 하위 커트라인(${band.maxPct}%)과의 여유가 ${marginToLower}%로 좁습니다. 감점 요인을 보완해 안정권으로 올려야 합니다.`;
  } else {
    statusType = 'STABLE';
    statusBadge = `안정권 ${actualGrade}등급`;
    if (ranksToUpper !== null) {
      message = `${actualGrade}등급 구간(${band.minPct}%~${band.maxPct}%) 중반에 위치해 있으며, ${upperGrade}등급 진입까지는 ${ranksToUpper}명(${pctToUpper}%) 단축이 필요합니다.`;
    } else {
      message = `${actualGrade}등급 구간(${band.minPct}%~${band.maxPct}%) 내에서 중상위 위치를 유지 중입니다.`;
    }
  }

  return {
    isMiddle: false,
    isMiddleSchool: false,
    topPct,
    pctSource,
    zScore,
    actualGrade,
    statusType,
    statusBadge,
    message,
    progressInBand,
    upperGrade,
    upperCutPct,
    pctToUpper,
    ranksToUpper,
    tiedCount,
    effectiveRank,
    gradeCutoffRanks,
    bandMinPct: band.minPct,
    bandMaxPct: band.maxPct,
  };
}

/**
 * 🔍 직전 동종 시험(내신↔내신, 모의↔모의) 찾기
 * - 내신과 모의고사가 서로 섞여서 비교되지 않도록 철저히 분리
 * - 중간/기말 지필고사는 지필고사끼리, 학기 최종(합산)은 학기 최종끼리 비교하여 합산 데이터 중복 비교 방지
 * - 고2·고3 복수 과목 수강 시: 같은 시험 시기끼리는 비교하지 않고 동일 과목의 직전 시험을 1순위로 매칭
 */
export function findPreviousComparableExam(allSortedExams, targetExam) {
  if (!targetExam || !Array.isArray(allSortedExams) || allSortedExams.length < 2) {
    return null;
  }

  const targetIdx = allSortedExams.findIndex((e) => e.id === targetExam.id);
  const candidatesBefore =
    targetIdx >= 0
      ? allSortedExams.slice(0, targetIdx)
      : allSortedExams.filter((e) => getExamSortOrder(e) < getExamSortOrder(targetExam));

  // 1. 반드시 같은 시험 종류(INTERNAL끼리, MOCK끼리)만 후보로 제한
  const sameCategoryBefore = candidatesBefore.filter(
    (e) => e.exam_category === targetExam.exam_category
  );

  if (sameCategoryBefore.length === 0) return null;

  if (targetExam.exam_category === 'INTERNAL') {
    const isTargetSemesterTotal =
      targetExam.exam_period === '1_SEMESTER' || targetExam.exam_period === '2_SEMESTER';

    // 지필고사(중간·기말)는 지필고사끼리만 비교하고, 학기 최종(합산)은 학기 최종끼리만 비교
    const sameTypeBefore = sameCategoryBefore.filter((e) => {
      const isCandSemesterTotal =
        e.exam_period === '1_SEMESTER' || e.exam_period === '2_SEMESTER';
      return isCandSemesterTotal === isTargetSemesterTotal;
    });

    const pool = sameTypeBefore.length > 0 ? sameTypeBefore : sameCategoryBefore;

    // 같은 시기(같은 연도·학년·시험기간)의 다른 선택과목은 '직전 시험'이 아니므로 제외
    const strictlyEarlierPeriod = pool.filter(
      (e) =>
        !(
          Number(e.exam_year) === Number(targetExam.exam_year) &&
          Number(e.school_grade) === Number(targetExam.school_grade) &&
          e.exam_period === targetExam.exam_period
        )
    );

    if (strictlyEarlierPeriod.length === 0) return null;

    // 동일 과목(예: 대수 1-1 중간 -> 대수 1-1 기말)이 있으면 최우선 매칭
    const sameSubjectEarlier = strictlyEarlierPeriod.filter(
      (e) => (e.subject || '').trim() === (targetExam.subject || '').trim()
    );
    if (sameSubjectEarlier.length > 0) {
      return sameSubjectEarlier[sameSubjectEarlier.length - 1];
    }

    return strictlyEarlierPeriod[strictlyEarlierPeriod.length - 1];
  }

  // 모의고사는 바로 직전 모의고사와 비교
  return sameCategoryBefore[sameCategoryBefore.length - 1];
}

/**
 * 🎯 7대 오답 감점 요인별 핵심 실천 처방 가이드 (한눈에 읽히는 1문장 실전 코칭)
 */
export const ERROR_PRESCRIPTION_GUIDE = {
  mistake_calc: {
    key: 'mistake_calc',
    label: '계산·부호 실수',
    shortLabel: '계산·부호 실수',
    action:
      '암산으로 식을 건너뛰지 말고 등호(=) 기준 줄 맞춰 풀이하는 습관을 고정하고, 전개·이항 직후 3초 부호·계수 역산 확인 루틴을 지키세요.',
  },
  mistake_cond: {
    key: 'mistake_cond',
    label: '문제 조건 누락',
    shortLabel: '문제 조건 누락',
    action:
      '문제를 읽을 때 제한 조건(정수·양수·정의역 등)에 동그라미, 최종 구하는 값에 네모 박스를 치고, 마킹 직전 조건 부합 여부를 5초간 대조하세요.',
  },
  mistake_essay: {
    key: 'mistake_essay',
    label: '서술형 감점',
    shortLabel: '서술형 감점',
    action:
      '수식만 나열하지 말고 채점 기준이 되는 필수 감점 포인트(미지수 정의, 정의역·판별식 범위 명시, 최종 결론 문장)를 한 줄씩 완결되게 작성하세요.',
  },
  mistake_time: {
    key: 'mistake_time',
    label: '시간 배분 실패 (풀이 가능 문항)',
    shortLabel: '시간 배분 실패',
    action:
      '2분 내에 풀이 시작점이 안 보이면 별표 치고 넘어가는 기준을 세우고, 종료 15분 전까지 풀 수 있는 문항의 1차 완주·마킹을 먼저 끝내세요.',
  },
  skill_concept: {
    key: 'skill_concept',
    label: '기본 개념·공식 미숙',
    shortLabel: '기본 개념·공식 미숙',
    action:
      '고난도 문제 풀이보다 교과서·기본서의 정의와 필수 공식을 백지에 직접 써보며 빈틈없이 암기하고, 대표 기본 예제를 즉각 식 세울 수 있게 반복하세요.',
  },
  skill_approach: {
    key: 'skill_approach',
    label: '기본 유형 접근법 막힘',
    shortLabel: '기본 유형 접근법 막힘',
    action:
      '틀린 유형은 "문제에 [어떤 조건]이 나오면 → 첫 줄에 [어떤 식·그래프]를 세운다"는 접근 공식을 한 줄로 정리하고 변형 문제를 3회독 자력으로 풀이하세요.',
  },
  skill_killer: {
    key: 'skill_killer',
    label: '최고난도 문제 한계',
    shortLabel: '최고난도 문제 한계',
    action:
      '해설지를 바로 보지 말고 15분 이상 조건 쪼개기·그래프 개형 추론·경우 나누기를 직접 시도한 뒤, 막혔던 결정적 조건 해석 포인트를 오답노트에 축적하세요.',
  },
};

/**
 * 🔍 직전 동종 시험 vs 이번 시험의 오답 패인 요약 및 최우선 보완 과제(Top 1~2) 추출
 * - 장황한 나열과 모순된 문구를 없애고, 한눈에 읽히는 [핵심 총평 1줄 + 최우선 실천 과제 1~2개]만 정제해 반환합니다.
 */
export function compareErrorTrends(prevExam, currExam) {
  if (!currExam) return null;
  const currPot = analyzePotentialPerformance(currExam);
  const prevPot = prevExam ? analyzePotentialPerformance(prevExam) : null;

  const insights = [];
  const prevLabel = prevExam ? formatExamShortLabel(prevExam) : '직전 시험';

  if (!currPot) {
    return { currPot: null, prevPot, insights, topPriorities: [] };
  }

  // 이번 시험에서 실제로 감점이 발생한 항목들
  const activeCurrItems = ERROR_REASON_CATEGORIES.map((cat) => ({
    ...cat,
    guide: ERROR_PRESCRIPTION_GUIDE[cat.key],
    currVal: Number(currPot.breakdown[cat.key]) || 0,
    prevVal: prevPot ? Number(prevPot.breakdown[cat.key]) || 0 : null,
    diff:
      prevPot !== null
        ? Number(
            (
              (Number(currPot.breakdown[cat.key]) || 0) -
              (Number(prevPot.breakdown[cat.key]) || 0)
            ).toFixed(1)
          )
        : null,
  })).filter((item) => item.currVal > 0);

  // 💡 학생 점수대에 맞는 현실적 교정 우선순위 정렬:
  // 기본 개념/유형이나 풀이습관 감점 합계가 10점 이상이면, '최고난도 문제 한계(킬러)'보다 기본·주요 문항 및 습관 교정을 우선순위로 배치
  const nonKillerLost = Number(
    (currPot.totalRecordedLost - (currPot.breakdown.skill_killer || 0)).toFixed(1)
  );
  const prioritizedItems = [...activeCurrItems].sort((a, b) => {
    if (nonKillerLost >= 10) {
      if (a.key === 'skill_killer' && b.key !== 'skill_killer') return 1;
      if (b.key === 'skill_killer' && a.key !== 'skill_killer') return -1;
    }
    return b.currVal - a.currVal;
  });

  // 학생이 집중해야 할 최우선 과제 (최대 2개까지만 깔끔하게 선정)
  // - 1순위: 원장님/AI가 저장한 개인 맞춤 문구(currExam.custom_priorities[key])
  // - 2순위: 학생이 실제로 틀린 문항(currExam.wrong_items)의 번호·유형·단원을 동적으로 조합한 문구
  // - 3순위: 문항 체크가 없는 시험은 기존 기본 가이드 문구
  const customMap =
    currExam?.custom_priorities && typeof currExam.custom_priorities === 'object'
      ? currExam.custom_priorities
      : {};
  const wrongItemsList = Array.isArray(currExam?.wrong_items) ? currExam.wrong_items : [];

  const buildDynamicAction = (it) => {
    const matched = wrongItemsList.filter((w) => w?.reason_key === it.key);
    if (matched.length === 0) return it.guide.action;

    const itemSummary = matched
      .slice(0, 3)
      .map((w) => `${w.q_no}번${w.topic ? `(${w.topic})` : w.unit_tag ? `(${w.unit_tag})` : ''}`)
      .join(', ');
    const moreSuffix = matched.length > 3 ? ` 외 ${matched.length - 3}문항` : '';
    const uniqueUnits = Array.from(new Set(matched.map((w) => w.unit_tag).filter(Boolean))).slice(0, 2);
    const unitLabel = uniqueUnits.length > 0 ? `[${uniqueUnits.join(' · ')}]` : '해당 단원';

    switch (it.key) {
      case 'mistake_calc':
        return `이번 시험 ${itemSummary}${moreSuffix}에서 계산·부호 실수로 -${it.currVal}점이 감점되었습니다. ${unitLabel} 문항 풀이 시 중간 식 정리와 부호 역검산 루틴을 집중 훈련합니다.`;
      case 'mistake_cond':
        return `${itemSummary}${moreSuffix}에서 문제 조건을 놓쳐 -${it.currVal}점이 감점되었습니다. ${unitLabel} 문제의 정수·범위·정의역 조건에 밑줄을 긋고 답 확인 전 조건 재대입을 습관화합니다.`;
      case 'mistake_essay':
        return `${itemSummary}${moreSuffix}에서 서술형 부분감점(-${it.currVal}점)이 발생했습니다. ${unitLabel} 서술형은 미지수 정의·조건 범위·결론 문장 등 채점 기준 필수 단계를 빠짐없이 쓰는 훈련을 진행합니다.`;
      case 'mistake_time':
        return `${itemSummary}${moreSuffix}에서 시간 배분 실패로 -${it.currVal}점을 놓쳤습니다. 앞번호 기본 문항 풀이 시간을 단축하고, 3분 이상 막히는 문항은 표시 후 넘어가는 실전 타임어택 훈련이 필요합니다.`;
      case 'skill_concept':
        return `${itemSummary}${moreSuffix}에서 기본 개념·공식 적용이 흔들려 -${it.currVal}점이 감점되었습니다. ${unitLabel} 핵심 정의와 공식 유도 과정을 백지 테스트로 다시 다진 뒤 기본 유형을 재풀이합니다.`;
      case 'skill_approach':
        return `${itemSummary}${moreSuffix}에서 첫 풀이 접근이 막혀 -${it.currVal}점이 감점되었습니다. ${unitLabel} 필수 기출 유형의 조건별 첫 식 세우기 패턴을 정리하고 변형 문항 3회독으로 자력 해결력을 끌어올립니다.`;
      case 'skill_killer':
        return `${itemSummary}${moreSuffix} 최고난도 문항(-${it.currVal}점)에서 막혔습니다. ${unitLabel} 심화 기출의 조건 해석과 그래프·케이스 분류 전략을 단계별로 훈련해 상위권 변별력을 높입니다.`;
      default:
        return `${itemSummary}${moreSuffix} (-${it.currVal}점) 오답을 중심으로 ${unitLabel} 집중 보완을 진행합니다.`;
    }
  };

  const topPriorities = prioritizedItems.slice(0, 2).map((it, idx) => {
    const savedCustom =
      typeof customMap[it.key] === 'string' && customMap[it.key].trim()
        ? customMap[it.key].trim()
        : '';
    return {
      rank: idx + 1,
      key: it.key,
      label: it.label,
      shortLabel: it.shortLabel,
      recoverable: it.recoverable,
      currVal: it.currVal,
      prevVal: it.prevVal,
      diff: it.diff,
      action: savedCustom || buildDynamicAction(it),
      isCustom: Boolean(savedCustom),
    };
  });

  // ============================================================================
  // 1. 한눈에 들어오는 핵심 진단 요약 (최대 1~2개 간결한 문장)
  // ============================================================================
  if (prevPot && (prevPot.totalRecordedLost > 0 || currPot.totalRecordedLost > 0)) {
    const allDiffs = ERROR_REASON_CATEGORIES.map((cat) => {
      const cVal = Number(currPot.breakdown[cat.key]) || 0;
      const pVal = Number(prevPot.breakdown[cat.key]) || 0;
      return {
        ...cat,
        currVal: cVal,
        prevVal: pVal,
        diff: Number((cVal - pVal).toFixed(1)),
      };
    });

    const worstInc = [...allDiffs].filter((d) => d.diff > 0).sort((a, b) => b.diff - a.diff)[0];
    const bestDec = [...allDiffs].filter((d) => d.diff < 0).sort((a, b) => a.diff - b.diff)[0];

    if (worstInc && bestDec) {
      insights.push({
        type: 'WARNING',
        badge: '직전 시험 대비 변화',
        title: `직전(${prevLabel}) 대비 [${worstInc.shortLabel}] 감점이 ${worstInc.diff}점 증가(-${worstInc.prevVal}점→-${worstInc.currVal}점)했고, [${bestDec.shortLabel}] 감점은 ${Math.abs(bestDec.diff)}점 감소(-${bestDec.prevVal}점→-${bestDec.currVal}점)했습니다.`,
        text: `직전(${prevLabel}) 대비 [${worstInc.shortLabel}] 감점이 ${worstInc.diff}점 증가(-${worstInc.prevVal}점→-${worstInc.currVal}점)했고, [${bestDec.shortLabel}] 감점은 ${Math.abs(bestDec.diff)}점 감소(-${bestDec.prevVal}점→-${bestDec.currVal}점)했습니다.`,
      });
    } else if (worstInc) {
      insights.push({
        type: 'WARNING',
        badge: '주의 · 감점 증가',
        title: `직전(${prevLabel}) 대비 [${worstInc.label}] 감점이 -${worstInc.prevVal}점에서 -${worstInc.currVal}점으로 ${worstInc.diff}점 늘었습니다.`,
        text: `직전(${prevLabel}) 대비 [${worstInc.label}] 감점이 -${worstInc.prevVal}점에서 -${worstInc.currVal}점으로 ${worstInc.diff}점 늘었습니다.`,
      });
    } else if (bestDec) {
      insights.push({
        type: 'POSITIVE',
        badge: '개선 · 감점 감소',
        title: `직전(${prevLabel}) 대비 [${bestDec.label}] 감점을 -${bestDec.prevVal}점에서 -${bestDec.currVal}점으로 ${Math.abs(bestDec.diff)}점 줄였습니다.`,
        text: `직전(${prevLabel}) 대비 [${bestDec.label}] 감점을 -${bestDec.prevVal}점에서 -${bestDec.currVal}점으로 ${Math.abs(bestDec.diff)}점 줄였습니다.`,
      });
    }
  }

  // 2. 이번 시험 최우선 보완 포인트 요약 (Top 1~2 처방 포함)
  if (topPriorities.length > 0) {
    const p1 = topPriorities[0];
    const p2 = topPriorities[1] || null;
    const summaryTitle = p2
      ? `이번 시험 최우선 보완 과제는 [${p1.shortLabel}](-${p1.currVal}점)과 [${p2.shortLabel}](-${p2.currVal}점)입니다.`
      : `이번 시험 최우선 보완 과제는 [${p1.label}](-${p1.currVal}점)입니다.`;

    insights.push({
      type: 'ACTION',
      badge: '핵심 보완 처방',
      title: summaryTitle,
      priorities: topPriorities,
      text: `${summaryTitle} ${topPriorities
        .map((p) => `[${p.shortLabel}] ${p.action}`)
        .join(' / ')}`,
    });
  }

  return {
    currPot,
    prevPot,
    insights,
    topPriorities,
  };
}

/**
 * 시험 정렬용 타임라인 키 생성 (연도 -> 학교급·학년 -> 시기 -> 과목 순)
 */
export function getExamSortOrder(exam) {
  const year = Number(exam.exam_year) || new Date().getFullYear();
  const isElem = exam.school_level === 'ELEMENTARY' || String(exam.grade_code || '').toUpperCase().startsWith('E');
  const isMid = !isElem && isMiddleSchoolRecord(exam);
  const grade = Number(exam.school_grade) || 1;
  const effectiveGradeRank = isElem ? grade - 6 : (isMid ? 0 : 3) + grade; // 초4~6(-2~0) -> 중1~3(1~3) -> 고1~3(4~6)
  const allPeriods = [...INTERNAL_EXAM_PERIODS, ...MOCK_EXAM_PERIODS];
  const found = allPeriods.find((p) => p.id === exam.exam_period);
  const periodOrder = found ? found.order : 5;

  // 같은 시기에 2개 과목(예: 대수 + 확통) 응시 시 일관된 순서를 위한 미세 오프셋
  const subjIdx = ALL_MATH_SUBJECTS.indexOf(exam.subject);
  const subjOffset = subjIdx >= 0 ? subjIdx * 0.01 : 0.09;

  return year * 1000 + effectiveGradeRank * 100 + periodOrder + subjOffset;
}

/**
 * 시험 짧은 이름 포맷 (예: "중2 1-1 중간" 또는 "고1 1-1 중간" 또는 "고2 6월 모평")
 */
export function formatExamShortLabel(exam) {
  if (!exam) return '';
  const isElem = exam.school_level === 'ELEMENTARY' || String(exam.grade_code || '').toUpperCase().startsWith('E');
  const prefix = isElem ? '초' : isMiddleSchoolRecord(exam) ? '중' : '고';
  const allPeriods = [...INTERNAL_EXAM_PERIODS, ...MOCK_EXAM_PERIODS];
  const found = allPeriods.find((p) => p.id === exam.exam_period);
  const pLabel = found ? found.shortLabel : exam.exam_period || '시험';
  return `${prefix}${exam.school_grade || 1} ${pLabel}`;
}

// 🏷️ 수학 취약 단원/영역 태그 (시험 등록 시 선택 1~3개 지정 -> 누적 약점 분석)
export const WEAK_UNIT_TAGS = [
  '수와 연산·다항식',
  '방정식·부등식',
  '함수·그래프',
  '도형·기하',
  '경우의 수·확률',
  '수열·극한',
  '미분·적분',
  '서술형·증명',
];

/**
 * ⚠️ 내신 시험 분포 왜곡(쌍봉분포/고득점 밀집) 자동 감지
 * - 평균 + 2*표준편차 > 100 인 경우 정규분포 추정 등급이 실제 석차보다 1등급 낮게(짜게) 나올 수 있음
 */
export function detectDistortedDistribution(exam) {
  if (!exam || exam.exam_category === 'MOCK') {
    return { isDistorted: false, message: '' };
  }
  const mean = Number(exam.school_mean);
  const std = Number(exam.school_std_dev);
  if (!mean || !std || Number.isNaN(mean) || Number.isNaN(std) || std <= 0) {
    return { isDistorted: false, message: '' };
  }
  const upper2Sigma = mean + 2 * std;
  if (upper2Sigma > 100) {
    return {
      isDistorted: true,
      upper2Sigma: Number(upper2Sigma.toFixed(1)),
      message: `고득점 밀집·쌍봉 분포 시험(평균+2σ=${upper2Sigma.toFixed(1)}점>100점)으로 Z-score 추정 등급이 실제 석차보다 ±1등급 차이 날 수 있습니다.`,
    };
  }
  return { isDistorted: false, message: '' };
}

/**
 * 📝 객관식 vs 서술형 득점 패턴 분석
 * - 시험지 문항표(examPaper) 또는 오답 문항(wrong_items)으로 실제 서술형 만점(essayMax)을 계산해
 *   서술형 배점이 적은 시험(예: 12점 만점 중 11점)을 잘못 경고하지 않도록 정확히 판정합니다.
 */
export function analyzeObjectiveVsEssay(exam, examPaper = null) {
  if (!exam) return null;
  const obj = exam.objective_score !== '' && exam.objective_score !== null && exam.objective_score !== undefined ? Number(exam.objective_score) : null;
  const essay = exam.essay_score !== '' && exam.essay_score !== null && exam.essay_score !== undefined ? Number(exam.essay_score) : null;
  if (obj === null || essay === null || Number.isNaN(obj) || Number.isNaN(essay)) return null;

  const total = obj + essay;
  const essayShare = total > 0 ? Math.round((essay / total) * 100) : 0;
  const essayMistake = Number(exam.error_breakdown?.mistake_essay) || 0;

  // 실제 서술형 만점 추정 (1순위: 연결된 시험지 문항표, 2순위: wrong_items 서술형 감점 합산)
  let essayMax = null;
  if (examPaper && Array.isArray(examPaper.questions)) {
    const sum = examPaper.questions
      .filter((q) => q?.q_type === 'ESSAY')
      .reduce((acc, q) => acc + (Number(q.points) || 0), 0);
    if (sum > 0) essayMax = Number(sum.toFixed(1));
  }
  if (essayMax === null && Array.isArray(exam.wrong_items) && exam.wrong_items.length > 0) {
    const essayLost = exam.wrong_items
      .filter((w) => w?.q_type === 'ESSAY')
      .reduce((acc, w) => acc + (Number(w.lost_points) || 0), 0);
    if (essayLost > 0) {
      essayMax = Number((essay + essayLost).toFixed(1));
    }
  }

  let badge = '균형 득점';
  let summary = `객관식 ${obj}점 + 서술형 ${essay}점 (서술형 비중 ${essayShare}%)`;

  if (essayMax !== null && essayMax > 0) {
    const essayRate = Math.min(100, Math.round((essay / essayMax) * 100));
    if (essayRate >= 85 && essayMistake < 4) {
      badge = '✅ 서술형 강점';
      summary = `서술형 ${essay}/${essayMax}점 (득점률 ${essayRate}%)으로 서술형을 매우 안정적으로 득점했습니다.`;
    } else if (essayRate < 60 || essayMistake >= 4) {
      badge = '⚠️ 서술형 집중 보완';
      summary = `서술형 ${essay}/${essayMax}점 (득점률 ${essayRate}%${essayMistake > 0 ? `, 서술형 감점 -${essayMistake}점` : ''})으로 손실이 큽니다. 채점 기준 필수 문장·풀이 과정 작성을 훈련해야 합니다.`;
    } else {
      badge = '균형 득점';
      summary = `객관식 ${obj}점 · 서술형 ${essay}/${essayMax}점 (서술형 득점률 ${essayRate}%)`;
    }
  } else {
    // 서술형 만점을 모를 때는 실제 서술형 감점이 4점 이상 기록된 경우에만 보완 경고
    if (essayMistake >= 4) {
      badge = '⚠️ 서술형 집중 보완';
      summary = `서술형에서 -${essayMistake}점 감점이 발생했습니다. 채점 기준 필수 문장·풀이 과정 작성을 훈련해야 합니다.`;
    } else if (essay >= 20 && essayMistake === 0) {
      badge = '✅ 서술형 강점';
      summary = `객관식 ${obj}점 + 서술형 ${essay}점으로 서술형 감점 없이 안정적으로 득점했습니다.`;
    }
  }

  return {
    objectiveScore: obj,
    essayScore: essay,
    essayMax,
    essayShare,
    badge,
    summary,
  };
}

/**
 * 🏷️ 누적 시험들의 취약 단원 빈도 집계 (TOP 3)
 */
export function aggregateWeakUnits(exams = []) {
  const counts = {};
  (exams || []).forEach((ex) => {
    const tags = Array.isArray(ex?.weak_units) ? ex.weak_units : [];
    tags.forEach((t) => {
      const clean = String(t || '').trim();
      if (!clean) return;
      counts[clean] = (counts[clean] || 0) + 1;
    });
  });
  return Object.entries(counts)
    .map(([unit, count]) => ({ unit, count }))
    .sort((a, b) => b.count - a.count);
}

/**
 * 시험 전체 이름 포맷 (예: "2027년 중2 1학기 중간고사 (중2-1)" 또는 "2027년 고1 1학기 중간고사 (공통수학1)")
 */
export function formatExamFullLabel(exam) {
  if (!exam) return '';
  const isElem = exam.school_level === 'ELEMENTARY' || String(exam.grade_code || '').toUpperCase().startsWith('E');
  const prefix = isElem ? '초' : isMiddleSchoolRecord(exam) ? '중' : '고';
  const allPeriods = [...INTERNAL_EXAM_PERIODS, ...MOCK_EXAM_PERIODS];
  const found = allPeriods.find((p) => p.id === exam.exam_period);
  const pLabel = found ? found.label : exam.exam_period || '정기고사';
  const subj = exam.subject ? ` (${exam.subject})` : '';
  return `${exam.exam_year || new Date().getFullYear()}년 ${prefix}${exam.school_grade || 1} ${pLabel}${subj}`;
}

/**
 * 📊 수강자수 기준 등급별 커트라인 인원표 (5등급제 / 9등급제)
 * 예: 수강자수 344명(5등급제) → 1등급 ~34등(10%), 2등급 ~117등(34%), 3등급 ~227등(66%)...
 */
export function getGradeCutoffRanks(totalStudents, gradeSystem = 5) {
  const total = Number(totalStudents);
  if (!total || isNaN(total) || total <= 0) return [];
  const cutoffs = Number(gradeSystem) === 5 ? GRADE_5_CUTOFFS : GRADE_9_CUTOFFS;
  return cutoffs.map((c) => ({
    grade: c.grade,
    maxPct: c.maxPct,
    maxRank: Math.round((total * c.maxPct) / 100),
  }));
}

/**
 * 🧮 NEIS 실제 반영비율 기반 학기 최종 점수 계산
 * 공식: (중간 원점수 × 중간%) + (기말 원점수 × 기말%) + 수행평가 취득점수(수행% 만점 기준)
 * 예: 51.70 × 30% + 82.30 × 30% + 40.00 = 80.20점
 */
export function calculateWeightedSemesterTotal({
  midScore,
  finalScore,
  midWeight = 30,
  finalWeight = 30,
  perfWeight = 40,
  perfScore,
}) {
  const mW = Number(midWeight) || 0;
  const fW = Number(finalWeight) || 0;
  const pW = Number(perfWeight) || 0;
  const hasMid = midScore !== '' && midScore !== null && midScore !== undefined && !isNaN(Number(midScore));
  const hasFin = finalScore !== '' && finalScore !== null && finalScore !== undefined && !isNaN(Number(finalScore));
  const pScore =
    perfScore !== '' && perfScore !== null && perfScore !== undefined && !isNaN(Number(perfScore))
      ? Number(perfScore)
      : pW;

  if (!hasMid && !hasFin) return null;

  const midPart = hasMid ? Number(midScore) * (mW / 100) : 0;
  const finPart = hasFin ? Number(finalScore) * (fW / 100) : 0;
  const total = Number((midPart + finPart + pScore).toFixed(2));
  return {
    total,
    rounded: Math.round(total),
    midPart: Number(midPart.toFixed(2)),
    finPart: Number(finPart.toFixed(2)),
    perfPart: Number(pScore.toFixed(2)),
    weightSum: mW + fW + pW,
  };
}

/**
 * 🎯 중간고사 직후 기말고사 목표 점수 시뮬레이터
 * 목표 학기 합산 점수(targetTotal)를 달성하기 위해 기말고사(100점 만점)에서 필요한 원점수를 역산
 */
export function simulateFinalTargetScores({
  midScore,
  midWeight = 30,
  finalWeight = 30,
  perfWeight = 40,
  perfScore,
  targetTotals = [90, 85, 80, 75],
}) {
  const m = Number(midScore);
  const mW = Number(midWeight) || 30;
  const fW = Number(finalWeight) || 30;
  const pW = Number(perfWeight) || 40;
  const pScore =
    perfScore !== '' && perfScore !== null && perfScore !== undefined && !isNaN(Number(perfScore))
      ? Number(perfScore)
      : pW;

  if (isNaN(m) || fW <= 0) return [];

  const midContribution = m * (mW / 100);
  const baseSecured = midContribution + pScore;

  return targetTotals.map((target) => {
    const t = Number(target);
    const neededFromFinal = t - baseSecured;
    const requiredFinalRaw = Number((neededFromFinal / (fW / 100)).toFixed(1));
    const achievable = requiredFinalRaw <= 100;
    const alreadySecured = requiredFinalRaw <= 0;
    return {
      targetTotal: t,
      requiredFinalRaw: alreadySecured ? 0 : requiredFinalRaw,
      achievable,
      alreadySecured,
      maxPossibleTotal: Number((baseSecured + fW).toFixed(1)),
    };
  });
}

/**
 * 📈 학기말 성취도별 분포비율(A~E %) 해석 유틸리티
 * 표준편차가 없는 2022 개정 성적 통지표에서 시험 난이도 및 상위권 밀집도 진단
 */
export function analyzeAchievementDistribution(dist) {
  if (!dist || typeof dist !== 'object') return null;
  const levels = ['A', 'B', 'C', 'D', 'E'];
  const parsed = {};
  let hasAny = false;
  let sum = 0;

  levels.forEach((lv) => {
    const v = dist[lv];
    if (v !== '' && v !== null && v !== undefined && !isNaN(Number(v))) {
      parsed[lv] = Number(v);
      sum += Number(v);
      hasAny = true;
    } else {
      parsed[lv] = null;
    }
  });

  if (!hasAny) return null;

  const aPct = parsed.A;
  const abPct =
    parsed.A !== null && parsed.B !== null ? Number((parsed.A + parsed.B).toFixed(1)) : null;

  let badge = '분포 기록됨';
  let summary = '';

  if (aPct !== null) {
    if (aPct <= 10) {
      badge = `A 비율 ${aPct}% · 상위 변별력 매우 높음`;
      summary = `A 성취도 비율이 ${aPct}%로 5등급제 1등급 컷(10%) 이내입니다. 고득점 변별력이 매우 강한 시험이었습니다.`;
    } else if (aPct <= 20) {
      badge = `A 비율 ${aPct}% · 적정 변별력`;
      summary = `A 비율 ${aPct}%${abPct !== null ? ` (A+B ${abPct}%)` : ''}로 상위권 변별이 적절히 이루어진 시험입니다.`;
    } else {
      badge = `A 비율 ${aPct}% · 상위권 밀집 (실수 주의)`;
      summary = `A 비율이 ${aPct}%로 높은 편이어서 1~2문항 실수에도 등급 변동 폭이 큰 시험이었습니다.`;
    }
  }

  return {
    parsed,
    sum: Number(sum.toFixed(1)),
    aPct,
    abPct,
    badge,
    summary,
  };
}
