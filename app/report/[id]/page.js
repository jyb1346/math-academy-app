'use client';

import { Suspense, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import EvaluationBarChart from '@/components/EvaluationBarChart';
import StudentHomeworkTable from '@/components/StudentHomeworkTable';
import RecentAttendanceWidget from '@/components/RecentAttendanceWidget';
import { parseEvaluationRecord } from '@/lib/evalUtils';

export default function StudentReportPage() {
  return (
    <Suspense fallback={<div className="p-10 text-center text-gray-500 font-bold">리포트를 불러오는 중입니다...</div>}>
      <StudentReportContent />
    </Suspense>
  );
}

function StudentReportContent() {
  const { id } = useParams();
  const searchParams = useSearchParams();
  const token = searchParams.get('t');
  const [evalData, setEvalData] = useState(null);
  const [authorTeacherName, setAuthorTeacherName] = useState('');
  const [studentAllEvals, setStudentAllEvals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  // 학부모 답장 상태
  const [replyText, setReplyText] = useState('');
  const [submittingReply, setSubmittingReply] = useState(false);

  useEffect(() => {
    if (id) fetchEvaluation();
  }, [id]);

  const fetchEvaluation = async () => {
    try {
      const res = await fetch(`/api/report/${id}?t=${encodeURIComponent(token || '')}`);
      const data = await res.json();

      if (!res.ok) {
        setErrorMsg(data.error || '리포트를 불러올 수 없습니다.');
        return;
      }

      setEvalData(data.evalData);
      setAuthorTeacherName(data.authorTeacherName || '');
      setStudentAllEvals(data.studentAllEvals || []);
      if (data.evalData?.parent_reply) {
        setReplyText(data.evalData.parent_reply);
      }
    } catch (err) {
      console.error(err);
      setErrorMsg('리포트를 불러오는 중 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  // 학부모 답장 제출 함수
  const handleReplySubmit = async (e) => {
    e.preventDefault();
    if (!replyText.trim()) return alert('답장 내용을 입력해 주세요.');

    setSubmittingReply(true);

    try {
      const res = await fetch(`/api/report/${id}?t=${encodeURIComponent(token || '')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ replyText }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '답장 전송 실패');

      alert('담당 선생님께 답장이 성공적으로 전달되었습니다!');
      fetchEvaluation();
    } catch (err) {
      console.error(err);
      alert('답장 전송에 실패했습니다.');
    } finally {
      setSubmittingReply(false);
    }
  };

  if (loading) {
    return <div className="p-10 text-center text-gray-500 font-bold">리포트를 불러오는 중입니다...</div>;
  }

  if (!evalData) {
    return <div className="p-10 text-center text-gray-500 font-bold">{errorMsg || '등록된 피드백 정보를 찾을 수 없습니다.'}</div>;
  }

  const renderAttendanceText = () => {
    if (evalData.attendance_status === 'LATE') {
      const mins = evalData.lateness_minutes >= 30 ? '30분 이상 지각' : (evalData.lateness_minutes || 5) + '분 지각';
      return '⏰ ' + mins;
    }
    if (evalData.attendance_status === 'ABSENT') {
      return '🔴 결석';
    }
    return '🟢 정상 출석';
  };

  const parsed = parseEvaluationRecord(evalData);
  const studentName = evalData.users?.name || '학생';

  return (
    <div className="min-h-screen bg-slate-100/80 py-6 px-3 sm:px-4 flex flex-col items-center justify-center font-sans">
      <div className="max-w-xl w-full bg-white rounded-3xl shadow-xl border border-slate-200/80 overflow-hidden space-y-4">
        
        {/* 상단 리포트 헤더 */}
        <div className="bg-gradient-to-tr from-blue-600 to-indigo-700 text-white p-6 text-center space-y-2 shadow-md shadow-blue-500/10">
          <div className="flex items-center justify-center gap-2 flex-wrap">
            <span className="bg-white/20 text-white text-xs px-3.5 py-1 rounded-full font-bold">
              {evalData.attendance_status === 'ABSENT' ? '품수학 결석 진도 및 과제 안내' : '품수학 일일 학습 보고서'}
            </span>
            {parsed.className && (
              <span className="bg-emerald-300 text-slate-950 text-xs px-3 py-1 rounded-full font-black shadow-xs flex items-center gap-1">
                <span>📘</span>
                <span>{parsed.className}</span>
              </span>
            )}
            {authorTeacherName && (
              <span className="bg-amber-400 text-slate-950 text-xs px-3 py-1 rounded-full font-black shadow-xs flex items-center gap-1">
                <span>👨‍🏫</span>
                <span>{authorTeacherName} 선생님 수업</span>
              </span>
            )}
          </div>
          <h2 className="text-2xl font-black pt-1">
            {evalData.attendance_status === 'ABSENT' ? `${studentName} 학생 진도 및 과제 안내` : `${studentName} 피드백`}
          </h2>
          <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
            <span className="text-xs text-blue-100 font-semibold">
              {'📅 수업 일자: ' + evalData.eval_date}
            </span>
            <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${evalData.attendance_status === 'ABSENT' ? 'bg-rose-500 text-white font-black' : 'bg-white/20 text-white'}`}>
              {renderAttendanceText()}
            </span>
          </div>
        </div>

        {/* ⏰ 최근 3주간 출결 & 지각 현황 요약 카드 (학부모 안심 리포트) */}
        <RecentAttendanceWidget
          evaluations={studentAllEvals && studentAllEvals.length > 0 ? studentAllEvals : (evalData ? [evalData] : [])}
          baseDate={evalData.eval_date}
          variant="parent"
          studentName={studentName}
        />

        {/* 📖 1. 오늘의 수업 진도 & 숙제 요약 카드 */}
        {(parsed.lessonProgress || (parsed.homeworkBooks && parsed.homeworkBooks.length > 0)) && (
          <div className={`mx-4 sm:mx-5 ${evalData.attendance_status === 'ABSENT' ? 'bg-gradient-to-br from-indigo-900 via-indigo-950 to-slate-950 ring-2 ring-amber-400/50' : 'bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950'} text-white p-4 sm:p-5 rounded-2xl shadow-md border border-slate-700/80 space-y-3`}>
            <div className="flex items-center justify-between border-b border-slate-700 pb-2">
              <div className="flex items-center gap-2">
                <span className="text-base">📖</span>
                <h4 className="text-xs sm:text-sm font-black text-slate-100">
                  {evalData.attendance_status === 'ABSENT' ? '📌 금일 수업 진도 및 과제 안내' : '오늘의 진도 및 과제 안내'}
                </h4>
              </div>
              {evalData.attendance_status === 'ABSENT' && (
                <span className="bg-amber-400 text-slate-950 text-[10.5px] font-black px-2 py-0.5 rounded-md">
                  다음 등원 전 학습 권장
                </span>
              )}
            </div>

            {parsed.lessonProgress && (
              <div className="bg-slate-800/80 p-3 rounded-xl border border-slate-700 space-y-0.5">
                <span className="text-[10.5px] font-bold text-indigo-300 block">🎯 학습 진도</span>
                <p className="text-xs sm:text-sm font-black text-white">{parsed.lessonProgress}</p>
              </div>
            )}

            {parsed.homeworkBooks && parsed.homeworkBooks.length > 0 && (
              <div className="space-y-1.5">
                <span className="text-[10.5px] font-bold text-slate-400 block">📚 부여된 과제 범위</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {parsed.homeworkBooks.map((b) => (
                    <div key={b.name} className="bg-slate-800/60 p-2.5 rounded-xl border border-slate-700 text-xs flex justify-between items-center">
                      <span className="font-extrabold text-amber-300">{b.name}</span>
                      <span className="font-bold text-slate-200">{b.range}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 🎯 2. 학습 성취도 분석 영역 (결석 시 안내 배너 또는 가로 막대 게이지 바 차트) */}
        <div className="px-4 sm:px-5 py-1">
          {evalData.attendance_status === 'ABSENT' ? (
            <div className="w-full p-4 sm:p-5 text-center bg-amber-50/90 rounded-2xl border border-amber-300/90 space-y-2">
              <span className="text-xs font-black text-amber-950 flex items-center justify-center gap-1.5">
                <span>📢</span>
                <span>학부모님 안내 사항</span>
              </span>
              <p className="text-[11.5px] sm:text-xs text-amber-950 font-medium leading-relaxed">
                금일은 학생의 결석으로 인해 당일 세부 역량 평가는 진행되지 않았습니다.<br />
                학습에 공백이 생기지 않도록 <span className="text-indigo-700 font-extrabold underline">상단의 오늘 수업 진도 및 과제 범위</span>를 확인해 주시고, 다음 등원 전까지 과제를 완료할 수 있도록 가정에서도 따뜻한 격려와 지도 부탁드립니다.
              </p>
            </div>
          ) : (
            <EvaluationBarChart items={parsed.items} />
          )}
        </div>

        {/* 📝 3. 시험 성적 결과 카드 (입력된 경우에만 렌더링, 미입력 시 숨김) */}
        {parsed.testScore && (
          <div className="mx-4 sm:mx-5 bg-gradient-to-r from-indigo-600 via-indigo-700 to-purple-700 rounded-2xl p-4 text-white shadow-lg shadow-indigo-600/15 space-y-2 animate-fade-in">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-white/20 backdrop-blur-xs flex items-center justify-center text-lg shadow-inner">
                  {parsed.testType === '단원평가' ? '📘' : parsed.testType === '일일테스트' ? '⚡' : parsed.testType === '모의고사' ? '🎯' : parsed.testType === '주간테스트' ? '📝' : '✍️'}
                </div>
                <div>
                  <span className="text-[10px] font-bold text-indigo-200 block uppercase tracking-wide">
                    {parsed.testType === '단원평가'
                      ? 'Unit Test'
                      : parsed.testType === '일일테스트'
                      ? 'Daily Test'
                      : parsed.testType === '모의고사'
                      ? 'Mock Exam'
                      : parsed.testType === '주간테스트'
                      ? 'Weekly Test'
                      : 'Evaluation Result'}
                  </span>
                  <h4 className="text-sm font-black text-white">{parsed.testType} 결과</h4>
                  {parsed.examName && (
                    <p className="text-[10.5px] text-indigo-100 font-bold mt-0.5">📄 {parsed.examName}</p>
                  )}
                </div>
              </div>
              <div className="bg-white text-indigo-950 px-3.5 py-1.5 rounded-xl shadow-md text-right border border-indigo-100 flex items-baseline gap-1">
                <span className="text-[11px] font-bold text-slate-500">점수:</span>
                <span className="text-base sm:text-lg font-black text-indigo-600">
                  {parsed.testScore.endsWith('점') || parsed.testScore.includes('/') || parsed.testScore.includes('등급') ? parsed.testScore : `${parsed.testScore}점`}
                </span>
              </div>
            </div>
            <p className="text-[11px] text-indigo-100/90 font-medium pt-0.5">
              {parsed.testType === '단원평가'
                ? '💡 해당 단원의 핵심 개념 이해도 및 심화 문제 해결력을 점검한 단원평가 결과입니다.'
                : parsed.testType === '일일테스트'
                ? '💡 오늘 수업 내용의 당일 이해도와 기본 계산 정확도를 점검한 일일 테스트 결과입니다.'
                : parsed.testType === '모의고사'
                ? '💡 실전 시험 대비 모의고사 성취도 및 성적 평가 결과입니다.'
                : parsed.testType === '주간테스트'
                ? '💡 이번 주 학습 단원 이해도 점검 및 주간 성취도 평가 점수입니다.'
                : `💡 ${parsed.testType} 성취도 평가 결과입니다.`}
            </p>
          </div>
        )}

        {/* 📑 4. 학부모용 학생 전체 누적 과제표 (엑셀 뷰) */}
        {studentAllEvals.length > 0 && (
          <div className="px-4 sm:px-5 py-2">
            <div className="bg-slate-50 p-4 sm:p-5 rounded-2xl border border-slate-200">
              <StudentHomeworkTable
                studentName={studentName}
                evaluations={studentAllEvals}
                defaultViewMode="CARDS"
                defaultShowDailyCards={true}
                defaultOnlyIncomplete={false}
              />
            </div>
          </div>
        )}

        {/* ✍️ 5. 선생님 피드백 코멘트 (작성된 경우에만 표시) */}
        {parsed.comment && (
          <div className="px-5 sm:px-6 py-4 bg-slate-50 border-t border-slate-100 space-y-2 animate-fade-in">
            <h4 className="text-xs font-black text-indigo-700 uppercase tracking-wider flex items-center gap-1.5">
              <span>✍️</span>
              <span>{authorTeacherName ? `${authorTeacherName} 선생님` : '선생님'} 피드백 코멘트</span>
            </h4>
            <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
              {parsed.comment}
            </p>
          </div>
        )}

        {/* 💬 6. 학부모 답장 작성 섹션 */}
        <div className="px-5 sm:px-6 py-4 bg-white border-t border-slate-100 space-y-3">
          <h4 className="text-xs font-black text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
            <span>💬</span>
            <span>{authorTeacherName ? `${authorTeacherName} 선생님께` : '담당 선생님께'} 답장 남기기</span>
          </h4>
          <form onSubmit={handleReplySubmit} className="space-y-2.5">
            <textarea
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder={`${authorTeacherName ? `${authorTeacherName} 선생님께` : '선생님께'} 전달할 감사 인사나 문의사항을 입력해 주세요.`}
              rows={3}
              className="w-full p-3.5 border border-slate-300 rounded-2xl text-xs font-semibold bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 shadow-inner"
            />
            <button
              type="submit"
              disabled={submittingReply}
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3 rounded-2xl text-xs transition shadow-md shadow-indigo-600/10 disabled:bg-slate-300 cursor-pointer"
            >
              {submittingReply ? '전송 중...' : '✉️ 답장 전송하기'}
            </button>
          </form>
        </div>

      </div>
    </div>
  );
}
