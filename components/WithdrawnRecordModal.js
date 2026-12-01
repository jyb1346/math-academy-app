'use client';

import { useState, useEffect } from 'react';
import StudentHomeworkTable from '@/components/StudentHomeworkTable';

/**
 * 📊 퇴원생 과거 과제표 · 성적 기록 열람 모달 (읽기 전용)
 */
export default function WithdrawnRecordModal({ student, onClose }) {
  const [evaluations, setEvaluations] = useState([]);
  const [scores, setScores] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!student?.id) return;
    let cancelled = false;
    setLoading(true);

    Promise.all([
      fetch(`/api/eval?studentId=${encodeURIComponent(student.id)}`).then((r) => (r.ok ? r.json() : { evaluations: [] })),
      fetch(`/api/scores?studentId=${encodeURIComponent(student.id)}`).then((r) => (r.ok ? r.json() : { scores: [] })),
    ])
      .then(([evalJson, scoreJson]) => {
        if (cancelled) return;
        setEvaluations(evalJson.evaluations || []);
        setScores((scoreJson.scores || []).filter((sc) => String(sc.student_id) === String(student.id)));
      })
      .catch((err) => {
        console.error('Failed to load archived student records:', err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [student?.id]);

  if (!student) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
      <div className="bg-white rounded-3xl p-5 sm:p-6 max-w-4xl w-full shadow-2xl border border-slate-200 flex flex-col max-h-[90vh] space-y-4">
        <div className="flex justify-between items-start border-b border-slate-100 pb-3 gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-base sm:text-lg font-black text-slate-800">
                📊 {student.name} 학생 보관 기록
              </h4>
              {student.grade_label && (
                <span className="text-[11px] font-extrabold bg-slate-100 text-slate-700 px-2 py-0.5 rounded-lg border border-slate-200">
                  {student.grade_label}
                </span>
              )}
              {student.school_name && (
                <span className="text-[11px] font-bold bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-lg border border-indigo-200">
                  🏫 {student.school_name}
                </span>
              )}
              {student.withdrawn_date && (
                <span className="text-[11px] font-extrabold bg-amber-100 text-amber-900 px-2.5 py-0.5 rounded-lg border border-amber-200">
                  📅 퇴원일: {student.withdrawn_date}
                </span>
              )}
            </div>
            {student.withdrawn_reason && (
              <p className="text-xs text-slate-500 font-semibold mt-1">
                📝 퇴원 사유: {student.withdrawn_reason}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 font-bold text-sm px-2 py-1 cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-5 pr-1">
          {loading ? (
            <div className="py-14 text-center text-slate-400 font-bold text-sm">
              보관된 과제표 및 성적 기록을 불러오는 중입니다...
            </div>
          ) : (
            <>
              {/* 내신 / 모의고사 성적 요약 */}
              <div className="space-y-2">
                <h5 className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                  <span>📈</span>
                  <span>저장된 시험 성적 기록 ({scores.length}건)</span>
                </h5>
                {scores.length === 0 ? (
                  <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 text-xs text-slate-400 font-semibold">
                    저장된 내신/모의고사 성적 기록이 없습니다.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                    {scores.map((sc, idx) => (
                      <div
                        key={sc.id || idx}
                        className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-1"
                      >
                        <div className="flex justify-between items-center font-extrabold text-slate-800">
                          <span>{sc.exam_title || sc.exam_type || '시험'}</span>
                          <span className="text-indigo-700">
                            {sc.score !== undefined && sc.score !== null ? `${sc.score}점` : ''}
                            {sc.grade ? ` (${sc.grade}등급)` : ''}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-semibold">
                          {[sc.subject, sc.exam_date].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 누적 과제표 및 피드백 */}
              <div className="bg-slate-50/70 p-3 sm:p-4 rounded-2xl border border-slate-200">
                <StudentHomeworkTable
                  studentName={student.name}
                  evaluations={evaluations}
                  isEditable={false}
                />
              </div>
            </>
          )}
        </div>

        <div className="flex justify-end pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl text-xs transition cursor-pointer"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
