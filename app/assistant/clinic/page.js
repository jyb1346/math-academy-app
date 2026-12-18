'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { logout } from '@/lib/useSession';
import {
  timeToMinutes,
  formatDurationLabel,
  formatPhoneDisplay,
  generateTimePoints,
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
  const [bookings, setBookings] = useState([]);
  const [activeStudents, setActiveStudents] = useState([]);

  // 실시간 시계 (10초마다 갱신)
  const [liveNow, setLiveNow] = useState(() => new Date());

  // 필터 & 검색
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'LATE' | 'PRESENT' | 'UPCOMING' | 'DONE'
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedHwIds, setExpandedHwIds] = useState({});

  // 인계 메모 입력 상태 ({ [bookingId]: text })
  const [memoDrafts, setMemoDrafts] = useState({});
  const [savingMemoId, setSavingMemoId] = useState(null);

  // 인라인 시간 수정 모달 상태
  const [editingTimeBooking, setEditingTimeBooking] = useState(null);
  const [editStartTime, setEditStartTime] = useState('');
  const [editEndTime, setEditEndTime] = useState('');
  const [savingTime, setSavingTime] = useState(false);

  // 오늘 현장 대리 등록 모달 상태
  const [showAddModal, setShowAddModal] = useState(false);
  const [addScheduleId, setAddScheduleId] = useState('');
  const [addStudentId, setAddStudentId] = useState('');
  const [addStudentSearch, setAddStudentSearch] = useState('');
  const [addStartTime, setAddStartTime] = useState('16:00');
  const [addEndTime, setAddEndTime] = useState('18:00');
  const [addingBooking, setAddingBooking] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setLiveNow(new Date()), 10000);
    return () => clearInterval(timer);
  }, []);

  const fetchTodayClinic = useCallback(async (isInitial = false) => {
    try {
      if (isInitial) setLoading(true);
      else setRefreshing(true);

      const res = await fetch('/api/clinic/assistant/today');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '조회 실패');

      setToday(data.today || '');
      setTodayLabel(data.todayLabel || '');
      setSchedules(data.schedules || []);
      setBookings(data.bookings || []);
      setActiveStudents(data.activeStudents || []);

      const nextMemos = {};
      (data.bookings || []).forEach((b) => {
        nextMemos[b.id] = b.assistant_memo || '';
      });
      setMemoDrafts(nextMemos);

      if ((data.schedules || []).length > 0) {
        setAddScheduleId((prev) => prev || data.schedules[0].id);
        setAddStartTime((prev) => prev || data.schedules[0].start_time || '16:00');
        setAddEndTime((prev) => prev || data.schedules[0].end_time || '18:00');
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

  // 현재 KST 분 계산
  const currentKstMins = useMemo(() => {
    const kst = new Date(liveNow.getTime() + 9 * 60 * 60 * 1000);
    return kst.getUTCHours() * 60 + kst.getUTCMinutes();
  }, [liveNow]);

  const currentClockLabel = useMemo(() => {
    const kst = new Date(liveNow.getTime() + 9 * 60 * 60 * 1000);
    return `${String(kst.getUTCHours()).padStart(2, '0')}:${String(kst.getUTCMinutes()).padStart(2, '0')}`;
  }, [liveNow]);

  // 각 예약의 실시간 상태 분류
  const classifiedBookings = useMemo(() => {
    return bookings.map((b) => {
      const startM = timeToMinutes(b.start_time);
      const endM = timeToMinutes(b.end_time);
      const durationMins = Math.max(0, endM - startM);

      let liveCategory = 'UPCOMING'; // 'LATE' | 'PRESENT' | 'UPCOMING' | 'DONE'
      let remainingMins = null;
      let lateMins = 0;

      if (b.status === 'ABSENT' || b.departed_at) {
        liveCategory = 'DONE';
      } else if (b.status === 'ATTENDED') {
        liveCategory = 'PRESENT';
        if (b.attended_at) {
          const attendedMs = new Date(b.attended_at).getTime();
          const elapsedMins = Math.floor((liveNow.getTime() - attendedMs) / 60000) - (b.total_pause_minutes || 0);
          remainingMins = durationMins - elapsedMins;
        } else {
          remainingMins = endM - currentKstMins;
        }
      } else {
        // BOOKED 상태
        if (currentKstMins >= startM + 5) {
          liveCategory = 'LATE';
          lateMins = currentKstMins - startM;
        } else {
          liveCategory = 'UPCOMING';
        }
      }

      return {
        ...b,
        durationMins,
        liveCategory,
        remainingMins,
        lateMins,
      };
    });
  }, [bookings, liveNow, currentKstMins]);

  const counts = useMemo(() => {
    return {
      ALL: classifiedBookings.length,
      LATE: classifiedBookings.filter((b) => b.liveCategory === 'LATE').length,
      PRESENT: classifiedBookings.filter((b) => b.liveCategory === 'PRESENT').length,
      UPCOMING: classifiedBookings.filter((b) => b.liveCategory === 'UPCOMING').length,
      DONE: classifiedBookings.filter((b) => b.liveCategory === 'DONE').length,
    };
  }, [classifiedBookings]);

  const filteredBookings = useMemo(() => {
    return classifiedBookings.filter((b) => {
      if (statusFilter !== 'ALL' && b.liveCategory !== statusFilter) return false;
      if (searchQuery.trim()) {
        const kw = searchQuery.trim().toLowerCase();
        const nameMatch = (b.student?.name || '').toLowerCase().includes(kw);
        const classMatch = (b.student?.class_names || []).some((c) => c.toLowerCase().includes(kw));
        const teacherMatch = (b.student?.teacher_name || '').toLowerCase().includes(kw);
        if (!nameMatch && !classMatch && !teacherMatch) return false;
      }
      return true;
    });
  }, [classifiedBookings, statusFilter, searchQuery]);

  // 출결 상태 변경 (등원 / 하원 / 결석 / 초기화)
  const handlePatchBooking = async (bookingId, patchPayload) => {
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
              }
            : b
        )
      );
    } catch (err) {
      alert(`처리 실패: ${err.message}`);
    }
  };

  // 조교 한 줄 인계 메모 저장
  const handleSaveMemo = async (bookingId) => {
    try {
      setSavingMemoId(bookingId);
      await handlePatchBooking(bookingId, {
        assistant_memo: memoDrafts[bookingId] ?? '',
      });
    } finally {
      setSavingMemoId(null);
    }
  };

  // 현장 시간 변경 저장
  const handleSaveEditTime = async (e) => {
    e.preventDefault();
    if (!editingTimeBooking) return;
    if (timeToMinutes(editEndTime) <= timeToMinutes(editStartTime)) {
      return alert('종료 시간은 시작 시간보다 늦어야 합니다.');
    }
    try {
      setSavingTime(true);
      await handlePatchBooking(editingTimeBooking.id, {
        startTime: editStartTime,
        endTime: editEndTime,
      });
      setEditingTimeBooking(null);
    } finally {
      setSavingTime(false);
    }
  };

  // 오늘 현장 대리 등록
  const handleAddOnSiteBooking = async (e) => {
    e.preventDefault();
    if (!addScheduleId || !addStudentId) {
      return alert('일정과 학생을 선택해 주세요.');
    }
    if (timeToMinutes(addEndTime) <= timeToMinutes(addStartTime)) {
      return alert('종료 시간은 시작 시간보다 늦어야 합니다.');
    }
    try {
      setAddingBooking(true);
      const res = await fetch('/api/clinic/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scheduleId: addScheduleId,
          studentId: addStudentId,
          startTime: addStartTime,
          endTime: addEndTime,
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
        오늘의 클리닉 현황을 불러오는 중입니다...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-16">
      {/* 상단 고정 헤더 */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 sm:px-6 py-3.5">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center text-xl shadow-sm">
              🧑‍💻
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-black text-slate-900">
                  오늘의 클리닉 관제판
                </h1>
                <span className="text-xs font-black px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                  {todayLabel || today}
                </span>
              </div>
              <p className="text-xs font-bold text-slate-500">
                담당: {user?.name || '조교'} · 현재 시각 <span className="font-mono text-slate-800">{currentClockLabel}</span>
                {schedules.length > 0 && (
                  <span className="ml-2 text-emerald-700">
                    (운영 {schedules[0].start_time}~{schedules[0].end_time})
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {schedules.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const first = schedules[0];
                  setAddScheduleId(first.id);
                  setAddStartTime(first.start_time || '16:00');
                  setAddEndTime(first.end_time || '18:00');
                  setShowAddModal(true);
                }}
                className="px-3 py-2 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition cursor-pointer"
              >
                + 오늘 현장 등록
              </button>
            )}
            <button
              type="button"
              onClick={() => fetchTodayClinic(false)}
              disabled={refreshing}
              className="px-3 py-2 rounded-xl text-xs font-extrabold bg-slate-100 hover:bg-slate-200 text-slate-700 transition cursor-pointer"
            >
              {refreshing ? '갱신 중...' : '🔄 새로고침'}
            </button>
            {user?.role !== 'ASSISTANT' && (
              <button
                type="button"
                onClick={() => router.push('/teacher/dashboard')}
                className="px-3 py-2 rounded-xl text-xs font-extrabold bg-slate-800 text-white hover:bg-slate-900 transition cursor-pointer"
              >
                교무실
              </button>
            )}
            <button
              type="button"
              onClick={() => logout(router)}
              className="px-3 py-2 rounded-xl text-xs font-bold text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
            >
              로그아웃
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-5 space-y-5">
        {/* 오늘 열린 클리닉이 없는 경우 */}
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
            {/* 4구역 실시간 현황 필터 카드 */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              {[
                { key: 'ALL', label: '오늘 전체', count: counts.ALL, active: 'bg-slate-900 text-white border-slate-900', idle: 'bg-white text-slate-800 border-slate-200' },
                { key: 'LATE', label: '🔴 미등원(지각)', count: counts.LATE, active: 'bg-rose-600 text-white border-rose-600', idle: 'bg-rose-50/70 text-rose-800 border-rose-200' },
                { key: 'PRESENT', label: '🟢 현재 재실 중', count: counts.PRESENT, active: 'bg-emerald-600 text-white border-emerald-600', idle: 'bg-emerald-50/70 text-emerald-800 border-emerald-200' },
                { key: 'UPCOMING', label: '🔵 곧 올 학생', count: counts.UPCOMING, active: 'bg-indigo-600 text-white border-indigo-600', idle: 'bg-indigo-50/70 text-indigo-800 border-indigo-200' },
                { key: 'DONE', label: '⚪ 하원·결석', count: counts.DONE, active: 'bg-slate-600 text-white border-slate-600', idle: 'bg-slate-100 text-slate-600 border-slate-200' },
              ].map((card) => (
                <button
                  key={card.key}
                  type="button"
                  onClick={() => setStatusFilter(card.key)}
                  className={`p-3.5 rounded-2xl border text-left transition cursor-pointer ${
                    statusFilter === card.key ? `${card.active} shadow-sm` : `${card.idle} hover:opacity-90`
                  }`}
                >
                  <div className="text-[11px] font-extrabold opacity-90">{card.label}</div>
                  <div className="text-2xl font-black mt-0.5 tabular-nums">{card.count}명</div>
                </button>
              ))}
            </div>

            {/* 검색바 */}
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="학생 이름, 반 이름, 담당 선생님 검색..."
                className="flex-1 bg-white border border-slate-200 rounded-2xl px-4 py-2.5 text-xs font-bold text-slate-800 focus:outline-hidden focus:border-indigo-500"
              />
            </div>

            {/* 오늘 예약 학생 리스트 */}
            {filteredBookings.length === 0 ? (
              <div className="bg-white rounded-3xl border border-slate-200 p-10 text-center text-sm font-bold text-slate-400">
                해당 조건의 클리닉 학생이 없습니다.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredBookings.map((b) => {
                  const st = b.student || {};
                  const hwList = b.incomplete_homeworks || [];
                  const isHwOpen = Boolean(expandedHwIds[b.id]);

                  return (
                    <div
                      key={b.id}
                      className={`bg-white rounded-2xl border p-4 sm:p-5 shadow-2xs space-y-3 transition ${
                        b.liveCategory === 'LATE'
                          ? 'border-rose-300 ring-1 ring-rose-200'
                          : b.liveCategory === 'PRESENT'
                          ? 'border-emerald-300 ring-1 ring-emerald-200'
                          : 'border-slate-200'
                      }`}
                    >
                      {/* 상단: 학생 정보 + 시간 + 상태 배지 + 출결 버튼 */}
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-base font-black text-slate-900">
                              {st.name || '학생'}
                            </span>
                            {st.grade_label && (
                              <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                                {st.grade_label}
                              </span>
                            )}
                            {(st.class_names || []).map((cn) => (
                              <span
                                key={cn}
                                className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-100"
                              >
                                {cn}
                              </span>
                            ))}
                            {st.teacher_name && (
                              <span className="text-[11px] font-bold text-slate-500">
                                담당: {st.teacher_name}T
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono font-black text-indigo-700 bg-indigo-50/70 px-2.5 py-1 rounded-lg border border-indigo-100">
                              ⏰ {b.start_time} ~ {b.end_time} ({formatDurationLabel(b.durationMins)})
                            </span>

                            {b.liveCategory === 'LATE' && (
                              <span className="px-2.5 py-1 rounded-lg font-black bg-rose-100 text-rose-800">
                                🔴 미등원 ({b.lateMins}분 경과)
                              </span>
                            )}
                            {b.liveCategory === 'PRESENT' && (
                              <span className="px-2.5 py-1 rounded-lg font-black bg-emerald-100 text-emerald-800">
                                🟢 재실 중 (등원 {formatHHMMFromIso(b.attended_at) || '-'} ·{' '}
                                {b.remainingMins !== null
                                  ? b.remainingMins > 0
                                    ? `남은 ${formatDurationLabel(b.remainingMins)}`
                                    : '하원 시간 도달'
                                  : ''})
                              </span>
                            )}
                            {b.departed_at && (
                              <span className="px-2.5 py-1 rounded-lg font-black bg-slate-100 text-slate-700">
                                ⚪ 하원 완료 ({formatHHMMFromIso(b.attended_at) || '-'} ~ {formatHHMMFromIso(b.departed_at)})
                              </span>
                            )}
                            {b.status === 'ABSENT' && (
                              <span className="px-2.5 py-1 rounded-lg font-black bg-rose-50 text-rose-700 border border-rose-200">
                                ❌ 결석 처리됨
                              </span>
                            )}
                          </div>
                        </div>

                        {/* 원클릭 출결 & 시간 수정 버튼 */}
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {b.status !== 'ATTENDED' && (
                            <button
                              type="button"
                              onClick={() =>
                                handlePatchBooking(b.id, {
                                  status: 'ATTENDED',
                                  attended_at: new Date().toISOString(),
                                  departed_at: null,
                                })
                              }
                              className="px-3.5 py-2 rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs transition cursor-pointer"
                            >
                              ✅ 등원 체크
                            </button>
                          )}

                          {b.status === 'ATTENDED' && !b.departed_at && (
                            <button
                              type="button"
                              onClick={() =>
                                handlePatchBooking(b.id, {
                                  departed_at: new Date().toISOString(),
                                })
                              }
                              className="px-3.5 py-2 rounded-xl text-xs font-black bg-slate-800 hover:bg-slate-900 text-white shadow-2xs transition cursor-pointer"
                            >
                              👋 하원 체크
                            </button>
                          )}

                          {b.status !== 'ABSENT' && !b.departed_at && (
                            <button
                              type="button"
                              onClick={() => handlePatchBooking(b.id, { status: 'ABSENT' })}
                              className="px-3 py-2 rounded-xl text-xs font-extrabold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition cursor-pointer"
                            >
                              결석
                            </button>
                          )}

                          {(b.status === 'ATTENDED' || b.status === 'ABSENT' || b.departed_at) && (
                            <button
                              type="button"
                              onClick={() => handlePatchBooking(b.id, { status: 'BOOKED' })}
                              className="px-2.5 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-600 transition cursor-pointer"
                            >
                              되돌리기
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              setEditingTimeBooking(b);
                              setEditStartTime(b.start_time);
                              setEditEndTime(b.end_time);
                            }}
                            className="px-2.5 py-2 rounded-xl text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition cursor-pointer"
                          >
                            ⏰ 시간수정
                          </button>
                        </div>
                      </div>

                      {/* 연락처 (학생 + 학부모 둘 다 표시) & 미완료 숙제 토글 */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {st.student_phone ? (
                            <a
                              href={`tel:${st.student_phone}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 font-extrabold transition"
                            >
                              📲 학생 {formatPhoneDisplay(st.student_phone)}
                            </a>
                          ) : (
                            <span className="px-2.5 py-1 rounded-lg bg-slate-50 text-slate-400 border border-slate-200 text-[11px] font-bold">
                              📲 학생 연락처 미등록
                            </span>
                          )}

                          {st.parent_phone ? (
                            <a
                              href={`tel:${st.parent_phone}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-extrabold transition"
                            >
                              📞 학부모 {formatPhoneDisplay(st.parent_phone)}
                            </a>
                          ) : (
                            <span className="px-2.5 py-1 rounded-lg bg-slate-50 text-slate-400 border border-slate-200 text-[11px] font-bold">
                              📞 학부모 연락처 미등록
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setExpandedHwIds((prev) => ({ ...prev, [b.id]: !prev[b.id] }))
                          }
                          className={`text-xs font-extrabold px-2.5 py-1 rounded-lg border transition cursor-pointer ${
                            hwList.length > 0
                              ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          📚 미완료 숙제 {hwList.length}건 {hwList.length > 0 ? (isHwOpen ? '▲' : '▼') : '✓'}
                        </button>
                      </div>

                      {/* 미완료 숙제 목록 (읽기 전용) */}
                      {isHwOpen && hwList.length > 0 && (
                        <div className="bg-rose-50/50 border border-rose-200/80 rounded-xl p-3 space-y-1.5">
                          <p className="text-[11px] font-black text-rose-900">
                            📚 최근 미완료 숙제 목록 (읽기 전용)
                          </p>
                          <div className="space-y-1">
                            {hwList.map((hw, idx) => (
                              <div
                                key={`${hw.eval_date}-${idx}`}
                                className="flex flex-wrap items-center justify-between gap-2 text-xs bg-white px-2.5 py-1.5 rounded-lg border border-rose-100"
                              >
                                <span className="font-bold text-slate-800">
                                  <span className="text-slate-400 font-mono mr-1.5">{hw.eval_date}</span>
                                  {hw.name}
                                  {hw.range ? ` (${hw.range})` : ''}
                                </span>
                                <span className="text-[11px] font-black px-2 py-0.5 rounded bg-rose-100 text-rose-700">
                                  {hw.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 조교 한 줄 인계 메모 (담당 선생님 교무실 화면에 즉시 전달) */}
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={memoDrafts[b.id] ?? ''}
                          onChange={(e) =>
                            setMemoDrafts((prev) => ({ ...prev, [b.id]: e.target.value }))
                          }
                          placeholder="📝 조교 인계 메모 (예: 이차함수 오답 완료, 서술형 2번 질문 남음 → 담당 선생님께 전달)"
                          className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:bg-white focus:border-emerald-500 focus:outline-hidden"
                        />
                        <button
                          type="button"
                          disabled={savingMemoId === b.id}
                          onClick={() => handleSaveMemo(b.id)}
                          className="px-3.5 py-2 rounded-xl text-xs font-black bg-emerald-600 hover:bg-emerald-700 text-white shrink-0 transition disabled:opacity-50 cursor-pointer"
                        >
                          {savingMemoId === b.id ? '저장 중...' : '메모 저장'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>

      {/* 인라인 시간 수정 모달 */}
      {editingTimeBooking && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditTime}
            className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-sm p-5 space-y-4"
          >
            <h3 className="text-base font-black text-slate-900">
              ⏰ {editingTimeBooking.student?.name} 시간 수정
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-extrabold text-slate-600 mb-1">시작 시간</label>
                <input
                  type="time"
                  step="1800"
                  value={editStartTime}
                  onChange={(e) => setEditStartTime(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm font-bold"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-extrabold text-slate-600 mb-1">종료 시간</label>
                <input
                  type="time"
                  step="1800"
                  value={editEndTime}
                  onChange={(e) => setEditEndTime(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm font-bold"
                  required
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingTimeBooking(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 text-slate-600 cursor-pointer"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={savingTime}
                className="px-4 py-2 rounded-xl text-xs font-black bg-indigo-600 text-white cursor-pointer"
              >
                {savingTime ? '저장 중...' : '변경 저장'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 오늘 현장 대리 등록 모달 */}
      {showAddModal && schedules.length > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleAddOnSiteBooking}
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
                <label className="block text-xs font-extrabold text-slate-600 mb-1">시작 시간</label>
                <select
                  value={addStartTime}
                  onChange={(e) => setAddStartTime(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
                >
                  {generateTimePoints(
                    schedules.find((s) => s.id === addScheduleId)?.start_time || '10:00',
                    schedules.find((s) => s.id === addScheduleId)?.end_time || '22:00',
                    30
                  ).map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-extrabold text-slate-600 mb-1">종료 시간</label>
                <select
                  value={addEndTime}
                  onChange={(e) => setAddEndTime(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
                >
                  {generateTimePoints(
                    schedules.find((s) => s.id === addScheduleId)?.start_time || '10:00',
                    schedules.find((s) => s.id === addScheduleId)?.end_time || '22:00',
                    30
                  ).map((t) => (
                    <option key={t} value={t}>
                      {t}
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
