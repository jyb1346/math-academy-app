const BUCKET_NAME = 'attachments';
const STORE_PATH = 'system_store/high_school_scores_v1.json';

/**
 * 학년 코드('E4'~'E6', 'M1'~'M3', 'H1'~'H3') 정규화 헬퍼
 * - 기존 데이터(school_level이 없고 school_grade가 1,2,3인 경우)는 100% 'HIGH'(고1~고3)로 보존
 */
export function normalizeSchoolLevelAndGrade(rawProfile = {}) {
  let level = rawProfile.school_level;
  let grade = Number(rawProfile.school_grade) || 1;

  if (typeof rawProfile.grade_code === 'string') {
    const code = rawProfile.grade_code.trim().toUpperCase();
    if (code.startsWith('E')) {
      level = 'ELEMENTARY';
      grade = Math.max(1, Math.min(6, Number(code.slice(1)) || 4));
    } else if (code.startsWith('M')) {
      level = 'MIDDLE';
      grade = Math.max(1, Math.min(3, Number(code.slice(1)) || 1));
    } else if (code.startsWith('H')) {
      level = 'HIGH';
      grade = Math.max(1, Math.min(3, Number(code.slice(1)) || 1));
    }
  }

  if (level !== 'ELEMENTARY' && level !== 'MIDDLE' && level !== 'HIGH') {
    const schoolName = (rawProfile.school_name || '').trim();
    if (schoolName.endsWith('초') || schoolName.endsWith('초등학교')) {
      level = 'ELEMENTARY';
      if (grade < 4) grade = 4;
    } else if (schoolName.endsWith('중') || schoolName.endsWith('중학교')) {
      level = 'MIDDLE';
    } else {
      level = 'HIGH';
    }
  }

  grade =
    level === 'ELEMENTARY'
      ? Math.max(1, Math.min(6, grade))
      : Math.max(1, Math.min(3, grade));
  const levelPrefix = level === 'ELEMENTARY' ? 'E' : level === 'MIDDLE' ? 'M' : 'H';
  const gradeCode = `${levelPrefix}${grade}`;
  const gradeLabel = `${level === 'ELEMENTARY' ? '초' : level === 'MIDDLE' ? '중' : '고'}${grade}`;

  // 학년별 기본 등급제 자동 판별 (초4~고1: 5등급제, 고2~고3: 9등급제)
  let defaultSystem = 9;
  if (level === 'ELEMENTARY' || level === 'MIDDLE' || (level === 'HIGH' && grade === 1)) {
    defaultSystem = 5;
  }

  const gradeSystem =
    rawProfile.grade_system !== undefined &&
    rawProfile.grade_system !== null &&
    rawProfile.grade_system !== ''
      ? Number(rawProfile.grade_system) === 5
        ? 5
        : 9
      : defaultSystem;

  return {
    school_level: level,
    school_grade: grade,
    grade_code: gradeCode,
    grade_label: gradeLabel,
    grade_system: gradeSystem,
  };
}

/**
 * 🎓 새 학기 학년 1단계 진급 계산 헬퍼
 * - 고1(5등급제) -> 고2 진급 시 기존 5등급제 자동 유지
 * - 중3 -> 고1 진급 시 5등급제 자동 적용
 */
export function getNextPromotedGrade(rawProfile = {}) {
  const norm = normalizeSchoolLevelAndGrade(rawProfile);
  const map = {
    E4: { grade_code: 'E5', school_level: 'ELEMENTARY', school_grade: 5, grade_label: '초5', grade_system: 5 },
    E5: { grade_code: 'E6', school_level: 'ELEMENTARY', school_grade: 6, grade_label: '초6', grade_system: 5 },
    E6: { grade_code: 'M1', school_level: 'MIDDLE', school_grade: 1, grade_label: '중1', grade_system: 5 },
    M1: { grade_code: 'M2', school_level: 'MIDDLE', school_grade: 2, grade_label: '중2', grade_system: 5 },
    M2: { grade_code: 'M3', school_level: 'MIDDLE', school_grade: 3, grade_label: '중3', grade_system: 5 },
    M3: { grade_code: 'H1', school_level: 'HIGH', school_grade: 1, grade_label: '고1', grade_system: 5 },
    H1: {
      grade_code: 'H2',
      school_level: 'HIGH',
      school_grade: 2,
      grade_label: '고2',
      grade_system: Number(rawProfile.grade_system) === 9 ? 9 : 5,
    },
    H2: {
      grade_code: 'H3',
      school_level: 'HIGH',
      school_grade: 3,
      grade_label: '고3',
      grade_system: norm.grade_system,
    },
  };
  return map[norm.grade_code] || null; // H3(고3)는 졸업 예정으로 자동 진급 제외
}

/**
 * 📦 Supabase Storage 기반 성적 및 학생 학년·학교 프로필 저장소 로드
 */
export async function loadScoreStore(db) {
  try {
    const { data: signed } = await db.storage
      .from(BUCKET_NAME)
      .createSignedUrl(STORE_PATH, 60);

    if (signed?.signedUrl) {
      const sep = signed.signedUrl.includes('?') ? '&' : '?';
      const res = await fetch(`${signed.signedUrl}${sep}t=${Date.now()}`, {
        cache: 'no-store',
      });
      if (res.ok) {
        const parsed = await res.json();
        return {
          scores: Array.isArray(parsed.scores) ? parsed.scores : [],
          studentProfiles:
            parsed.studentProfiles && typeof parsed.studentProfiles === 'object'
              ? parsed.studentProfiles
              : {},
          examPapers: Array.isArray(parsed.examPapers) ? parsed.examPapers : [],
          staffRoles:
            parsed.staffRoles && typeof parsed.staffRoles === 'object' ? parsed.staffRoles : {},
          clinicRegulars:
            parsed.clinicRegulars && typeof parsed.clinicRegulars === 'object'
              ? parsed.clinicRegulars
              : {},
          clinicRegularRequests:
            parsed.clinicRegularRequests && typeof parsed.clinicRegularRequests === 'object'
              ? parsed.clinicRegularRequests
              : {},
          clinicTestScores:
            parsed.clinicTestScores && typeof parsed.clinicTestScores === 'object'
              ? parsed.clinicTestScores
              : {},
          clinicOperatingHours: Array.isArray(parsed.clinicOperatingHours)
            ? parsed.clinicOperatingHours
            : null,
          clinicDutySchedule: Array.isArray(parsed.clinicDutySchedule)
            ? parsed.clinicDutySchedule
            : null,
          _loadedUpdatedAt: parsed.updatedAt || null,
        };
      }
    }

    const { data, error } = await db.storage.from(BUCKET_NAME).download(STORE_PATH);
    if (error || !data) {
      return {
        scores: [],
        studentProfiles: {},
        examPapers: [],
        staffRoles: {},
        clinicRegulars: {},
        clinicRegularRequests: {},
        clinicTestScores: {},
        clinicOperatingHours: null,
        clinicDutySchedule: null,
        _loadedUpdatedAt: null,
      };
    }
    const text = await data.text();
    const parsed = JSON.parse(text);
    return {
      scores: Array.isArray(parsed.scores) ? parsed.scores : [],
      studentProfiles:
        parsed.studentProfiles && typeof parsed.studentProfiles === 'object'
          ? parsed.studentProfiles
          : {},
      examPapers: Array.isArray(parsed.examPapers) ? parsed.examPapers : [],
      staffRoles:
        parsed.staffRoles && typeof parsed.staffRoles === 'object' ? parsed.staffRoles : {},
      clinicRegulars:
        parsed.clinicRegulars && typeof parsed.clinicRegulars === 'object'
          ? parsed.clinicRegulars
          : {},
      clinicRegularRequests:
        parsed.clinicRegularRequests && typeof parsed.clinicRegularRequests === 'object'
          ? parsed.clinicRegularRequests
          : {},
      clinicTestScores:
        parsed.clinicTestScores && typeof parsed.clinicTestScores === 'object'
          ? parsed.clinicTestScores
          : {},
      clinicOperatingHours: Array.isArray(parsed.clinicOperatingHours)
        ? parsed.clinicOperatingHours
        : null,
      clinicDutySchedule: Array.isArray(parsed.clinicDutySchedule)
        ? parsed.clinicDutySchedule
        : null,
      _loadedUpdatedAt: parsed.updatedAt || null,
    };
  } catch {
    return {
      scores: [],
      studentProfiles: {},
      examPapers: [],
      staffRoles: {},
      clinicRegulars: {},
      clinicRegularRequests: {},
      clinicTestScores: {},
      clinicOperatingHours: null,
      clinicDutySchedule: null,
      _loadedUpdatedAt: null,
    };
  }
}

/**
 * 📦 Supabase Storage에 성적 및 학생 학교 프로필 영구 저장
 * - 동시 저장(Vercel 멀티 인스턴스) 시 타 선생님의 변경사항을 덮어쓰지 않도록
 *   저장 직전 최신 스냅샷과 항목별 updated_at 기준 자동 병합(Optimistic Merge) 수행
 */
export async function saveScoreStore(db, storeData, options = {}) {
  let finalScores = Array.isArray(storeData.scores) ? storeData.scores : [];
  let finalProfiles =
    storeData.studentProfiles && typeof storeData.studentProfiles === 'object'
      ? { ...storeData.studentProfiles }
      : {};
  let finalExamPapers = Array.isArray(storeData.examPapers) ? storeData.examPapers : [];
  let finalStaffRoles =
    storeData.staffRoles && typeof storeData.staffRoles === 'object'
      ? { ...storeData.staffRoles }
      : {};
  let finalClinicRegulars =
    storeData.clinicRegulars && typeof storeData.clinicRegulars === 'object'
      ? { ...storeData.clinicRegulars }
      : {};
  let finalClinicRegularRequests =
    storeData.clinicRegularRequests && typeof storeData.clinicRegularRequests === 'object'
      ? { ...storeData.clinicRegularRequests }
      : {};
  let finalClinicTestScores =
    storeData.clinicTestScores && typeof storeData.clinicTestScores === 'object'
      ? { ...storeData.clinicTestScores }
      : {};
  let finalClinicOperatingHours = Array.isArray(storeData.clinicOperatingHours)
    ? storeData.clinicOperatingHours
    : null;
  let finalClinicDutySchedule = Array.isArray(storeData.clinicDutySchedule)
    ? storeData.clinicDutySchedule
    : null;

  if (!options.skipMerge && storeData._loadedUpdatedAt) {
    try {
      const latest = await loadScoreStore(db);
      if (latest._loadedUpdatedAt && latest._loadedUpdatedAt !== storeData._loadedUpdatedAt) {
        // 1. studentProfiles 병합: 최신 updated_at 우선 + 명시적 삭제 키 반영
        const deletedProfileSet = new Set(options.deletedProfileIds || []);
        const mergedProfiles = { ...latest.studentProfiles };
        for (const [stId, localProf] of Object.entries(finalProfiles)) {
          const remoteProf = mergedProfiles[stId];
          if (!remoteProf) {
            mergedProfiles[stId] = localProf;
          } else {
            const localTs = localProf?.updated_at || '';
            const remoteTs = remoteProf?.updated_at || '';
            if (localTs >= remoteTs) {
              mergedProfiles[stId] = localProf;
            }
          }
        }
        deletedProfileSet.forEach((id) => delete mergedProfiles[id]);
        finalProfiles = mergedProfiles;

        // 2. scores 병합: 최신 updated_at 우선 + 명시적 삭제 ID 반영
        const deletedScoreSet = new Set(options.deletedScoreIds || []);
        const scoreMap = new Map();
        (latest.scores || []).forEach((sc) => {
          if (sc?.id && !deletedScoreSet.has(sc.id)) scoreMap.set(sc.id, sc);
        });
        finalScores.forEach((sc) => {
          if (!sc?.id || deletedScoreSet.has(sc.id)) return;
          const remote = scoreMap.get(sc.id);
          if (!remote || (sc.updated_at || '') >= (remote.updated_at || '')) {
            scoreMap.set(sc.id, sc);
          }
        });
        finalScores = Array.from(scoreMap.values());

        // 3. examPapers 병합: 최신 updated_at 우선 + 명시적 삭제 ID 반영
        const deletedPaperSet = new Set(options.deletedExamPaperIds || []);
        const paperMap = new Map();
        (latest.examPapers || []).forEach((ep) => {
          if (ep?.id && !deletedPaperSet.has(ep.id)) paperMap.set(ep.id, ep);
        });
        finalExamPapers.forEach((ep) => {
          if (!ep?.id || deletedPaperSet.has(ep.id)) return;
          const remote = paperMap.get(ep.id);
          if (!remote || (ep.updated_at || '') >= (remote.updated_at || '')) {
            paperMap.set(ep.id, ep);
          }
        });
        finalExamPapers = Array.from(paperMap.values());

        // 4. staffRoles 병합 (조교/키오스크 역할 매핑)
        const deletedStaffSet = new Set(options.deletedStaffRoleIds || []);
        const mergedStaffRoles = { ...(latest.staffRoles || {}), ...finalStaffRoles };
        deletedStaffSet.forEach((id) => delete mergedStaffRoles[id]);
        finalStaffRoles = mergedStaffRoles;

        // 5. clinicRegulars / clinicRegularRequests / clinicTestScores 병합
        const deletedRegularSet = new Set(options.deletedClinicRegularIds || []);
        const mergedRegulars = { ...(latest.clinicRegulars || {}), ...finalClinicRegulars };
        deletedRegularSet.forEach((id) => delete mergedRegulars[id]);
        finalClinicRegulars = mergedRegulars;

        const deletedReqSet = new Set(options.deletedClinicRegularRequestIds || []);
        const mergedReqs = { ...(latest.clinicRegularRequests || {}), ...finalClinicRegularRequests };
        deletedReqSet.forEach((id) => delete mergedReqs[id]);
        finalClinicRegularRequests = mergedReqs;

        const mergedTestScores = { ...(latest.clinicTestScores || {}) };
        for (const [stId, localList] of Object.entries(finalClinicTestScores)) {
          if (!Array.isArray(localList)) continue;
          const remoteList = Array.isArray(mergedTestScores[stId]) ? mergedTestScores[stId] : [];
          const byKey = new Map();
          remoteList.forEach((r) => {
            if (r?.id) byKey.set(r.id, r);
          });
          localList.forEach((r) => {
            if (!r?.id) return;
            const prev = byKey.get(r.id);
            if (!prev || (r.updated_at || '') >= (prev.updated_at || '')) {
              byKey.set(r.id, r);
            }
          });
          mergedTestScores[stId] = Array.from(byKey.values()).sort((a, b) =>
            (b.date || '').localeCompare(a.date || '')
          );
        }
        finalClinicTestScores = mergedTestScores;
        if (!finalClinicOperatingHours && Array.isArray(latest.clinicOperatingHours)) {
          finalClinicOperatingHours = latest.clinicOperatingHours;
        }
        if (!finalClinicDutySchedule && Array.isArray(latest.clinicDutySchedule)) {
          finalClinicDutySchedule = latest.clinicDutySchedule;
        }
      }
    } catch (mergeErr) {
      console.warn('ScoreStore optimistic merge skipped:', mergeErr);
    }
  }

  const nowIso = new Date().toISOString();
  const payload = JSON.stringify(
    {
      scores: finalScores,
      studentProfiles: finalProfiles,
      examPapers: finalExamPapers,
      staffRoles: finalStaffRoles,
      clinicRegulars: finalClinicRegulars,
      clinicRegularRequests: finalClinicRegularRequests,
      clinicTestScores: finalClinicTestScores,
      clinicOperatingHours: finalClinicOperatingHours,
      clinicDutySchedule: finalClinicDutySchedule,
      updatedAt: nowIso,
    },
    null,
    2
  );
  const buffer = Buffer.from(payload, 'utf-8');

  let { error } = await db.storage.from(BUCKET_NAME).upload(STORE_PATH, buffer, {
    contentType: 'application/json',
    upsert: true,
    cacheControl: '0',
  });

  if (
    error &&
    (error.message?.includes('Bucket not found') ||
      error.statusCode === '404' ||
      error.status === 404)
  ) {
    await db.storage.createBucket(BUCKET_NAME, { public: true }).catch(() => {});
    const retry = await db.storage.from(BUCKET_NAME).upload(STORE_PATH, buffer, {
      contentType: 'application/json',
      upsert: true,
      cacheControl: '0',
    });
    error = retry.error;
  }

  if (error) {
    throw new Error(`성적 데이터 저장 오류: ${error.message}`);
  }

  storeData.scores = finalScores;
  storeData.studentProfiles = finalProfiles;
  storeData.examPapers = finalExamPapers;
  storeData._loadedUpdatedAt = nowIso;
}

/**
 * 한국 시간(KST) 기준 오늘 날짜(YYYY-MM-DD) 반환
 */
export function getTodayKSTDate() {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * 한국 시간(KST) 기준 N일 후 날짜(YYYY-MM-DD) 반환
 */
export function getFutureKSTDate(days = 30) {
  return new Date(Date.now() + (9 * 60 * 60 + days * 86400) * 1000).toISOString().slice(0, 10);
}

/**
 * 🗑️ 휴지통 보관 기간(30일)이 만료된 학생을 안전하게 자동 영구 삭제
 */
export async function purgeExpiredDeletedStudents(db, store) {
  if (!db || !store?.studentProfiles) return store;
  const today = getTodayKSTDate();
  const expiredIds = Object.entries(store.studentProfiles)
    .filter(
      ([, prof]) =>
        prof?.is_deleted &&
        prof?.delete_scheduled_date &&
        String(prof.delete_scheduled_date) <= today
    )
    .map(([id]) => id);

  if (expiredIds.length === 0) return store;

  let changed = false;
  for (const id of expiredIds) {
    try {
      await db.from('class_students').delete().eq('student_id', id);
      await db.from('push_subscriptions').delete().eq('user_id', id);
      const { error: delErr } = await db.from('users').delete().eq('id', id);
      if (!delErr) {
        delete store.studentProfiles[id];
        changed = true;
      }
    } catch (e) {
      console.warn(`Auto-purge skipped for student ${id}:`, e);
    }
  }

  if (changed) {
    try {
      await saveScoreStore(db, store);
    } catch (e) {
      console.warn('Failed to save store after auto-purge:', e);
    }
  }
  return store;
}

/**
 * 학생 배열에 저장된 학교·학년·퇴원·휴지통 프로필 정보를 병합하여 반환
 */
export function enrichStudentsWithProfiles(students = [], studentProfiles = {}) {
  return (students || []).map((st) => {
    const prof = studentProfiles[st.id] || {};
    const norm = normalizeSchoolLevelAndGrade(prof);
    const hasExplicitProfile = Boolean(
      prof.school_name || prof.school_level || prof.school_grade || prof.grade_code
    );
    const isWithdrawn = Boolean(prof.is_withdrawn);
    const isDeleted = Boolean(prof.is_deleted);
    const fallbackCreatedDate = st.created_at
      ? new Date(new Date(st.created_at).getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)
      : '';
    return {
      ...st,
      enrolled_date: prof.enrolled_date || fallbackCreatedDate,
      student_phone: prof.student_phone || st.student_phone || '',
      school_name: prof.school_name || st.school_name || '',
      school_level: norm.school_level,
      school_grade: norm.school_grade,
      grade_code: norm.grade_code,
      grade_label: hasExplicitProfile ? norm.grade_label : '',
      grade_system: norm.grade_system,
      target_grade: prof.target_grade ?? null,
      target_score: prof.target_score ?? null,
      is_withdrawn: isWithdrawn,
      withdrawn_date: isWithdrawn
        ? prof.withdrawn_date || (prof.withdrawn_at ? String(prof.withdrawn_at).slice(0, 10) : '')
        : '',
      withdrawn_at: isWithdrawn ? prof.withdrawn_at || null : null,
      withdrawn_reason: isWithdrawn ? prof.withdrawn_reason || '' : '',
      is_deleted: isDeleted,
      deleted_date: isDeleted ? prof.deleted_date || '' : '',
      delete_scheduled_date: isDeleted ? prof.delete_scheduled_date || '' : '',
    };
  });
}

