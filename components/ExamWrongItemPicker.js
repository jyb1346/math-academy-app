'use client';

import { useMemo } from 'react';
import { ERROR_REASON_CATEGORIES } from '@/lib/scoreUtils';

const DIFF_LABELS = {
  LOW: '하',
  MEDIUM: '중',
  HIGH: '상',
  KILLER: '킬러',
};

/**
 * 📝 등록된 학교 시험지(문항표)에서 학생이 틀린 문항과 오답 원인을 클릭 체크하면
 * 원점수 · 객관식/서술형 득점 · 7대 오답 감점 · 취약 단원 TOP 3를 자동 계산해 주는 패널
 */
export default function ExamWrongItemPicker({
  examPaper,
  wrongItems = [],
  onChangeWrongItems,
  onOpenPaperModal,
}) {
  const wrongMap = useMemo(() => {
    const map = new Map();
    (wrongItems || []).forEach((w) => {
      if (w?.q_no) map.set(String(w.q_no), w);
    });
    return map;
  }, [wrongItems]);

  const computeAutoStats = (nextWrongItems) => {
    if (!examPaper || !Array.isArray(examPaper.questions)) return null;
    let objTotal = 0;
    let essayTotal = 0;
    examPaper.questions.forEach((q) => {
      const pts = Number(q.points) || 0;
      if (q.q_type === 'ESSAY') essayTotal += pts;
      else objTotal += pts;
    });
    const paperTotal = Number((objTotal + essayTotal).toFixed(2)) || 100;

    let objLost = 0;
    let essayLost = 0;
    const breakdown = {
      mistake_calc: 0,
      mistake_cond: 0,
      mistake_essay: 0,
      mistake_time: 0,
      skill_concept: 0,
      skill_approach: 0,
      skill_killer: 0,
    };
    const unitLostMap = {};

    nextWrongItems.forEach((w) => {
      const lost = Number(w.lost_points) || 0;
      if (lost <= 0) return;
      if (w.q_type === 'ESSAY') essayLost += lost;
      else objLost += lost;

      if (w.reason_key && breakdown[w.reason_key] !== undefined) {
        breakdown[w.reason_key] = Number((breakdown[w.reason_key] + lost).toFixed(2));
      }
      if (w.unit_tag) {
        unitLostMap[w.unit_tag] = Number(((unitLostMap[w.unit_tag] || 0) + lost).toFixed(2));
      }
    });

    const totalLost = Number((objLost + essayLost).toFixed(2));
    const rawScore = Number(Math.max(0, paperTotal - totalLost).toFixed(1));
    const objectiveScore = objTotal > 0 ? Number(Math.max(0, objTotal - objLost).toFixed(1)) : '';
    const essayScore = essayTotal > 0 ? Number(Math.max(0, essayTotal - essayLost).toFixed(1)) : '';

    const topWeakUnits = Object.entries(unitLostMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([unit]) => unit);

    // 0점은 빈 문자열로 변환해 기존 폼과 통일
    const cleanBreakdown = {};
    Object.entries(breakdown).forEach(([k, v]) => {
      cleanBreakdown[k] = v > 0 ? Number(v.toFixed(1)) : '';
    });

    return {
      raw_score: rawScore,
      objective_score: objectiveScore,
      essay_score: essayScore,
      error_breakdown: cleanBreakdown,
      weak_units: topWeakUnits,
    };
  };

  if (!examPaper) {
    return (
      <div className="bg-indigo-50/60 border border-dashed border-indigo-200 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <p className="text-xs font-black text-indigo-950">
            📝 이 학교·시험의 문항표가 아직 등록되지 않았습니다
          </p>
          <p className="text-[11px] font-medium text-indigo-700/90 mt-0.5">
            시험지 사진/PDF를 1번만 올려두면 틀린 문항 클릭만으로 원점수·7대 감점·취약단원이 자동 계산됩니다.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenPaperModal}
          className="px-3.5 py-2 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white shadow-2xs transition cursor-pointer whitespace-nowrap shrink-0"
        >
          ✨ 시험지 문항표 등록 (AI)
        </button>
      </div>
    );
  }

  const handleToggleQuestion = (q) => {
    const key = String(q.q_no);
    let next;
    if (wrongMap.has(key)) {
      next = (wrongItems || []).filter((w) => String(w.q_no) !== key);
    } else {
      const defaultReason =
        q.q_type === 'ESSAY'
          ? 'mistake_essay'
          : q.difficulty === 'KILLER'
          ? 'skill_killer'
          : 'skill_approach';
      next = [
        ...(wrongItems || []),
        {
          q_no: key,
          q_type: q.q_type || 'OBJECTIVE',
          points: Number(q.points) || 0,
          lost_points: Number(q.points) || 0,
          reason_key: defaultReason,
          unit_tag: q.unit_tag || '',
          topic: q.topic || '',
          difficulty: q.difficulty || 'MEDIUM',
        },
      ];
    }
    onChangeWrongItems(next, computeAutoStats(next));
  };

  const handleUpdateWrongItem = (qNo, field, value) => {
    const next = (wrongItems || []).map((w) =>
      String(w.q_no) === String(qNo) ? { ...w, [field]: value } : w
    );
    onChangeWrongItems(next, computeAutoStats(next));
  };

  const totalLost = Number(
    (wrongItems || []).reduce((acc, w) => acc + (Number(w.lost_points) || 0), 0).toFixed(2)
  );

  return (
    <div className="bg-indigo-50/50 border border-indigo-200/90 rounded-2xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-black text-indigo-950 flex items-center gap-1.5">
            <span>📝</span>
            <span>
              등록된 시험지 문항 체크 ({examPaper.school_name} · {examPaper.questions?.length || 0}문항 · 총 {examPaper.total_points}점)
            </span>
          </h4>
          <p className="text-[11px] font-medium text-indigo-700 mt-0.5">
            틀린 문항 번호를 클릭하면 원점수 · 객관식/서술형 · 7대 오답 감점 · 취약 단원이 자동 계산됩니다.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenPaperModal}
          className="text-[11px] font-extrabold px-2.5 py-1 rounded-lg bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-200 cursor-pointer whitespace-nowrap"
        >
          ✏️ 문항표 수정
        </button>
      </div>

      {/* 문항 번호 클릭 그리드 */}
      <div className="flex flex-wrap gap-1.5">
        {(examPaper.questions || []).map((q) => {
          const isWrong = wrongMap.has(String(q.q_no));
          return (
            <button
              key={q.q_no}
              type="button"
              onClick={() => handleToggleQuestion(q)}
              title={`${q.q_no}번 (${q.points}점 · ${q.unit_tag}${q.topic ? ` / ${q.topic}` : ''})`}
              className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-extrabold transition cursor-pointer flex items-center gap-1 whitespace-nowrap ${
                isWrong
                  ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                  : q.q_type === 'ESSAY'
                  ? 'bg-violet-50 hover:bg-violet-100 text-violet-800 border-violet-200'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
              }`}
            >
              <span>{q.q_no}</span>
              <span className={`text-[10px] tabular-nums ${isWrong ? 'text-rose-100' : 'text-slate-400'}`}>
                ({q.points})
              </span>
            </button>
          );
        })}
      </div>

      {/* 선택된 틀린 문항별 원인·부분감점 지정 리스트 */}
      {wrongItems.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-indigo-200/70">
          <div className="flex items-center justify-between text-[11px] font-extrabold text-rose-700">
            <span>체크된 오답 문항 ({wrongItems.length}문항)</span>
            <span className="tabular-nums">총 감점 -{totalLost}점</span>
          </div>
          <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
            {wrongItems.map((w) => (
              <div
                key={w.q_no}
                className="bg-white border border-rose-200/80 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                  <span className="font-black text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md whitespace-nowrap">
                    {w.q_no}번
                  </span>
                  <span className="text-[11px] font-bold text-slate-600 whitespace-nowrap">
                    {w.unit_tag}
                    {w.topic ? ` · ${w.topic}` : ''}
                  </span>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 whitespace-nowrap">
                    {DIFF_LABELS[w.difficulty] || '중'}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <select
                    value={w.reason_key || 'skill_approach'}
                    onChange={(e) => handleUpdateWrongItem(w.q_no, 'reason_key', e.target.value)}
                    className="text-[11px] bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 font-extrabold text-slate-800 focus:border-indigo-500 focus:outline-hidden"
                  >
                    {ERROR_REASON_CATEGORIES.map((cat) => (
                      <option key={cat.key} value={cat.key}>
                        {cat.shortLabel || cat.label}
                      </option>
                    ))}
                  </select>

                  <div className="flex items-center gap-1">
                    <span className="text-[11px] font-bold text-rose-500">-</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max={w.points || 100}
                      value={w.lost_points}
                      onChange={(e) =>
                        handleUpdateWrongItem(
                          w.q_no,
                          'lost_points',
                          e.target.value === '' ? 0 : Number(e.target.value)
                        )
                      }
                      title="서술형 부분감점 시 실제 감점 점수로 수정 가능"
                      className="w-14 text-right text-[11px] bg-white border border-rose-300 rounded-lg px-1.5 py-1 font-black text-rose-700 tabular-nums"
                    />
                    <span className="text-[11px] font-bold text-slate-500">/{w.points}점</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleToggleQuestion(w)}
                    className="text-slate-400 hover:text-rose-600 font-bold px-1 cursor-pointer"
                    title="오답 체크 해제"
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
