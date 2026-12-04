'use client';

import { useState, useMemo, useEffect } from 'react';

const PROMOTE_MAP = {
  E4: { nextCode: 'E5', nextLabel: '초5', keepSystem: false, defaultSys: 5 },
  E5: { nextCode: 'E6', nextLabel: '초6', keepSystem: false, defaultSys: 5 },
  E6: { nextCode: 'M1', nextLabel: '중1', keepSystem: false, defaultSys: 5 },
  M1: { nextCode: 'M2', nextLabel: '중2', keepSystem: false, defaultSys: 5 },
  M2: { nextCode: 'M3', nextLabel: '중3', keepSystem: false, defaultSys: 5 },
  M3: { nextCode: 'H1', nextLabel: '고1', keepSystem: false, defaultSys: 5 },
  H1: { nextCode: 'H2', nextLabel: '고2', keepSystem: true, defaultSys: 5 },
  H2: { nextCode: 'H3', nextLabel: '고3', keepSystem: true, defaultSys: 9 },
};

/**
 * 🎓 새 학기 학년 일괄 진급 모달 (원장 전용)
 * - 초4->초5->초6->중1->중2->중3->고1->고2->고3 (고3은 졸업 예정 제외)
 * - 고1(5등급제) -> 고2 진급 시 기존 5등급제 자동 유지
 */
export default function PromoteGradesModal({ isOpen, onClose, students = [], onSuccess }) {
  const candidates = useMemo(() => {
    return (students || [])
      .filter((st) => !st.is_withdrawn && !st.is_deleted)
      .map((st) => {
        const code =
          st.grade_code ||
          `${st.school_level === 'ELEMENTARY' ? 'E' : st.school_level === 'MIDDLE' ? 'M' : 'H'}${st.school_grade || 1}`;
        const rule = PROMOTE_MAP[code] || null;
        const currentSys = Number(st.grade_system) === 5 ? 5 : Number(st.grade_system) === 9 ? 9 : rule?.defaultSys || 5;
        const nextSys = rule ? (rule.keepSystem ? currentSys : rule.defaultSys) : currentSys;
        const clearsSchool = code === 'E6' || code === 'M3';
        return {
          ...st,
          currentCode: code,
          currentLabel: st.grade_label || code,
          canPromote: Boolean(rule && st.grade_label),
          nextCode: rule?.nextCode || null,
          nextLabel: rule?.nextLabel || '졸업/유지',
          nextSystem: nextSys,
          clearsSchool,
        };
      })
      .filter((c) => c.canPromote);
  }, [students]);

  const [selectedIds, setSelectedIds] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSelectedIds(candidates.map((c) => c.id));
    }
  }, [isOpen, candidates]);

  if (!isOpen) return null;

  const toggleId = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handlePromote = async () => {
    if (selectedIds.length === 0) {
      alert('진급할 학생을 1명 이상 선택해 주세요.');
      return;
    }
    if (
      !confirm(
        `선택한 ${selectedIds.length}명의 학생을 1학년씩 일괄 진급시키겠습니까?\n\n※ 초6→중1, 중3→고1 진급 학생은 기존 학교명이 자동으로 초기화됩니다.\n※ 현 고1(5등급제) 학생은 고2로 올라가도 5등급제가 그대로 유지됩니다.`
      )
    ) {
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/students/promote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentIds: selectedIds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '일괄 진급 실패');

      alert(`🎓 총 ${data.promotedCount}명의 학생 학년이 새 학기 기준으로 일괄 진급되었습니다!`);
      if (onSuccess) onSuccess(data);
      if (onClose) onClose();
    } catch (err) {
      alert(`일괄 진급 오류: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl p-5 sm:p-6 max-w-2xl w-full shadow-2xl border border-slate-200 flex flex-col max-h-[88vh] space-y-4">
        <div className="flex justify-between items-start border-b border-slate-100 pb-3 gap-2">
          <div>
            <h3 className="text-base sm:text-lg font-black text-slate-900 flex items-center gap-2">
              <span>🎓</span>
              <span>새 학기 학년 일괄 진급</span>
            </h3>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              선택한 재원생의 학년을 1학년씩 올립니다. 초6→중1·중3→고1은 기존 학교명이 자동 초기화되며, 현 고1(5등급제)은 고2 진급 시에도 5등급제가 유지됩니다.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 font-bold text-sm px-2 py-1 cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-extrabold text-indigo-700">
            진급 대상: {selectedIds.length}명 / {candidates.length}명 (고3 및 학년 미지정 제외)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedIds(candidates.map((c) => c.id))}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
            >
              전체 선택
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
            >
              전체 해제
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto border border-slate-200 rounded-2xl divide-y divide-slate-100">
          {candidates.length === 0 ? (
            <div className="p-10 text-center text-xs font-bold text-slate-400">
              진급 가능한 재원생이 없습니다.
            </div>
          ) : (
            candidates.map((c) => {
              const checked = selectedIds.includes(c.id);
              return (
                <label
                  key={c.id}
                  className={`flex items-center justify-between gap-3 px-4 py-2.5 cursor-pointer transition ${
                    checked ? 'bg-indigo-50/50' : 'bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleId(c.id)}
                      className="w-4 h-4 accent-indigo-600 rounded cursor-pointer shrink-0"
                    />
                    <span className="font-extrabold text-xs sm:text-sm text-slate-800 whitespace-nowrap">
                      {c.name}
                    </span>
                    {c.school_name && (
                      <span className="text-[11px] font-semibold text-slate-500 truncate">
                        ({c.school_name})
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 text-xs font-extrabold shrink-0">
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                      {c.currentLabel}
                    </span>
                    <span className="text-slate-400">→</span>
                    <span className="px-2 py-0.5 rounded-md bg-indigo-600 text-white">
                      {c.nextLabel}
                    </span>
                    {c.nextCode?.startsWith('H') && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
                        {c.nextSystem}등급제
                      </span>
                    )}
                    {c.clearsSchool && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 whitespace-nowrap">
                        학교 초기화
                      </span>
                    )}
                  </div>
                </label>
              );
            })
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs cursor-pointer"
          >
            취소
          </button>
          <button
            type="button"
            onClick={handlePromote}
            disabled={submitting || selectedIds.length === 0}
            className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white font-extrabold rounded-xl text-xs shadow-sm cursor-pointer"
          >
            {submitting ? '진급 처리 중...' : `🎓 선택한 ${selectedIds.length}명 일괄 진급`}
          </button>
        </div>
      </div>
    </div>
  );
}
