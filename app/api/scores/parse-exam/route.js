import { NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { requireRole } from '@/lib/session';
import { canAccessScoresFeature } from '@/lib/scoresAccess';
import { WEAK_UNIT_TAGS } from '@/lib/scoreUtils';

export const maxDuration = 60;

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const EXAM_PAPER_JSON_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      description: '시험지에 출제된 모든 문항 목록 (객관식 순서대로, 이어서 서술형/단답형 순서대로)',
      items: {
        type: 'object',
        properties: {
          q_no: {
            type: 'string',
            description: '문항 번호. 객관식은 "1", "2", ... 형태, 서술형/논술형은 "서1", "서2" 또는 시험지 표기 번호',
          },
          q_type: {
            type: 'string',
            enum: ['OBJECTIVE', 'ESSAY'],
            description: '객관식(선택형)이면 OBJECTIVE, 서술형/단답형/논술형이면 ESSAY',
          },
          points: {
            type: 'number',
            description: '해당 문항의 배점 (소수점 포함, 예: 3.8, 4.2, 6.0). 시험지에 표시된 배점을 정확히 읽을 것',
          },
          unit_tag: {
            type: 'string',
            enum: WEAK_UNIT_TAGS,
            description: '8대 수학 단원 중 가장 적합한 단원 1개',
          },
          topic: {
            type: 'string',
            description: '문항의 핵심 수학 유형을 한국어 10자 내외로 간결 요약 (예: "이차함수 최대최소", "원의 접선")',
          },
          difficulty: {
            type: 'string',
            enum: ['LOW', 'MEDIUM', 'HIGH', 'KILLER'],
            description: '체감 난이도: 기본(LOW), 표준유형(MEDIUM), 준킬러/심화(HIGH), 최고난도 킬러(KILLER)',
          },
        },
        required: ['q_no', 'q_type', 'points', 'unit_tag', 'topic', 'difficulty'],
      },
    },
    notes: {
      type: 'string',
      description: '배점이 흐리거나 누락되어 추정한 문항이 있으면 짧게 안내, 없으면 빈 문자열',
    },
  },
  required: ['questions'],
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

function parseAndNormalizeResult(interaction) {
  const rawText = extractOutputText(interaction);
  if (!rawText) {
    throw new Error('AI 응답이 비어 있습니다. 시험지 파일이 선명한지 확인 후 다시 시도해 주세요.');
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    parsed = JSON.parse(cleaned);
  }

  const validTags = new Set(WEAK_UNIT_TAGS);
  const questions = (Array.isArray(parsed?.questions) ? parsed.questions : [])
    .map((q, idx) => ({
      q_no: String(q?.q_no || idx + 1).trim(),
      q_type: q?.q_type === 'ESSAY' ? 'ESSAY' : 'OBJECTIVE',
      points: Number((Number(q?.points) || 0).toFixed(2)),
      unit_tag: validTags.has(q?.unit_tag) ? q.unit_tag : WEAK_UNIT_TAGS[0],
      topic: String(q?.topic || '').trim().slice(0, 30),
      difficulty: ['LOW', 'MEDIUM', 'HIGH', 'KILLER'].includes(q?.difficulty)
        ? q.difficulty
        : 'MEDIUM',
    }))
    .filter((q) => q.q_no && q.points > 0);

  const totalPoints = Number(
    questions.reduce((acc, q) => acc + q.points, 0).toFixed(2)
  );

  return {
    questions,
    totalPoints,
    notes: String(parsed?.notes || '').trim(),
  };
}

// GET /api/scores/parse-exam?interactionId=... — 백그라운드 AI 시험지 분석 진행 상태/결과 폴링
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
      const result = parseAndNormalizeResult(interaction);
      return NextResponse.json({
        ok: true,
        status: 'completed',
        ...result,
      });
    }

    if (status === 'failed' || status === 'cancelled') {
      const errMsg =
        interaction?.error?.message ||
        (typeof interaction?.error === 'string' ? interaction.error : '') ||
        'AI 시험지 분석에 실패했습니다. 다시 시도해 주세요.';
      return NextResponse.json({ ok: false, status: 'failed', error: errMsg }, { status: 502 });
    }

    return NextResponse.json({ ok: true, status });
  } catch (err) {
    console.error('GET /api/scores/parse-exam poll error:', err);
    return NextResponse.json(
      { error: `분석 상태 조회 오류: ${err.message}` },
      { status: 500 }
    );
  }
}

// POST /api/scores/parse-exam — 시험지 이미지/PDF 업로드 -> Gemini 백그라운드 작업 시작 (타임아웃 방지)
export async function POST(req) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;
  if (!canAccessScoresFeature(user)) {
    return NextResponse.json({ error: '현재 비공개 준비 중인 기능입니다.' }, { status: 403 });
  }

  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          '서버에 GEMINI_API_KEY 환경변수가 설정되지 않았습니다. Vercel 프로젝트 설정에서 GEMINI_API_KEY를 추가해 주세요.',
      },
      { status: 500 }
    );
  }

  try {
    const formData = await req.formData();
    const rawFiles = formData.getAll('files');
    const schoolName = String(formData.get('school_name') || '').trim();
    const subject = String(formData.get('subject') || '').trim();
    const gradeCode = String(formData.get('grade_code') || '').trim();

    if (!rawFiles || rawFiles.length === 0) {
      return NextResponse.json(
        { error: '분석할 시험지 사진 또는 PDF 파일을 1개 이상 선택해 주세요.' },
        { status: 400 }
      );
    }
    if (rawFiles.length > 10) {
      return NextResponse.json(
        { error: '한 번에 최대 10개 파일까지 업로드할 수 있습니다.' },
        { status: 400 }
      );
    }

    const mediaParts = [];
    let totalBytes = 0;

    for (const file of rawFiles) {
      if (!file || typeof file.arrayBuffer !== 'function') continue;
      const mime = String(file.type || '').toLowerCase();
      const buf = Buffer.from(await file.arrayBuffer());
      totalBytes += buf.length;
      if (totalBytes > 20 * 1024 * 1024) {
        return NextResponse.json(
          { error: '업로드 파일 총 용량이 20MB를 초과합니다. 이미지 크기를 줄이거나 나눠서 올려 주세요.' },
          { status: 400 }
        );
      }

      const base64Data = buf.toString('base64');
      if (mime === 'application/pdf') {
        mediaParts.push({
          type: 'document',
          data: base64Data,
          mime_type: 'application/pdf',
        });
      } else if (ALLOWED_IMAGE_MIMES.has(mime)) {
        mediaParts.push({
          type: 'image',
          data: base64Data,
          mime_type: mime,
        });
      } else {
        return NextResponse.json(
          { error: `지원하지 않는 파일 형식입니다 (${mime || file.name}). JPG, PNG, WEBP, PDF만 가능합니다.` },
          { status: 400 }
        );
      }
    }

    if (mediaParts.length === 0) {
      return NextResponse.json({ error: '유효한 파일이 없습니다.' }, { status: 400 });
    }

    const contextHint = [
      schoolName ? `학교: ${schoolName}` : '',
      gradeCode ? `학년: ${gradeCode}` : '',
      subject ? `과목: ${subject}` : '',
    ]
      .filter(Boolean)
      .join(' / ');

    const prompt = [
      '당신은 한국 중·고등학교 수학 내신 시험지 전문 분석가입니다.',
      '첨부된 수학 시험지(사진 또는 PDF)의 모든 페이지를 꼼꼼히 읽고, 출제된 모든 문항의 번호, 유형(객관식/서술형), 배점, 단원 태그, 핵심 세부 유형, 난이도를 JSON으로 추출하세요.',
      contextHint ? `시험 정보 참고: ${contextHint}` : '',
      '',
      '엄격한 규칙:',
      '1. 시험지에 적힌 [3.8점], (4.2점), [6점] 등의 소수점 포함 배점을 정확하게 읽으세요. 전체 문항 배점 합이 100점에 가깝도록 누락 없이 모든 문항을 추출하세요.',
      '2. 선택형(객관식 1~N번)은 q_type="OBJECTIVE", q_no="1", "2", ... 로 적으세요.',
      '3. 서술형·논술형·단답형(주관식)은 q_type="ESSAY"로 하고, 시험지에 "서술형 1"처럼 별도 번호면 "서1", "서2", 이어지는 번호(예: 19번)면 "서19"처럼 구분되게 적으세요.',
      `4. unit_tag는 반드시 다음 8개 중 가장 적합한 1개만 선택하세요: ${WEAK_UNIT_TAGS.join(', ')}`,
      '5. topic은 해당 문제가 묻는 핵심 수학 개념/유형을 10자 내외 한국어로 간결히 적으세요 (예: "이차부등식 해조건", "원의 접선 방정식").',
      '6. difficulty는 문항 배점과 풀이 복잡도를 보고 LOW(기본), MEDIUM(표준유형), HIGH(준킬러/심화), KILLER(최고난도) 중 선택하세요.',
      '7. 중복 문항 없이 시험지 순서대로 정렬해서 반환하세요.',
    ]
      .filter((line) => line !== null)
      .join('\n');

    const ai = new GoogleGenAI({ apiKey });
    // 백그라운드 비동기 실행(background: true)으로 Vercel 504 타임아웃을 원천 차단 (약 2~3초 내 즉시 응답)
    const candidateModels = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
    let interaction = null;
    let usedModel = candidateModels[0];
    let lastErr = null;

    for (const modelName of candidateModels) {
      try {
        usedModel = modelName;
        interaction = await ai.interactions.create({
          model: modelName,
          background: true,
          store: true,
          generation_config: { thinking_level: 'minimal' },
          input: [{ type: 'text', text: prompt }, ...mediaParts],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: EXAM_PAPER_JSON_SCHEMA,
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
          msg.includes('UNAVAILABLE') ||
          msg.includes('RESOURCE_EXHAUSTED');
        if (!isTransient) throw callErr;
        console.warn(`Gemini model ${modelName} busy, falling back...`, msg);
      }
    }

    if (!interaction) {
      throw lastErr || new Error('AI 서버가 일시적으로 혼잡합니다. 잠시 후 다시 시도해 주세요.');
    }

    // 즉시 완료된 경우 바로 결과 반환, 진행 중이면 interactionId 반환 (프론트에서 폴링)
    if (interaction.status === 'completed') {
      const result = parseAndNormalizeResult(interaction);
      return NextResponse.json({
        ok: true,
        status: 'completed',
        model: usedModel,
        ...result,
      });
    }

    return NextResponse.json({
      ok: true,
      status: interaction.status || 'in_progress',
      interactionId: interaction.id,
      model: usedModel,
    });
  } catch (err) {
    console.error('POST /api/scores/parse-exam error:', err);
    return NextResponse.json(
      { error: `시험지 AI 분석 중 오류가 발생했습니다: ${err.message}` },
      { status: 500 }
    );
  }
}
