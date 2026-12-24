'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { logout } from '@/lib/useSession';
import {
  timeToMinutes,
  formatDurationLabel,
  blocksToRanges,
  formatRangesSummary,
  getWeekRange,
  formatDateWithDayKo,
  MIN_WEEKLY_CLINIC_MINUTES,
} from '@/lib/clinicUtils';

function isScheduleEligibleForStudent(sched, student) {
  if (!sched || !student) return false;
  const targetType = sched.target_type || (sched.target_class_id ? 'CLASS' : 'TEACHER_STUDENTS');
  if (targetType === 'ALL') return true;
  if (targetType === 'CLASS') {
    const classIds = Array.isArray(sched.target_class_ids) ? sched.target_class_ids.map(String) : [];
    if (sched.target_class_id && !classIds.includes(String(sched.target_class_id))) {
      classIds.push(String(sched.target_class_id));
    }
    return (student.class_ids || []).some((cid) => classIds.includes(String(cid)));
  }
  if (targetType === 'STUDENTS') {
    const targetIds = Array.isArray(sched.target_student_ids) ? sched.target_student_ids.map(String) : [];
    return targetIds.includes(String(student.id));
  }
  if (targetType === 'TEACHER_STUDENTS') {
    return !sched.teacher_id || (student.teacher_ids || []).includes(String(sched.teacher_id));
  }
  return true;
}

export default function KioskClinicPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [students, setStudents] = useState([]);
  const [schedules, setSchedules] = useState([]);

  // Step 1: 이름 선택 | Step 2: 시간 선택 | Step 3: 완료 화면
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [gradeFilter, setGradeFilter] = useState('ALL'); // 'ALL' | 'HIGH' | 'MIDDLE' | 'ELEMENTARY'

  // Step 2: 선택된 요일 일정 & 요일별 30분 블록 선택
  const [selectedScheduleId, setSelectedScheduleId] = useState('');
  const [draftBlocksBySchedule, setDraftBlocksBySchedule] = useState({});
  const [submitting, setSubmitting] = useState(false);

  // Step 3: 신청 완료 결과 화면
  const [completedResult, setCompletedResult] = useState(null);
  const idleTimerRef = useRef(null);

  const fetchKioskData = useCallback(async (isInitial = false) => {
    try {
      if (isInitial) setLoading(true);
      const res = await fetch('/api/clinic/kiosk');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '조회 실패');
      setStudents(data.students || []);
      setSchedules(data.schedules || []);
    } catch (err) {
      console.error('Kiosk data load error:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    async function init() {
      try {
        const meRes = await fetch('/api/auth/me');
        if (!meRes.ok) {
          router.push('/login');
          return;
        }
        const meData = await meRes.json();
        const role = meData.user?.role;
        if (!role || !['KIOSK', 'TEACHER', 'HEAD_TEACHER', 'ADMIN'].includes(role)) {
          router.push('/login');
          return;
        }
        await fetchKioskData(true);
      } catch {
        router.push('/login');
      }
    }
    init();
  }, [router, fetchKioskData]);

  const resetToHome = useCallback(() => {
    setSelectedStudentId('');
    setSelectedScheduleId('');
    setDraftBlocksBySchedule({});
    setSearchQuery('');
    setCompletedResult(null);
  }, []);

  // 90초 미입력 시 자동으로 처음 화면(학생 이름 선택)으로 복귀
  useEffect(() => {
    if (!selectedStudentId && !completedResult) return;
    const resetIdle = () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      idleTimerRef.current = setTimeout(() => {
        resetToHome();
        fetchKioskData(false);
      }, 90000);
    };
    resetIdle();
    window.addEventListener('pointerdown', resetIdle);
    window.addEventListener('keydown', resetIdle);
    return () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      window.removeEventListener('pointerdown', resetIdle);
      window.removeEventListener('keydown', resetIdle);
    };
  }, [selectedStudentId, completedResult, resetToHome, fetchKioskData]);

  // 완료 화면 4초 후 자동 복귀
  useEffect(() => {
    if (!completedResult) return;
    const t = setTimeout(() => {
      resetToHome();
      fetchKioskData(false);
    }, 4500);
    return () => clearTimeout(t);
  }, [completedResult, resetToHome, fetchKioskData]);

  const selectedStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) || null,
    [students, selectedStudentId]
  );

  // 선택된 학생이 신청 가능한 일정만 필터링
  const eligibleSchedules = useMemo(() => {
    if (!selectedStudent) return [];
    return schedules.filter((s) => isScheduleEligibleForStudent(s, selectedStudent));
  }, [schedules, selectedStudent]);

  // 주간(월~일) 단위 그룹화
  const weekGroups = useMemo(() => {
    const map = new Map();
    eligibleSchedules.forEach((s) => {
      const { weekStart, weekEnd } = getWeekRange(s.date);
      if (!map.has(weekStart)) {
        map.set(weekStart, { weekStart, weekEnd, schedules: [] });
      }
      map.get(weekStart).schedules.push(s);
    });
    return Array.from(map.values()).sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  }, [eligibleSchedules]);

  const currentSchedule = useMemo(() => {
    if (eligibleSchedules.length === 0) return null;
    return eligibleSchedules.find((s) => s.id === selectedScheduleId) || eligibleSchedules[0];
  }, [eligibleSchedules, selectedScheduleId]);

  const currentWeekGroup = useMemo(() => {
    if (!currentSchedule) return weekGroups[0] || null;
    const { weekStart } = getWeekRange(currentSchedule.date);
    return weekGroups.find((g) => g.weekStart === weekStart) || weekGroups[0] || null;
  }, [weekGroups, currentSchedule]);

  // 현재 주간 누적 시간 계산 (기존 예약 + 새로 선택한 블록)
  const weeklySummary = useMemo(() => {
    if (!currentWeekGroup || !selectedStudent) {
      return {
        totalMinutes: 0,
        newSelections: [],
        existingDays: [],
        remainingNeeded: MIN_WEEKLY_CLINIC_MINUTES,
        meetsMinimum: false,
      };
    }
    let totalMinutes = 0;
    const newSelections = [];
    const existingDays = [];

    currentWeekGroup.schedules.forEach((s) => {
      const myBookings = s.bookingsByStudent?.[selectedStudent.id] || [];
      if (myBookings.length > 0) {
        const mins = myBookings.reduce(
          (acc, b) => acc + Math.max(0, timeToMinutes(b.end_time) - timeToMinutes(b.start_time)),
          0
        );
        totalMinutes += mins;
        existingDays.push({
          schedule: s,
          bookings: myBookings,
          minutes: mins,
        });
      } else {
        const draft = draftBlocksBySchedule[s.id] || [];
        if (draft.length > 0) {
          const ranges = blocksToRanges(draft);
          const mins = ranges.reduce((acc, r) => acc + (r.durationMinutes || 0), 0);
          totalMinutes += mins;
          newSelections.push({
            schedule: s,
            scheduleId: s.id,
            selectedBlocks: draft,
            ranges,
            minutes: mins,
          });
        }
      }
    });

    const remainingNeeded = Math.max(0, MIN_WEEKLY_CLINIC_MINUTES - totalMinutes);
    return {
      totalMinutes,
      newSelections,
      existingDays,
      remainingNeeded,
      meetsMinimum: totalMinutes >= MIN_WEEKLY_CLINIC_MINUTES,
    };
  }, [currentWeekGroup, selectedStudent, draftBlocksBySchedule]);

  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      if (gradeFilter !== 'ALL' && s.school_level !== gradeFilter) return false;
      if (searchQuery.trim()) {
        const kw = searchQuery.trim().toLowerCase();
        const nameMatch = (s.name || '').toLowerCase().includes(kw);
        const classMatch = (s.class_names || []).some((c) => c.toLowerCase().includes(kw));
        if (!nameMatch && !classMatch) return false;
      }
      return true;
    });
  }, [students, gradeFilter, searchQuery]);

  const handleSelectStudent = (st) => {
    setSelectedStudentId(st.id);
    setDraftBlocksBySchedule({});
    const firstEligible = schedules.find((s) => isScheduleEligibleForStudent(s, st));
    setSelectedScheduleId(firstEligible?.id || '');
  };

  const handleToggleBlock = (scheduleId, startTime, isFull) => {
    if (isFull) return;
    setDraftBlocksBySchedule((prev) => {
      const cur = prev[scheduleId] || [];
      const next = cur.includes(startTime)
        ? cur.filter((t) => t !== startTime)
        : [...cur, startTime];
      return { ...prev, [scheduleId]: next };
    });
  };

  const handleSubmitBooking = async () => {
    if (!selectedStudent) return;
    if (weeklySummary.newSelections.length === 0) {
      return alert('요일별로 원하는 시간 블록을 터치해 주세요.');
    }
    if (!weeklySummary.meetsMinimum) {
      return alert(
        `클리닉은 주 2시간 이상 신청해야 합니다.\n현재 선택: ${formatDurationLabel(weeklySummary.totalMinutes)} (${formatDurationLabel(weeklySummary.remainingNeeded)} 더 선택해 주세요)`
      );
    }

    try {
      setSubmitting(true);
      const res = await fetch('/api/clinic/kiosk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentId: selectedStudent.id,
          weeklySelections: weeklySummary.newSelections.map((item) => ({
            scheduleId: item.scheduleId,
            selectedBlocks: item.selectedBlocks,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '신청 실패');

      setCompletedResult({
        studentName: selectedStudent.name,
        totalMinutes: data.totalWeeklyMinutes || weeklySummary.totalMinutes,
        lines: weeklySummary.newSelections.map(
          (item) => `${formatDateWithDayKo(item.schedule.date)} · ${formatRangesSummary(item.ranges)}`
        ),
      });
    } catch (err) {
      alert(`클리닉 신청 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminLogout = () => {
    if (!confirm('키오스크 전용 계정에서 로그아웃하시겠습니까?')) return;
    logout(router);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-base font-black text-slate-500">
        품수학 클리닉 신청 화면을 준비하는 중입니다...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-indigo-50/60 via-slate-50 to-white text-slate-900 select-none pb-10">
      {/* 상단 심플 키오스크 헤더 (다른 메뉴 일절 없음) */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-slate-200 px-5 py-3.5">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center font-black text-lg shadow-sm">
              품
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                품수학 클리닉 신청
              </h1>
              <p className="text-xs font-bold text-slate-500">
                이름을 선택하고 이번 주 클리닉 시간(주 2시간 이상)을 터치해 신청하세요.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {selectedStudent && !completedResult && (
              <button
                type="button"
                onClick={resetToHome}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-black bg-slate-100 hover:bg-slate-200 text-slate-700 transition cursor-pointer"
              >
                ← 처음으로
              </button>
            )}
            <button
              type="button"
              onClick={() => fetchKioskData(false)}
              className="px-3 py-2 rounded-xl text-xs font-bold bg-slate-50 hover:bg-slate-100 text-slate-500 border border-slate-200 cursor-pointer"
              title="최신 일정 새로고침"
            >
              🔄
            </button>
            <button
              type="button"
              onClick={handleAdminLogout}
              className="px-2.5 py-2 rounded-xl text-[11px] font-bold text-slate-400 hover:text-rose-600 cursor-pointer"
              title="관리자 로그아웃"
            >
              로그아웃
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-6">
        {/* Step 3: 🎉 신청 완료 화면 */}
        {completedResult ? (
          <div className="max-w-lg mx-auto mt-10 bg-white rounded-3xl border-2 border-emerald-300 shadow-xl p-8 text-center space-y-5">
            <div className="w-20 h-20 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center text-4xl mx-auto">
              🎉
            </div>
            <div className="space-y-1">
              <h2 className="text-2xl font-black text-slate-900">
                {completedResult.studentName} 학생, 신청 완료!
              </h2>
              <p className="text-sm font-bold text-emerald-700">
                이번 주 총 {formatDurationLabel(completedResult.totalMinutes)} 클리닉이 등록되었습니다.
              </p>
            </div>
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 space-y-1.5 text-sm font-black text-emerald-950">
              {completedResult.lines.map((line, i) => (
                <div key={i}>📅 {line}</div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                resetToHome();
                fetchKioskData(false);
              }}
              className="w-full py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-base shadow-md transition cursor-pointer"
            >
              확인 (다음 학생 신청하기)
            </button>
            <p className="text-xs font-bold text-slate-400">잠시 후 자동으로 처음 화면으로 돌아갑니다...</p>
          </div>
        ) : !selectedStudent ? (
          /* Step 1: 학생 이름 선택 화면 */
          <div className="space-y-5">
            {schedules.length === 0 ? (
              <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-14 text-center space-y-2">
                <div className="text-5xl">📅</div>
                <p className="text-lg font-black text-slate-800">현재 열려있는 클리닉 일정이 없습니다.</p>
                <p className="text-sm font-bold text-slate-500">선생님이 클리닉 일정을 개설하면 바로 신청할 수 있습니다.</p>
              </div>
            ) : (
              <>
                <div className="bg-white rounded-3xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3">
                  <div className="flex flex-col sm:flex-row gap-3">
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="🔍 본인 이름을 입력하세요 (예: 김서연)"
                      className="flex-1 bg-slate-50 border-2 border-slate-200 focus:border-indigo-500 focus:bg-white rounded-2xl px-4 py-3 text-base font-black text-slate-900 focus:outline-hidden"
                    />
                    <div className="inline-flex bg-slate-100 p-1 rounded-2xl border border-slate-200 shrink-0">
                      {[
                        { key: 'ALL', label: '전체' },
                        { key: 'HIGH', label: '고등' },
                        { key: 'MIDDLE', label: '중등' },
                        { key: 'ELEMENTARY', label: '초등' },
                      ].map((tab) => (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => setGradeFilter(tab.key)}
                          className={`px-4 py-2 rounded-xl text-sm font-black transition cursor-pointer ${
                            gradeFilter === tab.key
                              ? 'bg-indigo-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                  {filteredStudents.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => handleSelectStudent(st)}
                      className="bg-white hover:bg-indigo-50 border-2 border-slate-200 hover:border-indigo-400 rounded-2xl p-4 text-left shadow-2xs transition active:scale-95 cursor-pointer flex flex-col justify-between gap-1.5"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-lg font-black text-slate-900">{st.name}</span>
                        {st.grade_label && (
                          <span className="text-xs font-extrabold px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-100">
                            {st.grade_label}
                          </span>
                        )}
                      </div>
                      <span className="text-xs font-bold text-slate-400 truncate">
                        {(st.class_names || []).join(', ') || '품수학'}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        ) : (
          /* Step 2: 선택된 학생의 주간 클리닉 시간 선택 화면 */
          <div className="space-y-4">
            {/* 학생 헤더 + 주간 2시간 필수 진행 바 */}
            <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xl font-black text-slate-900">
                    👤 {selectedStudent.name} 학생
                  </span>
                  {selectedStudent.grade_label && (
                    <span className="text-xs font-extrabold px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700">
                      {selectedStudent.grade_label}
                    </span>
                  )}
                </div>

                {weekGroups.length > 1 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto">
                    {weekGroups.map((wg) => {
                      const active = currentWeekGroup?.weekStart === wg.weekStart;
                      return (
                        <button
                          key={wg.weekStart}
                          type="button"
                          onClick={() => setSelectedScheduleId(wg.schedules[0].id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black whitespace-nowrap cursor-pointer ${
                            active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          📆 {formatDateWithDayKo(wg.weekStart)} ~ {formatDateWithDayKo(wg.weekEnd)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 주간 최소 2시간 진행 바 */}
              <div
                className={`p-4 rounded-2xl border space-y-2 ${
                  weeklySummary.meetsMinimum
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                    : 'bg-amber-50 border-amber-300 text-amber-950'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-sm font-black">
                  <span>
                    {weeklySummary.meetsMinimum
                      ? `✅ 주 2시간 기준 충족! (이번 주 총 ${formatDurationLabel(weeklySummary.totalMinutes)})`
                      : `⚠️ 주 2시간 이상 필수 신청 (현재 ${formatDurationLabel(weeklySummary.totalMinutes)} / ${formatDurationLabel(weeklySummary.remainingNeeded)} 더 선택)`}
                  </span>
                  <span className="tabular-nums">
                    {weeklySummary.totalMinutes} / {MIN_WEEKLY_CLINIC_MINUTES}분
                  </span>
                </div>
                <div className="w-full h-2.5 bg-white/80 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      weeklySummary.meetsMinimum ? 'bg-emerald-600' : 'bg-amber-500'
                    }`}
                    style={{
                      width: `${Math.min(100, Math.round((weeklySummary.totalMinutes / MIN_WEEKLY_CLINIC_MINUTES) * 100))}%`,
                    }}
                  />
                </div>
                {(weeklySummary.existingDays.length > 0 || weeklySummary.newSelections.length > 0) && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {weeklySummary.existingDays.map((item) => (
                      <span
                        key={item.schedule.id}
                        className="text-xs font-extrabold bg-emerald-600 text-white px-2.5 py-1 rounded-lg"
                      >
                        ✅ {formatDateWithDayKo(item.schedule.date)}: {formatDurationLabel(item.minutes)} (신청됨)
                      </span>
                    ))}
                    {weeklySummary.newSelections.map((item) => (
                      <span
                        key={item.scheduleId}
                        className="text-xs font-extrabold bg-white text-indigo-800 border border-indigo-200 px-2.5 py-1 rounded-lg"
                      >
                        + {formatDateWithDayKo(item.schedule.date)}: {formatDurationLabel(item.minutes)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {!currentSchedule ? (
              <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-12 text-center text-sm font-bold text-slate-500">
                현재 신청 가능한 클리닉 일정이 없습니다.
              </div>
            ) : (
              <>
                {/* 요일 탭 */}
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {(currentWeekGroup?.schedules || []).map((s) => {
                    const booked = (s.bookingsByStudent?.[selectedStudent.id] || []).length > 0;
                    const draftCnt = (draftBlocksBySchedule[s.id] || []).length;
                    const isActive = currentSchedule.id === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSelectedScheduleId(s.id)}
                        className={`px-4 py-3 rounded-2xl text-sm font-black whitespace-nowrap transition flex items-center gap-2 cursor-pointer ${
                          isActive
                            ? 'bg-indigo-600 text-white shadow-md ring-2 ring-indigo-300'
                            : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <span>📅 {formatDateWithDayKo(s.date)}</span>
                        {booked ? (
                          <span className="text-[11px] bg-emerald-400 text-slate-950 px-2 py-0.5 rounded-md font-black">
                            예약됨
                          </span>
                        ) : draftCnt > 0 ? (
                          <span className="text-[11px] bg-sky-300 text-slate-950 px-2 py-0.5 rounded-md font-black">
                            +{formatDurationLabel(draftCnt * 30)}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                {/* 30분 블록 선택 그리드 */}
                {(() => {
                  const alreadyBookedList = currentSchedule.bookingsByStudent?.[selectedStudent.id] || [];
                  const dayDraft = draftBlocksBySchedule[currentSchedule.id] || [];

                  if (alreadyBookedList.length > 0) {
                    return (
                      <div className="bg-emerald-50 border-2 border-emerald-300 rounded-3xl p-6 text-center space-y-2">
                        <p className="text-base font-black text-emerald-900">
                          ✅ {formatDateWithDayKo(currentSchedule.date)} 클리닉은 이미 신청되어 있습니다!
                        </p>
                        <div className="flex flex-wrap justify-center gap-2 pt-1">
                          {alreadyBookedList.map((b) => (
                            <span
                              key={b.id}
                              className="bg-white border border-emerald-300 text-emerald-900 font-mono font-black text-sm px-3 py-1.5 rounded-xl"
                            >
                              {b.start_time} ~ {b.end_time}
                            </span>
                          ))}
                        </div>
                        <p className="text-xs font-bold text-emerald-700 pt-1">
                          다른 요일을 추가로 선택하거나, 시간 변경이 필요하면 선생님께 문의해 주세요.
                        </p>
                      </div>
                    );
                  }

                  return (
                    <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-black text-slate-800">
                          ⏰ {formatDateWithDayKo(currentSchedule.date)} 참여할 시간을 터치하세요 (30분 단위)
                        </span>
                        {dayDraft.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setDraftBlocksBySchedule((prev) => ({
                                ...prev,
                                [currentSchedule.id]: [],
                              }))
                            }
                            className="text-xs font-bold text-rose-600 underline cursor-pointer"
                          >
                            이 요일 선택 지우기
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                        {(currentSchedule.intervals || []).map((item) => {
                          const isSelected = dayDraft.includes(item.startTime);
                          const isFull = item.isFull;
                          return (
                            <button
                              key={item.startTime}
                              type="button"
                              disabled={isFull}
                              onClick={() =>
                                handleToggleBlock(currentSchedule.id, item.startTime, isFull)
                              }
                              className={`p-3.5 rounded-2xl border-2 text-left transition flex flex-col justify-between gap-1.5 cursor-pointer active:scale-95 ${
                                isFull
                                  ? 'bg-slate-100 border-slate-200 opacity-50 cursor-not-allowed'
                                  : isSelected
                                  ? 'bg-indigo-600 text-white border-indigo-700 shadow-md ring-2 ring-indigo-300'
                                  : 'bg-white hover:bg-indigo-50/50 border-slate-200 text-slate-900'
                              }`}
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-mono text-sm font-black">{item.label}</span>
                                {isSelected && (
                                  <span className="bg-white text-indigo-700 text-xs font-black w-5 h-5 rounded-full flex items-center justify-center">
                                    ✓
                                  </span>
                                )}
                              </div>
                              <div className="text-xs font-bold">
                                {isFull ? (
                                  <span className="text-rose-600">정원 마감</span>
                                ) : isSelected ? (
                                  <span className="text-indigo-100">선택됨 (30분)</span>
                                ) : item.isUnlimited ? (
                                  <span className="text-blue-600">신청 가능</span>
                                ) : (
                                  <span className="text-emerald-700">잔여 {item.remainingCapacity}석</span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {/* 하단 대형 신청 완료 버튼 */}
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSubmitBooking}
                  className={`w-full py-4 rounded-2xl text-white font-black text-base sm:text-lg shadow-lg transition active:scale-[0.99] cursor-pointer ${
                    weeklySummary.newSelections.length === 0 || !weeklySummary.meetsMinimum
                      ? 'bg-slate-400 hover:bg-slate-500'
                      : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700'
                  }`}
                >
                  {submitting
                    ? '신청 처리 중...'
                    : weeklySummary.newSelections.length === 0
                    ? '요일별로 원하는 시간을 터치해 주세요 (주 2시간 이상)'
                    : !weeklySummary.meetsMinimum
                    ? `🚫 주 2시간 이상 선택해야 신청 가능 (${formatDurationLabel(weeklySummary.remainingNeeded)} 더 선택)`
                    : `✨ ${selectedStudent.name} 학생 클리닉 신청 완료 (총 ${formatDurationLabel(weeklySummary.totalMinutes)})`}
                </button>
              </>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
