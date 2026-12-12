'use client';

import { useState, useEffect } from 'react';

/**
 * ✨ 원장님 전용 AI 학습 컨설팅 패널
 * - 4번: 시험 오답 기반 개인별 클리닉·보완 체크리스트 3가지 자동 생성
 * - 5번: 월말/학기말 종합 학습 브리핑 (일일 출결·숙제·역량 + 내신 성적 통합 요약)
 */
export default function StudentAiInsightPanel({
  studentId,
  studentName = '학생',
  activeExam = null,
  onApplyClinicMemo,
}) {
  const [activeTab, setActiveTab] = useState(null); // null | 'CLINIC' | 'MONTHLY'
  const [loadingMode, setLoadingMode] = useState(null); // null | 'CLINIC_CHECKLIST' | 'MONTHLY_BRIEFING'
  const [elapsedSec, setElapsedSec] = useState(0);
  const [clinicResult, setClinicResult] = useState(null);
  const [monthlyResult, setMonthlyResult] = useState(null);
  const [copiedKey, setCopiedKey] = useState('');

  // 학생 또는 선택 시험이 바뀌면 이전 결과 초기화
  useEffect(() => {
    setClinicResult(null);
  }, [studentId, activeExam?.id]);

  useEffect(() => {
    setMonthlyResult(null);
    setActiveTab(null);
  }, [studentId]);

  const runAiInsight = async (mode) => {
    if (!studentId) return;
    if (mode === 'CLINIC_CHECKLIST' && !activeExam) {
      alert('클리닉 체크리스트를 생성할 시험 성적을 먼저 등록해 주세요.');
      return;
    }

    setActiveTab(mode === 'CLINIC_CHECKLIST' ? 'CLINIC' : 'MONTHLY');
    setLoadingMode(mode);
    setElapsedSec(0);
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);

    try {
      const res = await fetch('/api/scores/ai-insight', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          studentId,
          studentName,
          examId: activeExam?.id || null,
        }),
      });
      const rawText = await res.text();
      let data = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        throw new Error(`서버 응답 오류 (HTTP ${res.status})`);
      }
      if (!res.ok) throw new Error(data?.error || 'AI 생성 시작 실패');

      let finalResult = data.status === 'completed' ? data.result : null;

      if (!finalResult && data.interactionId) {
        for (let attempt = 0; attempt < 50; attempt++) {
          await new Promise((r) => setTimeout(r, 2500));
          const pollRes = await fetch(
            `/api/scores/ai-insight?interactionId=${encodeURIComponent(data.interactionId)}`,
            { cache: 'no-store' }
          );
          const pollText = await pollRes.text();
          let pollData = null;
          try {
            pollData = JSON.parse(pollText);
          } catch {
            continue;
          }
          if (!pollRes.ok || pollData?.status === 'failed') {
            throw new Error(pollData?.error || 'AI 생성에 실패했습니다.');
          }
          if (pollData?.status === 'completed' && pollData?.result) {
            finalResult = pollData.result;
            break;
          }
        }
      }

      if (!finalResult) {
        throw new Error('AI 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.');
      }

      if (mode === 'CLINIC_CHECKLIST') {
        setClinicResult(finalResult);
      } else {
        setMonthlyResult(finalResult);
      }
    } catch (err) {
      alert(`AI 분석 실패: ${err.message}`);
    } finally {
      clearInterval(timer);
      setLoadingMode(null);
    }
  };

  const handleCopy = async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      prompt('아래 내용을 복사해 주세요:', text);
    }
  };

  return (
    <div className="bg-gradient-to-br from-indigo-50/70 via-white to-violet-50/60 rounded-2xl border border-indigo-200/80 p-4 sm:p-5 shadow-2xs space-y-3.5 print:hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <h3 className="text-sm font-black text-indigo-950 flex items-center gap-1.5">
            <span>✨</span>
            <span>AI 맞춤 컨설팅 도우미 (원장님 전용)</span>
          </h3>
          <p className="text-[11px] font-medium text-slate-500 mt-0.5">
            [{studentName}] 학생의 시험 오답 클리닉 처방과 최근 한 달 학원 학습(출결·숙제·진도·테스트) 월말 브리핑을 자동 생성합니다.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={Boolean(loadingMode) || !activeExam}
            onClick={() => runAiInsight('CLINIC_CHECKLIST')}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition cursor-pointer whitespace-nowrap disabled:opacity-50 ${
              activeTab === 'CLINIC'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                : 'bg-white hover:bg-indigo-50 text-indigo-700 border-indigo-200'
            }`}
          >
            {loadingMode === 'CLINIC_CHECKLIST'
              ? `⏳ 클리닉 처방 생성 중 (${elapsedSec}초)`
              : '🎯 AI 클리닉 체크리스트'}
          </button>

          <button
            type="button"
            disabled={Boolean(loadingMode)}
            onClick={() => runAiInsight('MONTHLY_BRIEFING')}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border transition cursor-pointer whitespace-nowrap disabled:opacity-50 ${
              activeTab === 'MONTHLY'
                ? 'bg-violet-600 text-white border-violet-600 shadow-xs'
                : 'bg-white hover:bg-violet-50 text-violet-700 border-violet-200'
            }`}
          >
            {loadingMode === 'MONTHLY_BRIEFING'
              ? `⏳ 월말 브리핑 생성 중 (${elapsedSec}초)`
              : '📊 AI 월말 종합 브리핑'}
          </button>
        </div>
      </div>

      {/* 4번 결과: 시험 오답 기반 개인별 클리닉·보완 체크리스트 */}
      {activeTab === 'CLINIC' && clinicResult && (
        <div className="bg-white rounded-2xl border border-indigo-200/80 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
            <div>
              <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-800 mr-1.5">
                🎯 클리닉 보완 처방
              </span>
              <span className="text-xs sm:text-sm font-black text-slate-900">
                {clinicResult.headline}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {onApplyClinicMemo && clinicResult.clinicMemoText && (
                <button
                  type="button"
                  onClick={() => onApplyClinicMemo(clinicResult.clinicMemoText)}
                  className="text-[11px] font-extrabold px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 cursor-pointer whitespace-nowrap"
                >
                  📝 시험 메모에 저장
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  handleCopy(
                    `[${studentName} 클리닉 보완 체크리스트]\n${clinicResult.headline}\n\n${(
                      clinicResult.checklist || []
                    )
                      .map((c, i) => `${i + 1}. ${c.title} (${c.focusArea})\n   - ${c.action}`)
                      .join('\n')}`,
                    'clinic'
                  )
                }
                className="text-[11px] font-extrabold px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer whitespace-nowrap"
              >
                {copiedKey === 'clinic' ? '✅ 복사됨!' : '📋 체크리스트 복사'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {(clinicResult.checklist || []).map((item, idx) => (
              <div
                key={idx}
                className="p-3 rounded-xl bg-slate-50/80 border border-slate-200/90 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[10px] font-black px-2 py-0.5 rounded bg-indigo-600 text-white whitespace-nowrap">
                    우선 {idx + 1}
                  </span>
                  <span className="text-[10.5px] font-bold text-indigo-700 truncate">
                    {item.focusArea}
                  </span>
                </div>
                <div className="text-xs font-black text-slate-900">{item.title}</div>
                <p className="text-[11.5px] font-medium text-slate-600 leading-relaxed">
                  {item.action}
                </p>
              </div>
            ))}
          </div>

          {clinicResult.clinicMemoText && (
            <div className="bg-indigo-50/50 border border-indigo-100 rounded-xl p-3 text-xs font-semibold text-slate-700 leading-relaxed whitespace-pre-wrap">
              <strong className="text-indigo-900 block mb-1">💡 클리닉·총평 메모 요약</strong>
              {clinicResult.clinicMemoText}
            </div>
          )}
        </div>
      )}

      {/* 5번 결과: 월말/학기말 종합 학습 브리핑 */}
      {activeTab === 'MONTHLY' && monthlyResult && (
        <div className="bg-white rounded-2xl border border-violet-200/80 p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
            <span className="text-xs sm:text-sm font-black text-violet-950">
              📊 [{studentName}] 최근 한 달 학원 학습 월말 브리핑 (출결 · 숙제 · 진도 · 테스트)
            </span>
            <button
              type="button"
              onClick={() => handleCopy(monthlyResult.kakaoScript || '', 'monthly')}
              className="text-xs font-extrabold px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 cursor-pointer whitespace-nowrap"
            >
              {copiedKey === 'monthly' ? '✅ 카톡 문구 복사됨!' : '💬 학부모 카톡 브리핑 복사'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200/80 space-y-1">
              <div className="text-xs font-black text-emerald-900">🌱 ① 최근 성장·강점</div>
              <p className="text-[11.5px] font-semibold text-slate-700 leading-relaxed">
                {monthlyResult.growth}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-1">
              <div className="text-xs font-black text-amber-900">🔍 ② 집중 보완할 습관</div>
              <p className="text-[11.5px] font-semibold text-slate-700 leading-relaxed">
                {monthlyResult.habitsToFix}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200/80 space-y-1">
              <div className="text-xs font-black text-indigo-900">🎯 ③ 다음 달 지도 계획</div>
              <p className="text-[11.5px] font-semibold text-slate-700 leading-relaxed">
                {monthlyResult.nextMonthPlan}
              </p>
            </div>
          </div>

          {monthlyResult.kakaoScript && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1.5">
              <div className="text-[11px] font-black text-slate-600">
                💬 학부모 전송용 카톡 초안 (그대로 복사해 살짝 다듬어 보내세요)
              </div>
              <p className="text-xs font-semibold text-slate-800 leading-relaxed whitespace-pre-wrap">
                {monthlyResult.kakaoScript}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
