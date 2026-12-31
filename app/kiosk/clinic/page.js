'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { logout } from '@/lib/useSession';
import {
  formatDateWithDayKo,
  WEEKDAY_LABELS_KO,
  CLINIC_PURPOSE_LIST,
  getClinicPurposeInfo,
  generateTimeIntervals,
  getWeekdayIndexFromDate,
  getNowKSTDateAndTime,
  timeToMinutes,
  DEFAULT_CLINIC_DUTY_SCHEDULE,
  getDutyStaffAtTime,
  getDutyStaffBadgeStyle,
  NEW_CLINIC_START_DATE,
} from '@/lib/clinicUtils';
import ClinicDutyTimetableCard, { DayDutySummaryBar } from '@/components/ClinicDutyTimetableCard';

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

const KEYPAD_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['CLEAR', '0', 'BACK'],
];

const DEFAULT_OPERATING_HOURS = WEEKDAY_LABELS_KO.map((label, idx) => ({
  dayIdx: idx,
  label,
  enabled: idx < 5,
  startTime: idx < 5 ? '15:00' : '10:00',
  endTime: idx < 5 ? '22:00' : '18:00',
}));
const DEFAULT_ARRIVAL_TIMES = generateTimeIntervals('15:00', '22:00', 30).map((i) => i.startTime);

export default function KioskClinicPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [hasActiveSchedules, setHasActiveSchedules] = useState(true);

  // Step 1: 핸드폰 번호 뒷자리 4자리 입력 (이름 일절 미노출)
  const [pin, setPin] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');

  // 뒷자리 4자리가 같은 학생이 2명 이상일 때만 표시되는 본인 선택 목록
  const [matchedStudents, setMatchedStudents] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [operatingHours, setOperatingHours] = useState(DEFAULT_OPERATING_HOURS);
  const [dutySchedule, setDutySchedule] = useState(DEFAULT_CLINIC_DUTY_SCHEDULE);

  // Step 2: 선택된 본인 학생 & 도착 시간 선택 (최초 고정 등록=목적 선택 OR 추가 방문)
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [regWeekday, setRegWeekday] = useState(0);
  const [regStartTime, setRegStartTime] = useState('16:00');
  const [regPurpose, setRegPurpose] = useState('TEST');

  const [selectedScheduleId, setSelectedScheduleId] = useState('');
  const [extraStartTime, setExtraStartTime] = useState('');
  const [extraPurpose, setExtraPurpose] = useState('SUPPLEMENT');
  const [submitting, setSubmitting] = useState(false);

  // Step 3: 신청 완료 화면
  const [completedResult, setCompletedResult] = useState(null);
  const idleTimerRef = useRef(null);

  const checkKioskStatus = useCallback(async (isInitial = false, forceRefresh = false) => {
    try {
      if (isInitial) setLoading(true);
      const res = await fetch(forceRefresh ? '/api/clinic/kiosk?refresh=1' : '/api/clinic/kiosk');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '조회 실패');
      setHasActiveSchedules(Boolean(data.hasActiveSchedules));
    } catch (err) {
      console.error('Kiosk status error:', err);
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
        await checkKioskStatus(true);
      } catch {
        router.push('/login');
      }
    }
    init();
  }, [router, checkKioskStatus]);

  const resetToHome = useCallback(() => {
    setPin('');
    setLookupError('');
    setMatchedStudents([]);
    setSchedules([]);
    setSelectedStudent(null);
    setSelectedScheduleId('');
    setExtraStartTime('');
    setCompletedResult(null);
  }, []);

  const hasPinInput = pin.length > 0;
  useEffect(() => {
    if (!selectedStudent && matchedStudents.length === 0 && !completedResult && !hasPinInput) {
      return;
    }
    const resetIdle = () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      idleTimerRef.current = setTimeout(() => {
        resetToHome();
        checkKioskStatus(false);
      }, 90000);
    };
    resetIdle();
    window.addEventListener('pointerdown', resetIdle, { passive: true });
    window.addEventListener('keydown', resetIdle);
    return () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      window.removeEventListener('pointerdown', resetIdle);
      window.removeEventListener('keydown', resetIdle);
    };
  }, [selectedStudent, matchedStudents.length, completedResult, hasPinInput, resetToHome, checkKioskStatus]);

  useEffect(() => {
    if (!completedResult) return;
    const t = setTimeout(() => {
      resetToHome();
      checkKioskStatus(false);
    }, 4500);
    return () => clearTimeout(t);
  }, [completedResult, resetToHome, checkKioskStatus]);

  const enterStudentBooking = useCallback((st, allScheds) => {
    setSelectedStudent(st);
    setExtraStartTime('');
    setExtraPurpose('SUPPLEMENT');
    const firstEligible = (allScheds || []).find((s) => isScheduleEligibleForStudent(s, st));
    setSelectedScheduleId(firstEligible?.id || '');
    if (firstEligible) {
      setRegWeekday(getWeekdayIndexFromDate(firstEligible.date));
    }
  }, []);

  const lookupByPin = useCallback(
    async (fourDigits) => {
      try {
        setLookupLoading(true);
        setLookupError('');
        const res = await fetch(`/api/clinic/kiosk?pin=${encodeURIComponent(fourDigits)}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || '조회 실패');

        setHasActiveSchedules(Boolean(data.hasActiveSchedules));
        const matches = data.matches || [];
        const fetchedSchedules = data.schedules || [];
        if (Array.isArray(data.operatingHours) && data.operatingHours.length === 7) {
          setOperatingHours(data.operatingHours);
          const firstEnabled = data.operatingHours.find((d) => d.enabled);
          if (firstEnabled) {
            setRegWeekday((prev) =>
              data.operatingHours[prev]?.enabled ? prev : firstEnabled.dayIdx
            );
          }
        }
        if (Array.isArray(data.dutySchedule) && data.dutySchedule.length > 0) {
          setDutySchedule(data.dutySchedule);
        }

        if (matches.length === 0) {
          setLookupError(
            '일치하는 학생을 찾을 수 없습니다.\n본인 핸드폰 번호 뒷자리 4자리를 다시 확인해 주세요.'
          );
          setPin('');
          return;
        }

        setSchedules(fetchedSchedules);
        if (matches.length === 1) {
          setMatchedStudents([]);
          enterStudentBooking(matches[0], fetchedSchedules);
        } else {
          setMatchedStudents(matches);
        }
      } catch (err) {
        setLookupError(err.message || '조회 중 오류가 발생했습니다.');
        setPin('');
      } finally {
        setLookupLoading(false);
      }
    },
    [enterStudentBooking]
  );

  const handleKeypadPress = useCallback(
    (key) => {
      if (lookupLoading) return;
      setLookupError('');
      if (key === 'CLEAR') {
        setPin('');
        return;
      }
      if (key === 'BACK') {
        setPin((prev) => prev.slice(0, -1));
        return;
      }
      if (!/^\d$/.test(key)) return;

      setPin((prev) => {
        if (prev.length >= 4) return prev;
        const next = prev + key;
        if (next.length === 4) {
          lookupByPin(next);
        }
        return next;
      });
    },
    [lookupLoading, lookupByPin]
  );

  useEffect(() => {
    if (selectedStudent || matchedStudents.length > 0 || completedResult) return;
    const onKeyDown = (e) => {
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleKeypadPress(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleKeypadPress('BACK');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleKeypadPress('CLEAR');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedStudent, matchedStudents.length, completedResult, handleKeypadPress]);

  const eligibleSchedules = useMemo(() => {
    if (!selectedStudent) return [];
    return schedules.filter(
      (s) =>
        isScheduleEligibleForStudent(s, selectedStudent) &&
        (s.date || '') >= NEW_CLINIC_START_DATE
    );
  }, [schedules, selectedStudent]);

  const currentSchedule = useMemo(() => {
    if (eligibleSchedules.length === 0) return null;
    return eligibleSchedules.find((s) => s.id === selectedScheduleId) || eligibleSchedules[0];
  }, [eligibleSchedules, selectedScheduleId]);

  const regularTimeOptions = useMemo(() => {
    const cfg = operatingHours[Number(regWeekday)];
    if (cfg && cfg.enabled && cfg.startTime && cfg.endTime) {
      return generateTimeIntervals(cfg.startTime, cfg.endTime, 30).map((i) => i.startTime);
    }
    const matching = eligibleSchedules.find((s) => getWeekdayIndexFromDate(s.date) === Number(regWeekday));
    if (matching && Array.isArray(matching.intervals) && matching.intervals.length > 0) {
      return matching.intervals.map((i) => i.startTime);
    }
    return DEFAULT_ARRIVAL_TIMES;
  }, [operatingHours, eligibleSchedules, regWeekday]);

  const effectiveRegStartTime = useMemo(() => {
    if (regularTimeOptions.includes(regStartTime)) return regStartTime;
    return regularTimeOptions[0] || '';
  }, [regularTimeOptions, regStartTime]);

  // ⭐ 최초 고정 클리닉 등록 (📝 테스트 / 📚 보충·질문 선택)
  const handleSubmitInitialRegular = async () => {
    if (!selectedStudent || !effectiveRegStartTime) return;
    try {
      setSubmitting(true);
      const res = await fetch('/api/clinic/regular', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SET_INITIAL',
          studentId: selectedStudent.id,
          weekday: regWeekday,
          startTime: effectiveRegStartTime,
          purpose: regPurpose,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '등록 실패');

      const pInfo = getClinicPurposeInfo(regPurpose);
      setCompletedResult({
        studentName: selectedStudent.name,
        subtitle: `매주 고정 클리닉(${pInfo.label}) 시간이 등록되었습니다!`,
        detail: `⭐ 매주 ${WEEKDAY_LABELS_KO[regWeekday]}요일 · ${effectiveRegStartTime} 도착 (${pInfo.emoji} ${pInfo.label})`,
      });
    } catch (err) {
      alert(`등록 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // ❌ 추가 방문 예약 취소 (로비 태블릿에서도 실수 시 즉시 취소 가능)
  const handleCancelExtraVisit = async (booking) => {
    if (!selectedStudent || !booking || booking.is_main) return;
    if (!confirm(`${booking.start_time} 추가 방문 예약을 취소하시겠습니까?`)) return;
    try {
      setSubmitting(true);
      const res = await fetch(
        `/api/clinic/kiosk?bookingId=${encodeURIComponent(booking.id)}&studentId=${encodeURIComponent(
          selectedStudent.id
        )}`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '취소 실패');

      // 현재 화면의 해당 학생 예약 목록에서 즉시 제거
      setSchedules((prev) =>
        prev.map((s) => {
          const list = s.bookingsByStudent?.[selectedStudent.id];
          if (!Array.isArray(list)) return s;
          return {
            ...s,
            bookingsByStudent: {
              ...s.bookingsByStudent,
              [selectedStudent.id]: list.filter((b) => b.id !== booking.id),
            },
          };
        })
      );
    } catch (err) {
      alert(`취소 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // ➕ 추가 방문 신청
  const handleSubmitExtraVisit = async () => {
    if (!selectedStudent || !currentSchedule || !extraStartTime) {
      return alert('도착 시간을 선택해 주세요.');
    }
    try {
      setSubmitting(true);
      const res = await fetch('/api/clinic/kiosk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'ARRIVAL',
          studentId: selectedStudent.id,
          scheduleId: currentSchedule.id,
          startTime: extraStartTime,
          purpose: extraPurpose,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '신청 실패');

      const pInfo = getClinicPurposeInfo(extraPurpose);
      setCompletedResult({
        studentName: selectedStudent.name,
        subtitle: '추가 클리닉 방문이 신청되었습니다!',
        detail: `📅 ${formatDateWithDayKo(currentSchedule.date)} · ${extraStartTime} 도착 (${pInfo.emoji} ${pInfo.label})`,
      });
    } catch (err) {
      alert(`신청 실패: ${err.message}`);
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

  const isInSubStep = Boolean(selectedStudent || matchedStudents.length > 0);
  const myRegular = selectedStudent?.regularClinic || null;

  return (
    <div className="min-h-screen bg-gradient-to-b from-indigo-50/60 via-slate-50 to-white text-slate-900 select-none pb-10">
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
                본인 핸드폰 번호 뒷자리 4자리를 입력해 클리닉을 신청하세요.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isInSubStep && !completedResult && (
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
              onClick={() => checkKioskStatus(false, true)}
              className="px-3 py-2 rounded-xl text-xs font-bold bg-slate-50 hover:bg-slate-100 text-slate-500 border border-slate-200 cursor-pointer"
              title="최신 일정·명단 새로고침"
            >
              🔄
            </button>
            <button
              type="button"
              onClick={handleAdminLogout}
              className="px-2.5 py-2 rounded-xl text-[11px] font-bold text-slate-400 hover:text-rose-600 cursor-pointer"
            >
              로그아웃
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 pt-6">
        {completedResult ? (
          <div className="max-w-lg mx-auto mt-10 bg-white rounded-3xl border-2 border-emerald-300 shadow-xl p-8 text-center space-y-5">
            <div className="w-20 h-20 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center text-4xl mx-auto">
              🎉
            </div>
            <div className="space-y-1">
              <h2 className="text-2xl font-black text-slate-900">
                {completedResult.studentName} 학생, 신청 완료!
              </h2>
              <p className="text-sm font-bold text-emerald-700">{completedResult.subtitle}</p>
            </div>
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 text-base font-black text-emerald-950">
              {completedResult.detail}
            </div>
            <button
              type="button"
              onClick={() => {
                resetToHome();
                checkKioskStatus(false);
              }}
              className="w-full py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-base shadow-md transition cursor-pointer"
            >
              확인 (다음 학생 신청하기)
            </button>
            <p className="text-xs font-bold text-slate-400">잠시 후 자동으로 처음 화면으로 돌아갑니다...</p>
          </div>
        ) : !selectedStudent && matchedStudents.length > 0 ? (
          <div className="max-w-xl mx-auto mt-8 bg-white rounded-3xl border-2 border-indigo-200 shadow-lg p-7 sm:p-9 space-y-6 text-center">
            <div className="space-y-1.5">
              <span className="inline-block text-xs font-black px-3 py-1 rounded-full bg-indigo-50 text-indigo-700">
                뒷자리 {pin}
              </span>
              <h2 className="text-2xl font-black text-slate-900">본인 이름을 선택해 주세요</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {matchedStudents.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => enterStudentBooking(st, schedules)}
                  className="bg-indigo-50/50 hover:bg-indigo-600 hover:text-white border-2 border-indigo-200 hover:border-indigo-600 rounded-2xl p-5 text-center transition active:scale-95 cursor-pointer group space-y-1.5"
                >
                  <div className="text-2xl font-black text-slate-900 group-hover:text-white">
                    {st.name}
                  </div>
                  <div className="text-xs font-extrabold text-indigo-700 group-hover:text-indigo-100">
                    {[st.grade_label, (st.class_names || []).join(', ')].filter(Boolean).join(' · ') || '품수학'}
                  </div>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={resetToHome}
              className="px-6 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-black text-sm cursor-pointer"
            >
              ← 번호 다시 입력하기
            </button>
          </div>
        ) : !selectedStudent ? (
          <div className="max-w-md mx-auto pt-2 sm:pt-4">
            <div className="bg-white rounded-3xl border border-slate-200 shadow-lg p-6 sm:p-8 space-y-6">
              <div className="text-center space-y-1.5">
                <p className="text-xs font-black tracking-wide text-indigo-600 uppercase">CLINIC KIOSK</p>
                <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                  핸드폰 번호 뒷자리 4자리
                </h2>
                <p className="text-sm font-bold text-slate-500">
                  본인 휴대폰 번호 마지막 4자리를 눌러주세요
                </p>
              </div>

              <div className="grid grid-cols-4 gap-3 sm:gap-4 px-1">
                {[0, 1, 2, 3].map((idx) => {
                  const digit = pin[idx] || '';
                  const isCurrent = pin.length === idx && !lookupLoading;
                  return (
                    <div
                      key={idx}
                      className={`h-20 sm:h-24 rounded-2xl border-2 flex items-center justify-center text-4xl sm:text-5xl font-black tabular-nums ${
                        digit
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-md'
                          : isCurrent
                          ? 'bg-indigo-50/70 text-indigo-600 border-indigo-400 ring-4 ring-indigo-100'
                          : 'bg-slate-50 text-slate-300 border-slate-200'
                      }`}
                    >
                      {digit || '•'}
                    </div>
                  );
                })}
              </div>

              <div className="min-h-[2.5rem] flex items-center justify-center text-center">
                {lookupLoading ? (
                  <p className="text-sm font-black text-indigo-600 animate-pulse">
                    학생 정보를 확인하는 중입니다...
                  </p>
                ) : lookupError ? (
                  <p className="text-xs sm:text-sm font-black text-rose-600 whitespace-pre-line bg-rose-50 border border-rose-200 rounded-xl px-4 py-2 w-full">
                    {lookupError}
                  </p>
                ) : (
                  <p className="text-xs font-bold text-slate-400">
                    4자리를 모두 누르면 자동으로 본인 신청 화면으로 이동합니다.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-3 gap-3 sm:gap-3.5 touch-manipulation">
                {KEYPAD_ROWS.flat().map((key) => {
                  const isClear = key === 'CLEAR';
                  const isBack = key === 'BACK';
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={lookupLoading}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        handleKeypadPress(key);
                      }}
                      className={`h-20 sm:h-24 rounded-2xl font-black active:scale-95 cursor-pointer flex items-center justify-center shadow-xs border-2 touch-manipulation select-none ${
                        isClear
                          ? 'bg-slate-100 active:bg-slate-200 border-slate-200 text-slate-600 text-base sm:text-lg'
                          : isBack
                          ? 'bg-rose-50 active:bg-rose-100 border-rose-200 text-rose-600 text-2xl sm:text-3xl'
                          : 'bg-white active:bg-indigo-100 border-slate-200 active:border-indigo-500 text-slate-900 text-3xl sm:text-4xl tabular-nums'
                      }`}
                    >
                      {isClear ? '지움' : isBack ? '⌫' : key}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : !myRegular ? (
          /* Step 2-A: 고정 클리닉이 아직 없는 학생 -> 목적 + 매주 고정 요일 + 도착 시간 최초 등록 */
          <div className="bg-white rounded-3xl border-2 border-indigo-200 shadow-lg p-6 sm:p-8 space-y-6">
            <div>
              <h2 className="text-2xl font-black text-slate-900">
                ⭐ {selectedStudent.name} 학생, 매주 고정 클리닉 정하기
              </h2>
              <p className="text-sm font-bold text-slate-500 mt-1">
                한 번 정한 목적·요일·시간으로 매주 유지됩니다. (변경은 담당 선생님께 요청)
              </p>
            </div>

            <div className="space-y-2">
              <div className="text-sm font-black text-slate-700">1. 고정 방문 목적</div>
              <div className="grid grid-cols-2 gap-3">
                {CLINIC_PURPOSE_LIST.filter((p) => p.code !== 'SELF_STUDY').map((p) => (
                  <button
                    key={p.code}
                    type="button"
                    onClick={() => setRegPurpose(p.code)}
                    className={`p-4 rounded-2xl border-2 text-left transition cursor-pointer ${
                      regPurpose === p.code
                        ? 'bg-indigo-600 text-white border-indigo-700 shadow-md'
                        : 'bg-white border-slate-200 text-slate-900 hover:bg-indigo-50'
                    }`}
                  >
                    <div className="text-lg font-black flex items-center gap-1.5">
                      <span>{p.emoji}</span>
                      <span>{p.label}</span>
                    </div>
                    <div
                      className={`text-xs font-bold mt-1 ${
                        regPurpose === p.code ? 'text-indigo-100' : 'text-slate-500'
                      }`}
                    >
                      {p.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-sm font-black text-slate-700">2. 매주 올 요일</div>
              <div className="grid grid-cols-7 gap-2">
                {WEEKDAY_LABELS_KO.map((label, idx) => {
                  const isEnabled = Boolean(operatingHours[idx]?.enabled);
                  return (
                    <button
                      key={label}
                      type="button"
                      disabled={!isEnabled}
                      onClick={() => isEnabled && setRegWeekday(idx)}
                      className={`py-4 rounded-2xl text-lg font-black border-2 transition ${
                        !isEnabled
                          ? 'bg-slate-100 border-slate-200 text-slate-300 cursor-not-allowed'
                          : regWeekday === idx
                          ? 'bg-indigo-600 text-white border-indigo-700 shadow-md cursor-pointer'
                          : 'bg-white border-slate-200 text-slate-800 hover:bg-indigo-50 cursor-pointer'
                      }`}
                    >
                      <div>{label}</div>
                      {!isEnabled && <div className="text-[10px] font-bold">휴무</div>}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-sm font-black text-slate-700">3. 도착 시간 (30분 단위)</div>
              <DayDutySummaryBar dutySchedule={dutySchedule} dayIdx={regWeekday} />
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
                {regularTimeOptions.map((t) => {
                  const staff = getDutyStaffAtTime(dutySchedule, regWeekday, t);
                  const staffStyle = staff ? getDutyStaffBadgeStyle(staff) : null;
                  const isSelected = effectiveRegStartTime === t;
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setRegStartTime(t)}
                      className={`py-2.5 px-1.5 rounded-2xl border-2 transition cursor-pointer flex flex-col items-center gap-1 ${
                        isSelected
                          ? 'bg-indigo-600 text-white border-indigo-700 shadow-md'
                          : 'bg-white border-slate-200 text-slate-900 hover:bg-indigo-50'
                      }`}
                    >
                      <span className="font-mono text-base font-black">{t}</span>
                      {staff ? (
                        <span
                          className={`text-[11px] font-black px-2 py-0.5 rounded-lg border leading-tight ${
                            isSelected ? 'bg-white/20 text-white border-white/30' : staffStyle.pill
                          }`}
                        >
                          {staff}
                        </span>
                      ) : (
                        <span className={`text-[11px] font-bold ${isSelected ? 'text-indigo-200' : 'text-slate-400'}`}>
                          자습
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <ClinicDutyTimetableCard dutySchedule={dutySchedule} compact />

            <button
              type="button"
              disabled={submitting || !effectiveRegStartTime}
              onClick={handleSubmitInitialRegular}
              className="w-full py-4 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-black text-lg shadow-lg transition cursor-pointer"
            >
              {submitting
                ? '등록 중...'
                : `⭐ 매주 ${WEEKDAY_LABELS_KO[regWeekday]}요일 ${effectiveRegStartTime} (${getClinicPurposeInfo(regPurpose).emoji} ${getClinicPurposeInfo(regPurpose).label}) 고정 등록 완료`}
            </button>
          </div>
        ) : (
          /* Step 2-B: 고정 클리닉이 이미 있는 학생 -> 내 고정 확인 + 추가 방문 신청 */
          <div className="space-y-5">
            <div className="bg-white rounded-3xl border-2 border-indigo-200 p-5 shadow-xs flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-black text-indigo-600">👤 {selectedStudent.name} 학생의 고정 클리닉</div>
                <div className="text-xl font-black text-slate-900 mt-0.5 flex items-center gap-2 flex-wrap">
                  <span>
                    ⭐ 매주 {WEEKDAY_LABELS_KO[Number(myRegular.weekday)]}요일 · {myRegular.startTime} 도착
                  </span>
                  <span
                    className={`text-xs font-black px-2.5 py-1 rounded-xl border ${
                      getClinicPurposeInfo(myRegular.purpose).badgeClass
                    }`}
                  >
                    {getClinicPurposeInfo(myRegular.purpose).emoji}{' '}
                    {getClinicPurposeInfo(myRegular.purpose).label}
                  </span>
                </div>
              </div>
              <span className="text-xs font-bold text-slate-500">
                ※ 고정 시간 변경은 담당 선생님께 요청해 주세요.
              </span>
            </div>

            <ClinicDutyTimetableCard dutySchedule={dutySchedule} compact />

            {!hasActiveSchedules || !currentSchedule ? (
              <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-12 text-center text-sm font-bold text-slate-500">
                현재 추가 신청 가능한 클리닉 일정이 없습니다.
              </div>
            ) : (
              <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-5">
                <h3 className="text-lg font-black text-slate-900">➕ 추가 방문 신청하기</h3>

                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {eligibleSchedules.map((s) => {
                    const myDayList = s.bookingsByStudent?.[selectedStudent.id] || [];
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setSelectedScheduleId(s.id);
                          setExtraStartTime('');
                        }}
                        className={`px-4 py-3 rounded-2xl text-sm font-black whitespace-nowrap cursor-pointer flex items-center gap-1.5 ${
                          currentSchedule.id === s.id
                            ? 'bg-slate-900 text-white shadow-md'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        <span>📅 {formatDateWithDayKo(s.date)}</span>
                        {myDayList.length > 0 && (
                          <span className="text-[11px] bg-emerald-400 text-slate-950 px-1.5 py-0.5 rounded font-black">
                            {myDayList.length}건
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* 선택한 날짜에 이미 신청된 본인 예약 목록 (추가 방문은 바로 취소 가능) */}
                {(currentSchedule.bookingsByStudent?.[selectedStudent.id] || []).length > 0 && (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 space-y-2">
                    <div className="text-xs font-black text-emerald-800">
                      ✅ {formatDateWithDayKo(currentSchedule.date)} 신청된 내 방문
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {(currentSchedule.bookingsByStudent?.[selectedStudent.id] || []).map((b) => {
                        const pInfo = getClinicPurposeInfo(b.purpose);
                        return (
                          <span
                            key={b.id}
                            className="inline-flex items-center gap-2 bg-white border border-emerald-300 text-emerald-950 px-3 py-1.5 rounded-xl text-sm font-black"
                          >
                            <span>{b.is_main ? '⭐고정' : '+추가'}</span>
                            <span className="font-mono">{b.start_time} 도착</span>
                            <span className={`text-xs px-2 py-0.5 rounded border ${pInfo.badgeClass}`}>
                              {pInfo.emoji} {pInfo.label}
                            </span>
                            {!b.is_main && b.status === 'BOOKED' && (
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => handleCancelExtraVisit(b)}
                                title="추가 방문 취소"
                                className="ml-1 px-2 py-0.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 text-xs font-black cursor-pointer"
                              >
                                ✕ 취소
                              </button>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-3">
                  {CLINIC_PURPOSE_LIST.map((p) => (
                    <button
                      key={p.code}
                      type="button"
                      onClick={() => setExtraPurpose(p.code)}
                      className={`p-3.5 rounded-2xl border-2 text-center font-black transition cursor-pointer ${
                        extraPurpose === p.code
                          ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm'
                          : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-indigo-50'
                      }`}
                    >
                      <span className="text-xl mr-1">{p.emoji}</span>
                      <span className="text-sm">{p.label}</span>
                    </button>
                  ))}
                </div>

                <DayDutySummaryBar
                  dutySchedule={dutySchedule}
                  dayIdx={getWeekdayIndexFromDate(currentSchedule.date)}
                />

                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
                  {(() => {
                    const { todayStr, nowTimeStr } = getNowKSTDateAndTime();
                    const nowMins = timeToMinutes(nowTimeStr);
                    const isToday = currentSchedule.date === todayStr;
                    const schedDayIdx = getWeekdayIndexFromDate(currentSchedule.date);
                    return (currentSchedule.intervals || []).map((item) => {
                      const isSelected = extraStartTime === item.startTime;
                      const isFull = item.isFull;
                      const isPast = isToday && timeToMinutes(item.startTime) < nowMins;
                      const disabled = isFull || isPast;
                      const staff = getDutyStaffAtTime(dutySchedule, schedDayIdx, item.startTime);
                      const staffStyle = staff ? getDutyStaffBadgeStyle(staff) : null;
                      return (
                        <button
                          key={item.startTime}
                          type="button"
                          disabled={disabled}
                          onClick={() => !disabled && setExtraStartTime(item.startTime)}
                          className={`p-3 rounded-2xl border-2 text-center transition flex flex-col items-center gap-1 ${
                            disabled
                              ? 'bg-slate-100 border-slate-200 opacity-45 cursor-not-allowed'
                              : isSelected
                              ? 'bg-indigo-600 text-white border-indigo-700 shadow-md cursor-pointer'
                              : 'bg-white border-slate-200 text-slate-900 hover:bg-indigo-50 cursor-pointer'
                          }`}
                        >
                          <div className="font-mono text-base font-black">{item.startTime}</div>
                          {staff && !isPast && (
                            <span
                              className={`text-[11px] font-black px-2 py-0.5 rounded-lg border leading-tight ${
                                isSelected ? 'bg-white/20 text-white border-white/30' : staffStyle.pill
                              }`}
                            >
                              {staff}
                            </span>
                          )}
                          <div className="text-[11px] font-bold">
                            {isPast
                              ? '지난 시간'
                              : isFull
                              ? '마감'
                              : isSelected
                              ? '선택됨'
                              : `재실 ${item.peakCount || 0}명`}
                          </div>
                        </button>
                      );
                    });
                  })()}
                </div>

                <button
                  type="button"
                  disabled={submitting || !extraStartTime}
                  onClick={handleSubmitExtraVisit}
                  className="w-full py-4 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 disabled:from-slate-300 disabled:to-slate-300 text-white font-black text-lg shadow-lg transition cursor-pointer"
                >
                  {submitting
                    ? '신청 중...'
                    : extraStartTime
                    ? `➕ ${formatDateWithDayKo(currentSchedule.date)} ${extraStartTime} 도착 (${getClinicPurposeInfo(extraPurpose).label}) 추가 신청`
                    : '도착 시간을 터치해 주세요'}
                </button>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
