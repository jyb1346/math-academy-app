'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  isClinicScheduleActiveAndUpcoming,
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
import { getClientCache, setClientCache } from '@/lib/clientCache';

const DEFAULT_OPERATING_HOURS = WEEKDAY_LABELS_KO.map((label, idx) => ({
  dayIdx: idx,
  label,
  enabled: idx < 5,
  startTime: idx < 5 ? '15:00' : '10:00',
  endTime: idx < 5 ? '22:00' : '18:00',
}));
const DEFAULT_ARRIVAL_TIMES = generateTimeIntervals('15:00', '22:00', 30).map((i) => i.startTime);

export default function StudentClinicModal({ user, initialScheduleId = null, onClose, onBookingUpdated }) {
  const [schedules, setSchedules] = useState([]);
  const [operatingHours, setOperatingHours] = useState(DEFAULT_OPERATING_HOURS);
  const [dutySchedule, setDutySchedule] = useState(DEFAULT_CLINIC_DUTY_SCHEDULE);
  const [regularClinic, setRegularClinic] = useState(null);
  const [pendingRegularRequest, setPendingRegularRequest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // ⭐ 고정 클리닉 최초 등록 / 영구 변경 / 이번 주 1회 이동 폼 상태
  const [regWeekday, setRegWeekday] = useState(0); // 0=월 .. 6=일
  const [regStartTime, setRegStartTime] = useState('16:00');
  const [regPurpose, setRegPurpose] = useState('TEST'); // 'TEST' | 'SUPPLEMENT'
  const [showChangeRequestForm, setShowChangeRequestForm] = useState(false);
  const [changeReason, setChangeReason] = useState('');
  const [showOneTimeMoveForm, setShowOneTimeMoveForm] = useState(false);
  const [moveScheduleId, setMoveScheduleId] = useState('');
  const [moveStartTime, setMoveStartTime] = useState('');
  const [moveReason, setMoveReason] = useState('');

  // ➕ 추가 방문 신청 상태 (요일 + 도착시간 1개 + 방문 목적)
  const [selectedScheduleId, setSelectedScheduleId] = useState(initialScheduleId || '');
  const [extraStartTime, setExtraStartTime] = useState('');
  const [extraPurpose, setExtraPurpose] = useState('SUPPLEMENT');

  const studentCacheKey = `clinic_schedules_student_v2_${user?.id || 'anon'}`;

  const fetchSchedules = useCallback(
    async (showLoading = false) => {
      try {
        if (showLoading) setLoading(true);
        const res = await fetch('/api/clinic/schedules', { cache: 'no-store' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || '조회 실패');

        const activeList = (data.schedules || [])
          .filter(
            (s) =>
              isClinicScheduleActiveAndUpcoming(s) &&
              (s.date || '') >= NEW_CLINIC_START_DATE
          )
          .sort((a, b) => (a.date || '').localeCompare(b.date || ''));

        setSchedules(activeList);
        setRegularClinic(data.regularClinic || null);
        setPendingRegularRequest(data.pendingRegularRequest || null);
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
        setClientCache(studentCacheKey, {
          schedules: activeList,
          regularClinic: data.regularClinic || null,
          pendingRegularRequest: data.pendingRegularRequest || null,
          operatingHours:
            Array.isArray(data.operatingHours) && data.operatingHours.length === 7
              ? data.operatingHours
              : undefined,
        });

        if (activeList.length > 0) {
          setSelectedScheduleId((prev) =>
            prev && activeList.some((s) => s.id === prev)
              ? prev
              : initialScheduleId && activeList.some((s) => s.id === initialScheduleId)
              ? initialScheduleId
              : activeList[0].id
          );
        }
      } catch (err) {
        console.error('fetchSchedules error:', err);
      } finally {
        setLoading(false);
      }
    },
    [initialScheduleId, studentCacheKey]
  );

  useEffect(() => {
    const cached = getClientCache(studentCacheKey);
    if (cached && Array.isArray(cached.schedules)) {
      const valid = cached.schedules.filter((s) => isClinicScheduleActiveAndUpcoming(s));
      setSchedules(valid);
      setRegularClinic(cached.regularClinic || null);
      setPendingRegularRequest(cached.pendingRegularRequest || null);
      if (Array.isArray(cached.operatingHours) && cached.operatingHours.length === 7) {
        setOperatingHours(cached.operatingHours);
      }
      if (valid.length > 0) {
        setSelectedScheduleId(initialScheduleId || valid[0].id);
      }
      setLoading(false);
      fetchSchedules(false);
    } else {
      fetchSchedules(true);
    }
  }, [fetchSchedules, initialScheduleId, studentCacheKey]);

  const currentSchedule = useMemo(() => {
    if (schedules.length === 0) return null;
    return schedules.find((s) => s.id === selectedScheduleId) || schedules[0];
  }, [schedules, selectedScheduleId]);

  // 선택된 고정 요일의 상시 운영 시간 기준 30분 단위 옵션
  const regularTimeOptions = useMemo(() => {
    const cfg = operatingHours[Number(regWeekday)];
    if (cfg && cfg.enabled && cfg.startTime && cfg.endTime) {
      return generateTimeIntervals(cfg.startTime, cfg.endTime, 30).map((i) => i.startTime);
    }
    const matching = schedules.find((s) => getWeekdayIndexFromDate(s.date) === Number(regWeekday));
    if (matching && Array.isArray(matching.intervals) && matching.intervals.length > 0) {
      return matching.intervals.map((i) => i.startTime);
    }
    return DEFAULT_ARRIVAL_TIMES;
  }, [operatingHours, schedules, regWeekday]);

  const effectiveRegStartTime = useMemo(() => {
    if (regularTimeOptions.includes(regStartTime)) return regStartTime;
    return regularTimeOptions[0] || '';
  }, [regularTimeOptions, regStartTime]);

  // 1) ⭐ 최초 고정 클리닉 등록 (📝 테스트 또는 📚 보충·질문 선택)
  const handleSetInitialRegular = async () => {
    if (!effectiveRegStartTime) return alert('도착 시간을 선택해 주세요.');
    const dayLabel = WEEKDAY_LABELS_KO[regWeekday];
    const pInfo = getClinicPurposeInfo(regPurpose);
    if (
      !confirm(
        `매주 ${dayLabel}요일 ${effectiveRegStartTime} (${pInfo.emoji} ${pInfo.label})으로\n고정 클리닉 시간을 등록하시겠습니까?\n\n※ 한번 등록하면 매주 이 시간으로 유지되며, 변경 시 담당 선생님 확인이 필요합니다.`
      )
    ) {
      return;
    }

    try {
      setSubmitting(true);
      const res = await fetch('/api/clinic/regular', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SET_INITIAL',
          weekday: regWeekday,
          startTime: effectiveRegStartTime,
          purpose: regPurpose,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '등록 실패');

      alert(`🎉 매주 ${dayLabel}요일 ${effectiveRegStartTime} (${pInfo.emoji} ${pInfo.label})으로 고정 등록되었습니다!`);
      await fetchSchedules(false);
      if (onBookingUpdated) onBookingUpdated();
    } catch (err) {
      alert(`등록 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // 2) 🔁 매주 고정 클리닉 영구 변경 요청 (담당 선생님 승인 필요)
  const handleRequestRegularChange = async () => {
    if (!effectiveRegStartTime) return alert('변경할 도착 시간을 선택해 주세요.');
    if (!changeReason.trim()) return alert('변경 사유를 입력해 주세요.');

    try {
      setSubmitting(true);
      const res = await fetch('/api/clinic/regular', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'REQUEST_CHANGE',
          weekday: regWeekday,
          startTime: effectiveRegStartTime,
          purpose: regPurpose,
          reason: changeReason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '요청 실패');

      alert('📩 담당 선생님께 매주 고정 시간 변경 요청을 보냈습니다. 확인 후 반영됩니다!');
      setShowChangeRequestForm(false);
      setChangeReason('');
      await fetchSchedules(false);
    } catch (err) {
      alert(`요청 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // 2-A) 📅 이번 주만 하루 이동 (1회 변경) 요청 — 담당 선생님 승인 후 이동
  const handleRequestOneTimeMove = async () => {
    if (!moveScheduleId || !moveStartTime) return alert('이동할 날짜와 도착 시간을 선택해 주세요.');
    if (!moveReason.trim()) return alert('이동 사유를 입력해 주세요.');

    try {
      setSubmitting(true);
      const res = await fetch('/api/clinic/regular', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'REQUEST_ONE_TIME_MOVE',
          toScheduleId: moveScheduleId,
          toStartTime: moveStartTime,
          reason: moveReason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '요청 실패');

      alert('📩 담당 선생님께 이번 주 1회 이동 요청을 보냈습니다. 승인되면 이번 주 예약만 자동 이동됩니다!');
      setShowOneTimeMoveForm(false);
      setMoveStartTime('');
      setMoveReason('');
      await fetchSchedules(false);
    } catch (err) {
      alert(`요청 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // 2-B) ❌ 추가 방문 예약 취소 (고정 방문은 불가)
  const handleCancelExtraVisit = async (booking) => {
    if (!booking || booking.is_main) return;
    if (!confirm(`${booking.start_time} 추가 방문 예약을 취소하시겠습니까?`)) return;
    try {
      setSubmitting(true);
      const res = await fetch(`/api/clinic/bookings/${booking.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '취소 실패');
      await fetchSchedules(false);
      if (onBookingUpdated) onBookingUpdated();
    } catch (err) {
      alert(`취소 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // 3) ➕ 추가 방문 신청 (요일 + 도착 시간 30분 단위 + 목적)
  const handleSubmitExtraVisit = async () => {
    if (!currentSchedule) return;
    if (!extraStartTime) return alert('도착 시간을 선택해 주세요.');

    const pInfo = getClinicPurposeInfo(extraPurpose);
    try {
      setSubmitting(true);
      const res = await fetch('/api/clinic/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'ARRIVAL',
          scheduleId: currentSchedule.id,
          startTime: extraStartTime,
          purpose: extraPurpose,
          isMain: false,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '신청 실패');

      alert(
        `🎉 ${formatDateWithDayKo(currentSchedule.date)} ${extraStartTime} 도착 (${pInfo.label}) 추가 방문이 신청되었습니다!`
      );
      setExtraStartTime('');
      await fetchSchedules(false);
      if (onBookingUpdated) onBookingUpdated();
    } catch (err) {
      alert(`신청 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const openChangeForm = () => {
    if (regularClinic) {
      setRegWeekday(Number(regularClinic.weekday) || 0);
      setRegStartTime(regularClinic.startTime || '16:00');
      setRegPurpose(regularClinic.purpose || 'TEST');
    }
    setShowOneTimeMoveForm(false);
    setShowChangeRequestForm(true);
  };

  const openOneTimeMoveForm = () => {
    setShowChangeRequestForm(false);
    setMoveScheduleId(schedules[0]?.id || '');
    setMoveStartTime('');
    setMoveReason('');
    setShowOneTimeMoveForm(true);
  };

  const moveTargetSchedule = useMemo(() => {
    if (!moveScheduleId) return schedules[0] || null;
    return schedules.find((s) => s.id === moveScheduleId) || schedules[0] || null;
  }, [schedules, moveScheduleId]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col">
        {/* 상단 헤더 */}
        <div className="bg-gradient-to-r from-indigo-700 via-purple-700 to-indigo-800 text-white px-5 py-4 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-lg font-black flex items-center gap-2">
              <span>⏰</span>
              <span>품수학 평일 클리닉 신청</span>
            </h2>
            <p className="text-xs text-indigo-100 font-semibold mt-0.5">
              매주 오는 고정 시간 1개를 정하고, 필요할 때마다 추가 방문을 자유롭게 신청하세요.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center font-black cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* 본문 */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-5 flex-1">
          {loading ? (
            <div className="py-16 text-center text-sm font-bold text-slate-400">
              클리닉 정보를 불러오는 중입니다...
            </div>
          ) : (
            <>
              {/* 👨‍🏫 자습실 질문가능 선생님 전체 시간표 (접기/펼치기) */}
              <ClinicDutyTimetableCard dutySchedule={dutySchedule} />

              {/* ===================================================================== */}
              {/* 1️⃣ 나의 매주 고정 클리닉 (주 1회 메인 — 1번 설정 후 고정 유지) */}
              {/* ===================================================================== */}
              <section className="rounded-3xl border-2 border-indigo-200 bg-indigo-50/40 p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h3 className="text-sm sm:text-base font-black text-indigo-950 flex items-center gap-1.5">
                    <span>⭐</span>
                    <span>나의 매주 고정 클리닉 (주 1회)</span>
                  </h3>
                  {regularClinic && !showChangeRequestForm && !showOneTimeMoveForm && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={openOneTimeMoveForm}
                        className="text-xs font-black px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs transition cursor-pointer"
                      >
                        📅 이번 주만 하루 이동
                      </button>
                      <button
                        type="button"
                        onClick={openChangeForm}
                        className="text-xs font-black px-3 py-1.5 rounded-xl bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition cursor-pointer"
                      >
                        🔁 매주 고정 변경 요청
                      </button>
                    </div>
                  )}
                </div>

                {regularClinic && !showChangeRequestForm && !showOneTimeMoveForm ? (
                  <div className="space-y-2.5">
                    <div className="bg-white rounded-2xl border border-indigo-200 p-4 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="text-lg font-black text-indigo-900">
                          매주 {WEEKDAY_LABELS_KO[Number(regularClinic.weekday)]}요일 · {regularClinic.startTime} 도착
                        </span>
                        {(() => {
                          const pInfo = getClinicPurposeInfo(regularClinic.purpose);
                          return (
                            <span
                              className={`text-xs font-black px-2.5 py-1 rounded-xl border ${pInfo.badgeClass}`}
                            >
                              {pInfo.emoji} {pInfo.label}
                            </span>
                          );
                        })()}
                      </div>
                      <span className="text-[11px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                        🔒 매주 자동 유지
                      </span>
                    </div>

                    {pendingRegularRequest && (
                      <div className="bg-amber-50 border border-amber-300 rounded-2xl px-4 py-3 text-xs font-bold text-amber-900 space-y-1">
                        {pendingRegularRequest.requestType === 'ONE_TIME' ? (
                          <>
                            <div className="font-black">
                              📅 이번 주 1회 이동 요청 확인 중 (담당 선생님 승인 대기)
                            </div>
                            <div>
                              희망 이동: {formatDateWithDayKo(pendingRegularRequest.toDate)}{' '}
                              {pendingRegularRequest.toStartTime} 도착 (다음 주는 원래 고정 요일 유지) · 사유:{' '}
                              {pendingRegularRequest.reason}
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="font-black">
                              ⏳ 매주 고정 시간 변경 요청 확인 중 (담당 선생님 승인 대기)
                            </div>
                            <div>
                              요청 시간: 매주 {WEEKDAY_LABELS_KO[Number(pendingRegularRequest.requested?.weekday)]}요일{' '}
                              {pendingRegularRequest.requested?.startTime} (
                              {getClinicPurposeInfo(pendingRegularRequest.requested?.purpose).label}) · 사유:{' '}
                              {pendingRegularRequest.reason}
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ) : regularClinic && showOneTimeMoveForm ? (
                  /* 📅 이번 주만 하루 이동 (1회 변경) 요청 폼 */
                  <div className="bg-white rounded-2xl border-2 border-emerald-200 p-4 space-y-4">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <p className="text-xs font-bold text-slate-700">
                        피치 못할 사정으로 이번 주 고정 날에 못 올 때, <strong className="text-emerald-700">이번 주 1회만</strong> 다른 날로 이동 요청합니다. (다음 주는 원래 고정 요일 유지)
                      </p>
                      <span className="text-[11px] font-black px-2.5 py-1 rounded-xl bg-emerald-100 text-emerald-800 border border-emerald-200">
                        담당 선생님 승인 후 이동
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-black text-slate-700">1. 이동할 날짜 선택</label>
                      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                        {schedules.slice(0, 7).map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              setMoveScheduleId(s.id);
                              setMoveStartTime('');
                            }}
                            className={`px-3 py-2 rounded-xl text-xs font-black whitespace-nowrap cursor-pointer ${
                              moveTargetSchedule?.id === s.id
                                ? 'bg-emerald-600 text-white shadow-xs'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                            }`}
                          >
                            📅 {formatDateWithDayKo(s.date)}
                          </button>
                        ))}
                      </div>
                    </div>

                    {moveTargetSchedule && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-black text-slate-700">
                          2. 도착 시간 선택 ({moveTargetSchedule.start_time} ~ {moveTargetSchedule.end_time})
                        </label>
                        <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5 max-h-40 overflow-y-auto p-0.5">
                          {(() => {
                            const { todayStr, currentTimeStr } = getNowKSTDateAndTime();
                            const nowMins = timeToMinutes(currentTimeStr);
                            const isToday = moveTargetSchedule.date === todayStr;
                            return (moveTargetSchedule.intervals || []).map((item) => {
                              const isPast = isToday && timeToMinutes(item.startTime) < nowMins;
                              const disabled = item.isFull || isPast;
                              return (
                                <button
                                  key={item.startTime}
                                  type="button"
                                  disabled={disabled}
                                  onClick={() => !disabled && setMoveStartTime(item.startTime)}
                                  className={`py-2 rounded-xl font-mono text-xs font-black border transition ${
                                    disabled
                                      ? 'bg-slate-100 border-slate-200 text-slate-300 cursor-not-allowed'
                                      : moveStartTime === item.startTime
                                      ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm cursor-pointer'
                                      : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-emerald-50 cursor-pointer'
                                  }`}
                                >
                                  {item.startTime}
                                </button>
                              );
                            });
                          })()}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label className="text-xs font-black text-slate-700">3. 이동 사유 (필수)</label>
                      <input
                        type="text"
                        value={moveReason}
                        onChange={(e) => setMoveReason(e.target.value)}
                        placeholder="예: 이번 주 수요일 학교 행사로 목요일 17:00에 가겠습니다."
                        className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-emerald-500"
                      />
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setShowOneTimeMoveForm(false)}
                        className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-black cursor-pointer"
                      >
                        취소
                      </button>
                      <button
                        type="button"
                        disabled={submitting || !moveTargetSchedule || !moveStartTime}
                        onClick={handleRequestOneTimeMove}
                        className="flex-1 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs sm:text-sm font-black shadow-md transition cursor-pointer"
                      >
                        {submitting
                          ? '요청 중...'
                          : moveTargetSchedule && moveStartTime
                          ? `📩 ${formatDateWithDayKo(moveTargetSchedule.date)} ${moveStartTime}으로 1회 이동 요청 보내기`
                          : '이동할 날짜와 시간을 선택해 주세요'}
                      </button>
                    </div>
                  </div>
                ) : (
                  /* 최초 고정 등록 또는 매주 영구 변경 요청 폼 (목적 선택 가능: 테스트 / 보충·질문) */
                  <div className="bg-white rounded-2xl border border-indigo-200 p-4 space-y-4">
                    <p className="text-xs font-bold text-slate-600">
                      {regularClinic
                        ? '매주 고정 요일·시간(또는 목적)을 영구적으로 바꾸려면 아래 내용을 입력해 주세요. 담당 선생님 확인 후 반영됩니다.'
                        : '매주 올 목적(테스트 또는 보충·질문), 요일, 도착 시간(30분 단위)을 한 번만 정해 주세요.'}
                    </p>

                    {/* 목적 선택 (테스트 / 보충·질문) */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-black text-slate-700">1. 고정 방문 목적 선택</label>
                      <div className="grid grid-cols-2 gap-2">
                        {CLINIC_PURPOSE_LIST.filter((p) => p.code !== 'SELF_STUDY').map((p) => (
                          <button
                            key={p.code}
                            type="button"
                            onClick={() => setRegPurpose(p.code)}
                            className={`p-2.5 rounded-xl border-2 text-left transition cursor-pointer ${
                              regPurpose === p.code
                                ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm'
                                : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-indigo-50'
                            }`}
                          >
                            <div className="text-xs sm:text-sm font-black flex items-center gap-1">
                              <span>{p.emoji}</span>
                              <span>{p.label}</span>
                            </div>
                            <div
                              className={`text-[10.5px] font-semibold mt-0.5 ${
                                regPurpose === p.code ? 'text-indigo-100' : 'text-slate-500'
                              }`}
                            >
                              {p.desc}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* 요일 선택 (운영 중인 요일만 선택 가능) */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-black text-slate-700">2. 매주 올 요일 선택</label>
                      <div className="grid grid-cols-7 gap-1.5">
                        {WEEKDAY_LABELS_KO.map((label, idx) => {
                          const isEnabled = Boolean(operatingHours[idx]?.enabled);
                          return (
                            <button
                              key={label}
                              type="button"
                              disabled={!isEnabled}
                              onClick={() => isEnabled && setRegWeekday(idx)}
                              title={isEnabled ? `${label}요일 클리닉 운영` : `${label}요일은 클리닉 미운영`}
                              className={`py-2.5 rounded-xl text-xs font-black border-2 transition ${
                                !isEnabled
                                  ? 'bg-slate-100 border-slate-200 text-slate-300 cursor-not-allowed'
                                  : regWeekday === idx
                                  ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm cursor-pointer'
                                  : 'bg-white border-slate-200 text-slate-800 hover:bg-indigo-50 cursor-pointer'
                              }`}
                            >
                              <div>{label}</div>
                              {!isEnabled && <div className="text-[9px] font-bold">휴무</div>}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 도착 시간 선택 (30분 단위 + 담당 선생님 표시) */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-black text-slate-700">
                        3. 도착 시간 선택 (30분 단위)
                      </label>
                      <DayDutySummaryBar dutySchedule={dutySchedule} dayIdx={regWeekday} />
                      <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 max-h-48 overflow-y-auto p-0.5">
                        {regularTimeOptions.map((t) => {
                          const staff = getDutyStaffAtTime(dutySchedule, regWeekday, t);
                          const staffStyle = staff ? getDutyStaffBadgeStyle(staff) : null;
                          const isSelected = effectiveRegStartTime === t;
                          return (
                            <button
                              key={t}
                              type="button"
                              onClick={() => setRegStartTime(t)}
                              className={`py-2 px-1 rounded-xl border transition cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                                isSelected
                                  ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm'
                                  : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-indigo-50'
                              }`}
                            >
                              <span className="font-mono text-xs font-black">{t}</span>
                              {staff ? (
                                <span
                                  className={`text-[10px] font-black px-1.5 py-0.2 rounded-md border leading-tight ${
                                    isSelected
                                      ? 'bg-white/20 text-white border-white/30'
                                      : staffStyle.pill
                                  }`}
                                >
                                  {staff}
                                </span>
                              ) : (
                                <span
                                  className={`text-[10px] font-semibold ${
                                    isSelected ? 'text-indigo-200' : 'text-slate-400'
                                  }`}
                                >
                                  자습
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {regularClinic && showChangeRequestForm && (
                      <div className="space-y-1.5">
                        <label className="text-xs font-black text-slate-700">4. 변경 사유</label>
                        <input
                          type="text"
                          value={changeReason}
                          onChange={(e) => setChangeReason(e.target.value)}
                          placeholder="예: 학교 방과후 일정 변경으로 목요일 17:00로 바꾸고 싶습니다."
                          className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:outline-indigo-500"
                        />
                      </div>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      {regularClinic && showChangeRequestForm && (
                        <button
                          type="button"
                          onClick={() => setShowChangeRequestForm(false)}
                          className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-black cursor-pointer"
                        >
                          취소
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={regularClinic ? handleRequestRegularChange : handleSetInitialRegular}
                        className="flex-1 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-black shadow-md transition cursor-pointer disabled:opacity-50"
                      >
                        {submitting
                          ? '처리 중...'
                          : regularClinic
                          ? `📩 매주 ${WEEKDAY_LABELS_KO[regWeekday]}요일 ${effectiveRegStartTime}으로 변경 요청 보내기`
                          : `⭐ 매주 ${WEEKDAY_LABELS_KO[regWeekday]}요일 ${effectiveRegStartTime} 고정 등록하기`}
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* ===================================================================== */}
              {/* 2️⃣ 추가 방문 신청 (이번 주 열려있는 요일 중 얼마든지 추가 신청 가능) */}
              {/* ===================================================================== */}
              <section className="rounded-3xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
                <div>
                  <h3 className="text-sm sm:text-base font-black text-slate-900 flex items-center gap-1.5">
                    <span>➕</span>
                    <span>추가 방문 신청 (보충 · 자습 · 추가 테스트)</span>
                  </h3>
                  <p className="text-xs font-semibold text-slate-500 mt-0.5">
                    고정 시간 외에도 공부·보충하러 더 오고 싶은 날이 있으면 요일과 도착 시간만 골라 신청하세요!
                  </p>
                </div>

                {schedules.length === 0 ? (
                  <div className="py-8 text-center text-xs font-bold text-slate-400 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                    현재 열려있는 클리닉 일정이 없습니다.
                  </div>
                ) : (
                  <>
                    {/* 열려있는 날짜 탭 */}
                    <div className="flex items-center gap-2 overflow-x-auto pb-1">
                      {schedules.map((s) => {
                        const myList = s.myBookings || [];
                        const isActive = currentSchedule?.id === s.id;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              setSelectedScheduleId(s.id);
                              setExtraStartTime('');
                            }}
                            className={`px-3.5 py-2 rounded-xl text-xs font-black whitespace-nowrap transition flex items-center gap-1.5 cursor-pointer ${
                              isActive
                                ? 'bg-slate-900 text-white shadow-sm'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                            }`}
                          >
                            <span>📅 {formatDateWithDayKo(s.date)}</span>
                            {myList.length > 0 && (
                              <span className="text-[10px] bg-emerald-400 text-slate-950 px-1.5 py-0.5 rounded font-black">
                                {myList.length}건
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {currentSchedule && (
                      <div className="space-y-4">
                        {/* 해당 날짜에 이미 잡혀있는 내 예약 목록 */}
                        {(currentSchedule.myBookings || []).length > 0 && (
                          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 space-y-1.5">
                            <div className="text-[11px] font-black text-emerald-800">
                              ✅ {formatDateWithDayKo(currentSchedule.date)} 예약된 방문
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {currentSchedule.myBookings.map((b) => {
                                const pInfo = getClinicPurposeInfo(b.purpose || b.subject);
                                return (
                                  <span
                                    key={b.id}
                                    className="inline-flex items-center gap-1.5 bg-white border border-emerald-300 text-emerald-950 px-2.5 py-1 rounded-xl text-xs font-black"
                                  >
                                    <span>{b.is_main ? '⭐고정' : '+추가'}</span>
                                    <span className="font-mono">{b.start_time} 도착</span>
                                    <span className={`text-[10px] px-1.5 py-0.5 rounded border ${pInfo.badgeClass}`}>
                                      {pInfo.emoji} {pInfo.label}
                                    </span>
                                    {!b.is_main && b.status === 'BOOKED' && (
                                      <button
                                        type="button"
                                        disabled={submitting}
                                        onClick={() => handleCancelExtraVisit(b)}
                                        title="추가 방문 취소"
                                        className="ml-0.5 text-rose-500 hover:text-rose-700 font-black cursor-pointer"
                                      >
                                        ✕
                                      </button>
                                    )}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {/* 추가 방문 목적 선택 */}
                        <div className="space-y-1.5">
                          <label className="text-xs font-black text-slate-700">방문 목적</label>
                          <div className="grid grid-cols-3 gap-2">
                            {CLINIC_PURPOSE_LIST.map((p) => (
                              <button
                                key={p.code}
                                type="button"
                                onClick={() => setExtraPurpose(p.code)}
                                className={`py-2 px-2 rounded-xl border-2 text-xs font-black transition cursor-pointer flex items-center justify-center gap-1 ${
                                  extraPurpose === p.code
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                <span>{p.emoji}</span>
                                <span>{p.label}</span>
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* 도착 시간 1개 선택 (30분 단위 + 담당 선생님 표시) */}
                        <div className="space-y-1.5">
                          <label className="text-xs font-black text-slate-700">
                            도착 시간 선택 ({currentSchedule.start_time} ~ {currentSchedule.end_time}, 30분 단위)
                          </label>
                          <DayDutySummaryBar
                            dutySchedule={dutySchedule}
                            dayIdx={getWeekdayIndexFromDate(currentSchedule.date)}
                          />
                          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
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
                                    className={`p-2 rounded-xl border-2 text-center transition flex flex-col items-center gap-0.5 ${
                                      disabled
                                        ? 'bg-slate-100 border-slate-200 opacity-45 cursor-not-allowed'
                                        : isSelected
                                        ? 'bg-indigo-600 text-white border-indigo-700 shadow-sm cursor-pointer'
                                        : 'bg-white hover:bg-indigo-50 border-slate-200 text-slate-900 cursor-pointer'
                                    }`}
                                  >
                                    <div className="font-mono text-sm font-black">{item.startTime}</div>
                                    {staff && !isPast && (
                                      <span
                                        className={`text-[10px] font-black px-1.5 py-0.2 rounded border leading-tight ${
                                          isSelected
                                            ? 'bg-white/20 text-white border-white/30'
                                            : staffStyle.pill
                                        }`}
                                      >
                                        {staff}
                                      </span>
                                    )}
                                    <div className="text-[10px] font-bold">
                                      {isPast ? (
                                        <span className="text-slate-400">지난 시간</span>
                                      ) : isFull ? (
                                        <span className="text-rose-600">마감</span>
                                      ) : isSelected ? (
                                        <span className="text-indigo-100">선택됨</span>
                                      ) : (
                                        <span className="text-slate-400">재실 {item.peakCount || 0}명</span>
                                      )}
                                    </div>
                                  </button>
                                );
                              });
                            })()}
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={submitting || !extraStartTime}
                          onClick={handleSubmitExtraVisit}
                          className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 disabled:from-slate-300 disabled:to-slate-300 text-white font-black text-sm shadow-md transition cursor-pointer"
                        >
                          {submitting
                            ? '신청 중...'
                            : extraStartTime
                            ? `➕ ${formatDateWithDayKo(currentSchedule.date)} ${extraStartTime} 도착 (${getClinicPurposeInfo(extraPurpose).label}) 추가 신청`
                            : '원하는 도착 시간을 터치해 주세요'}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
