'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { logout } from '@/lib/useSession';
import {
  timeToMinutes,
  minutesToTime,
  formatDurationLabel,
  formatPhoneDisplay,
  generateTimePoints,
  generateTimeIntervals,
  getClinicPurposeInfo,
  CLINIC_PURPOSE_LIST,
} from '@/lib/clinicUtils';

function formatHHMMFromIso(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function AssistantClinicPage() {
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [today, setToday] = useState('');
  const [todayLabel, setTodayLabel] = useState('');
  const [schedules, setSchedules] = useState([]);
  const [hourlyOccupancy, setHourlyOccupancy] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [activeStudents, setActiveStudents] = useState([]);

  // 실시간 시계 (10초마다 갱신)
  const [liveNow, setLiveNow] = useState(() => new Date());

  // 뷰 모드: 'TIMELINE' (30분 시간표 기본) | 'LIST' (명단 표)
  const [viewMode, setViewMode] = useState('TIMELINE');
  const [searchQuery, setSearchQuery] = useState('');

  // 학생 상세 팝업 모달 (선택된 booking id)
  const [detailBookingId, setDetailBookingId] = useState(null);
  const [detailMemoDraft, setDetailMemoDraft] = useState('');
  const [savingMemo, setSavingMemo] = useState(false);
  const [detailStartTime, setDetailStartTime] = useState('');
  const [savingTime, setSavingTime] = useState(false);
  const [detailTestScore, setDetailTestScore] = useState('');
  const [detailTestNote, setDetailTestNote] = useState('');
  const [detailWrongVariantDone, setDetailWrongVariantDone] = useState(false);
  const [savingScore, setSavingScore] = useState(false);

  // 오늘 현장 대리 등록 모달 상태 (도착 시간 + 목적)
  const [showAddModal, setShowAddModal] = useState(false);
  const [addScheduleId, setAddScheduleId] = useState('');
  const [addStudentId, setAddStudentId] = useState('');
  const [addStudentSearch, setAddStudentSearch] = useState('');
  const [addStartTime, setAddStartTime] = useState('16:00');
  const [addPurpose, setAddPurpose] = useState('TEST');
  const [addingBooking, setAddingBooking] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setLiveNow(new Date()), 10000);
    return () => clearInterval(timer);
  }, []);

  const fetchTodayClinic = useCallback(async (isInitial = false) => {
    try {
      if (isInitial) setLoading(true);
      else setRefreshing(true);

      const res = await fetch('/api/clinic/assistant/today', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '조회 실패');

      setToday(data.today || '');
      setTodayLabel(data.todayLabel || '');
      setSchedules(data.schedules || []);
      setHourlyOccupancy(data.hourlyOccupancy || []);
      setBookings(data.bookings || []);
      setActiveStudents(data.activeStudents || []);

      if ((data.schedules || []).length > 0) {
        setAddScheduleId((prev) => prev || data.schedules[0].id);
        setAddStartTime((prev) => prev || data.schedules[0].start_time || '16:00');
      }
    } catch (err) {
      console.error('Assistant clinic fetch error:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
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
        if (!role || !['ASSISTANT', 'TEACHER', 'HEAD_TEACHER', 'ADMIN'].includes(role)) {
          router.push('/login');
          return;
        }
        setUser(meData.user);
        await fetchTodayClinic(true);
      } catch {
        router.push('/login');
      }
    }
    init();
  }, [router, fetchTodayClinic]);

  // 🔄 20초 주기 백그라운드 자동 동기화 (조교 여러 명·로비 키오스크·선생님 화면 실시간 일치)
  // 단, 상세 팝업이나 현장 등록 모달이 열려 있거나 탭이 비활성 상태일 때는 입력 방해를 막기 위해 건너뜀
  useEffect(() => {
    if (!user) return;
    const syncTimer = setInterval(() => {
      if (detailBookingId || showAddModal) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchTodayClinic(false);
    }, 20000);
    return () => clearInterval(syncTimer);
  }, [user, detailBookingId, showAddModal, fetchTodayClinic]);

  // 현재 KST 분 & 시각 라벨
  const currentKstMins = useMemo(() => {
    const kst = new Date(liveNow.getTime() + 9 * 60 * 60 * 1000);
    return kst.getUTCHours() * 60 + kst.getUTCMinutes();
  }, [liveNow]);

  const currentClockLabel = useMemo(() => {
    const kst = new Date(liveNow.getTime() + 9 * 60 * 60 * 1000);
    return `${String(kst.getUTCHours()).padStart(2, '0')}:${String(kst.getUTCMinutes()).padStart(2, '0')}`;
  }, [liveNow]);

  // 각 예약 실시간 상태 계산
  const classifiedBookings = useMemo(() => {
    return bookings.map((b) => {
      const startM = timeToMinutes(b.start_time);
      const endM = timeToMinutes(b.end_time);
      const durationMins = Math.max(0, endM - startM);

      let liveCategory = 'UPCOMING'; // 'LATE' | 'PRESENT' | 'UPCOMING' | 'DONE'
      let elapsedMins = 0;
      let lateMins = 0;

      if (b.status === 'ABSENT' || b.departed_at) {
        liveCategory = 'DONE';
      } else if (b.status === 'ATTENDED') {
        liveCategory = 'PRESENT';
        if (b.attended_at) {
          const attendedMs = new Date(b.attended_at).getTime();
          elapsedMins = Math.max(
            0,
            Math.floor((liveNow.getTime() - attendedMs) / 60000) - (b.total_pause_minutes || 0)
          );
        } else {
          elapsedMins = Math.max(0, currentKstMins - startM);
        }
      } else {
        if (currentKstMins >= startM + 5) {
          liveCategory = 'LATE';
          lateMins = currentKstMins - startM;
        } else {
          liveCategory = 'UPCOMING';
        }
      }

      return {
        ...b,
        startM,
        endM,
        durationMins,
        liveCategory,
        elapsedMins,
        lateMins,
      };
    });
  }, [bookings, liveNow, currentKstMins]);

  // 검색 필터링 적용된 예약 목록
  const searchedBookings = useMemo(() => {
    if (!searchQuery.trim()) return classifiedBookings;
    const kw = searchQuery.trim().toLowerCase();
    return classifiedBookings.filter((b) => {
      const nameMatch = (b.student?.name || '').toLowerCase().includes(kw);
      const classMatch = (b.student?.class_names || []).some((c) => c.toLowerCase().includes(kw));
      const teacherMatch = (b.student?.teacher_name || '').toLowerCase().includes(kw);
      return nameMatch || classMatch || teacherMatch;
    });
  }, [classifiedBookings, searchQuery]);

  const lateBookings = useMemo(
    () => classifiedBookings.filter((b) => b.liveCategory === 'LATE'),
    [classifiedBookings]
  );

  const presentBookings = useMemo(
    () =>
      classifiedBookings
        .filter((b) => b.liveCategory === 'PRESENT')
        .sort((a, b) => (b.elapsedMins || 0) - (a.elapsedMins || 0)),
    [classifiedBookings]
  );

  const doneCount = useMemo(
    () => classifiedBookings.filter((b) => b.liveCategory === 'DONE').length,
    [classifiedBookings]
  );

  // 오늘 운영 시간 전체를 30분 구간으로 통합 생성
  const timelineSlots = useMemo(() => {
    if (schedules.length === 0) return [];
    let minStart = 24 * 60;
    let maxEnd = 0;

    schedules.forEach((s) => {
      const sm = timeToMinutes(s.start_time || '14:00');
      const em = timeToMinutes(s.end_time || '22:00');
      if (sm < minStart) minStart = sm;
      if (em > maxEnd) maxEnd = em;
    });

    searchedBookings.forEach((b) => {
      if (b.startM < minStart) minStart = b.startM;
      if (b.endM > maxEnd) maxEnd = b.endM;
    });

    if (minStart >= maxEnd) return [];

    const intervals = generateTimeIntervals(minutesToTime(minStart), minutesToTime(maxEnd), 30);

    return intervals.map((slot) => {
      // 도착 시간 기준 해당 30분 구간에 오는 학생만 1번씩 표시 (귀가 시간은 분량 완료 시 하원 처리)
      const slotBookings = searchedBookings.filter(
        (b) => b.startM >= slot.startMins && b.startM < slot.endMins
      );

      const sorted = [...slotBookings].sort((a, b) =>
        (a.student?.name || '').localeCompare(b.student?.name || '', 'ko')
      );

      const isCurrentSlot = currentKstMins >= slot.startMins && currentKstMins < slot.endMins;

      return {
        ...slot,
        bookings: sorted,
        startingCount: sorted.length,
        endingCount: 0,
        isCurrentSlot,
      };
    });
  }, [schedules, searchedBookings, currentKstMins]);

  // 현재 상세 팝업으로 열린 예약 객체
  const detailBooking = useMemo(
    () => classifiedBookings.find((b) => b.id === detailBookingId) || null,
    [classifiedBookings, detailBookingId]
  );

  const openDetailModal = (booking) => {
    setDetailBookingId(booking.id);
    setDetailMemoDraft(booking.assistant_memo || '');
    setDetailStartTime(booking.start_time || '');
    setDetailTestScore(booking.test_score || '');
    setDetailTestNote(booking.test_note || '');
    setDetailWrongVariantDone(Boolean(booking.wrong_variant_done));
  };

  // 예약 PATCH 공용 헬퍼 (⚡ 0초 낙관적 업데이트: 누르자마자 화면 즉시 반영 + 실패 시 원복)
  const handlePatchBooking = async (bookingId, patchPayload) => {
    let prevSnapshot = null;
    setBookings((prev) => {
      prevSnapshot = prev;
      return prev.map((b) => {
        if (b.id !== bookingId) return b;
        const next = { ...b };
        if (patchPayload.status !== undefined) {
          next.status = patchPayload.status;
          if (patchPayload.status === 'BOOKED') {
            next.attended_at = null;
            next.departed_at = null;
          } else if (patchPayload.status === 'ABSENT') {
            next.attended_at = null;
            next.departed_at = null;
          }
        }
        if (patchPayload.attended_at !== undefined) next.attended_at = patchPayload.attended_at;
        if (patchPayload.departed_at !== undefined) next.departed_at = patchPayload.departed_at;
        if (patchPayload.start_time !== undefined) next.start_time = patchPayload.start_time;
        if (patchPayload.end_time !== undefined) next.end_time = patchPayload.end_time;
        if (patchPayload.assistant_memo !== undefined) next.assistant_memo = patchPayload.assistant_memo;
        if (patchPayload.purpose !== undefined) next.purpose = patchPayload.purpose;
        if (patchPayload.test_score !== undefined) next.test_score = patchPayload.test_score;
        if (patchPayload.test_note !== undefined) next.test_note = patchPayload.test_note;
        if (patchPayload.wrong_variant_done !== undefined) {
          next.wrong_variant_done = Boolean(patchPayload.wrong_variant_done);
        }
        return next;
      });
    });

    try {
      const res = await fetch(`/api/clinic/bookings/${bookingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patchPayload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '처리 실패');

      setBookings((prev) =>
        prev.map((b) =>
          b.id === bookingId
            ? {
                ...b,
                status: data.booking?.status ?? b.status,
                attended_at: data.booking?.attended_at ?? null,
                departed_at: data.booking?.departed_at ?? null,
                start_time: data.booking?.start_time ?? b.start_time,
                end_time: data.booking?.end_time ?? b.end_time,
                assistant_memo: data.booking?.assistant_memo ?? b.assistant_memo,
                assistant_memo_by: data.booking?.assistant_memo_by ?? b.assistant_memo_by,
                assistant_memo_at: data.booking?.assistant_memo_at ?? b.assistant_memo_at,
                purpose: data.booking?.purpose ?? b.purpose,
                test_score: data.booking?.test_score ?? b.test_score,
                test_note: data.booking?.test_note ?? b.test_note,
                wrong_variant_done:
                  data.booking?.wrong_variant_done !== undefined
                    ? data.booking.wrong_variant_done
                    : b.wrong_variant_done,
              }
            : b
        )
      );
      return true;
    } catch (err) {
      if (prevSnapshot) setBookings(prevSnapshot);
      alert(`처리 실패: ${err.message}`);
      return false;
    }
  };

  // 알약 카드 클릭 시 1초 출석 토글 (미출석 -> 등원 출석 / 출석 중 -> 예약 상태로 되돌리기)
  const handleQuickToggleAttendance = async (b) => {
    if (b.status === 'ATTENDED' && !b.departed_at) {
      await handlePatchBooking(b.id, { status: 'BOOKED' });
    } else {
      await handlePatchBooking(b.id, {
        status: 'ATTENDED',
        attended_at: b.attended_at || new Date().toISOString(),
        departed_at: null,
      });
    }
  };

  // 상세 모달: 테스트 점수 & 오답+변형문제 완료 저장 (선생님 과제표 내부 자동 연동)
  const handleSaveDetailScore = async (overrideWrongDone = null) => {
    if (!detailBooking) return;
    const nextWrongDone =
      overrideWrongDone !== null ? Boolean(overrideWrongDone) : Boolean(detailWrongVariantDone);
    try {
      setSavingScore(true);
      const ok = await handlePatchBooking(detailBooking.id, {
        test_score: detailTestScore,
        test_note: detailTestNote,
        wrong_variant_done: nextWrongDone,
      });
      if (ok && overrideWrongDone === null) {
        alert('✅ 클리닉 테스트 점수가 저장되어 담당 선생님 과제표(내부)에 기록되었습니다.');
      }
    } finally {
      setSavingScore(false);
    }
  };

  // 상세 모달: 인계 메모 저장
  const handleSaveDetailMemo = async () => {
    if (!detailBooking) return;
    try {
      setSavingMemo(true);
      const ok = await handlePatchBooking(detailBooking.id, {
        assistant_memo: detailMemoDraft,
      });
      if (ok) alert('담당 선생님께 전달할 조교 메모가 저장되었습니다.');
    } finally {
      setSavingMemo(false);
    }
  };

  // 상세 모달: 당일 도착 시간 수정 저장
  const handleSaveDetailTime = async () => {
    if (!detailBooking || !detailStartTime) return;
    try {
      setSavingTime(true);
      const nextEnd = minutesToTime(timeToMinutes(detailStartTime) + 30);
      const ok = await handlePatchBooking(detailBooking.id, {
        startTime: detailStartTime,
        endTime: nextEnd,
      });
      if (ok) alert('클리닉 도착 시간이 변경되었습니다.');
    } finally {
      setSavingTime(false);
    }
  };

  // 오늘 현장 대리 등록 (도착 시간 + 방문 목적)
  const handleAddOnSiteBooking = async (e) => {
    e.preventDefault();
    if (!addScheduleId || !addStudentId || !addStartTime) {
      return alert('일정, 학생, 도착 시간을 선택해 주세요.');
    }
    try {
      setAddingBooking(true);
      const res = await fetch('/api/clinic/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'ARRIVAL',
          scheduleId: addScheduleId,
          studentId: addStudentId,
          startTime: addStartTime,
          purpose: addPurpose,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '현장 등록 실패');

      setShowAddModal(false);
      setAddStudentId('');
      setAddStudentSearch('');
      await fetchTodayClinic(false);
    } catch (err) {
      alert(`현장 등록 실패: ${err.message}`);
    } finally {
      setAddingBooking(false);
    }
  };

  const filteredActiveStudents = useMemo(() => {
    if (!addStudentSearch.trim()) return activeStudents.slice(0, 60);
    const kw = addStudentSearch.trim().toLowerCase();
    return activeStudents.filter(
      (s) =>
        (s.name || '').toLowerCase().includes(kw) ||
        (s.class_names || []).some((c) => c.toLowerCase().includes(kw))
    );
  }, [activeStudents, addStudentSearch]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm font-bold text-slate-500">
        오늘의 클리닉 시간표를 불러오는 중입니다...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-16">
      {/* 상단 고정 헤더 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 sm:px-6 py-3">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-emerald-600 text-white flex items-center justify-center text-lg shadow-xs">
              🧑‍💻
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-black text-slate-900">오늘의 클리닉 관제판</h1>
                <span className="text-xs font-black px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                  {todayLabel || today}
                </span>
                <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span>20초 자동동기화</span>
                </span>
              </div>
              <p className="text-[11px] font-bold text-slate-500">
                {user?.name || '조교'} · 현재 <span className="font-mono text-slate-800">{currentClockLabel}</span>
                <span className="ml-2 text-slate-400">
                  전체 {classifiedBookings.length}명 · 재실 {presentBookings.length}명 · 미등원 {lateBookings.length}명 · 하원 {doneCount}명
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {schedules.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const first = schedules[0];
                  setAddScheduleId(first.id);
                  setAddStartTime(first.start_time || '16:00');
                  setAddPurpose('TEST');
                  setShowAddModal(true);
                }}
                className="px-3 py-1.5 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white shadow-2xs transition cursor-pointer"
              >
                + 현장 등록
              </button>
            )}
            <button
              type="button"
              onClick={() => fetchTodayClinic(false)}
              disabled={refreshing}
              className="px-2.5 py-1.5 rounded-xl text-xs font-extrabold bg-slate-100 hover:bg-slate-200 text-slate-700 transition cursor-pointer"
            >
              {refreshing ? '갱신...' : '🔄'}
            </button>
            {user?.role !== 'ASSISTANT' && (
              <button
                type="button"
                onClick={() => router.push('/teacher/dashboard')}
                className="px-2.5 py-1.5 rounded-xl text-xs font-extrabold bg-slate-800 text-white hover:bg-slate-900 transition cursor-pointer"
              >
                교무실
              </button>
            )}
            <button
              type="button"
              onClick={() => logout(router)}
              className="px-2.5 py-1.5 rounded-xl text-xs font-bold text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
            >
              로그아웃
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-4 space-y-3.5">
        {schedules.length === 0 ? (
          <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-12 text-center space-y-2">
            <div className="text-4xl">📅</div>
            <p className="text-base font-black text-slate-800">
              오늘({todayLabel || today}) 예정된 클리닉 일정이 없습니다.
            </p>
            <p className="text-xs font-semibold text-slate-500">
              조교 계정은 당일 요일 클리닉 일정만 조회할 수 있습니다.
            </p>
          </div>
        ) : (
          <>
            {/* 0️⃣ 시간대별 등원 예정 인원 + 현재 실제 재실 인원 요약 바 */}
            {hourlyOccupancy.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center gap-2 shadow-2xs">
                <span className="text-xs font-black px-2.5 py-1 rounded-xl bg-emerald-600 text-white shrink-0">
                  🟢 현재 실제 재실: {presentBookings.length}명
                </span>
                <span className="text-xs font-black text-indigo-900 shrink-0">
                  🕒 시간대별 등원 예정:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {hourlyOccupancy.map((h) => (
                    <span
                      key={h.hour}
                      className={`text-xs font-black px-2.5 py-1 rounded-xl border tabular-nums ${
                        h.arrivals >= 6
                          ? 'bg-rose-50 text-rose-800 border-rose-200'
                          : h.arrivals > 0
                          ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                          : 'bg-slate-50 text-slate-400 border-slate-200'
                      }`}
                    >
                      {h.hourLabel} <span className="ml-0.5">{h.arrivals}명</span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* 1️⃣ 상단 1줄 알림 바: 미등원(지각) 학생 (클릭 시 전화/상세 팝업 즉시 오픈) */}
            {lateBookings.length > 0 && (
              <div className="bg-rose-50/90 border border-rose-200 rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center gap-2">
                <span className="text-xs font-black text-rose-800 shrink-0">
                  🔴 미등원 확인 ({lateBookings.length}명):
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {lateBookings.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => openDetailModal(b)}
                      className="px-2.5 py-1 rounded-xl bg-white hover:bg-rose-100 border border-rose-300 text-xs font-black text-rose-900 flex items-center gap-1.5 shadow-2xs transition cursor-pointer"
                    >
                      <span>{b.student?.name}</span>
                      <span className="text-[10.5px] font-bold text-rose-600">
                        ({b.start_time} · {b.lateMins}분 경과)
                      </span>
                      <span>📞</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 2️⃣ 상단 1줄 슬림 바: 현재 재실 중 (등원 경과 시간) */}
            {presentBookings.length > 0 && (
              <div className="bg-emerald-50/80 border border-emerald-200 rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center gap-2">
                <span className="text-xs font-black text-emerald-900 shrink-0">
                  🟢 현재 재실 중 ({presentBookings.length}명):
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {presentBookings.map((b) => (
                    <div
                      key={b.id}
                      className="px-2.5 py-1 rounded-xl border text-xs font-black flex items-center gap-1.5 shadow-2xs bg-white border-emerald-300 text-emerald-950"
                    >
                      <button
                        type="button"
                        onClick={() => openDetailModal(b)}
                        className="hover:underline cursor-pointer"
                      >
                        {b.student?.name}
                      </button>
                      <span className="text-[10.5px] font-extrabold tabular-nums text-emerald-700">
                        ⏱️ {formatDurationLabel(b.elapsedMins || 0)} 경과
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handlePatchBooking(b.id, { departed_at: new Date().toISOString() })
                        }
                        className="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-slate-800 hover:bg-slate-900 text-white cursor-pointer"
                        title="하원 체크"
                      >
                        하원
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 3️⃣ 뷰 전환 탭 + 검색바 */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
              <div className="inline-flex bg-white p-1 rounded-2xl border border-slate-200 shadow-2xs shrink-0">
                <button
                  type="button"
                  onClick={() => setViewMode('TIMELINE')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition cursor-pointer ${
                    viewMode === 'TIMELINE'
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  ⏰ 시간표 뷰
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('LIST')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition cursor-pointer ${
                    viewMode === 'LIST'
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  📋 전체 명단 ({searchedBookings.length}명)
                </button>
              </div>

              <div className="flex items-center gap-2 flex-1 sm:max-w-xs">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="학생 이름 · 반 · 담당 선생님 검색..."
                  className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-800 focus:outline-hidden focus:border-indigo-500"
                />
              </div>
            </div>

            {/* 4-A. ⏰ 30분 단위 시간대별 타임테이블 (메인 기본 뷰) */}
            {viewMode === 'TIMELINE' && (
              <div className="space-y-2.5">
                <p className="text-[11px] font-bold text-slate-500 px-1">
                  💡 학생 이름 카드를 누르면 <strong>출석 체크</strong>가 즉시 바뀌고, 우측 <strong>⋯(상세)</strong> 버튼을 누르면 전화·미완료 숙제·조교 메모·하원 처리가 열립니다.
                </p>

                {timelineSlots.map((slot) => (
                  <div
                    key={slot.startTime}
                    className={`bg-white rounded-2xl border p-3 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 transition ${
                      slot.isCurrentSlot
                        ? 'border-indigo-400 ring-2 ring-indigo-200/70 shadow-sm'
                        : 'border-slate-200/90 shadow-2xs'
                    }`}
                  >
                    {/* 좌측: 30분 시간대 + 재실 인원 + 등원/귀가 카운트 */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span
                        className={`font-mono text-xs sm:text-sm font-black px-3 py-1.5 rounded-xl border flex items-center gap-1.5 ${
                          slot.isCurrentSlot
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-slate-50 text-slate-800 border-slate-200'
                        }`}
                      >
                        <span>⏱️</span>
                        <span>{slot.label}</span>
                        {slot.isCurrentSlot && (
                          <span className="text-[9.5px] bg-white text-indigo-700 px-1.5 py-0.2 rounded-full font-black">
                            NOW
                          </span>
                        )}
                      </span>

                      <span className="text-[11px] font-black px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-100 tabular-nums">
                        등원 예정: {slot.bookings.length}명
                      </span>
                    </div>

                    {/* 우측: 해당 시간대 학생 알약 카드들 */}
                    <div className="flex flex-wrap items-center justify-start md:justify-end gap-1.5 flex-1">
                      {slot.bookings.length === 0 ? (
                        <span className="text-xs font-semibold text-slate-300 px-2">예약 없음</span>
                      ) : (
                        slot.bookings.map((b) => {
                          const isStarting = b.startM === slot.startMins;
                          const isEnding = b.endM === slot.endMins;
                          const hasHw = (b.incomplete_homeworks || []).length > 0;
                          const hasMemo = Boolean((b.assistant_memo || '').trim());

                          let cardStyle = 'bg-white text-slate-800 border-slate-200';
                          if (b.departed_at) {
                            cardStyle = 'bg-slate-100 text-slate-500 border-slate-300 opacity-75';
                          } else if (b.status === 'ATTENDED') {
                            cardStyle = 'bg-emerald-50/90 text-emerald-950 border-emerald-300 ring-1 ring-emerald-400/30';
                          } else if (b.status === 'ABSENT') {
                            cardStyle = 'bg-slate-100 text-slate-400 border-slate-300 line-through opacity-60';
                          } else if (b.liveCategory === 'LATE') {
                            cardStyle = 'bg-rose-50/70 text-rose-950 border-rose-300';
                          } else if (isEnding) {
                            cardStyle = 'bg-white text-slate-800 border-rose-200';
                          }

                          return (
                            <div
                              key={`${slot.startTime}-${b.id}`}
                              onClick={() => handleQuickToggleAttendance(b)}
                              title="클릭하여 출석 체크 / 우측 상세 버튼으로 전화·숙제·메모 확인"
                              className={`text-xs px-2.5 py-1.5 rounded-xl font-bold border flex items-center gap-1.5 shadow-2xs transition cursor-pointer select-none hover:ring-2 hover:ring-emerald-400/50 active:scale-[0.98] ${cardStyle}`}
                            >
                              {/* 상태 뱃지 (임의 귀가시간 없음 — 분량 완료 후 하원) */}
                              <span className="bg-emerald-600 text-white text-[9.5px] px-1.5 py-0.5 rounded font-black shrink-0">
                                🟢 {b.start_time}
                              </span>

                              <span className="font-extrabold text-slate-900">
                                👤 {b.student?.name || '학생'}
                              </span>
                              {(() => {
                                const pInfo = getClinicPurposeInfo(b.purpose || b.subject);
                                return (
                                  <span
                                    className={`text-[10px] px-1.5 py-0.5 rounded font-black border shrink-0 ${pInfo.badgeClass}`}
                                  >
                                    {pInfo.emoji} {pInfo.label}
                                  </span>
                                );
                              })()}
                              {b.is_main && (
                                <span className="text-[9.5px] px-1 py-0.5 rounded bg-indigo-50 text-indigo-700 font-black">
                                  고정
                                </span>
                              )}
                              <span className="text-[10.5px] text-slate-400 font-mono font-semibold">
                                ({b.start_time})
                              </span>

                              {/* 테스트 점수 / 오답+변형 완료 미니 표시 */}
                              {b.test_score && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 font-black">
                                  {b.test_score}
                                </span>
                              )}
                              {b.wrong_variant_done && (
                                <span
                                  title="틀린문항 + 변형문제 완료"
                                  className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-black"
                                >
                                  오답✓
                                </span>
                              )}

                              {/* 숙제/메모 미니 표시 */}
                              {hasHw && (
                                <span title={`미완료 숙제 ${b.incomplete_homeworks.length}건`} className="text-[11px]">
                                  📚
                                </span>
                              )}
                              {hasMemo && (
                                <span title={`조교 메모: ${b.assistant_memo}`} className="text-[11px]">
                                  📝
                                </span>
                              )}

                              {/* 출결 상태 뱃지 */}
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded font-black ${
                                  b.departed_at
                                    ? 'bg-slate-500 text-white'
                                    : b.status === 'ATTENDED'
                                    ? 'bg-emerald-600 text-white'
                                    : b.status === 'ABSENT'
                                    ? 'bg-rose-600 text-white'
                                    : 'bg-white text-slate-600 border border-slate-200'
                                }`}
                              >
                                {b.departed_at
                                  ? '하원'
                                  : b.status === 'ATTENDED'
                                  ? '✓ 출석'
                                  : b.status === 'ABSENT'
                                  ? '결석'
                                  : '출석'}
                              </span>

                              {/* 상세(전화·숙제·메모·하원·시간수정) 팝업 버튼 */}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openDetailModal(b);
                                }}
                                className="px-1.5 py-0.5 rounded-lg bg-slate-100 hover:bg-indigo-100 text-slate-600 hover:text-indigo-700 text-[10.5px] font-black transition cursor-pointer"
                                title="연락처 · 미완료 숙제 · 조교 메모 · 하원/시간수정"
                              >
                                상세
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 4-B. 📋 전체 명단 표 뷰 */}
            {viewMode === 'LIST' && (
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-black">
                      <tr>
                        <th className="p-3">학생 / 반</th>
                        <th className="p-3">예약 시간</th>
                        <th className="p-3">상태</th>
                        <th className="p-3">연락처 (학생 / 학부모)</th>
                        <th className="p-3">숙제 · 메모</th>
                        <th className="p-3 text-right">관리</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-semibold">
                      {searchedBookings.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="p-8 text-center text-slate-400 font-bold">
                            오늘 예약된 학생이 없습니다.
                          </td>
                        </tr>
                      ) : (
                        searchedBookings.map((b) => {
                          const st = b.student || {};
                          return (
                            <tr key={b.id} className="hover:bg-slate-50/80 transition">
                              <td className="p-3">
                                <div className="font-black text-slate-900">
                                  {st.name} {st.grade_label ? `(${st.grade_label})` : ''}
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  {(st.class_names || []).join(', ') || '-'}
                                  {st.teacher_name ? ` · ${st.teacher_name}T` : ''}
                                </div>
                              </td>
                              <td className="p-3 font-mono font-bold text-indigo-700 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  <span>{b.start_time} 도착</span>
                                  {(() => {
                                    const pInfo = getClinicPurposeInfo(b.purpose || b.subject);
                                    return (
                                      <span className={`text-[10px] font-sans px-1.5 py-0.5 rounded border font-black ${pInfo.badgeClass}`}>
                                        {pInfo.emoji} {pInfo.label}
                                      </span>
                                    );
                                  })()}
                                </div>
                              </td>
                              <td className="p-3 whitespace-nowrap">
                                {b.departed_at ? (
                                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-black">
                                    ⚪ 하원 ({formatHHMMFromIso(b.departed_at)})
                                  </span>
                                ) : b.status === 'ATTENDED' ? (
                                  <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-black">
                                    🟢 재실 ({formatHHMMFromIso(b.attended_at)})
                                  </span>
                                ) : b.status === 'ABSENT' ? (
                                  <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 font-black">
                                    ❌ 결석
                                  </span>
                                ) : b.liveCategory === 'LATE' ? (
                                  <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 font-black">
                                    🔴 미등원({b.lateMins}분)
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-black">
                                    🔵 예정
                                  </span>
                                )}
                              </td>
                              <td className="p-3 space-y-1 whitespace-nowrap">
                                {st.student_phone && (
                                  <div>
                                    <a href={`tel:${st.student_phone}`} className="text-sky-700 hover:underline font-bold">
                                      📲 {formatPhoneDisplay(st.student_phone)}
                                    </a>
                                  </div>
                                )}
                                {st.parent_phone && (
                                  <div>
                                    <a href={`tel:${st.parent_phone}`} className="text-amber-800 hover:underline font-bold">
                                      📞 {formatPhoneDisplay(st.parent_phone)}
                                    </a>
                                  </div>
                                )}
                                {!st.student_phone && !st.parent_phone && <span className="text-slate-400">-</span>}
                              </td>
                              <td className="p-3 max-w-xs">
                                <div className="flex flex-wrap gap-1">
                                  {(b.incomplete_homeworks || []).length > 0 && (
                                    <span className="text-[10.5px] font-black px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                                      📚 미완료 {b.incomplete_homeworks.length}건
                                    </span>
                                  )}
                                  {b.assistant_memo && (
                                    <span className="text-[11px] font-bold text-emerald-800 truncate max-w-[180px]">
                                      📝 {b.assistant_memo}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="p-3 text-right whitespace-nowrap space-x-1">
                                <button
                                  type="button"
                                  onClick={() => handleQuickToggleAttendance(b)}
                                  className={`px-2.5 py-1 rounded-lg font-black transition cursor-pointer ${
                                    b.status === 'ATTENDED' && !b.departed_at
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                                  }`}
                                >
                                  {b.status === 'ATTENDED' && !b.departed_at ? '✓ 출석' : '등원'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openDetailModal(b)}
                                  className="px-2.5 py-1 rounded-lg font-black bg-indigo-50 hover:bg-indigo-100 text-indigo-700 cursor-pointer"
                                >
                                  상세
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* 📌 학생 상세 팝업 모달 (전화 · 출결/하원 · 미완료 숙제 · 조교 메모 · 당일 시간수정) */}
      {detailBooking && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          onClick={() => setDetailBookingId(null)}
        >
          <div
            className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-lg p-5 space-y-4 my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* 헤더 */}
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 className="text-lg font-black text-slate-900">
                    👤 {detailBooking.student?.name || '학생'}
                  </h3>
                  {detailBooking.student?.grade_label && (
                    <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                      {detailBooking.student.grade_label}
                    </span>
                  )}
                  {(detailBooking.student?.class_names || []).map((cn) => (
                    <span
                      key={cn}
                      className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700"
                    >
                      {cn}
                    </span>
                  ))}
                </div>
                <p className="text-xs font-bold text-slate-500 mt-1">
                  ⏰ {detailBooking.start_time} 도착 ({getClinicPurposeInfo(detailBooking.purpose || detailBooking.subject).emoji}{' '}
                  {getClinicPurposeInfo(detailBooking.purpose || detailBooking.subject).label})
                  {detailBooking.student?.teacher_name ? ` · 담당 ${detailBooking.student.teacher_name}T` : ''}
                  {detailBooking.attended_at ? ` · 등원 ${formatHHMMFromIso(detailBooking.attended_at)}` : ''}
                  {detailBooking.departed_at ? ` · 하원 ${formatHHMMFromIso(detailBooking.departed_at)}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailBookingId(null)}
                className="text-slate-400 hover:text-slate-700 font-black text-base px-2 py-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* 1. 원클릭 전화 (학생 + 학부모) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {detailBooking.student?.student_phone ? (
                <a
                  href={`tel:${detailBooking.student.student_phone}`}
                  className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-xs font-black text-sky-900 transition"
                >
                  📲 학생 {formatPhoneDisplay(detailBooking.student.student_phone)}
                </a>
              ) : (
                <div className="py-2.5 px-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-400 text-center">
                  📲 학생 연락처 미등록
                </div>
              )}

              {detailBooking.student?.parent_phone ? (
                <a
                  href={`tel:${detailBooking.student.parent_phone}`}
                  className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-xs font-black text-amber-900 transition"
                >
                  📞 학부모 {formatPhoneDisplay(detailBooking.student.parent_phone)}
                </a>
              ) : (
                <div className="py-2.5 px-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-400 text-center">
                  📞 학부모 연락처 미등록
                </div>
              )}
            </div>

            {/* 2. 원클릭 출결 상태 버튼 */}
            <div className="grid grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={() =>
                  handlePatchBooking(detailBooking.id, {
                    status: 'ATTENDED',
                    attended_at: detailBooking.attended_at || new Date().toISOString(),
                    departed_at: null,
                  })
                }
                className={`py-2 rounded-xl text-xs font-black transition cursor-pointer ${
                  detailBooking.status === 'ATTENDED' && !detailBooking.departed_at
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200'
                }`}
              >
                ✅ 등원
              </button>
              <button
                type="button"
                onClick={() =>
                  handlePatchBooking(detailBooking.id, {
                    status: 'ATTENDED',
                    attended_at: detailBooking.attended_at || new Date().toISOString(),
                    departed_at: new Date().toISOString(),
                  })
                }
                className={`py-2 rounded-xl text-xs font-black transition cursor-pointer ${
                  detailBooking.departed_at
                    ? 'bg-slate-800 text-white shadow-xs'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200'
                }`}
              >
                👋 하원
              </button>
              <button
                type="button"
                onClick={() => handlePatchBooking(detailBooking.id, { status: 'ABSENT' })}
                className={`py-2 rounded-xl text-xs font-black transition cursor-pointer ${
                  detailBooking.status === 'ABSENT'
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                }`}
              >
                ❌ 결석
              </button>
              <button
                type="button"
                onClick={() => handlePatchBooking(detailBooking.id, { status: 'BOOKED' })}
                className="py-2 rounded-xl text-xs font-bold bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 transition cursor-pointer"
              >
                ↩️ 초기화
              </button>
            </div>

            {/* 2-B. 방문 목적 변경 + 📝 클리닉 테스트 점수 & 오답·변형문제 완료 (과제표 내부 연동) */}
            <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-black text-indigo-950">
                  📝 클리닉 테스트 점수 & 오답·변형 완료 (과제표 내부 기록)
                </span>
                <div className="flex items-center gap-1">
                  {CLINIC_PURPOSE_LIST.map((p) => {
                    const active = (detailBooking.purpose || 'TEST') === p.code;
                    return (
                      <button
                        key={p.code}
                        type="button"
                        onClick={() => handlePatchBooking(detailBooking.id, { purpose: p.code })}
                        className={`text-[10.5px] px-2 py-0.5 rounded-lg font-black border cursor-pointer ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-700'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-indigo-50'
                        }`}
                      >
                        {p.emoji} {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={detailTestScore}
                  onChange={(e) => setDetailTestScore(e.target.value)}
                  placeholder="점수 입력 (예: 85점 또는 12/15)"
                  className="bg-white border border-indigo-200 rounded-xl px-3 py-2 text-xs font-black text-slate-900 focus:border-indigo-500 focus:outline-hidden"
                />
                <input
                  type="text"
                  value={detailTestNote}
                  onChange={(e) => setDetailTestNote(e.target.value)}
                  placeholder="테스트명/단원 메모 (선택)"
                  className="bg-white border border-indigo-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:border-indigo-500 focus:outline-hidden"
                />
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="flex items-center gap-2 text-xs font-black text-indigo-950 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={detailWrongVariantDone}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setDetailWrongVariantDone(next);
                      handleSaveDetailScore(next);
                    }}
                    className="w-4 h-4 accent-emerald-600 rounded"
                  />
                  <span>✅ 틀린문항 + 변형문제 풀이 완료</span>
                </label>

                <button
                  type="button"
                  disabled={savingScore}
                  onClick={() => handleSaveDetailScore(null)}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white shadow-2xs cursor-pointer"
                >
                  {savingScore ? '저장 중...' : '점수 저장 (과제표 반영)'}
                </button>
              </div>
            </div>

            {/* 3. 미완료 숙제 목록 (읽기 전용) */}
            <div className="bg-rose-50/50 border border-rose-200/80 rounded-2xl p-3 space-y-1.5">
              <div className="text-xs font-black text-rose-900">
                📚 최근 미완료 숙제 ({(detailBooking.incomplete_homeworks || []).length}건 · 읽기 전용)
              </div>
              {(detailBooking.incomplete_homeworks || []).length === 0 ? (
                <p className="text-xs font-bold text-emerald-700">미완료 숙제가 없습니다 ✓</p>
              ) : (
                <div className="space-y-1 max-h-36 overflow-y-auto">
                  {detailBooking.incomplete_homeworks.map((hw, idx) => (
                    <div
                      key={`${hw.eval_date}-${idx}`}
                      className="flex items-center justify-between gap-2 text-xs bg-white px-2.5 py-1.5 rounded-lg border border-rose-100"
                    >
                      <span className="font-bold text-slate-800 truncate">
                        <span className="text-slate-400 font-mono mr-1.5">{hw.eval_date}</span>
                        {hw.name}
                        {hw.range ? ` (${hw.range})` : ''}
                      </span>
                      <span className="text-[10.5px] font-black px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 shrink-0">
                        {hw.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 4. 조교 한 줄 인계 메모 (담당 선생님께 전달) */}
            <div className="space-y-1.5">
              <label className="block text-xs font-black text-slate-700">
                📝 조교 한 줄 인계 메모 (담당 선생님께 공유)
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={detailMemoDraft}
                  onChange={(e) => setDetailMemoDraft(e.target.value)}
                  placeholder="예: 수열 오답 완료, 48번 질문 남음"
                  className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800 focus:bg-white focus:border-emerald-500 focus:outline-hidden"
                />
                <button
                  type="button"
                  disabled={savingMemo}
                  onClick={handleSaveDetailMemo}
                  className="px-3.5 py-2 rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-700 text-white shrink-0 cursor-pointer"
                >
                  {savingMemo ? '저장...' : '저장'}
                </button>
              </div>
            </div>

            {/* 5. 당일 도착 시간 수정 */}
            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-black text-slate-600">⏰ 당일 도착 시간 수정:</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="time"
                  step="1800"
                  value={detailStartTime}
                  onChange={(e) => setDetailStartTime(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold"
                />
                <button
                  type="button"
                  disabled={savingTime}
                  onClick={handleSaveDetailTime}
                  className="px-3 py-1.5 rounded-lg text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
                >
                  {savingTime ? '...' : '변경'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 오늘 현장 대리 등록 모달 */}
      {showAddModal && schedules.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowAddModal(false)}
        >
          <form
            onSubmit={handleAddOnSiteBooking}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-slate-900">
                ➕ 오늘({todayLabel}) 현장 대리 등록
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-slate-600 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            {schedules.length > 1 && (
              <div>
                <label className="block text-xs font-extrabold text-slate-600 mb-1">오늘 클리닉 일정</label>
                <select
                  value={addScheduleId}
                  onChange={(e) => setAddScheduleId(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
                >
                  {schedules.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} ({s.start_time}~{s.end_time})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-extrabold text-slate-600">학생 선택</label>
              <input
                type="text"
                placeholder="학생 이름 또는 반 검색..."
                value={addStudentSearch}
                onChange={(e) => setAddStudentSearch(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold"
              />
              <select
                value={addStudentId}
                onChange={(e) => setAddStudentId(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
                required
              >
                <option value="">학생을 선택해 주세요</option>
                {filteredActiveStudents.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.grade_label ? `(${s.grade_label})` : ''}{' '}
                    {s.class_names?.length > 0 ? `- ${s.class_names.join(', ')}` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-extrabold text-slate-600 mb-1">도착 시간 (30분 단위)</label>
                <select
                  value={addStartTime}
                  onChange={(e) => setAddStartTime(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
                >
                  {generateTimePoints(
                    schedules.find((s) => s.id === addScheduleId)?.start_time || '14:00',
                    schedules.find((s) => s.id === addScheduleId)?.end_time || '22:00',
                    30
                  ).map((t) => (
                    <option key={t} value={t}>
                      {t} 도착
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-extrabold text-slate-600 mb-1">방문 목적</label>
                <select
                  value={addPurpose}
                  onChange={(e) => setAddPurpose(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
                >
                  {CLINIC_PURPOSE_LIST.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.emoji} {p.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 text-slate-600 cursor-pointer"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={addingBooking}
                className="px-4 py-2 rounded-xl text-xs font-black bg-indigo-600 text-white cursor-pointer"
              >
                {addingBooking ? '등록 중...' : '오늘 현장 등록'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
