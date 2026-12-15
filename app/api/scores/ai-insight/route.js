import { NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { canAccessScoresFeature } from '@/lib/scoresAccess';
import { loadScoreStore } from '@/lib/scoreStore';
import { analyzeStudentLearningState, parseEvaluationRecord } from '@/lib/evalUtils';
import {
  ERROR_REASON_CATEGORIES,
  formatExamFullLabel,
  getExamSortOrder,
  aggregateWeakUnits,
} from '@/lib/scoreUtils';

export const maxDuration = 60;

const CLINIC_CHECKLIST_SCHEMA = {
  type: 'object',
  properties: {
    headline: {
      type: 'string',
      description: '학생의 이번 시험 오답 핵심 진단을 1문장(35자 이내)으로 요약',
    },
    checklist: {
      type: 'array',
      description: '다음 클리닉·보완 수업에서 집중 점검할 구체적 체크리스트 3가지',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '체크리스트 항목 제목 (15자 내외)' },
          focusArea: { type: 'string', description: '관련 단원 또는 풀이 습관 (예: 함수·그래프 / 조건 누락)' },
          action: { type: 'string', description: '클리닉 시간에 선생님과 학생이 실제로 수행할 구체적 훈련 방법 (1~2문장)' },
        },
        required: ['title', 'focusArea', 'action'],
      },
    },
    clinicMemoText: {
      type: 'string',
      description: '시험 총평/클리닉 메모란에 바로 붙여넣을 수 있는 깔끔한 3~4줄 학습 처방 요약',
    },
  },
  required: ['headline', 'checklist', 'clinicMemoText'],
};

const MONTHLY_BRIEFING_SCHEMA = {
  type: 'object',
  properties: {
    growth: {
      type: 'string',
      description: '① 최근 성장·강점 (실제 출결·숙제·역량·성적 수치를 근거로 따뜻한 칭찬 2~3문장)',
    },
    habitsToFix: {
      type: 'string',
      description: '② 지금 집중 보완할 학습 습관·취약점 (비난 없이 객관적·건설적으로 2~3문장)',
    },
    nextMonthPlan: {
      type: 'string',
      description: '③ 다음 달 학원 지도 계획 및 목표 (구체적 실행 계획 2~3문장)',
    },
    kakaoScript: {
      type: 'string',
      description: '학부모님께 카카오톡으로 바로 보낼 수 있는 자연스럽고 정중한 종합 브리핑 문구 (인사말 포함 6~9줄)',
    },
  },
  required: ['growth', 'habitsToFix', 'nextMonthPlan', 'kakaoScript'],
};

const PRIORITY_ACTIONS_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      description: '각 최우선 감점 항목별 개인 맞춤 피드백 목록',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string', description: '감점 항목 key (예: skill_approach, mistake_essay)' },
          action: {
            type: 'string',
            description: '학생의 실제 틀린 문항 번호·세부 유형·감점 폭을 녹여낸 자연스러운 개인 맞춤 피드백 (2문장, 120자 내외)',
          },
        },
        required: ['key', 'action'],
      },
    },
  },
  required: ['items'],
};

function extractOutputText(interaction) {
  if (typeof interaction?.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  const outputs = Array.isArray(interaction?.outputs) ? interaction.outputs : [];
  for (let i = outputs.length - 1; i >= 0; i--) {
    const out = outputs[i];
    if (typeof out?.text === 'string' && out.text.trim()) return out.text.trim();
  }
  return '';
}

function parseJsonResult(interaction) {
  const raw = extractOutputText(interaction);
  if (!raw) throw new Error('AI 응답이 비어 있습니다. 다시 시도해 주세요.');
  try {
    return JSON.parse(raw);
  } catch {
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    return JSON.parse(cleaned);
  }
}

// GET /api/scores/ai-insight?interactionId=... — 백그라운드 AI 생성 결과 폴링
export async function GET(req) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;
  if (!canAccessScoresFeature(user)) {
    return NextResponse.json({ error: '현재 비공개 준비 중인 기능입니다.' }, { status: 403 });
  }

  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: 'GEMINI_API_KEY가 설정되지 않았습니다.' }, { status: 500 });
  }

  const interactionId = req.nextUrl?.searchParams?.get('interactionId');
  if (!interactionId) {
    return NextResponse.json({ error: 'interactionId가 필요합니다.' }, { status: 400 });
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const interaction = await ai.interactions.get(interactionId);
    const status = interaction?.status || 'in_progress';

    if (status === 'completed') {
      const result = parseJsonResult(interaction);
      return NextResponse.json({ ok: true, status: 'completed', result });
    }
    if (status === 'failed' || status === 'cancelled') {
      const errMsg =
        interaction?.error?.message ||
        (typeof interaction?.error === 'string' ? interaction.error : '') ||
        'AI 생성에 실패했습니다. 다시 시도해 주세요.';
      return NextResponse.json({ ok: false, status: 'failed', error: errMsg }, { status: 502 });
    }
    return NextResponse.json({ ok: true, status });
  } catch (err) {
    console.error('GET /api/scores/ai-insight poll error:', err);
    return NextResponse.json({ error: `상태 조회 오류: ${err.message}` }, { status: 500 });
  }
}

// POST /api/scores/ai-insight — 4번(클리닉 보완 체크리스트) / 5번(월말 종합 학습 브리핑) 백그라운드 생성 시작
export async function POST(req) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;
  if (!canAccessScoresFeature(user)) {
    return NextResponse.json({ error: '현재 비공개 준비 중인 기능입니다.' }, { status: 403 });
  }

  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: '서버에 GEMINI_API_KEY가 설정되지 않았습니다.' },
      { status: 500 }
    );
  }

  try {
    const body = await req.json();
    const mode =
      body.mode === 'MONTHLY_BRIEFING'
        ? 'MONTHLY_BRIEFING'
        : body.mode === 'PRIORITY_ACTIONS'
        ? 'PRIORITY_ACTIONS'
        : 'CLINIC_CHECKLIST';
    const studentId = String(body.studentId || '').trim();
    const studentName = String(body.studentName || '학생').trim();

    if (!studentId) {
      return NextResponse.json({ error: 'studentId가 필요합니다.' }, { status: 400 });
    }

    const db = getSupabaseAdmin(req);
    const store = await loadScoreStore(db);
    const studentProfile = store.studentProfiles?.[studentId] || {};
    const studentScores = (store.scores || [])
      .filter((sc) => String(sc.student_id) === studentId)
      .sort((a, b) => getExamSortOrder(a) - getExamSortOrder(b));

    let prompt = '';
    let schema = CLINIC_CHECKLIST_SCHEMA;

    if (mode === 'CLINIC_CHECKLIST') {
      const examId = String(body.examId || '').trim();
      const exam =
        studentScores.find((sc) => sc.id === examId) ||
        studentScores[studentScores.length - 1] ||
        null;

      if (!exam) {
        return NextResponse.json(
          { error: '분석할 시험 성적 기록이 없습니다.' },
          { status: 400 }
        );
      }

      const examTitle = formatExamFullLabel(exam);
      const errorLines = ERROR_REASON_CATEGORIES.map((cat) => {
        const v = Number(exam.error_breakdown?.[cat.key]) || 0;
        return v > 0 ? `- ${cat.label}: -${v}점` : null;
      }).filter(Boolean);

      const wrongItemLines = (exam.wrong_items || []).map((w) => {
        const cat = ERROR_REASON_CATEGORIES.find((c) => c.key === w.reason_key);
        return `- ${w.q_no}번 (${w.q_type === 'ESSAY' ? '서술형' : '객관식'}, -${w.lost_points}/${w.points}점, 단원: ${w.unit_tag || '미지정'}${w.topic ? `, 유형: ${w.topic}` : ''}, 원인: ${cat?.label || w.reason_key || '미분류'})`;
      });

      const cumulativeWeak = aggregateWeakUnits(studentScores)
        .slice(0, 3)
        .map((u) => `${u.unit}(${u.count}회)`)
        .join(', ');

      prompt = [
        '당신은 한국 중·고등 수학 전문 학원(품수학 학원)의 원장님을 돕는 수석 학습 컨설턴트입니다.',
        '아래 학생의 시험 성적과 문항별 오답·감점 원인을 분석해서, 다음 클리닉 및 기말 대비 수업에서 즉시 활용할 수 있는 [개인별 클리닉·보완 체크리스트 3가지]와 [메모용 학습 처방 요약]을 작성하세요.',
        '',
        `학생명: ${studentName} (${studentProfile.school_name || '학교 미지정'} ${studentProfile.grade_code || ''})`,
        `대상 시험: ${examTitle}`,
        `성적: 원점수 ${exam.raw_score ?? '-'}점 (객관식 ${exam.objective_score ?? '-'} / 서술형 ${exam.essay_score ?? '-'}), 학교평균 ${exam.school_mean ?? '-'}점, 등급 ${exam.grade ?? '-'}`,
        `7대 오답 감점:\n${errorLines.length > 0 ? errorLines.join('\n') : '- 미분류'}`,
        `문항별 오답 상세:\n${wrongItemLines.length > 0 ? wrongItemLines.join('\n') : '- 문항별 체크 없음'}`,
        `이번 시험 취약 단원: ${(exam.weak_units || []).join(', ') || '미지정'}`,
        `누적 취약 단원 TOP 3: ${cumulativeWeak || '없음'}`,
        exam.memo ? `선생님 기존 메모: ${exam.memo}` : '',
        '',
        '작성 원칙:',
        '1. 추상적인 조언("열심히 복습하자") 금지. 실제 틀린 문항의 유형과 감점 원인에 딱 맞춘 구체적 훈련(예: "조건 밑줄 긋기 루틴", "서술형 필수 동치 변형 3단계 쓰기")을 제시하세요.',
        '2. checklist는 정확히 3개로 작성하고, 우선순위가 높은 순서대로 배치하세요.',
        '3. 한국어로 자연스럽고 전문적인 어조로 작성하세요.',
      ]
        .filter(Boolean)
        .join('\n');

      schema = CLINIC_CHECKLIST_SCHEMA;
    } else if (mode === 'PRIORITY_ACTIONS') {
      const examId = String(body.examId || '').trim();
      const exam =
        studentScores.find((sc) => sc.id === examId) ||
        studentScores[studentScores.length - 1] ||
        null;
      const priorityKeys = Array.isArray(body.priorityKeys) ? body.priorityKeys : [];

      if (!exam || priorityKeys.length === 0) {
        return NextResponse.json(
          { error: '맞춤 처방을 생성할 시험 또는 감점 항목이 없습니다.' },
          { status: 400 }
        );
      }

      const examTitle = formatExamFullLabel(exam);
      const targetBlocks = priorityKeys.map((pk) => {
        const cat = ERROR_REASON_CATEGORIES.find((c) => c.key === pk);
        const lost = Number(exam.error_breakdown?.[pk]) || 0;
        const matchedItems = (exam.wrong_items || [])
          .filter((w) => w.reason_key === pk)
          .map(
            (w) =>
              `${w.q_no}번(-${w.lost_points}/${w.points}점, ${w.unit_tag || ''}${w.topic ? `/${w.topic}` : ''})`
          )
          .join(', ');
        return `- key="${pk}" (${cat?.label || pk}, -${lost}점): 해당 오답 문항 [${matchedItems || '문항 미지정'}]`;
      });

      prompt = [
        '당신은 품수학 학원 원장님을 돕는 수학 학습 컨설턴트입니다.',
        '아래 학생의 시험 오답 데이터를 바탕으로, 정형화된 템플릿 느낌이 나지 않는 [진짜 개인별 최우선 처방 피드백]을 각 감점 항목(key)마다 작성해 주세요.',
        '',
        `학생명: ${studentName} (${studentProfile.school_name || ''} ${studentProfile.grade_code || ''})`,
        `시험: ${examTitle} (원점수 ${exam.raw_score ?? '-'}점)`,
        `작성 대상 감점 항목:\n${targetBlocks.join('\n')}`,
        exam.memo ? `원장님 참고 메모: ${exam.memo}` : '',
        '',
        '작성 규칙:',
        '1. 각 key별로 정확히 1개씩 items 배열에 담아 반환하세요 (key 문자열 그대로 유지).',
        '2. 학생이 실제로 틀린 문항 번호와 세부 유형(topic)을 자연스럽게 언급하며, 왜 감점되었고 다음 시험 전까지 구체적으로 무엇을 어떻게 훈련할지 2문장(100~140자)으로 따뜻하고 전문적으로 작성하세요.',
        '3. "틀린 유형은 ~ 3회독하세요" 같은 기계적인 상투어 대신 학생 맞춤형 표현을 쓰세요.',
      ]
        .filter(Boolean)
        .join('\n');

      schema = PRIORITY_ACTIONS_SCHEMA;
    } else {
      // MONTHLY_BRIEFING: 최근 한 달 일일 평가(출결·숙제·진도·교재·단원테스트·6대역량·코멘트) 전용 — 내신 점수 제외
      const { data: evalRows, error: evalErr } = await db
        .from('daily_evaluations')
        .select('*')
        .eq('student_id', studentId)
        .order('eval_date', { ascending: false })
        .limit(30);

      if (evalErr) {
        return NextResponse.json({ error: evalErr.message }, { status: 500 });
      }

      if (!evalRows || evalRows.length === 0) {
        return NextResponse.json(
          { error: '최근 일일 학습 평가 기록이 없어 월말 브리핑을 생성할 수 없습니다.' },
          { status: 400 }
        );
      }

      const diagRecent = analyzeStudentLearningState(evalRows, {
        periodScope: 'RECENT_4W',
        studentProfile,
      });
      const diagAll = analyzeStudentLearningState(evalRows, {
        periodScope: 'ALL',
        studentProfile,
      });

      // 최근 8회 수업의 진도·교재·선생님 코멘트 추출
      const recentLessonLogs = evalRows.slice(0, 8).map((ev) => {
        const parsed = parseEvaluationRecord(ev);
        const books = (parsed.homeworkBooks || [])
          .filter((b) => b?.name)
          .map((b) => `${b.name}(${b.status || '미체크'})`)
          .join(', ');
        const cleanMemo = (parsed.cleanComment || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        return `- ${ev.eval_date} [${ev.attendance_status || 'ATTEND'}]${parsed.lessonProgress ? ` 진도:${parsed.lessonProgress}` : ''}${parsed.testScore ? ` 테스트:${parsed.testScore}점` : ''}${books ? ` 과제:${books}` : ''}${cleanMemo ? ` 메모:"${cleanMemo}"` : ''}`;
      });

      const evalSummaryBlock = diagRecent?.hasData
        ? [
            `[최근 4주 학원 수업·과제 데이터]`,
            `- 진단 요약: ${diagRecent.grade?.badgeText} / ${diagRecent.headline}`,
            `- 출결: 총 ${diagRecent.attendance?.totalClasses}회 중 출석 ${diagRecent.attendance?.attendCount}회, 지각 ${diagRecent.attendance?.lateCount}회, 결석 ${diagRecent.attendance?.absentCount}회 (출석률 ${diagRecent.attendance?.attendanceRate}%)`,
            `- 숙제: 정시 완료율 ${diagRecent.homework?.onTimeRate}%, 최종 완료율 ${diagRecent.homework?.finalCompletionRate}%, 학습 시도율 ${diagRecent.homework?.attemptRate ?? diagRecent.homework?.finalCompletionRate}%, 지연 완료 평균 +${diagRecent.homework?.avgDelayDays}일`,
            `- 미완료 원인: ${diagRecent.causes?.dominantCauseLabel} (미완료 ${diagRecent.causes?.notStartedCount} / 일부 ${diagRecent.causes?.partialCount} / 질문남음 ${diagRecent.causes?.questionCount} / 결석공백 ${diagRecent.causes?.absenceAffectedCount || 0})`,
            `- 추세: 과거 정시율 ${diagRecent.trend?.pastOnTimeRate}% → 최근 ${diagRecent.trend?.recentOnTimeRate}%`,
            `- 학원 단원/주간 테스트 평균: ${diagRecent.achievement?.avgTestScore ?? '기록 없음'}, 6대 역량 평균: ${diagRecent.achievement?.avgCompetencyScore ?? '기록 없음'}/10`,
            diagAll?.hasData ? `- 전체 누적 수업: ${diagAll.attendance?.totalClasses}회 (누적 정시율 ${diagAll.homework?.onTimeRate}%)` : '',
          ]
            .filter(Boolean)
            .join('\n')
        : `[누적 수업 기록 ${evalRows.length}회]`;

      prompt = [
        '당신은 품수학 학원 원장님을 대신해 학부모님께 보낼 [월말 종합 학습 브리핑]을 작성하는 전문 수학 교육 컨설턴트입니다.',
        '아래 학생의 최근 한 달간 학원 수업 데이터(출결·숙제·진도·단원테스트·6대 역량·선생님 코멘트)만을 바탕으로 3단락 분석(성장한 점 / 보완할 습관 / 다음 달 지도 계획)과 학부모 카카오톡 전송용 브리핑 문구를 작성하세요.',
        '',
        `학생명: ${studentName} (${studentProfile.school_name || '학교 미지정'} ${studentProfile.grade_code || ''})`,
        evalSummaryBlock,
        '',
        `[최근 수업 진도·과제·코멘트 로그 (최신순)]`,
        recentLessonLogs.join('\n'),
        '',
        '작성 원칙:',
        '1. 학교 내신 시험 점수는 절대 언급하지 마세요. 오직 최근 한 달간 학원에서의 출결·숙제·수업 진도·단원테스트·학습 태도에만 집중하세요.',
        '2. 반드시 제공된 실제 수치와 진도·코멘트 내용만 근거로 쓰고, 없는 내용을 지어내지 마세요.',
        '3. 샌드위치 화법: ① 강점·성장을 먼저 진심으로 칭찬 → ② 보완할 학습 습관을 부드럽고 명확하게 안내 → ③ 학원에서의 다음 달 구체적 지도 계획으로 마무리하세요.',
        '4. kakaoScript는 "안녕하세요, 품수학 학원입니다."로 시작해 학부모님이 휴대폰으로 읽기 편한 6~9줄 분량으로 작성하세요.',
      ].join('\n');

      schema = MONTHLY_BRIEFING_SCHEMA;
    }

    const ai = new GoogleGenAI({ apiKey });
    const candidateModels = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
    let interaction = null;
    let lastErr = null;

    for (const modelName of candidateModels) {
      try {
        interaction = await ai.interactions.create({
          model: modelName,
          background: true,
          store: true,
          generation_config: { thinking_level: 'minimal' },
          input: prompt,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema,
          },
        });
        break;
      } catch (callErr) {
        lastErr = callErr;
        const msg = String(callErr?.message || '');
        const isTransient =
          msg.includes('503') ||
          msg.includes('504') ||
          msg.includes('429') ||
          msg.includes('high demand') ||
          msg.includes('UNAVAILABLE');
        if (!isTransient) throw callErr;
      }
    }

    if (!interaction) {
      throw lastErr || new Error('AI 서버가 일시적으로 혼잡합니다. 잠시 후 다시 시도해 주세요.');
    }

    if (interaction.status === 'completed') {
      const result = parseJsonResult(interaction);
      return NextResponse.json({ ok: true, status: 'completed', result });
    }

    return NextResponse.json({
      ok: true,
      status: interaction.status || 'in_progress',
      interactionId: interaction.id,
    });
  } catch (err) {
    console.error('POST /api/scores/ai-insight error:', err);
    return NextResponse.json(
      { error: `AI 브리핑 생성 오류: ${err.message}` },
      { status: 500 }
    );
  }
}
