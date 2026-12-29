'use client';

import { useMemo, useState } from 'react';
import { getRecentAttendanceStats } from '@/lib/evalUtils';

export default function RecentAttendanceWidget({
  evaluations = [],
  baseDate = null,
  variant = 'student', // 'student' | 'parent'
  studentName = '',
}) {
  const [expanded, setExpanded] = useState(false);
  const stats = useMemo(() => {
    return getRecentAttendanceStats(evaluations, baseDate || undefined);
  }, [evaluations, baseDate]);

  if (!stats.hasData) {
    return null;
  }

  // 1️⃣ 학생 대시보드 뷰 (상단 강력 노출 & 경각심 강조)
  if (variant === 'student') {
    const isPerfect = stats.statusLevel === 'PERFECT';
    const isCaution = stats.statusLevel === 'CAUTION';
    const isWarning = stats.statusLevel === 'WARNING';

    const cardTheme = isPerfect
      ? 'bg-gradient-to-br from-emerald-950 via-slate-900 to-teal-950 border-emerald-500/40 text-white'
      : isCaution
      ? 'bg-gradient-to-br from-amber-950 via-slate-900 to-stone-900 border-amber-500/50 text-white'
      : 'bg-gradient-to-br from-rose-950 via-slate-900 to-amber-950 border-rose-500/50 text-white';

    const badgeStyle = isPerfect
      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
      : isCaution
      ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40 animate-pulse'
      : 'bg-rose-500/25 text-rose-200 border border-rose-400/50 animate-pulse';

    return (
      <div className={`p-4 rounded-2xl border shadow-sm transition-all ${cardTheme}`}>
        {/* 2단 컴팩트 요약 카드 (시인성 강화 + 터치 시 날짜별 상세 펼치기/접기) */}
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="w-full text-left space-y-2.5 cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              <span className="text-sm sm:text-base font-black text-white flex items-center gap-1.5 whitespace-nowrap">
                <span>⏰</span>
                <span>최근 3주 출결</span>
              </span>
              <span className={`text-xs font-black px-2.5 py-0.5 rounded-full whitespace-nowrap ${badgeStyle}`}>
                {isPerfect && `🔥 정시 ${stats.onTimeRate}%`}
                {isCaution && `⚠️ 지각 ${stats.lateCount}회 주의`}
                {isWarning && `🚨 지각 ${stats.lateCount}회 경고`}
              </span>
            </div>
            <span className="text-xs font-bold text-slate-300 shrink-0 whitespace-nowrap">
              {expanded ? '접기 ▲' : '상세 ▼'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="bg-black/25 rounded-xl py-2 px-2 border border-white/10">
              <div className="text-[11px] font-bold text-slate-300">정상 출석</div>
              <div className="text-base font-black text-emerald-400 mt-0.5">
                {stats.attendCount}<span className="text-xs text-slate-300 ml-0.5">회</span>
              </div>
            </div>
            <div className="bg-black/25 rounded-xl py-2 px-2 border border-white/10">
              <div className="text-[11px] font-bold text-slate-300">지각</div>
              <div className={`text-base font-black mt-0.5 ${stats.lateCount > 0 ? 'text-amber-400' : 'text-slate-200'}`}>
                {stats.lateCount}<span className="text-xs text-slate-300 ml-0.5">회</span>
              </div>
            </div>
            <div className="bg-black/25 rounded-xl py-2 px-2 border border-white/10">
              <div className="text-[11px] font-bold text-slate-300">결석</div>
              <div className={`text-base font-black mt-0.5 ${stats.absentCount > 0 ? 'text-rose-400' : 'text-slate-200'}`}>
                {stats.absentCount}<span className="text-xs text-slate-300 ml-0.5">회</span>
              </div>
            </div>
          </div>
        </button>

        {/* 상세 펼침 영역 (날짜별 출결 칩 + 안내 멘트) */}
        {expanded && (
          <div className="mt-3 pt-3 border-t border-white/10 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] text-slate-300 font-bold">
              <span>수업일자별 출결 ({stats.periodLabel})</span>
              <span className="text-slate-400">총 {stats.records.length}회</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {stats.records.map((r) => {
                const isLate = r.status === 'LATE';
                const isAbsent = r.status === 'ABSENT';

                let chipBorder = 'border-white/10 bg-white/5 text-slate-200';
                if (isLate) chipBorder = 'border-amber-400/60 bg-amber-500/20 text-amber-200 font-black';
                if (isAbsent) chipBorder = 'border-rose-400/60 bg-rose-500/20 text-rose-200 font-black';

                return (
                  <div
                    key={r.id || r.date}
                    className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] whitespace-nowrap shrink-0 ${chipBorder}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${r.dotColor}`} />
                    <span className="font-bold">{r.dateShort}({r.dayOfWeek})</span>
                    <span>{r.statusLabel}</span>
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] font-semibold text-slate-200 bg-white/10 rounded-xl px-3 py-2 leading-relaxed">
              {stats.studentMessage}
            </p>
          </div>
        )}
      </div>
    );
  }

  // 2️⃣ 학부모 피드백 리포트 뷰 (신뢰감 & 단정하고 직관적인 디자인)
  return (
    <div className="mx-4 sm:mx-5 bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 text-white p-4 sm:p-5 rounded-2xl shadow-md border border-slate-700/80 space-y-3.5">
      {/* 헤더 */}
      <div className="flex items-center justify-between border-b border-slate-700/80 pb-2.5">
        <div className="flex items-center gap-2">
          <span className="text-base">📅</span>
          <div>
            <h4 className="text-xs sm:text-sm font-black text-slate-100 flex items-center gap-1.5">
              <span>최근 3주간 출결 현황</span>
              <span className="text-[10.5px] font-semibold text-slate-400">
                (학부모 안심 기록)
              </span>
            </h4>
          </div>
        </div>
        <span className={`text-[11px] font-black px-2.5 py-0.5 rounded-md ${
          stats.statusLevel === 'PERFECT'
            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
            : stats.statusLevel === 'CAUTION'
            ? 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
            : 'bg-rose-500/20 text-rose-300 border border-rose-400/30'
        }`}>
          정시 출석률 {stats.onTimeRate}%
        </span>
      </div>

      {/* 요약 현황 뱃지 바 */}
      <div className="flex items-center justify-between bg-slate-800/80 p-2.5 rounded-xl border border-slate-700 text-xs flex-wrap gap-2">
        <span className="text-[11px] text-slate-400 font-bold">
          {stats.periodLabel}
        </span>
        <div className="flex items-center gap-2 font-black text-xs">
          <span className="text-emerald-400 flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block"></span>
            정상 {stats.attendCount}회
          </span>
          <span className="text-slate-500">|</span>
          <span className={`${stats.lateCount > 0 ? 'text-amber-400 font-black' : 'text-slate-300'} flex items-center gap-1`}>
            <span className={`w-2 h-2 rounded-full ${stats.lateCount > 0 ? 'bg-amber-400' : 'bg-slate-400'} inline-block`}></span>
            지각 {stats.lateCount}회
          </span>
          <span className="text-slate-500">|</span>
          <span className={`${stats.absentCount > 0 ? 'text-rose-400 font-black' : 'text-slate-300'} flex items-center gap-1`}>
            <span className={`w-2 h-2 rounded-full ${stats.absentCount > 0 ? 'bg-rose-400' : 'bg-slate-400'} inline-block`}></span>
            결석 {stats.absentCount}회
          </span>
        </div>
      </div>

      {/* 날짜별 출결 도트 칩 (자동 줄바꿈으로 모든 회차 한눈에 표시) */}
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        {stats.records.map((r) => {
          const isLate = r.status === 'LATE';
          const isAbsent = r.status === 'ABSENT';

          let chipColor = 'bg-slate-800 border-slate-700 text-slate-300';
          if (isLate) chipColor = 'bg-amber-950/60 border-amber-400/60 text-amber-200 font-black';
          if (isAbsent) chipColor = 'bg-rose-950/60 border-rose-400/60 text-rose-200 font-black';

          return (
            <div
              key={r.id || r.date}
              className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] whitespace-nowrap shrink-0 ${chipColor}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${r.dotColor}`} />
              <span>{r.dateShort}({r.dayOfWeek})</span>
              <span className="text-[10.5px] opacity-90">{r.statusLabel}</span>
            </div>
          );
        })}
      </div>

      {/* 학부모 안내 멘트 */}
      <div className="bg-indigo-950/50 rounded-xl p-2.5 sm:p-3 border border-indigo-500/20 text-xs text-indigo-100 leading-relaxed font-semibold">
        {stats.parentMessage}
      </div>
    </div>
  );
}
