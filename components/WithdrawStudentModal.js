'use client';

import { useState, useEffect } from 'react';

function getTodayKST() {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * 📦 원생 퇴원 처리 모달 (퇴원일 지정 + 선택적 사유 메모)
 */
export default function WithdrawStudentModal({ student, onClose, onSuccess }) {
  const [withdrawnDate, setWithdrawnDate] = useState(getTodayKST());
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (student) {
      setWithdrawnDate(getTodayKST());
      setReason('');
    }
  }, [student]);

  if (!student) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!withdrawnDate) {
      alert('퇴원 날짜를 선택해 주세요.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/admin/students/${student.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'withdraw',
          withdrawnDate,
          reason: reason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '퇴원 처리 실패');

      alert(
        `[${student.name}] 학생이 퇴원 처리되었습니다. (퇴원일: ${data.withdrawn_date})\n\n과거 피드백·과제표·성적 데이터는 [퇴원생 보관함]에 안전하게 보존됩니다.`
      );
      if (onSuccess) onSuccess(data);
      if (onClose) onClose();
    } catch (err) {
      alert(`퇴원 처리 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
      <div className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl border border-slate-200 space-y-4">
        <div className="flex justify-between items-center border-b border-slate-100 pb-3">
          <div>
            <h4 className="text-base font-extrabold text-slate-800 flex items-center gap-1.5">
              <span>📦</span>
              <span>[{student.name}] 퇴원 처리</span>
            </h4>
            <p className="text-[11px] text-slate-400 font-semibold mt-0.5">
              데이터는 삭제되지 않고 퇴원생 보관함으로 이동합니다.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 font-bold text-sm cursor-pointer"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 space-y-1 text-[11px] text-amber-900 font-semibold leading-relaxed">
            <p className="font-extrabold text-amber-950">💡 퇴원 처리 시 적용 내용</p>
            <p>• 기존 일일 피드백, 과제표, 시험/내신 성적, Q&A 기록은 100% 보존됩니다.</p>
            <p>• 수강 반 배정 및 알림 구독은 해제되며, 학생 로그인은 제한됩니다.</p>
            <p>• 재등록 시 [퇴원생 보관함]에서 원클릭으로 다시 복구할 수 있습니다.</p>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              📅 퇴원 날짜 (필수)
            </label>
            <input
              type="date"
              value={withdrawnDate}
              onChange={(e) => setWithdrawnDate(e.target.value)}
              required
              className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              📝 퇴원 사유 / 메모 (선택)
            </label>
            <input
              type="text"
              placeholder="예: 개인 사정, 수강 완료, 방학 특강 종료 등"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={80}
              className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition cursor-pointer"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 text-white font-extrabold rounded-xl text-xs transition shadow-sm cursor-pointer"
            >
              {submitting ? '처리 중...' : '📦 퇴원 처리하기'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
