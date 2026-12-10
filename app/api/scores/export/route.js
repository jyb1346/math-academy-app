import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { loadScoreStore, enrichStudentsWithProfiles, getTodayKSTDate } from '@/lib/scoreStore';
import { getExamSortOrder, formatExamFullLabel } from '@/lib/scoreUtils';
import { buildXlsxBuffer } from '@/lib/xlsxBuilder';
import { canAccessScoresFeature } from '@/lib/scoresAccess';

// GET /api/scores/export — 전체 성적 및 오답 패인 엑셀(.xlsx) 백업 다운로드
export async function GET(req) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;
  if (!canAccessScoresFeature(user)) {
    return NextResponse.json({ error: '현재 비공개 준비 중인 기능입니다.' }, { status: 403 });
  }

  try {
    const db = getSupabaseAdmin(req);
    const isHeadOrAdmin = user.role === 'HEAD_TEACHER' || user.role === 'ADMIN';

    const [store, studentsRes, classesRes, csRes] = await Promise.all([
      loadScoreStore(db),
      db.from('users').select('id, name, email, teacher_id').eq('role', 'STUDENT'),
      db.from('classes').select('id, name, teacher_id'),
      db.from('class_students').select('student_id, class_id'),
    ]);

    const allClasses = classesRes.data || [];
    const allCS = csRes.data || [];
    const rawStudents = studentsRes.data || [];

    let allowedIds = null;
    if (!isHeadOrAdmin) {
      const myClassIds = new Set(
        allClasses.filter((c) => c.teacher_id === user.id).map((c) => String(c.id))
      );
      const enrolledIds = new Set(
        allCS.filter((cs) => myClassIds.has(String(cs.class_id))).map((cs) => String(cs.student_id))
      );
      allowedIds = new Set(
        rawStudents
          .filter((s) => s.teacher_id === user.id || enrolledIds.has(String(s.id)))
          .map((s) => String(s.id))
      );
    }

    const enrichedStudents = enrichStudentsWithProfiles(rawStudents, store.studentProfiles || {})
      .filter((s) => (!allowedIds || allowedIds.has(String(s.id))) && !s.is_deleted)
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));

    const studentMap = new Map(enrichedStudents.map((s) => [String(s.id), s]));
    const scopedScores = (store.scores || [])
      .filter((sc) => !allowedIds || allowedIds.has(String(sc.student_id)))
      .sort((a, b) => {
        const nameA = studentMap.get(String(a.student_id))?.name || '';
        const nameB = studentMap.get(String(b.student_id))?.name || '';
        const cmp = nameA.localeCompare(nameB, 'ko');
        if (cmp !== 0) return cmp;
        return getExamSortOrder(a) - getExamSortOrder(b);
      });

    const todayKST = getTodayKSTDate();

    // Sheet 1: 전체 성적 백업
    const scoreRows = [
      { height: 26, cells: [{ v: `품수학 학원 성적 및 오답 패인 전체 백업 (${todayKST})`, s: 1 }] },
      { height: 18, cells: [{ v: `총 성적 레코드: ${scopedScores.length}건 | 대상 학생: ${enrichedStudents.length}명`, s: 2 }] },
      { height: 8, cells: [] },
      {
        height: 24,
        cells: [
          { v: '학생명', s: 3 },
          { v: '현재 학년', s: 3 },
          { v: '학교명', s: 3 },
          { v: '구분', s: 3 },
          { v: '시험명', s: 3 },
          { v: '원점수', s: 3 },
          { v: '등급', s: 3 },
          { v: '등수/전체', s: 3 },
          { v: '학교평균', s: 3 },
          { v: '표준편차', s: 3 },
          { v: '계산실수', s: 3 },
          { v: '조건누락', s: 3 },
          { v: '서술형감점', s: 3 },
          { v: '시간부족', s: 3 },
          { v: '개념부족', s: 3 },
          { v: '접근실패', s: 3 },
          { v: '킬러오답', s: 3 },
          { v: '취약 단원', s: 3 },
          { v: '선생님 메모', s: 3 },
        ],
      },
    ];

    scopedScores.forEach((sc) => {
      const st = studentMap.get(String(sc.student_id));
      const eb = sc.error_breakdown || {};
      const rankStr =
        sc.rank && sc.total_students
          ? `${sc.rank}/${sc.total_students}`
          : sc.rank
          ? `${sc.rank}등`
          : '';
      scoreRows.push({
        height: 20,
        cells: [
          { v: st?.name || '(삭제된 학생)', s: 6 },
          { v: st?.grade_label || '', s: 4 },
          { v: sc.school_name || st?.school_name || '', s: 4 },
          { v: sc.exam_category === 'MOCK' ? '모의고사' : '내신', s: 4 },
          { v: formatExamFullLabel(sc), s: 5 },
          { v: sc.raw_score !== null && sc.raw_score !== undefined ? Number(sc.raw_score) : '', s: 4 },
          { v: sc.grade !== null && sc.grade !== undefined ? `${sc.grade}등급` : '', s: 4 },
          { v: rankStr, s: 4 },
          { v: sc.school_mean !== null && sc.school_mean !== undefined ? Number(sc.school_mean) : '', s: 4 },
          { v: sc.school_std_dev !== null && sc.school_std_dev !== undefined ? Number(sc.school_std_dev) : '', s: 4 },
          { v: Number(eb.mistake_calc) || 0, s: 4 },
          { v: Number(eb.mistake_cond) || 0, s: 4 },
          { v: Number(eb.mistake_essay) || 0, s: 4 },
          { v: Number(eb.mistake_time) || 0, s: 4 },
          { v: Number(eb.skill_concept) || 0, s: 4 },
          { v: Number(eb.skill_approach) || 0, s: 4 },
          { v: Number(eb.skill_killer) || 0, s: 4 },
          { v: Array.isArray(sc.weak_units) ? sc.weak_units.join(', ') : '', s: 5 },
          { v: sc.memo || '', s: 5 },
        ],
      });
    });

    // Sheet 2: 학생 프로필 및 목표 요약
    const profileRows = [
      { height: 26, cells: [{ v: `학생 학년·학교·등급제 프로필 백업 (${todayKST})`, s: 1 }] },
      { height: 8, cells: [] },
      {
        height: 24,
        cells: [
          { v: '학생명', s: 3 },
          { v: '재원 상태', s: 3 },
          { v: '학년', s: 3 },
          { v: '학교명', s: 3 },
          { v: '등급제', s: 3 },
          { v: '목표 등급', s: 3 },
          { v: '목표 점수', s: 3 },
          { v: '등록 시험 수', s: 3 },
        ],
      },
    ];

    enrichedStudents.forEach((st) => {
      const examCnt = scopedScores.filter((sc) => String(sc.student_id) === String(st.id)).length;
      profileRows.push({
        height: 20,
        cells: [
          { v: st.name || '', s: 6 },
          { v: st.is_withdrawn ? `퇴원(${st.withdrawn_date || '-'})` : '재원', s: 4 },
          { v: st.grade_label || '미지정', s: 4 },
          { v: st.school_name || '', s: 4 },
          { v: `${st.grade_system || 5}등급제`, s: 4 },
          { v: st.target_grade ? `${st.target_grade}등급` : '', s: 4 },
          { v: st.target_score ? `${st.target_score}점` : '', s: 4 },
          { v: examCnt, s: 4 },
        ],
      });
    });

    const buffer = buildXlsxBuffer([
      {
        name: '성적_오답패인_백업',
        cols: [12, 10, 14, 10, 32, 9, 9, 12, 10, 10, 9, 9, 10, 9, 9, 9, 9, 22, 28],
        rows: scoreRows,
        merges: ['A1:S1', 'A2:S2'],
        freezeRow: 4,
      },
      {
        name: '학생_프로필_목표',
        cols: [14, 14, 10, 16, 11, 11, 11, 13],
        rows: profileRows,
        merges: ['A1:H1'],
        freezeRow: 3,
      },
    ]);

    const fileName = encodeURIComponent(`품수학_성적_백업_${todayKST}.xlsx`);
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="poom_scores_${todayKST}.xlsx"; filename*=UTF-8''${fileName}`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    console.error('GET /api/scores/export error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
