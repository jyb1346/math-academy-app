import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { canAccessScoresFeature, canViewStudentScoresWidget } from '@/lib/scoresAccess';
import { calculateAutoGrade } from '@/lib/scoreUtils';
import {
  loadScoreStore,
  saveScoreStore,
  normalizeSchoolLevelAndGrade,
  enrichStudentsWithProfiles,
} from '@/lib/scoreStore';

/**
 * 선생님 권한에 따른 학생/반 목록 조회
 */
async function fetchAccessibleStudentsAndClasses(db, user) {
  const isHeadOrAdmin = user.role === 'HEAD_TEACHER' || user.role === 'ADMIN';

  if (isHeadOrAdmin) {
    const [classesRes, studentsRes, csRes, teachersRes] = await Promise.all([
      db.from('classes').select('*'),
      db
        .from('users')
        .select('id, name, email, role, parent_phone, teacher_id, created_at')
        .eq('role', 'STUDENT'),
      db.from('class_students').select('*'),
      db
        .from('users')
        .select('id, name, role')
        .in('role', ['TEACHER', 'HEAD_TEACHER', 'ADMIN']),
    ]);

    const students = (studentsRes.data || []).sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', 'ko')
    );
    const classes = (classesRes.data || []).sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', 'ko')
    );

    return {
      students,
      classes,
      classStudents: csRes.data || [],
      teachers: teachersRes.data || [],
    };
  }

  // 일반 강사: 본인 담당 반 + 본인 직접 담당 학생
  const [classesRes, directStRes, teachersRes] = await Promise.all([
    db.from('classes').select('*').eq('teacher_id', user.id),
    db
      .from('users')
      .select('id, name, email, role, parent_phone, teacher_id, created_at')
      .eq('role', 'STUDENT')
      .eq('teacher_id', user.id),
    db
      .from('users')
      .select('id, name, role')
      .in('role', ['TEACHER', 'HEAD_TEACHER', 'ADMIN']),
  ]);

  const myClasses = (classesRes.data || []).sort((a, b) =>
    (a.name || '').localeCompare(b.name || '', 'ko')
  );
  const myClassIds = myClasses.map((c) => c.id);

  let myClassStudents = [];
  if (myClassIds.length > 0) {
    const { data: enrolledCS } = await db
      .from('class_students')
      .select('student_id, class_id')
      .in('class_id', myClassIds);
    myClassStudents = enrolledCS || [];
  }

  const enrolledIds = myClassStudents.map((cs) => cs.student_id);
  let allStudents = directStRes.data || [];
  const missingIds = enrolledIds.filter((id) => !allStudents.some((s) => s.id === id));

  if (missingIds.length > 0) {
    const { data: extraSt } = await db
      .from('users')
      .select('id, name, email, role, parent_phone, teacher_id, created_at')
      .in('id', missingIds);
    if (extraSt) {
      allStudents = [...allStudents, ...extraSt];
    }
  }

  allStudents.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));

  return {
    students: allStudents,
    classes: myClasses,
    classStudents: myClassStudents,
    teachers: teachersRes.data || [],
  };
}

/**
 * GET /api/scores — 고교 성적 데이터 및 학생 학교/학년 프로필 일괄 조회
 */
export async function GET(req) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN', 'STUDENT']);
  if (error) return error;

  if (user.role === 'STUDENT' && !canViewStudentScoresWidget(user)) {
    return NextResponse.json({ scores: [], profile: {} });
  }
  if (user.role !== 'STUDENT' && !canAccessScoresFeature(user)) {
    return NextResponse.json({
      scores: [],
      studentProfiles: {},
      examPapers: [],
      students: [],
      classes: [],
      classStudents: [],
      teachers: [],
    });
  }

  try {
    const db = getSupabaseAdmin(req);

    // 학생 본인 로그인 시 본인의 성적과 학교 프로필만 반환
    if (user.role === 'STUDENT') {
      const { scores, studentProfiles } = await loadScoreStore(db);
      const myScores = scores.filter((sc) => String(sc.student_id) === String(user.id));
      const rawProf = studentProfiles[user.id] || {};
      const norm = normalizeSchoolLevelAndGrade(rawProf);
      const myProfile = {
        ...rawProf,
        school_name: rawProf.school_name || '',
        school_level: norm.school_level,
        school_grade: norm.school_grade,
        grade_code: norm.grade_code,
        grade_label: norm.grade_label,
        grade_system: norm.grade_system,
      };
      return NextResponse.json({
        scores: myScores,
        profile: myProfile,
      });
    }

    const [{ scores, studentProfiles, examPapers }, roster] = await Promise.all([
      loadScoreStore(db),
      fetchAccessibleStudentsAndClasses(db, user),
    ]);

    const allowedStudentIdSet = new Set(roster.students.map((s) => s.id));
    const isHeadOrAdmin = user.role === 'HEAD_TEACHER' || user.role === 'ADMIN';

    // 권한 범위 내 학생 성적만 필터링 (원장은 전체 조회)
    const filteredScores = isHeadOrAdmin
      ? scores
      : scores.filter((sc) => allowedStudentIdSet.has(sc.student_id));

    // 학생 목록에 학교·퇴원 프로필 병합 후 재원생만 기본 노출 (includeWithdrawn=1 시 퇴원생 포함)
    const includeWithdrawn = req.nextUrl?.searchParams?.get('includeWithdrawn') === '1';
    const allEnrichedStudents = enrichStudentsWithProfiles(roster.students, studentProfiles);
    const enrichedStudents = includeWithdrawn
      ? allEnrichedStudents.filter((s) => !s.is_deleted)
      : allEnrichedStudents.filter((s) => !s.is_withdrawn && !s.is_deleted);

    return NextResponse.json({
      scores: filteredScores,
      studentProfiles,
      examPapers: examPapers || [],
      students: enrichedStudents,
      classes: roster.classes,
      classStudents: roster.classStudents,
      teachers: roster.teachers,
    });
  } catch (err) {
    console.error('GET /api/scores error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/**
 * 단일 성적 레코드 정규화
 */
function normalizeScoreRecord(input, existingId, teacherId) {
  const now = new Date().toISOString();
  const id =
    existingId || input.id || `score_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const rawScore =
    input.raw_score !== '' && input.raw_score !== null && input.raw_score !== undefined
      ? Number(input.raw_score)
      : null;

  const objScore =
    input.objective_score !== '' &&
    input.objective_score !== null &&
    input.objective_score !== undefined
      ? Number(input.objective_score)
      : null;

  const essayScore =
    input.essay_score !== '' && input.essay_score !== null && input.essay_score !== undefined
      ? Number(input.essay_score)
      : null;

  const rank =
    input.rank !== '' && input.rank !== null && input.rank !== undefined
      ? Number(input.rank)
      : null;

  const tiedCountRaw =
    input.tied_count !== '' && input.tied_count !== null && input.tied_count !== undefined
      ? Number(input.tied_count)
      : null;
  const tiedCount =
    tiedCountRaw !== null && !isNaN(tiedCountRaw) && tiedCountRaw > 1
      ? Math.floor(tiedCountRaw)
      : null;

  const totalStudents =
    input.total_students !== '' &&
    input.total_students !== null &&
    input.total_students !== undefined
      ? Number(input.total_students)
      : null;

  const schoolMean =
    input.school_mean !== '' && input.school_mean !== null && input.school_mean !== undefined
      ? Number(input.school_mean)
      : null;

  const schoolStdDev =
    input.school_std_dev !== '' &&
    input.school_std_dev !== null &&
    input.school_std_dev !== undefined
      ? Number(input.school_std_dev)
      : null;

  const percentile =
    input.percentile !== '' && input.percentile !== null && input.percentile !== undefined
      ? Number(input.percentile)
      : null;

  const standardScore =
    input.standard_score !== '' &&
    input.standard_score !== null &&
    input.standard_score !== undefined
      ? Number(input.standard_score)
      : null;

  const manualGrade =
    input.manual_grade !== '' && input.manual_grade !== null && input.manual_grade !== undefined
      ? Number(input.manual_grade)
      : null;

  const normLevel = normalizeSchoolLevelAndGrade(input);
  const examCategory = input.exam_category === 'MOCK' ? 'MOCK' : 'INTERNAL';
  const gradeSystem = normLevel.grade_system;

  // 🎯 등수/수강자수 또는 백분위/Z점수 기반 자동 산출 (+ 수동/예상 등급 보정값 반영)
  const autoGradeRes = calculateAutoGrade(
    {
      exam_category: examCategory,
      rank,
      tied_count: tiedCount,
      total_students: totalStudents,
      raw_score: rawScore,
      school_mean: schoolMean,
      school_std_dev: schoolStdDev,
      percentile,
      manual_grade: manualGrade,
      grade: input.grade,
    },
    gradeSystem
  );
  const grade = autoGradeRes.grade;

  // 성취도 (A~E) 및 성취도별 분포비율 (2022 개정 NEIS 통지표 대응)
  const rawAchLevel = String(input.achievement_level || '').trim().toUpperCase();
  const achievementLevel = ['A', 'B', 'C', 'D', 'E'].includes(rawAchLevel) ? rawAchLevel : '';

  let achievementDist = null;
  if (input.achievement_dist && typeof input.achievement_dist === 'object') {
    const parsedDist = {};
    let hasDist = false;
    ['A', 'B', 'C', 'D', 'E'].forEach((lv) => {
      const v = input.achievement_dist[lv];
      if (v !== '' && v !== null && v !== undefined && !isNaN(Number(v))) {
        parsedDist[lv] = Number(v);
        hasDist = true;
      } else {
        parsedDist[lv] = null;
      }
    });
    if (hasDist) achievementDist = parsedDist;
  }

  // 학기 최종 반영비율 및 수행평가 취득점수 (지필1% / 지필2% / 수행% / 수행점수)
  let semesterWeights = null;
  if (input.semester_weights && typeof input.semester_weights === 'object') {
    const sw = input.semester_weights;
    const midW = sw.mid_weight !== '' && sw.mid_weight !== null && sw.mid_weight !== undefined && !isNaN(Number(sw.mid_weight)) ? Number(sw.mid_weight) : null;
    const finW = sw.final_weight !== '' && sw.final_weight !== null && sw.final_weight !== undefined && !isNaN(Number(sw.final_weight)) ? Number(sw.final_weight) : null;
    const perfW = sw.perf_weight !== '' && sw.perf_weight !== null && sw.perf_weight !== undefined && !isNaN(Number(sw.perf_weight)) ? Number(sw.perf_weight) : null;
    const perfS = sw.perf_score !== '' && sw.perf_score !== null && sw.perf_score !== undefined && !isNaN(Number(sw.perf_score)) ? Number(sw.perf_score) : null;
    if (midW !== null || finW !== null || perfW !== null || perfS !== null) {
      semesterWeights = {
        mid_weight: midW ?? 30,
        final_weight: finW ?? 30,
        perf_weight: perfW ?? 40,
        perf_score: perfS,
      };
    }
  }

  const eb = input.error_breakdown || {};
  const errorBreakdown = {
    mistake_calc: Number(eb.mistake_calc) || 0,
    mistake_cond: Number(eb.mistake_cond) || 0,
    mistake_essay: Number(eb.mistake_essay) || 0,
    mistake_time: Number(eb.mistake_time) || 0,
    skill_concept: Number(eb.skill_concept) || 0,
    skill_approach: Number(eb.skill_approach) || 0,
    skill_killer: Number(eb.skill_killer) || 0,
  };

  return {
    id,
    student_id: String(input.student_id),
    school_name: (input.school_name || '').trim(),
    school_level: normLevel.school_level,
    school_grade: normLevel.school_grade,
    grade_code: normLevel.grade_code,
    exam_year: Number(input.exam_year) || new Date().getFullYear(),
    exam_category: examCategory,
    exam_period: input.exam_period || '1_MID',
    subject: (input.subject || (normLevel.school_level === 'MIDDLE' ? `중${normLevel.school_grade}-1` : '공통수학1')).trim(),
    raw_score: rawScore,
    objective_score: objScore,
    essay_score: essayScore,
    grade,
    manual_grade: manualGrade,
    rank,
    tied_count: tiedCount,
    total_students: totalStudents,
    school_mean: schoolMean,
    school_std_dev: schoolStdDev,
    achievement_level: achievementLevel,
    achievement_dist: achievementDist,
    semester_weights: semesterWeights,
    percentile,
    standard_score: standardScore,
    error_breakdown: errorBreakdown,
    weak_units: Array.isArray(input.weak_units)
      ? input.weak_units.map((u) => String(u || '').trim()).filter(Boolean).slice(0, 5)
      : [],
    custom_priorities:
      input.custom_priorities && typeof input.custom_priorities === 'object' && !Array.isArray(input.custom_priorities)
        ? Object.fromEntries(
            Object.entries(input.custom_priorities)
              .map(([k, v]) => [String(k), String(v || '').trim().slice(0, 500)])
              .filter(([, v]) => Boolean(v))
          )
        : {},
    exam_paper_id: input.exam_paper_id ? String(input.exam_paper_id) : null,
    wrong_items: Array.isArray(input.wrong_items)
      ? input.wrong_items
          .map((item) => ({
            q_no: String(item?.q_no || '').trim(),
            q_type: item?.q_type === 'ESSAY' ? 'ESSAY' : 'OBJECTIVE',
            points: Number(item?.points) || 0,
            lost_points: Number(item?.lost_points) || 0,
            reason_key: String(item?.reason_key || '').trim(),
            unit_tag: String(item?.unit_tag || '').trim(),
            topic: String(item?.topic || '').trim(),
            difficulty: String(item?.difficulty || 'MEDIUM').trim(),
          }))
          .filter((item) => item.q_no && item.lost_points > 0)
      : [],
    memo: (input.memo || '').trim(),
    updated_by: teacherId,
    created_at: input.created_at || now,
    updated_at: now,
  };
}

// 동시 저장 요청 시 덮어쓰기(Race Condition)를 방지하기 위한 직렬화 작업 큐
let writeQueue = Promise.resolve();
function runWithStoreLock(taskFn) {
  const next = writeQueue.then(() => taskFn());
  writeQueue = next.catch(() => {});
  return next;
}

/**
 * POST /api/scores — 성적 저장(단건/일괄) 및 학생 학교/학년 프로필 업데이트
 */
export async function POST(req) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;
  if (!canAccessScoresFeature(user)) {
    return NextResponse.json({ error: '현재 비공개 준비 중인 기능입니다.' }, { status: 403 });
  }

  try {
    const body = await req.json();
    const action = body.action || 'SAVE_SCORE';
    const db = getSupabaseAdmin(req);

    const isHeadOrAdmin = user.role === 'HEAD_TEACHER' || user.role === 'ADMIN';
    let allowedStudentIdSet = null;
    if (!isHeadOrAdmin) {
      const roster = await fetchAccessibleStudentsAndClasses(db, user);
      allowedStudentIdSet = new Set(roster.students.map((s) => String(s.id)));
    }
    const isStudentAllowed = (stId) =>
      isHeadOrAdmin || (allowedStudentIdSet && allowedStudentIdSet.has(String(stId)));
    const scopeScoresForResponse = (allScores) =>
      isHeadOrAdmin
        ? allScores
        : (allScores || []).filter((sc) => allowedStudentIdSet.has(String(sc.student_id)));

    return await runWithStoreLock(async () => {
      const store = await loadScoreStore(db);

      // 1. 학생 학교/학년/목표 프로필만 단독 저장
      if (action === 'SAVE_PROFILE') {
        const {
          student_id,
          school_name,
          school_level,
          school_grade,
          grade_code,
          grade_system,
          target_grade,
          target_score,
        } = body;
        if (!student_id) {
          return NextResponse.json({ error: '학생 ID가 필요합니다.' }, { status: 400 });
        }
        if (!isStudentAllowed(student_id)) {
          return NextResponse.json({ error: '본인 담당 학생의 프로필만 수정할 수 있습니다.' }, { status: 403 });
        }
        const prev = store.studentProfiles[student_id] || {};
        const cleanSchool = (school_name ?? prev.school_name ?? '').trim();
        const norm = normalizeSchoolLevelAndGrade({
          school_name: cleanSchool,
          school_level: school_level ?? prev.school_level,
          school_grade: school_grade ?? prev.school_grade,
          grade_code: grade_code ?? prev.grade_code,
          grade_system: grade_system ?? prev.grade_system,
        });

        store.studentProfiles[student_id] = {
          ...prev,
          school_name: cleanSchool,
          school_level: norm.school_level,
          school_grade: norm.school_grade,
          grade_code: norm.grade_code,
          grade_system: norm.grade_system,
          target_grade:
            target_grade !== undefined
              ? target_grade !== '' && target_grade !== null
                ? Number(target_grade)
                : null
              : prev.target_grade ?? null,
          target_score:
            target_score !== undefined
              ? target_score !== '' && target_score !== null
                ? Number(target_score)
                : null
              : prev.target_score ?? null,
          updated_at: new Date().toISOString(),
        };

        // 해당 학생의 기존 내신 기록에도 학교명이 비어있다면 동기화
        if (school_name) {
          store.scores = store.scores.map((sc) =>
            sc.student_id === student_id && !sc.school_name
              ? { ...sc, school_name: cleanSchool }
              : sc
          );
        }

        await saveScoreStore(db, store);
        return NextResponse.json({
          success: true,
          profile: store.studentProfiles[student_id],
          studentProfiles: store.studentProfiles,
        });
      }

      // 1-2. 여러 학생의 학교/학년/등급제/목표 일괄 저장 (BATCH_SAVE_PROFILES)
      if (action === 'BATCH_SAVE_PROFILES') {
        const { profiles = [] } = body;
        if (!Array.isArray(profiles) || profiles.length === 0) {
          return NextResponse.json(
            { error: '저장할 학생 프로필 목록이 없습니다.' },
            { status: 400 }
          );
        }

        const now = new Date().toISOString();
        let updatedCount = 0;

        profiles.forEach((p) => {
          if (!p.student_id || !isStudentAllowed(p.student_id)) return;
          const prev = store.studentProfiles[p.student_id] || {};
          const cleanSchool =
            p.school_name !== undefined ? String(p.school_name).trim() : prev.school_name || '';
          const norm = normalizeSchoolLevelAndGrade({
            school_name: cleanSchool,
            school_level: p.school_level ?? prev.school_level,
            school_grade: p.school_grade ?? prev.school_grade,
            grade_code: p.grade_code ?? prev.grade_code,
            grade_system: p.grade_system ?? prev.grade_system,
          });
          const nextTargetGrade =
            p.target_grade !== undefined
              ? p.target_grade !== '' && p.target_grade !== null
                ? Number(p.target_grade)
                : null
              : prev.target_grade ?? null;
          const nextTargetScore =
            p.target_score !== undefined
              ? p.target_score !== '' && p.target_score !== null
                ? Number(p.target_score)
                : null
              : prev.target_score ?? null;

          store.studentProfiles[p.student_id] = {
            ...prev,
            school_name: cleanSchool,
            school_level: norm.school_level,
            school_grade: norm.school_grade,
            grade_code: norm.grade_code,
            grade_system: norm.grade_system,
            target_grade: nextTargetGrade,
            target_score: nextTargetScore,
            updated_at: now,
          };
          updatedCount++;

          // 기존 성적 레코드의 학교명이 비어있으면 채워주고, 등급제 변경 시 자동등급 재계산 반영
          store.scores = store.scores.map((sc) => {
            if (String(sc.student_id) !== String(p.student_id)) return sc;
            const mergedSchool = sc.school_name || cleanSchool;
            const autoRes = calculateAutoGrade(sc, norm.grade_system);
            return {
              ...sc,
              school_name: mergedSchool,
              grade: autoRes.grade ?? sc.grade,
            };
          });
        });

        await saveScoreStore(db, store);
        return NextResponse.json({
          success: true,
          updatedCount,
          studentProfiles: store.studentProfiles,
          scores: scopeScoresForResponse(store.scores),
        });
      }

      // 2. 단건 성적 저장 또는 수정
      if (action === 'SAVE_SCORE') {
        const recordInput = body.score;
        if (!recordInput || !recordInput.student_id) {
          return NextResponse.json({ error: '학생 정보가 누락되었습니다.' }, { status: 400 });
        }
        if (!isStudentAllowed(recordInput.student_id)) {
          return NextResponse.json({ error: '본인 담당 학생의 성적만 저장할 수 있습니다.' }, { status: 403 });
        }

        const prevProf = store.studentProfiles[recordInput.student_id] || {};
        const normInput = normalizeSchoolLevelAndGrade({
          school_name: recordInput.school_name || prevProf.school_name,
          school_level: recordInput.school_level ?? prevProf.school_level,
          school_grade: recordInput.school_grade ?? prevProf.school_grade,
          grade_code: recordInput.grade_code ?? prevProf.grade_code,
          grade_system: recordInput.grade_system ?? prevProf.grade_system,
        });

        // ⚠️ 과거 시험 입력 시 학생의 '현재 학년'을 과거 학년으로 덮어쓰지 않도록 보호:
        // 프로필에 아직 학년이 비어있을 때만 초기 학년을 채우고, 이미 있으면 학교명이 비어있을 때만 학교명 보완
        const hasExistingGrade = Boolean(prevProf.grade_code || prevProf.school_grade);
        const inputSchoolTrimmed = (recordInput.school_name || '').trim();
        if (!hasExistingGrade) {
          store.studentProfiles[recordInput.student_id] = {
            ...prevProf,
            school_name: inputSchoolTrimmed || prevProf.school_name || '',
            school_level: normInput.school_level,
            school_grade: normInput.school_grade,
            grade_code: normInput.grade_code,
            grade_system: normInput.grade_system,
            updated_at: new Date().toISOString(),
          };
        } else if (inputSchoolTrimmed && !prevProf.school_name) {
          store.studentProfiles[recordInput.student_id] = {
            ...prevProf,
            school_name: inputSchoolTrimmed,
            updated_at: new Date().toISOString(),
          };
        }

        const schoolName = (
          recordInput.school_name ||
          store.studentProfiles[recordInput.student_id]?.school_name ||
          ''
        ).trim();

        // 기존 동일 시험(학생 + 연도 + 학교급 + 학년 + 시험구분 + 시험시기 + 과목) 또는 ID 매칭 확인
        const existingIdx = store.scores.findIndex((sc) => {
          if (recordInput.id && sc.id === recordInput.id) return true;
          const scLevel = sc.school_level || 'HIGH';
          return (
            sc.student_id === recordInput.student_id &&
            Number(sc.exam_year) === Number(recordInput.exam_year) &&
            scLevel === normInput.school_level &&
            Number(sc.school_grade) === Number(normInput.school_grade) &&
            sc.exam_category === recordInput.exam_category &&
            sc.exam_period === recordInput.exam_period &&
            sc.subject === recordInput.subject
          );
        });

        const normalized = normalizeScoreRecord(
          {
            ...recordInput,
            school_name: schoolName,
            school_level: normInput.school_level,
            school_grade: normInput.school_grade,
            grade_code: normInput.grade_code,
            grade_system: normInput.grade_system,
          },
          existingIdx >= 0 ? store.scores[existingIdx].id : null,
          user.id
        );

        if (existingIdx >= 0) {
          store.scores[existingIdx] = normalized;
        } else {
          store.scores.push(normalized);
        }

        // 동일 학교·동일 시험 학생들에게 학교 평균/표준편차/수강자수 자동 공유 (syncSchoolStats 옵션 기본 활성)
        if (
          body.syncSchoolStats !== false &&
          normalized.exam_category === 'INTERNAL' &&
          normalized.school_name
        ) {
          store.scores = store.scores.map((sc) => {
            const scLevel = sc.school_level || 'HIGH';
            if (
              sc.id !== normalized.id &&
              sc.exam_category === 'INTERNAL' &&
              sc.school_name === normalized.school_name &&
              Number(sc.exam_year) === Number(normalized.exam_year) &&
              scLevel === normalized.school_level &&
              Number(sc.school_grade) === Number(normalized.school_grade) &&
              sc.exam_period === normalized.exam_period &&
              sc.subject === normalized.subject
            ) {
              const nextMean =
                normalized.school_mean !== null ? normalized.school_mean : sc.school_mean;
              const nextStdDev =
                normalized.school_std_dev !== null ? normalized.school_std_dev : sc.school_std_dev;
              const nextTotal =
                normalized.total_students !== null ? normalized.total_students : sc.total_students;
              const nextAchDist =
                normalized.achievement_dist ? normalized.achievement_dist : sc.achievement_dist || null;
              const peerGradeSys =
                Number(store.studentProfiles[sc.student_id]?.grade_system) ||
                (scLevel === 'MIDDLE' ? 5 : 9);
              const peerAutoGrade = calculateAutoGrade(
                {
                  ...sc,
                  school_mean: nextMean,
                  school_std_dev: nextStdDev,
                  total_students: nextTotal,
                },
                peerGradeSys
              );

              return {
                ...sc,
                school_mean: nextMean,
                school_std_dev: nextStdDev,
                total_students: nextTotal,
                achievement_dist: nextAchDist,
                grade: peerAutoGrade.grade ?? sc.grade,
              };
            }
            return sc;
          });
        }

        await saveScoreStore(db, store);
        return NextResponse.json({
          success: true,
          score: normalized,
          scores: scopeScoresForResponse(store.scores),
          studentProfiles: store.studentProfiles,
        });
      }

      // 3. 시험별 엑셀형 일괄 저장 (BATCH_SAVE)
      if (action === 'BATCH_SAVE') {
        const { examMeta, rows = [], syncSchoolStats = true } = body;
        if (!examMeta || !Array.isArray(rows)) {
          return NextResponse.json(
            { error: '일괄 저장할 데이터가 올바르지 않습니다.' },
            { status: 400 }
          );
        }

        const normMeta = normalizeSchoolLevelAndGrade(examMeta);
        let savedCount = 0;
        let deletedCount = 0;
        const deletedScoreIds = [];
        const schoolStatsMap = {};

        for (const row of rows) {
          if (!row.student_id || !isStudentAllowed(row.student_id)) continue;

          const prevProf = store.studentProfiles[row.student_id] || {};
          const rowNorm = normalizeSchoolLevelAndGrade({
            school_name: row.school_name ?? prevProf.school_name,
            school_level: examMeta.school_level ?? normMeta.school_level,
            school_grade: examMeta.school_grade ?? normMeta.school_grade,
            grade_code: examMeta.grade_code ?? normMeta.grade_code,
            grade_system: row.grade_system ?? prevProf.grade_system,
          });

          // ⚠️ 과거 시험 일괄 입력 시 학생의 현재 학년 덮어쓰기 방지 (미지정일 때만 초기 채움, 학교명만 보완)
          const hasExistingGrade = Boolean(prevProf.grade_code || prevProf.school_grade);
          const cleanRowSchool = row.school_name !== undefined ? String(row.school_name).trim() : '';
          if (!hasExistingGrade) {
            store.studentProfiles[row.student_id] = {
              ...prevProf,
              school_name: cleanRowSchool || prevProf.school_name || '',
              school_level: rowNorm.school_level,
              school_grade: rowNorm.school_grade,
              grade_code: rowNorm.grade_code,
              grade_system: rowNorm.grade_system,
              updated_at: new Date().toISOString(),
            };
          } else if (cleanRowSchool && cleanRowSchool !== (prevProf.school_name || '')) {
            store.studentProfiles[row.student_id] = {
              ...prevProf,
              school_name: cleanRowSchool,
              updated_at: new Date().toISOString(),
            };
          }

          const existingIdx = store.scores.findIndex((sc) => {
            if (row.id && sc.id === row.id) return true;
            const scLevel = sc.school_level || 'HIGH';
            return (
              sc.student_id === row.student_id &&
              Number(sc.exam_year) === Number(examMeta.exam_year) &&
              scLevel === rowNorm.school_level &&
              Number(sc.school_grade) === Number(rowNorm.school_grade) &&
              sc.exam_category === examMeta.exam_category &&
              sc.exam_period === examMeta.exam_period &&
              sc.subject === examMeta.subject
            );
          });

          const hasScoreData =
            !row.delete_row &&
            ((row.raw_score !== '' && row.raw_score !== null && row.raw_score !== undefined) ||
              (row.manual_grade !== '' &&
                row.manual_grade !== null &&
                row.manual_grade !== undefined) ||
              (row.rank !== '' && row.rank !== null && row.rank !== undefined) ||
              (row.percentile !== '' && row.percentile !== null && row.percentile !== undefined));

          // 기존에 성적이 있던 행인데 점수를 모두 비웠거나 삭제 표시한 경우 기존 성적 레코드 삭제
          if (!hasScoreData) {
            if (existingIdx >= 0) {
              deletedScoreIds.push(store.scores[existingIdx].id);
              store.scores.splice(existingIdx, 1);
              deletedCount++;
            }
            continue;
          }

          const mergedInput = {
            ...examMeta,
            ...row,
            school_level: rowNorm.school_level,
            school_grade: rowNorm.school_grade,
            grade_code: rowNorm.grade_code,
            grade_system: rowNorm.grade_system,
            school_name: (
              row.school_name ??
              store.studentProfiles[row.student_id]?.school_name ??
              ''
            ).trim(),
          };

          const normalized = normalizeScoreRecord(
            mergedInput,
            existingIdx >= 0 ? store.scores[existingIdx].id : null,
            user.id
          );

          if (existingIdx >= 0) {
            store.scores[existingIdx] = normalized;
          } else {
            store.scores.push(normalized);
          }
          savedCount++;

          // 학교별 평균/표준편차/전교생수 수집 (타 반 동교생 자동 동기화용)
          if (normalized.exam_category === 'INTERNAL' && normalized.school_name) {
            const prevStats = schoolStatsMap[normalized.school_name] || {};
            schoolStatsMap[normalized.school_name] = {
              school_mean:
                normalized.school_mean !== null
                  ? normalized.school_mean
                  : prevStats.school_mean ?? null,
              school_std_dev:
                normalized.school_std_dev !== null
                  ? normalized.school_std_dev
                  : prevStats.school_std_dev ?? null,
              total_students:
                normalized.total_students !== null
                  ? normalized.total_students
                  : prevStats.total_students ?? null,
            };
          }
        }

        // 일괄 저장 후 다른 반에 속한 동일 학교·동일 시험 학생들의 기존 기록에도 평균/표준편차/전교생수 동기화
        if (
          syncSchoolStats !== false &&
          examMeta.exam_category === 'INTERNAL' &&
          Object.keys(schoolStatsMap).length > 0
        ) {
          store.scores = store.scores.map((sc) => {
            const scLevel = sc.school_level || 'HIGH';
            if (
              sc.exam_category === 'INTERNAL' &&
              sc.school_name &&
              schoolStatsMap[sc.school_name] &&
              Number(sc.exam_year) === Number(examMeta.exam_year) &&
              scLevel === normMeta.school_level &&
              Number(sc.school_grade) === Number(normMeta.school_grade) &&
              sc.exam_period === examMeta.exam_period &&
              sc.subject === examMeta.subject
            ) {
              const donor = schoolStatsMap[sc.school_name];
              const nextMean = sc.school_mean !== null ? sc.school_mean : donor.school_mean;
              const nextStdDev =
                sc.school_std_dev !== null ? sc.school_std_dev : donor.school_std_dev;
              const nextTotal =
                sc.total_students !== null ? sc.total_students : donor.total_students;
              const peerGradeSys =
                Number(store.studentProfiles[sc.student_id]?.grade_system) ||
                (scLevel === 'MIDDLE' ? 5 : 9);
              const peerAutoGrade = calculateAutoGrade(
                {
                  ...sc,
                  school_mean: nextMean,
                  school_std_dev: nextStdDev,
                  total_students: nextTotal,
                },
                peerGradeSys
              );

              return {
                ...sc,
                school_mean: nextMean,
                school_std_dev: nextStdDev,
                total_students: nextTotal,
                grade: peerAutoGrade.grade ?? sc.grade,
              };
            }
            return sc;
          });
        }

        await saveScoreStore(db, store, { deletedScoreIds });
        return NextResponse.json({
          success: true,
          savedCount,
          deletedCount,
          scores: scopeScoresForResponse(store.scores),
          studentProfiles: store.studentProfiles,
          examPapers: store.examPapers || [],
        });
      }

      // 6. 학교별 시험지(문항표) 템플릿 저장 (신규 / 수정)
      if (action === 'SAVE_EXAM_PAPER') {
        const paperInput = body.examPaper || {};
        const schoolName = String(paperInput.school_name || '').trim();
        if (!schoolName) {
          return NextResponse.json({ error: '학교명을 입력해 주세요.' }, { status: 400 });
        }
        const rawQuestions = Array.isArray(paperInput.questions) ? paperInput.questions : [];
        const normalizedQuestions = rawQuestions
          .map((q, idx) => ({
            q_no: String(q?.q_no || idx + 1).trim(),
            q_type: q?.q_type === 'ESSAY' ? 'ESSAY' : 'OBJECTIVE',
            points: Number((Number(q?.points) || 0).toFixed(2)),
            unit_tag: String(q?.unit_tag || '').trim(),
            topic: String(q?.topic || '').trim(),
            difficulty: ['LOW', 'MEDIUM', 'HIGH', 'KILLER'].includes(q?.difficulty)
              ? q.difficulty
              : 'MEDIUM',
          }))
          .filter((q) => q.q_no && q.points > 0);

        if (normalizedQuestions.length === 0) {
          return NextResponse.json({ error: '최소 1개 이상의 문항과 배점을 입력해 주세요.' }, { status: 400 });
        }

        const normLevel = normalizeSchoolLevelAndGrade(paperInput);
        const now = new Date().toISOString();
        const paperId =
          paperInput.id || `paper_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const totalPoints = Number(
          normalizedQuestions.reduce((acc, q) => acc + q.points, 0).toFixed(2)
        );

        const paperRecord = {
          id: paperId,
          school_name: schoolName,
          exam_year: Number(paperInput.exam_year) || new Date().getFullYear(),
          grade_code: normLevel.grade_code,
          school_level: normLevel.school_level,
          school_grade: normLevel.school_grade,
          exam_category: paperInput.exam_category === 'MOCK' ? 'MOCK' : 'INTERNAL',
          exam_period: paperInput.exam_period || '1_MID',
          subject: String(paperInput.subject || '').trim() || '수학',
          questions: normalizedQuestions,
          total_points: totalPoints,
          updated_by: user.id,
          created_at: paperInput.created_at || now,
          updated_at: now,
        };

        store.examPapers = Array.isArray(store.examPapers) ? store.examPapers : [];
        const existingIdx = store.examPapers.findIndex((p) => p.id === paperId);
        if (existingIdx >= 0) {
          paperRecord.created_at = store.examPapers[existingIdx].created_at || now;
          store.examPapers[existingIdx] = paperRecord;
        } else {
          store.examPapers.push(paperRecord);
        }

        await saveScoreStore(db, store);
        return NextResponse.json({
          success: true,
          examPaper: paperRecord,
          examPapers: store.examPapers,
        });
      }

      // 7. 학교별 시험지(문항표) 삭제
      if (action === 'DELETE_EXAM_PAPER') {
        const paperId = String(body.examPaperId || '').trim();
        if (!paperId) {
          return NextResponse.json({ error: '삭제할 시험지 ID가 필요합니다.' }, { status: 400 });
        }
        store.examPapers = (store.examPapers || []).filter((p) => p.id !== paperId);
        await saveScoreStore(db, store, { deletedExamPaperIds: [paperId] });
        return NextResponse.json({
          success: true,
          examPapers: store.examPapers,
        });
      }

      return NextResponse.json({ error: '지원하지 않는 요청 액션입니다.' }, { status: 400 });
    });
  } catch (err) {
    console.error('POST /api/scores error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/**
 * DELETE /api/scores?id=... — 성적 레코드 삭제 (담당 학생 권한 검증 포함)
 */
export async function DELETE(req) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;
  if (!canAccessScoresFeature(user)) {
    return NextResponse.json({ error: '현재 비공개 준비 중인 기능입니다.' }, { status: 403 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: '삭제할 성적 ID가 필요합니다.' }, { status: 400 });
    }

    const db = getSupabaseAdmin(req);
    const isHeadOrAdmin = user.role === 'HEAD_TEACHER' || user.role === 'ADMIN';
    let allowedStudentIdSet = null;
    if (!isHeadOrAdmin) {
      const roster = await fetchAccessibleStudentsAndClasses(db, user);
      allowedStudentIdSet = new Set(roster.students.map((s) => String(s.id)));
    }

    return await runWithStoreLock(async () => {
      const store = await loadScoreStore(db);
      const targetScore = store.scores.find((sc) => sc.id === id);

      if (!targetScore) {
        return NextResponse.json({ error: '해당 성적 기록을 찾을 수 없습니다.' }, { status: 404 });
      }
      if (!isHeadOrAdmin && !allowedStudentIdSet.has(String(targetScore.student_id))) {
        return NextResponse.json({ error: '본인 담당 학생의 성적만 삭제할 수 있습니다.' }, { status: 403 });
      }

      store.scores = store.scores.filter((sc) => sc.id !== id);
      await saveScoreStore(db, store, { deletedScoreIds: [id] });

      const scopedScores = isHeadOrAdmin
        ? store.scores
        : store.scores.filter((sc) => allowedStudentIdSet.has(String(sc.student_id)));

      return NextResponse.json({
        success: true,
        scores: scopedScores,
      });
    });
  } catch (err) {
    console.error('DELETE /api/scores error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
