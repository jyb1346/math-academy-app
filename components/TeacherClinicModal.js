'use client';

import { useState, useEffect, useMemo } from 'react';
import {
  timeToMinutes,
  minutesToTime,
  generateTimePoints,
  formatDurationLabel,
  generateIntervalsWithAvailability,
  blocksToRanges,
  formatRangesSummary,
  checkMultipleRangesCapacity,
  generateTeacherTimetableGrid,
  getWeekRange,
  getNowKSTDateAndTime,
  formatDateWithDayKo,
  WEEKDAY_LABELS_KO,
  getClinicPurposeInfo,
  CLINIC_PURPOSE_LIST,
  DEFAULT_CLINIC_DUTY_SCHEDULE,
  NEW_CLINIC_START_DATE,
} from '@/lib/clinicUtils';
import ClinicDutyTimetableCard from '@/components/ClinicDutyTimetableCard';
import { getClientCache, setClientCache } from '@/lib/clientCache';

function formatTimeHHMM(val) {
  if (!val) return '';
  if (typeof val === 'string' && /^\d{1,2}:\d{2}$/.test(val)) {
    const parts = val.split(':');
    return `${parts[0].padStart(2, '0')}:${parts[1]}`;
  }
  const d = new Date(val);
  if (isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export default function TeacherClinicModal({ user, students = [], classes = [], classStudents = [], onClose }) {
  const [activeTab, setActiveTab] = useState('TIMETABLE'); // 'TIMETABLE' | 'CREATE'
  const [schedules, setSchedules] = useState([]);
  const [clinicRegulars, setClinicRegulars] = useState({});
  const [pendingRegularRequests, setPendingRegularRequests] = useState([]);
  // 👥 내 담당 학생 현황 탭 필터 상태
  const [rosterViewMode, setRosterViewMode] = useState('WEEKDAY'); // 'WEEKDAY' | 'LIST'
  const [rosterFilter, setRosterFilter] = useState('ALL'); // 'ALL' | 'BOOKED' | 'UNBOOKED'
  const [rosterWeekdayFilter, setRosterWeekdayFilter] = useState('ALL'); // 'ALL' | '0'..'6'
  const [rosterSearch, setRosterSearch] = useState('');
  const [editingRegularStudent, setEditingRegularStudent] = useState(null); // { student, weekday, startTime }
  const [proxyPurpose, setProxyPurpose] = useState('TEST');
  const [operatingHours, setOperatingHours] = useState(() =>
    WEEKDAY_LABELS_KO.map((label, idx) => ({
      dayIdx: idx,
      label,
      enabled: idx < 5,
      startTime: idx < 5 ? '15:00' : '10:00',
      endTime: idx < 5 ? '22:00' : '18:00',
    }))
  );
  const [dutySchedule, setDutySchedule] = useState(DEFAULT_CLINIC_DUTY_SCHEDULE);
  const [savingOperatingHours, setSavingOperatingHours] = useState(false);
  const [selectedScheduleId, setSelectedScheduleId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [tableNotCreated, setTableNotCreated] = useState(false);

  // 뷰 모드 (타임테이블 뷰 vs 명단 테이블 뷰)
  const [viewMode, setViewMode] = useState('TIMELINE'); // 'TIMELINE' | 'LIST'
  // 공용 클리닉 학생 필터: 기본값은 내 담당 학생만 (원하면 전체 학생으로 전환 가능)
  const [studentScopeFilter, setStudentScopeFilter] = useState('MINE'); // 'MINE' | 'ALL'
  // 개설자 필터: 기본은 본인 클리닉만 표시 (원장/관리자는 전체 선생님 클리닉 토글 가능)
  const [scheduleOwnerFilter, setScheduleOwnerFilter] = useState('MINE'); // 'MINE' | 'ALL'
  const cacheKey = `clinic_schedules_teacher_${user?.id || 'anon'}`;

  // 신규 일정 생성 폼 상태 ('WEEKLY' 주간 일괄 개설 | 'SINGLE' 하루 지정 개설)
  const [createMode, setCreateMode] = useState('WEEKLY');
  const [weekStartDate, setWeekStartDate] = useState(() => {
    const { todayStr } = getNowKSTDateAndTime();
    return getWeekRange(todayStr).weekStart;
  });
  const [weeklyDayConfigs, setWeeklyDayConfigs] = useState(() =>
    WEEKDAY_LABELS_KO.map((label, idx) => ({
      dayIdx: idx, // 0=월 .. 6=일
      label,
      enabled: idx < 5, // 평일(월~금) 기본 ON, 토/일은 필요 시 체크
      startTime: idx < 5 ? '16:00' : '10:00',
      endTime: idx < 5 ? '22:00' : '18:00',
    }))
  );
  const [newDate, setNewDate] = useState(() => {
    const d = new Date();
    // 다음 토요일 날짜 기본 계산
    const day = d.getDay();
    const diff = (6 - day + 7) % 7 || 7;
    d.setDate(d.getDate() + diff);
    return d.toISOString().split('T')[0];
  });
  const [newTitle, setNewTitle] = useState('클리닉 시간');
  const [newStartTime, setNewStartTime] = useState('10:00');
  const [newEndTime, setNewEndTime] = useState('18:00');
  const [isUnlimitedCapacity, setIsUnlimitedCapacity] = useState(true);
  const [newMaxCapacity, setNewMaxCapacity] = useState(6);
  const [newNotice, setNewNotice] = useState('질문할 교재 및 오답노트를 지참해 주세요.');
  const [sendPushOnCreate, setSendPushOnCreate] = useState(true);

  // 🎯 신청 대상 설정 상태 ('TEACHER_STUDENTS' | 'CLASS' | 'STUDENTS')
  const [targetType, setTargetType] = useState('TEACHER_STUDENTS');
  const [targetClassId, setTargetClassId] = useState('');
  const [targetClassIds, setTargetClassIds] = useState([]);
  const [targetStudentIds, setTargetStudentIds] = useState([]);
  const [studentSearchKeyword, setStudentSearchKeyword] = useState('');

  // ⏱️ 실시간 재실 & 출석 카운트다운 타이머 (5초마다 자동 갱신)
  const [liveNow, setLiveNow] = useState(() => new Date());
  const [showCountdownSection, setShowCountdownSection] = useState(true);
  const [showDepartedList, setShowDepartedList] = useState(false);
  const [countdownViewMode, setCountdownViewMode] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        return localStorage.getItem('clinic_countdown_view_mode') || 'SLIM_BAR';
      } catch {}
    }
    return 'SLIM_BAR';
  });

  const handleToggleCountdownViewMode = (mode) => {
    setCountdownViewMode(mode);
    try {
      localStorage.setItem('clinic_countdown_view_mode', mode);
    } catch {}
  };

  useEffect(() => {
    const timer = setInterval(() => {
      setLiveNow(new Date());
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  // 학생 대리 등록 모달 상태 (30분 단위 다중/분리 블록 선택 지원)
  const [showAddStudentModal, setShowAddStudentModal] = useState(false);
  const [proxyStudentId, setProxyStudentId] = useState('');
  const [proxySelectedBlocks, setProxySelectedBlocks] = useState([]);
  const [proxySubject, setProxySubject] = useState('');

  // 대상 학생 검색 필터링 목록 (가나다 순 정렬)
  const filteredStudentsForTarget = useMemo(() => {
    let list = students;
    if (studentSearchKeyword.trim()) {
      const kw = studentSearchKeyword.trim().toLowerCase();
      list = students.filter(
        (s) =>
          s.name?.toLowerCase().includes(kw) ||
          s.parent_phone?.includes(kw) ||
          s.email?.toLowerCase().includes(kw)
      );
    }
    return [...list].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));
  }, [students, studentSearchKeyword]);

  // ⚙️ 요일별 상시 클리닉 운영 시간 저장 (원장/관리자 전용)
  const handleSaveOperatingHours = async () => {
    try {
      setSavingOperatingHours(true);
      const res = await fetch('/api/clinic/operating-hours', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operatingHours, dutySchedule }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '저장 실패');
      alert('✅ 요일별 상시 클리닉 운영 시간과 질문 담당 선생님 시간표가 저장되었습니다!');
      await fetchClinicData(false);
      setActiveTab('TIMETABLE');
    } catch (err) {
      alert(`저장 실패: ${err.message}`);
    } finally {
      setSavingOperatingHours(false);
    }
  };

  // 🔄 학생 고정 클리닉 시간 변경 요청 승인 / 반려
  const handleProcessRegularRequest = async (studentId, action) => {
    let reason = '';
    if (action === 'REJECT') {
      reason = prompt('반려 사유를 입력해 주세요 (선택):') || '';
    }
    try {
      setSubmitting(true);
      const res = await fetch('/api/clinic/regular', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, studentId, reason }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '처리 실패');
      alert(action === 'APPROVE' ? '✅ 고정 클리닉 시간 변경이 승인되었습니다!' : '변경 요청이 반려되었습니다.');
      await fetchClinicData(false);
    } catch (err) {
      alert(`처리 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // 일정 목록 및 예약 데이터 불러오기
  const fetchClinicData = async (showLoading = false) => {
    try {
      if (showLoading) setLoading(true);
      const res = await fetch('/api/clinic/schedules');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '조회 실패');

      if (data.tableNotCreated) {
        setTableNotCreated(true);
        setSchedules([]);
        return;
      }

      setTableNotCreated(false);
      const fetchedList = data.schedules || [];
      setSchedules(fetchedList);
      setClinicRegulars(data.clinicRegulars || {});
      setPendingRegularRequests(data.pendingRegularRequests || []);
      if (Array.isArray(data.operatingHours) && data.operatingHours.length === 7) {
        setOperatingHours(data.operatingHours);
      }
      if (Array.isArray(data.dutySchedule) && data.dutySchedule.length > 0) {
        setDutySchedule(data.dutySchedule);
      }
      setClientCache(cacheKey, data);

      const { todayStr } = getNowKSTDateAndTime();
      const sortUpcomingFirst = (list) => {
        const up = list.filter((s) => (s.date || '') >= todayStr).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
        const pa = list.filter((s) => (s.date || '') < todayStr).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        return [...up, ...pa];
      };
      const myList = sortUpcomingFirst(
        fetchedList.filter(
          (s) => !s.teacher_id || String(s.teacher_id) === String(user?.id) || s.target_type === 'ALL'
        )
      );
      const preferredList =
        scheduleOwnerFilter === 'MINE' && myList.length > 0 ? myList : sortUpcomingFirst(fetchedList);

      if (preferredList.length > 0) {
        if (!selectedScheduleId || !preferredList.some((s) => s.id === selectedScheduleId)) {
          setSelectedScheduleId(preferredList[0].id);
        }
      } else if (fetchedList.length > 0) {
        setScheduleOwnerFilter('ALL');
        setSelectedScheduleId(fetchedList[0].id);
      } else {
        setSelectedScheduleId(null);
        if (user?.role === 'HEAD_TEACHER' || user?.role === 'ADMIN') {
          setActiveTab('CREATE');
        }
      }
    } catch (err) {
      console.error('fetchClinicData error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // ⚡ 캐시가 있다면 모달을 열자마자 0초 만에 이전 시간표를 즉시 표시! (계정별 캐시 분리)
    const cached = getClientCache(cacheKey);
    if (cached && Array.isArray(cached.schedules) && cached.schedules.length > 0) {
      setSchedules(cached.schedules);
      const myCached = cached.schedules.filter(
        (s) => !s.teacher_id || String(s.teacher_id) === String(user?.id) || s.target_type === 'ALL'
      );
      setSelectedScheduleId((myCached[0] || cached.schedules[0]).id);
      setLoading(false);
      // 백그라운드 최신 동기화
      fetchClinicData(false);
    } else {
      fetchClinicData(true);
    }
  }, [cacheKey]);

  const currentUserId = user?.id ? String(user.id) : '';
  const isDirectorOrAdmin = user?.role === 'HEAD_TEACHER' || user?.role === 'ADMIN';
  // 병행 기간(~1/10) 동안에는 일반 선생님도 다음 주 기존 일정 개설 가능, 1/11부터는 원장/관리자 전용
  const canCreateExceptionSchedule =
    isDirectorOrAdmin || getNowKSTDateAndTime().todayStr < NEW_CLINIC_START_DATE;
  const hasOtherTeacherSchedules = useMemo(
    () =>
      schedules.some(
        (s) => s.teacher_id && String(s.teacher_id) !== currentUserId && s.target_type !== 'ALL'
      ),
    [schedules, currentUserId]
  );

  // 현재 필터(내 클리닉만 vs 전체 선생님 클리닉)에 따라 보여줄 일정 목록
  // 정렬: 오늘 이후 다가오는 일정(가까운 날짜 오름차순: 오늘 -> 내일 -> 모레...) 먼저, 지난 일정은 뒤쪽(최신순)
  const visibleSchedules = useMemo(() => {
    const filtered =
      scheduleOwnerFilter === 'ALL'
        ? schedules
        : schedules.filter(
            (s) => !s.teacher_id || String(s.teacher_id) === currentUserId || s.target_type === 'ALL'
          );
    const { todayStr } = getNowKSTDateAndTime();
    const upcoming = filtered
      .filter((s) => (s.date || '') >= todayStr)
      .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const past = filtered
      .filter((s) => (s.date || '') < todayStr)
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    return [...upcoming, ...past];
  }, [schedules, scheduleOwnerFilter, currentUserId]);

  // 현재 선택된 일정
  const currentSchedule = useMemo(() => {
    return visibleSchedules.find((s) => s.id === selectedScheduleId) || visibleSchedules[0] || null;
  }, [visibleSchedules, selectedScheduleId]);

  // 👥 내 담당 학생 전체 목록 (직접 담임 OR 내 담당 반 소속) + 고정 클리닉·이번 주 추가 방문 현황 집계
  const myRosterSummary = useMemo(() => {
    const ownerClassMap = new Map();
    (classes || []).forEach((c) => {
      if (c.teacher_id && String(c.teacher_id) === currentUserId) {
        ownerClassMap.set(String(c.id), c.name);
      }
    });
    const studentClassesMap = new Map();
    (classStudents || []).forEach((cs) => {
      const cname = ownerClassMap.get(String(cs.class_id));
      if (!cname) return;
      const sid = String(cs.student_id);
      if (!studentClassesMap.has(sid)) studentClassesMap.set(sid, []);
      studentClassesMap.get(sid).push(cname);
    });

    const myStudents = (students || [])
      .filter((s) => {
        if (s.is_withdrawn || s.is_deleted) return false;
        const sid = String(s.id);
        return (
          (s.teacher_id && String(s.teacher_id) === currentUserId) ||
          studentClassesMap.has(sid) ||
          (s.class_id && ownerClassMap.has(String(s.class_id)))
        );
      })
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));

    // 향후 열려있는 일정들의 추가 방문 내역 매핑
    const { todayStr } = getNowKSTDateAndTime();
    const extraByStudent = new Map();
    (schedules || []).forEach((sched) => {
      if (!sched.date || sched.date < todayStr) return;
      (sched.bookings || []).forEach((b) => {
        if (b.status === 'CANCELLED' || b.is_main) return;
        const sid = String(b.student_id);
        if (!extraByStudent.has(sid)) extraByStudent.set(sid, []);
        extraByStudent.get(sid).push({
          id: b.id,
          date: sched.date,
          start_time: b.start_time,
          purpose: b.purpose || b.subject,
        });
      });
    });

    const rows = myStudents.map((s) => {
      const sid = String(s.id);
      const reg = clinicRegulars[s.id] || clinicRegulars[sid] || null;
      const extras = (extraByStudent.get(sid) || []).sort((a, b) =>
        (a.date || '').localeCompare(b.date || '')
      );
      return {
        student: s,
        classNames: studentClassesMap.get(sid) || [],
        regular: reg,
        extras,
        hasRegular: Boolean(reg && reg.startTime !== undefined),
      };
    });

    const bookedCount = rows.filter((r) => r.hasRegular).length;
    const unbookedRows = rows.filter((r) => !r.hasRegular);
    return {
      rows,
      totalCount: rows.length,
      bookedCount,
      unbookedCount: unbookedRows.length,
      unbookedRows,
    };
  }, [students, classes, classStudents, currentUserId, clinicRegulars, schedules]);

  const myStudentIdSet = useMemo(
    () => new Set((myRosterSummary.rows || []).map((r) => String(r.student.id))),
    [myRosterSummary.rows]
  );
  const effectiveStudentScope = myRosterSummary.totalCount > 0 ? studentScopeFilter : 'ALL';

  // 공용(학원 전체) 상시 일정 여부 및 권한 헬퍼
  const isSharedPublicSchedule = Boolean(
    currentSchedule && (!currentSchedule.teacher_id || currentSchedule.target_type === 'ALL')
  );
  const canManageSchedule = Boolean(
    currentSchedule && (isDirectorOrAdmin || !isSharedPublicSchedule)
  );
  const canManageStudentId = (studentId) => {
    if (isDirectorOrAdmin || !isSharedPublicSchedule) return true;
    return myStudentIdSet.has(String(studentId));
  };
  const canManageBooking = (booking) => {
    if (!booking) return false;
    return canManageStudentId(booking.student_id);
  };

  const filteredRosterRows = useMemo(() => {
    return myRosterSummary.rows.filter((r) => {
      if (rosterFilter === 'BOOKED' && !r.hasRegular) return false;
      if (rosterFilter === 'UNBOOKED' && r.hasRegular) return false;
      if (rosterWeekdayFilter !== 'ALL') {
        if (!r.hasRegular || String(r.regular.weekday) !== String(rosterWeekdayFilter)) return false;
      }
      if (rosterSearch.trim()) {
        const kw = rosterSearch.trim().toLowerCase();
        const nameMatch = (r.student.name || '').toLowerCase().includes(kw);
        const clsMatch = r.classNames.some((c) => c.toLowerCase().includes(kw));
        if (!nameMatch && !clsMatch) return false;
      }
      return true;
    });
  }, [myRosterSummary.rows, rosterFilter, rosterWeekdayFilter, rosterSearch]);

  // 선생님이 직접 학생 고정 클리닉 설정/수정/해제
  const handleSaveAdminRegular = async () => {
    if (!editingRegularStudent) return;
    try {
      setSubmitting(true);
      const res = await fetch('/api/clinic/regular', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ADMIN_SET',
          studentId: editingRegularStudent.student.id,
          weekday: Number(editingRegularStudent.weekday),
          startTime: editingRegularStudent.startTime,
          purpose: editingRegularStudent.purpose || 'TEST',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '저장 실패');
      setEditingRegularStudent(null);
      await fetchClinicData(false);
    } catch (err) {
      alert(`저장 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemoveAdminRegular = async (st) => {
    if (!confirm(`[${st.name}] 학생의 매주 고정 클리닉 설정을 해제하시겠습니까?`)) return;
    try {
      setSubmitting(true);
      const res = await fetch('/api/clinic/regular', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ADMIN_REMOVE', studentId: st.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '해제 실패');
      await fetchClinicData(false);
    } catch (err) {
      alert(`해제 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyRegularUnbookedList = () => {
    if (myRosterSummary.unbookedRows.length === 0) {
      return alert('🎉 모든 담당 학생이 고정 클리닉 신청을 완료했습니다!');
    }
    const lines = myRosterSummary.unbookedRows.map(
      (r, i) => `${i + 1}. ${r.student.name}${r.classNames.length > 0 ? ` (${r.classNames.join(', ')})` : ''}`
    );
    const text = `[품수학 클리닉 고정 미신청 학생 (${myRosterSummary.unbookedRows.length}명)]\n${lines.join('\n')}\n\n앱 또는 로비 태블릿에서 매주 올 요일과 도착 시간을 등록해 주세요!`;
    navigator.clipboard.writeText(text).then(
      () => alert('📋 고정 클리닉 미신청자 명단이 복사되었습니다!'),
      () => prompt('아래 내용을 복사하세요:', text)
    );
  };

  // 🎯 현재 일정의 대상 학생 목록 계산 (가나다 순 정렬)
  const scheduleTargetStudents = useMemo(() => {
    if (!currentSchedule) return [];
    const type = currentSchedule.target_type || 'TEACHER_STUDENTS';
    let list = [];

    if (type === 'STUDENTS') {
      let ids = [];
      if (Array.isArray(currentSchedule.target_student_ids)) {
        ids = currentSchedule.target_student_ids;
      } else if (typeof currentSchedule.target_student_ids === 'string') {
        try {
          ids = JSON.parse(currentSchedule.target_student_ids);
        } catch {
          ids = [currentSchedule.target_student_ids];
        }
      }
      list = students.filter((s) => ids.includes(s.id));
    } else if (type === 'CLASS') {
      let classIds = [];
      if (Array.isArray(currentSchedule.target_class_ids)) {
        classIds = currentSchedule.target_class_ids;
      } else if (typeof currentSchedule.target_class_ids === 'string') {
        try {
          classIds = JSON.parse(currentSchedule.target_class_ids);
        } catch {
          classIds = [currentSchedule.target_class_ids];
        }
      }
      if (currentSchedule.target_class_id && !classIds.includes(currentSchedule.target_class_id)) {
        classIds.push(currentSchedule.target_class_id);
      }
      if (classIds.length === 0) {
        list = students;
      } else if (classStudents && classStudents.length > 0) {
        const studentIdsInClasses = new Set(
          classStudents
            .filter((cs) => classIds.some((cid) => String(cid) === String(cs.class_id)))
            .map((cs) => cs.student_id)
        );
        list = students.filter((s) => studentIdsInClasses.has(s.id) || classIds.includes(s.class_id));
      } else {
        list = students.filter((s) => classIds.includes(s.class_id));
      }
    } else if (type === 'TEACHER_STUDENTS' && currentSchedule.teacher_id) {
      const ownerId = String(currentSchedule.teacher_id);
      const ownerClassIds = new Set(
        (classes || [])
          .filter((c) => c.teacher_id && String(c.teacher_id) === ownerId)
          .map((c) => String(c.id))
      );
      const studentIdsInOwnerClasses = new Set(
        (classStudents || [])
          .filter((cs) => ownerClassIds.has(String(cs.class_id)))
          .map((cs) => String(cs.student_id))
      );
      list = students.filter(
        (s) =>
          (s.teacher_id && String(s.teacher_id) === ownerId) ||
          studentIdsInOwnerClasses.has(String(s.id)) ||
          (s.class_id && ownerClassIds.has(String(s.class_id)))
      );
    } else {
      list = students;
    }

    return [...list].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));
  }, [currentSchedule, students, classes, classStudents]);

  // 🎯 현재 유효 예약이 있는 고유 학생 ID Set
  const bookedStudentIdSet = useMemo(() => {
    if (!currentSchedule) return new Set();
    const validBookings = (currentSchedule.bookings || []).filter((b) => b.status !== 'CANCELLED');
    return new Set(validBookings.map((b) => b.student_id));
  }, [currentSchedule]);

  // 🎯 미신청 학생 목록 (가나다 순 정렬)
  const unbookedStudents = useMemo(() => {
    return [...scheduleTargetStudents.filter((s) => !bookedStudentIdSet.has(s.id))].sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', 'ko')
    );
  }, [scheduleTargetStudents, bookedStudentIdSet]);

  // ⏱️ 실시간 재실 & 퇴실 학생 그룹 계산 (출석 시점 기준 경과 시간)
  const clinicAttendanceGroups = useMemo(() => {
    if (!currentSchedule || !currentSchedule.bookings) return { activeList: [], departedList: [] };

    const attendedBookings = (currentSchedule.bookings || []).filter(
      (b) =>
        b.status === 'ATTENDED' &&
        (effectiveStudentScope !== 'MINE' || myStudentIdSet.has(String(b.student_id)))
    );

    const studentMap = {};
    attendedBookings.forEach((b) => {
      const sId = b.student_id;
      if (!studentMap[sId]) {
        studentMap[sId] = {
          studentId: sId,
          studentName: b.users?.name || '학생',
          parentPhone: b.users?.parent_phone || '',
          bookingIds: [],
          bookings: [],
          totalDurationMins: 0,
          earliestAttendedAt: null,
          latestDepartedAt: null,
          isAllDeparted: true,
          isPaused: false,
          pausedAt: null,
          totalPauseMins: 0,
        };
      }
      studentMap[sId].bookingIds.push(b.id);
      studentMap[sId].bookings.push(b);

      const dur = (timeToMinutes(b.end_time) - timeToMinutes(b.start_time)) || 120;
      studentMap[sId].totalDurationMins += dur;

      if (b.attended_at) {
        if (!studentMap[sId].earliestAttendedAt || new Date(b.attended_at) < new Date(studentMap[sId].earliestAttendedAt)) {
          studentMap[sId].earliestAttendedAt = b.attended_at;
        }
      }
      if (b.departed_at) {
        if (!studentMap[sId].latestDepartedAt || new Date(b.departed_at) > new Date(studentMap[sId].latestDepartedAt)) {
          studentMap[sId].latestDepartedAt = b.departed_at;
        }
      } else {
        studentMap[sId].isAllDeparted = false;
      }
      if (b.paused_at) {
        studentMap[sId].isPaused = true;
        studentMap[sId].pausedAt = b.paused_at;
      }
      if (b.total_pause_minutes) {
        studentMap[sId].totalPauseMins = Math.max(studentMap[sId].totalPauseMins || 0, b.total_pause_minutes);
      }
    });

    const activeList = [];
    const departedList = [];

    Object.values(studentMap).forEach((st) => {
      let checkInStr = '';
      if (st.earliestAttendedAt) {
        checkInStr = formatTimeHHMM(st.earliestAttendedAt);
      } else if (st.bookings[0]?.start_time) {
        checkInStr = st.bookings[0].start_time;
      } else {
        const hh = String(liveNow.getHours()).padStart(2, '0');
        const mm = String(liveNow.getMinutes()).padStart(2, '0');
        checkInStr = `${hh}:${mm}`;
      }

      const checkInMins = timeToMinutes(checkInStr);
      const isPaused = Boolean(st.isPaused && st.pausedAt);
      let curOutMins = 0;
      if (isPaused) {
        curOutMins = Math.max(0, Math.round((liveNow.getTime() - new Date(st.pausedAt).getTime()) / 60000));
      }

      const totalPauseMins = st.totalPauseMins || 0;
      const effectiveTotalPause = totalPauseMins + curOutMins;

      const targetDuration = st.totalDurationMins > 0 ? st.totalDurationMins : 120;
      const expectedEndMins = checkInMins + targetDuration + effectiveTotalPause;
      const expectedEndStr = minutesToTime(expectedEndMins);

      const curMins = liveNow.getHours() * 60 + liveNow.getMinutes();
      let remainingMins;
      if (isPaused) {
        // 일시정지(외출 중) 시에는 잔여 학습 시간을 외출 직전 상태로 동결
        const pauseStartMins = timeToMinutes(formatTimeHHMM(st.pausedAt));
        const stayBeforePause = Math.max(0, (pauseStartMins - checkInMins) - totalPauseMins);
        remainingMins = Math.max(0, targetDuration - stayBeforePause);
      } else {
        remainingMins = expectedEndMins - curMins;
      }

      let checkOutStr = '';
      let actualStayMins = targetDuration;
      if (st.latestDepartedAt) {
        checkOutStr = formatTimeHHMM(st.latestDepartedAt);
        actualStayMins = Math.max(0, timeToMinutes(checkOutStr) - checkInMins - totalPauseMins);
      }

      const enriched = {
        ...st,
        checkInStr,
        expectedEndStr,
        checkOutStr,
        targetDuration,
        remainingMins,
        actualStayMins,
        isPaused,
        curOutMins,
        totalPauseMins,
        effectiveTotalPause,
      };

      if (st.isAllDeparted && st.latestDepartedAt) {
        departedList.push(enriched);
      } else {
        activeList.push(enriched);
      }
    });

    activeList.sort((a, b) => {
      if (a.isPaused !== b.isPaused) return a.isPaused ? 1 : -1;
      return a.remainingMins - b.remainingMins;
    });
    departedList.sort((a, b) => (a.studentName || '').localeCompare(b.studentName || '', 'ko'));

    return { activeList, departedList };
  }, [currentSchedule, liveNow, effectiveStudentScope, myStudentIdSet]);

  // 지난주(또는 가장 최근 주) 시간표 그대로 복사
  const handleCopyPreviousWeek = () => {
    if (!schedules || schedules.length === 0) {
      return alert('복사할 기존 클리닉 일정이 없습니다.');
    }
    const latestDate = schedules[0]?.date;
    if (!latestDate) return;
    const prevWeek = getWeekRange(latestDate);
    const prevWeekSchedules = schedules.filter((s) => prevWeek.dates.includes(s.date));
    if (prevWeekSchedules.length === 0) {
      return alert('복사할 기존 클리닉 일정이 없습니다.');
    }

    const byDayIdx = {};
    prevWeekSchedules.forEach((s) => {
      const idx = prevWeek.dates.indexOf(s.date);
      if (idx >= 0) byDayIdx[idx] = s;
    });

    setWeeklyDayConfigs((prev) =>
      prev.map((cfg) => {
        const matched = byDayIdx[cfg.dayIdx];
        if (matched) {
          return {
            ...cfg,
            enabled: true,
            startTime: matched.start_time || cfg.startTime,
            endTime: matched.end_time || cfg.endTime,
          };
        }
        return { ...cfg, enabled: false };
      })
    );
    alert(`최근 주(${formatDateWithDayKo(prevWeek.weekStart)}~) 시간표를 불러왔습니다!`);
  };

  // 신규 일정 생성 핸들러 (주간 일괄 & 하루 지정 모두 지원)
  const handleCreateSchedule = async (e) => {
    e.preventDefault();

    if (targetType === 'CLASS' && targetClassIds.length === 0 && !targetClassId) {
      return alert('대상 반을 1개 이상 선택해 주세요.');
    }
    if (targetType === 'STUDENTS' && targetStudentIds.length === 0) {
      return alert('클리닉 대상 학생을 1명 이상 선택해 주세요.');
    }

    let payload = {};
    const selectedClassIds = targetClassIds.length > 0 ? targetClassIds : (targetClassId ? [targetClassId] : []);

    if (createMode === 'WEEKLY') {
      const weekDates = getWeekRange(weekStartDate).dates;
      const enabledDays = weeklyDayConfigs
        .filter((d) => d.enabled)
        .map((d) => ({
          date: weekDates[d.dayIdx],
          startTime: d.startTime,
          endTime: d.endTime,
          title: newTitle || '클리닉 시간',
        }));
      if (enabledDays.length === 0) {
        return alert('최소 1개 이상의 요일을 선택해 주세요.');
      }
      for (const d of enabledDays) {
        if (timeToMinutes(d.endTime) <= timeToMinutes(d.startTime)) {
          return alert(`${formatDateWithDayKo(d.date)}의 종료 시간은 시작 시간보다 늦어야 합니다.`);
        }
      }
      payload = {
        mode: 'WEEKLY',
        days: enabledDays,
        title: newTitle,
        slotIntervalMinutes: 30,
        durationMinutes: 120,
        maxCapacity: isUnlimitedCapacity ? null : Number(newMaxCapacity),
        targetType,
        targetClassId: targetType === 'CLASS' ? selectedClassIds[0] || null : null,
        targetClassIds: targetType === 'CLASS' ? selectedClassIds : [],
        targetStudentIds: targetType === 'STUDENTS' ? targetStudentIds : [],
        notice: newNotice,
        sendPush: sendPushOnCreate,
      };
    } else {
      if (!newDate) return alert('날짜를 선택해 주세요.');
      payload = {
        mode: 'SINGLE',
        date: newDate,
        title: newTitle,
        startTime: newStartTime,
        endTime: newEndTime,
        slotIntervalMinutes: 30,
        durationMinutes: 120,
        maxCapacity: isUnlimitedCapacity ? null : Number(newMaxCapacity),
        targetType,
        targetClassId: targetType === 'CLASS' ? selectedClassIds[0] || null : null,
        targetClassIds: targetType === 'CLASS' ? selectedClassIds : [],
        targetStudentIds: targetType === 'STUDENTS' ? targetStudentIds : [],
        notice: newNotice,
        sendPush: sendPushOnCreate,
      };
    }

    try {
      setSubmitting(true);
      const res = await fetch('/api/clinic/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '일정 개설 실패');

      const createdCnt = data.createdCount || 1;
      alert(
        createdCnt > 1
          ? `🎉 주간 클리닉 일정 ${createdCnt}일치가 한 번에 개설되었습니다!`
          : '🎉 클리닉 일정이 성공적으로 개설되었습니다!'
      );
      setActiveTab('TIMETABLE');
      setTargetStudentIds([]);
      setTargetClassIds([]);
      setTargetClassId('');
      await fetchClinicData();
      if (data.schedule?.id) {
        setSelectedScheduleId(data.schedule.id);
      }
    } catch (err) {
      alert(`개설 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // ⚡ 0초 즉시 시간표 및 예약 상태를 갱신하는 헬퍼 함수
  const applyOptimisticScheduleUpdate = (updater) => {
    setSchedules((prevSchedules) => {
      const nextSchedules = prevSchedules.map((sched) => {
        const updatedBookings = updater(sched.bookings || []);
        const newGrid = generateTeacherTimetableGrid(
          sched.start_time,
          sched.end_time,
          updatedBookings
        );
        return {
          ...sched,
          bookings: updatedBookings,
          timetableGrid: newGrid,
        };
      });
      // 캐시도 동시 동기화
      setClientCache(cacheKey, { schedules: nextSchedules });
      return nextSchedules;
    });
  };

  // 학생 출석 상태 변경 핸들러 (⚡ 낙관적 업데이트: 클릭 즉시 0초 반응)
  const handleUpdateBookingStatus = async (bookingId, nextStatus) => {
    const prevSchedules = schedules;
    const nowIso = new Date().toISOString();

    applyOptimisticScheduleUpdate((bookings) =>
      bookings.map((b) => {
        if (b.id === bookingId) {
          return {
            ...b,
            status: nextStatus,
            attended_at: nextStatus === 'ATTENDED' ? (b.attended_at || nowIso) : null,
            departed_at: nextStatus === 'ATTENDED' ? null : b.departed_at,
          };
        }
        return b;
      })
    );

    try {
      const res = await fetch(`/api/clinic/bookings/${bookingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: nextStatus,
          attended_at: nextStatus === 'ATTENDED' ? nowIso : null,
          departed_at: nextStatus === 'ATTENDED' ? null : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '상태 변경 실패');
    } catch (err) {
      setSchedules(prevSchedules);
      alert(`상태 변경 실패: ${err.message}`);
    }
  };

  // 학생 출석 토글 핸들러 (출석 시 현재 시각 기록 및 실시간 카운트다운 시작, 취소 시 해제)
  const handleToggleAttendance = async (booking) => {
    const nextStatus = booking.status === 'ATTENDED' ? 'BOOKED' : 'ATTENDED';
    const sId = booking.student_id;
    const nowIso = new Date().toISOString();

    // 해당 일정 내 해당 학생의 모든 연관 예약 슬롯(연속 시간 등) 일괄 처리
    const studentBookings = (currentSchedule?.bookings || []).filter(
      (b) => b.student_id === sId && b.status !== 'CANCELLED'
    );
    const targetBookingIds = studentBookings.length > 0 ? studentBookings.map((b) => b.id) : [booking.id];

    const prevSchedules = schedules;

    // ⚡ 0.00초 즉시 화면 상태 낙관적 업데이트
    applyOptimisticScheduleUpdate((bookings) =>
      bookings.map((b) => {
        if (targetBookingIds.includes(b.id)) {
          return {
            ...b,
            status: nextStatus,
            attended_at: nextStatus === 'ATTENDED' ? (b.attended_at || nowIso) : null,
            departed_at: null,
          };
        }
        return b;
      })
    );

    try {
      await Promise.all(
        targetBookingIds.map((id) =>
          fetch(`/api/clinic/bookings/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              status: nextStatus,
              attended_at: nextStatus === 'ATTENDED' ? nowIso : null,
              departed_at: null,
            }),
          })
        )
      );
    } catch (err) {
      setSchedules(prevSchedules);
      alert(`출석 상태 변경 실패: ${err.message}`);
    }
  };

  // ⏸️ 학생 외출/타학원 일시정지 핸들러
  const handlePauseStudent = async (studentGroup) => {
    const nowIso = new Date().toISOString();
    const prevSchedules = schedules;

    applyOptimisticScheduleUpdate((bookings) =>
      bookings.map((b) => {
        if (studentGroup.bookingIds.includes(b.id)) {
          return { ...b, paused_at: nowIso };
        }
        return b;
      })
    );

    try {
      await Promise.all(
        studentGroup.bookingIds.map((id) =>
          fetch(`/api/clinic/bookings/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ paused_at: nowIso }),
          })
        )
      );
    } catch (err) {
      setSchedules(prevSchedules);
      alert(`외출 처리 실패: ${err.message}`);
    }
  };

  // ▶️ 학생 복귀 핸들러 (외출 시간만큼 귀가 예정 시간 자동 연장)
  const handleResumeStudent = async (studentGroup) => {
    const now = new Date();
    const pauseStart = studentGroup.pausedAt ? new Date(studentGroup.pausedAt) : now;
    const outMinutes = Math.max(0, Math.round((now.getTime() - pauseStart.getTime()) / 60000));
    const newTotalPause = (studentGroup.totalPauseMins || 0) + outMinutes;

    const prevSchedules = schedules;

    applyOptimisticScheduleUpdate((bookings) =>
      bookings.map((b) => {
        if (studentGroup.bookingIds.includes(b.id)) {
          return {
            ...b,
            paused_at: null,
            total_pause_minutes: newTotalPause,
          };
        }
        return b;
      })
    );

    try {
      await Promise.all(
        studentGroup.bookingIds.map((id) =>
          fetch(`/api/clinic/bookings/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              paused_at: null,
              total_pause_minutes: newTotalPause,
            }),
          })
        )
      );
    } catch (err) {
      setSchedules(prevSchedules);
      alert(`복귀 처리 실패: ${err.message}`);
    }
  };

  // 🚪 학생 퇴실 처리 핸들러 (퇴실 시간 기록)
  const handleDepartStudent = async (studentGroup) => {
    const nowIso = new Date().toISOString();
    const prevSchedules = schedules;

    applyOptimisticScheduleUpdate((bookings) =>
      bookings.map((b) => {
        if (studentGroup.bookingIds.includes(b.id)) {
          return { ...b, departed_at: nowIso, paused_at: null };
        }
        return b;
      })
    );

    try {
      await Promise.all(
        studentGroup.bookingIds.map((id) =>
          fetch(`/api/clinic/bookings/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ departed_at: nowIso, paused_at: null }),
          })
        )
      );
    } catch (err) {
      setSchedules(prevSchedules);
      alert(`퇴실 처리 실패: ${err.message}`);
    }
  };

  // ↩️ 학생 재입실 처리 핸들러 (퇴실 상태 취소)
  const handleReenterStudent = async (studentGroup) => {
    const prevSchedules = schedules;

    applyOptimisticScheduleUpdate((bookings) =>
      bookings.map((b) => {
        if (studentGroup.bookingIds.includes(b.id)) {
          return { ...b, departed_at: null };
        }
        return b;
      })
    );

    try {
      await Promise.all(
        studentGroup.bookingIds.map((id) =>
          fetch(`/api/clinic/bookings/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ departed_at: null }),
          })
        )
      );
    } catch (err) {
      setSchedules(prevSchedules);
      alert(`재입실 처리 실패: ${err.message}`);
    }
  };

  // ❌ 학생 출석 취소 (예약 상태로 복구)
  const handleCancelAttendanceForStudent = async (studentGroup) => {
    if (!confirm(`[${studentGroup.studentName}] 학생의 출석 상태를 취소(예약 상태로 복구)하시겠습니까?`)) return;
    const prevSchedules = schedules;

    applyOptimisticScheduleUpdate((bookings) =>
      bookings.map((b) => {
        if (studentGroup.bookingIds.includes(b.id)) {
          return {
            ...b,
            status: 'BOOKED',
            attended_at: null,
            departed_at: null,
            paused_at: null,
            total_pause_minutes: 0,
          };
        }
        return b;
      })
    );

    try {
      await Promise.all(
        studentGroup.bookingIds.map((id) =>
          fetch(`/api/clinic/bookings/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              status: 'BOOKED',
              attended_at: null,
              departed_at: null,
              paused_at: null,
              total_pause_minutes: 0,
            }),
          })
        )
      );
    } catch (err) {
      setSchedules(prevSchedules);
      alert(`출석 취소 실패: ${err.message}`);
    }
  };

  // ✏️ 학생 출석(등원) 시간 직접 수정 핸들러
  const handleEditCheckInTime = async (studentGroup) => {
    const input = prompt(
      `[${studentGroup.studentName}] 학생의 등원(출석) 시간을 입력해주세요.\n(예: 10:05, 14:30)`,
      studentGroup.checkInStr || '10:00'
    );
    if (!input) return;
    const trimmed = input.trim();
    const timeRegex = /^([01]?\d|2[0-3]):([0-5]\d)$/;
    if (!timeRegex.test(trimmed)) {
      alert('올바른 시간 형식(HH:MM)으로 입력해주세요. (예: 10:05)');
      return;
    }

    const [hh, mm] = trimmed.split(':').map((v) => v.padStart(2, '0'));
    const baseDate = currentSchedule?.date || new Date().toISOString().slice(0, 10);
    const newDateObj = new Date(`${baseDate}T${hh}:${mm}:00`);
    const newAttendedAt = isNaN(newDateObj.getTime()) ? new Date().toISOString() : newDateObj.toISOString();

    const prevSchedules = schedules;
    applyOptimisticScheduleUpdate((bookings) =>
      bookings.map((b) => {
        if (studentGroup.bookingIds.includes(b.id)) {
          return { ...b, attended_at: newAttendedAt };
        }
        return b;
      })
    );

    try {
      await Promise.all(
        studentGroup.bookingIds.map((id) =>
          fetch(`/api/clinic/bookings/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ attended_at: newAttendedAt }),
          })
        )
      );
    } catch (err) {
      setSchedules(prevSchedules);
      alert(`시간 수정 실패: ${err.message}`);
    }
  };

  // 예약 취소 핸들러 (⚡ 0초 즉시 화면에서 제거)
  const handleDeleteBooking = async (bookingId, studentName) => {
    if (!confirm(`[${studentName}] 학생의 클리닉 예약을 취소하시겠습니까?`)) return;

    const prevSchedules = schedules;

    // ⚡ 0초 만에 화면에서 즉시 제거
    applyOptimisticScheduleUpdate((bookings) =>
      bookings.filter((b) => b.id !== bookingId)
    );

    try {
      const res = await fetch(`/api/clinic/bookings/${bookingId}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '취소 실패');
    } catch (err) {
      setSchedules(prevSchedules);
      alert(`취소 실패: ${err.message}`);
    }
  };

  // 일정 마감/오픈 토글
  const handleToggleScheduleActive = async () => {
    if (!currentSchedule) return;
    const nextActive = !currentSchedule.is_active;
    const actionLabel = nextActive ? '다시 오픈' : '신청 마감';

    if (!confirm(`[${currentSchedule.date}] 클리닉을 ${actionLabel} 처리하시겠습니까?`)) return;

    try {
      const res = await fetch(`/api/clinic/schedules/${currentSchedule.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: nextActive }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '처리 실패');

      alert(`클리닉 일정이 ${actionLabel}되었습니다.`);
      await fetchClinicData();
    } catch (err) {
      alert(`처리 실패: ${err.message}`);
    }
  };

  // 일정 영구 삭제
  const handleDeleteSchedule = async () => {
    if (!currentSchedule) return;
    if (!confirm(`⚠️ [${currentSchedule.date}] 클리닉 일정과 모든 학생 예약 내역을 영구 삭제하시겠습니까?`)) return;

    try {
      const res = await fetch(`/api/clinic/schedules/${currentSchedule.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '삭제 실패');

      alert('클리닉 일정이 삭제되었습니다.');
      await fetchClinicData();
    } catch (err) {
      alert(`삭제 실패: ${err.message}`);
    }
  };

  // 🎯 학생 대리 등록 모달 열기 핸들러 (선택 학생의 기존 예약 불러오기 또는 기본 2시간)
  const handleOpenProxyModal = (studentId = '') => {
    const sId = studentId || (unbookedStudents[0]?.id || students[0]?.id || '');
    setProxyStudentId(sId);
    setProxySubject('');

    const existing = (currentSchedule?.bookings || []).filter(
      (b) => b.student_id === sId && b.status !== 'CANCELLED'
    );
    if (existing.length > 0) {
      const blocks = [];
      let exSub = '';
      existing.forEach((b) => {
        const startM = timeToMinutes(b.start_time);
        const endM = timeToMinutes(b.end_time);
        for (let m = startM; m < endM; m += 30) {
          blocks.push(minutesToTime(m));
        }
        if (b.subject && !exSub) exSub = b.subject;
      });
      setProxySelectedBlocks([...new Set(blocks)]);
      if (exSub) setProxySubject(exSub);
    } else {
      const initStartM = timeToMinutes(currentSchedule?.start_time || '10:00');
      const schedEndM = timeToMinutes(currentSchedule?.end_time || '18:00');
      const blocks = [];
      for (let m = initStartM; m < Math.min(initStartM + 120, schedEndM); m += 30) {
        blocks.push(minutesToTime(m));
      }
      setProxySelectedBlocks(blocks.length > 0 ? blocks : [currentSchedule?.start_time || '10:00']);
    }
    setShowAddStudentModal(true);
  };

  const handleProxyStudentChange = (sId) => {
    setProxyStudentId(sId);
    const existing = (currentSchedule?.bookings || []).filter(
      (b) => b.student_id === sId && b.status !== 'CANCELLED'
    );
    if (existing.length > 0) {
      const blocks = [];
      let exSub = '';
      existing.forEach((b) => {
        const startM = timeToMinutes(b.start_time);
        const endM = timeToMinutes(b.end_time);
        for (let m = startM; m < endM; m += 30) {
          blocks.push(minutesToTime(m));
        }
        if (b.subject && !exSub) exSub = b.subject;
      });
      setProxySelectedBlocks([...new Set(blocks)]);
      if (exSub) setProxySubject(exSub);
    }
  };

  // 대리 등록 시 30분 단위 블록 및 현황
  const proxyIntervals = useMemo(() => {
    if (!currentSchedule) return [];
    return generateIntervalsWithAvailability(
      currentSchedule.start_time,
      currentSchedule.end_time,
      currentSchedule.bookings || [],
      currentSchedule.max_capacity,
      proxyStudentId || user.id
    );
  }, [currentSchedule, proxyStudentId, user.id]);

  const proxyRanges = useMemo(() => {
    return blocksToRanges(proxySelectedBlocks);
  }, [proxySelectedBlocks]);

  const proxyTotalMinutes = useMemo(() => {
    return proxyRanges.reduce((acc, r) => acc + (r.durationMinutes || 0), 0);
  }, [proxyRanges]);

  const proxySummaryText = useMemo(() => {
    return formatRangesSummary(proxyRanges);
  }, [proxyRanges]);

  const handleToggleProxyBlock = (blockStartTime) => {
    setProxySelectedBlocks((prev) => {
      if (prev.includes(blockStartTime)) {
        return prev.filter((t) => t !== blockStartTime);
      } else {
        return [...prev, blockStartTime];
      }
    });
  };

  // 선생님 대리 학생 등록 submit
  const handleProxyAddStudent = async (e) => {
    e.preventDefault();
    if (!proxyStudentId) return alert('배정할 학생을 선택해 주세요.');
    if (!currentSchedule) return;
    if (proxyRanges.length === 0 || proxyTotalMinutes <= 0) {
      return alert('배정할 시간 블록을 1개 이상 선택해 주세요.');
    }

    try {
      setSubmitting(true);
      const res = await fetch('/api/clinic/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'ARRIVAL',
          scheduleId: currentSchedule.id,
          studentId: proxyStudentId,
          startTime: proxySelectedBlocks[0],
          purpose: proxyPurpose,
          memo: proxySubject,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '배정 실패');

      alert('학생이 성공적으로 클리닉에 배정되었습니다.');
      setShowAddStudentModal(false);
      setProxyStudentId('');
      setProxySubject('');
      setProxySelectedBlocks([]);
      await fetchClinicData();
    } catch (err) {
      alert(`배정 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // 🎯 학생 시간 변경 승인 핸들러
  const handleApproveReschedule = async (reqItem) => {
    const studentName = students.find((s) => s.id === reqItem.student_id)?.name || reqItem.user?.name || '학생';
    const reqSummary = formatRangesSummary(reqItem.requested_ranges);
    if (!confirm(`[${studentName}] 학생의 시간 변경 요청을 승인하시겠습니까?\n\n변경 시간: ${reqSummary}\n사유: ${reqItem.reason}`)) {
      return;
    }

    try {
      setSubmitting(true);
      const res = await fetch(`/api/clinic/reschedule/${reqItem.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'APPROVE' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '승인 실패');

      alert(`🎉 [${studentName}] 학생의 클리닉 시간 변경이 승인되어 적용되었습니다!`);
      await fetchClinicData();
    } catch (err) {
      alert(`승인 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // 🎯 학생 시간 변경 반려 핸들러
  const handleRejectReschedule = async (reqItem) => {
    const studentName = students.find((s) => s.id === reqItem.student_id)?.name || reqItem.user?.name || '학생';
    const rejectReason = prompt(`[${studentName}] 학생의 시간 변경 요청을 반려하시겠습니까?\n반려 사유를 입력해 주세요 (학생에게 알림 전송):`, '학원 일정 및 정원 사유로 시간 변경이 어렵습니다.');
    if (rejectReason === null) return; // 취소

    try {
      setSubmitting(true);
      const res = await fetch(`/api/clinic/reschedule/${reqItem.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'REJECT', rejectReason }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '반려 실패');

      alert(`⚠️ [${studentName}] 학생의 시간 변경 요청이 반려되었습니다.`);
      await fetchClinicData();
    } catch (err) {
      alert(`반려 실패: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  // 카카오톡/단톡방 공유용 텍스트 복사 (학생별 그룹핑 및 통합 시간 출력)
  const handleCopyKakaoSummary = () => {
    if (!currentSchedule) return;
    const bookings = (currentSchedule.bookings || []).filter((b) => b.status !== 'CANCELLED');

    // 학생별로 그룹화
    const studentMap = new Map();
    bookings.forEach((b) => {
      const sId = b.student_id;
      if (!studentMap.has(sId)) {
        studentMap.set(sId, {
          name: b.users?.name || '학생',
          bookings: [],
          subjects: [],
        });
      }
      const entry = studentMap.get(sId);
      entry.bookings.push(b);
      if (b.subject && !entry.subjects.includes(b.subject)) {
        entry.subjects.push(b.subject);
      }
    });

    const studentList = Array.from(studentMap.values());
    studentList.sort((a, b) => {
      const minA = Math.min(...a.bookings.map((x) => timeToMinutes(x.start_time)));
      const minB = Math.min(...b.bookings.map((x) => timeToMinutes(x.start_time)));
      return minA - minB;
    });

    let text = `[품수학 ⏰ ${currentSchedule.date} 클리닉 시간표]\n`;
    text += `운영시간: ${currentSchedule.start_time} ~ ${currentSchedule.end_time}\n`;
    text += `총 신청 인원: ${studentList.length}명\n\n`;

    studentList.forEach((s) => {
      const arrivalLines = s.bookings
        .sort((a, b) => timeToMinutes(a.start_time) - timeToMinutes(b.start_time))
        .map((b) => {
          const pInfo = getClinicPurposeInfo(b.purpose || b.subject);
          return `${b.start_time} 도착 (${pInfo.label}${b.is_main ? '·고정' : '·추가'})`;
        });
      text += `▪️ ${s.name} : ${arrivalLines.join(', ')}\n`;
    });

    if (currentSchedule.notice) {
      text += `\n📝 안내사항: ${currentSchedule.notice}`;
    }

    navigator.clipboard.writeText(text).then(() => {
      alert('💬 카카오톡 단톡방 공유용 클리닉 시간표가 복사되었습니다!\n원하는 곳에 붙여넣기(Ctrl+V) 하세요.');
    }).catch(() => {
      prompt('아래 내용을 복사하세요:', text);
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto animate-in fade-in duration-150">
      <div className="bg-white w-full max-w-4xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden my-auto flex flex-col max-h-[92vh]">
        
        {/* 상단 헤더 (모바일 컴팩트) */}
        <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white p-4 sm:p-5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-lg sm:text-xl">
              ⏰
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
                <span>클리닉 시간표 및 예약 관리</span>
                <span className="text-[11px] bg-indigo-500 text-white px-2 py-0.5 rounded-full font-bold hidden sm:inline-block">
                  30분 단위 자유 선택제
                </span>
              </h2>
              <p className="text-[11px] sm:text-xs text-indigo-200 mt-0.5">
                클리닉 일정을 개설하고 학생들의 실시간 예약 현황 및 출결을 관리합니다.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1.5 rounded-xl hover:bg-white/10 transition text-lg"
          >
            ✕
          </button>
        </div>

        {/* 탭 네비게이션 */}
        <div className="flex border-b border-slate-200 bg-slate-50/80 px-4 sm:px-6 pt-3 gap-2 shrink-0">
          <button
            onClick={() => setActiveTab('TIMETABLE')}
            className={`px-4 py-2.5 rounded-t-2xl font-black text-xs sm:text-sm transition flex items-center gap-1.5 ${
              activeTab === 'TIMETABLE'
                ? 'bg-white text-indigo-950 border-t-2 border-indigo-600 shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <span>📊</span>
            <span>실시간 시간표 & 예약 현황</span>
            {schedules.length > 0 && (
              <span className="text-[11px] bg-indigo-100 text-indigo-800 px-1.5 py-0.2 rounded-full">
                {schedules.length}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('ROSTER')}
            className={`px-4 py-2.5 rounded-t-2xl font-black text-xs sm:text-sm transition flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'ROSTER'
                ? 'bg-white text-indigo-950 border-t-2 border-indigo-600 shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <span>👥</span>
            <span>내 담당 학생 현황</span>
            {myRosterSummary.unbookedCount > 0 && (
              <span className="text-[11px] bg-rose-100 text-rose-700 px-1.5 py-0.2 rounded-full font-black">
                미신청 {myRosterSummary.unbookedCount}
              </span>
            )}
          </button>
          {canCreateExceptionSchedule && (
            <button
              onClick={() => setActiveTab('CREATE')}
              className={`px-4 py-2.5 rounded-t-2xl font-black text-xs sm:text-sm transition flex items-center gap-1.5 ${
                activeTab === 'CREATE'
                  ? 'bg-white text-indigo-950 border-t-2 border-indigo-600 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <span>➕</span>
              <span>
                {getNowKSTDateAndTime().todayStr < NEW_CLINIC_START_DATE
                  ? '기존 일정 개설 (~1/10)'
                  : '예외 일정 추가 개설'}
              </span>
            </button>
          )}
          {isDirectorOrAdmin && (
            <button
              onClick={() => setActiveTab('OPERATING_HOURS')}
              className={`px-4 py-2.5 rounded-t-2xl font-black text-xs sm:text-sm transition flex items-center gap-1.5 ${
                activeTab === 'OPERATING_HOURS'
                  ? 'bg-white text-indigo-950 border-t-2 border-indigo-600 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <span>⚙️</span>
              <span>상시 운영 시간</span>
            </button>
          )}
        </div>

        {/* 바디 컨텐츠 */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-6">
          
          {/* ⚠️ DB 테이블 미생성 알림 */}
          {tableNotCreated && (
            <div className="bg-amber-50 border border-amber-200 p-4 rounded-2xl text-amber-900 text-xs space-y-2">
              <div className="font-black flex items-center gap-1.5">
                <span>⚠️</span>
                <span>Supabase DB에 clinic_schedules 테이블이 아직 생성되지 않았습니다.</span>
              </div>
              <p className="text-amber-800 leading-relaxed">
                `scripts/clinic_schema.sql` 스크립트를 Supabase SQL Editor에서 실행하시면 즉시 데이터 저장이 활성화됩니다.
              </p>
            </div>
          )}

          {/* 1️⃣ 탭 1: 실시간 시간표 및 현황 */}
          {activeTab === 'TIMETABLE' && (
            <div className="space-y-5">
              {loading ? (
                <div className="py-16 text-center text-sm font-bold text-slate-400">
                  클리닉 시간표를 불러오는 중입니다...
                </div>
              ) : schedules.length === 0 ? (
                <div className="py-16 text-center space-y-3 bg-slate-50 rounded-3xl border border-dashed border-slate-300">
                  <div className="text-3xl">📅</div>
                  <p className="text-sm font-bold text-slate-600">개설된 클리닉 일정이 없습니다.</p>
                  {isDirectorOrAdmin && (
                    <button
                      onClick={() => setActiveTab('CREATE')}
                      className="text-xs bg-indigo-600 hover:bg-indigo-700 text-white font-black px-4 py-2 rounded-xl shadow-xs transition"
                    >
                      + 새 클리닉 일정 개설하기
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {/* 원장/관리자: 내 클리닉만 vs 전체 선생님 클리닉 전환 토글 */}
                  {isDirectorOrAdmin && hasOtherTeacherSchedules && (
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
                        <button
                          type="button"
                          onClick={() => {
                            setScheduleOwnerFilter('MINE');
                            const firstMine = schedules.find(
                              (s) =>
                                !s.teacher_id ||
                                String(s.teacher_id) === String(user?.id) ||
                                s.target_type === 'ALL'
                            );
                            if (firstMine) setSelectedScheduleId(firstMine.id);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-black transition cursor-pointer ${
                            scheduleOwnerFilter === 'MINE'
                              ? 'bg-indigo-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          👤 내 클리닉만 ({
                            schedules.filter(
                              (s) =>
                                !s.teacher_id ||
                                String(s.teacher_id) === String(user?.id) ||
                                s.target_type === 'ALL'
                            ).length
                          })
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setScheduleOwnerFilter('ALL');
                            if (schedules[0]) setSelectedScheduleId(schedules[0].id);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-black transition cursor-pointer ${
                            scheduleOwnerFilter === 'ALL'
                              ? 'bg-indigo-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          🏫 전체 선생님 클리닉 ({schedules.length})
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 날짜 선택 칩 리스트 */}
                  {visibleSchedules.length === 0 ? (
                    <div className="py-12 text-center space-y-3 bg-slate-50 rounded-3xl border border-dashed border-slate-300">
                      <div className="text-3xl">📅</div>
                      <p className="text-sm font-bold text-slate-600">
                        내가 개설한 클리닉 일정이 아직 없습니다.
                      </p>
                      {isDirectorOrAdmin && (
                        <button
                          onClick={() => setActiveTab('CREATE')}
                          className="text-xs bg-indigo-600 hover:bg-indigo-700 text-white font-black px-4 py-2 rounded-xl shadow-xs transition cursor-pointer"
                        >
                          + 새 클리닉 일정 개설하기
                        </button>
                      )}
                    </div>
                  ) : (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {visibleSchedules.map((s) => {
                      const uniqueCount = new Set(
                        (s.bookings || []).filter((b) => b.status !== 'CANCELLED').map((b) => b.student_id)
                      ).size;
                      const isActiveChip = currentSchedule?.id === s.id;
                      return (
                        <button
                          key={s.id}
                          onClick={() => setSelectedScheduleId(s.id)}
                          className={`px-3.5 py-2 rounded-xl text-xs font-black whitespace-nowrap transition flex items-center gap-1.5 cursor-pointer ${
                            isActiveChip
                              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/20'
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200'
                          }`}
                        >
                          <span>📅</span>
                          {s.date === getNowKSTDateAndTime().todayStr && (
                            <span className="text-[10px] bg-emerald-400 text-slate-950 px-1.5 py-0.2 rounded font-black">
                              오늘
                            </span>
                          )}
                          <span>
                            {formatDateWithDayKo(s.date)} ({s.title})
                            {scheduleOwnerFilter === 'ALL' && s.teacher_name ? ` · ${s.teacher_name}` : ''}
                          </span>
                          <span className={`text-[10px] px-1.5 py-0.2 rounded-md ${
                            isActiveChip
                              ? 'bg-indigo-800 text-white'
                              : 'bg-white text-slate-600'
                          }`}>
                            {uniqueCount}명
                          </span>
                          {!s.is_active && (
                            <span className="text-[10px] bg-rose-500 text-white px-1.5 rounded">마감</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  )}

                  {/* 🔄 학생 고정 클리닉 변경 / 이번 주 1회 이동 요청 승인 배너 */}
                  {pendingRegularRequests.length > 0 && (
                    <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 space-y-2.5">
                      <div className="text-xs sm:text-sm font-black text-amber-950 flex items-center gap-1.5">
                        <span>🔄</span>
                        <span>클리닉 변경 · 이번 주 1회 이동 요청 ({pendingRegularRequests.length}건)</span>
                      </div>
                      <div className="space-y-2">
                        {pendingRegularRequests.map((reqItem) => {
                          const isOneTime = reqItem.requestType === 'ONE_TIME';
                          const curText = isOneTime
                            ? reqItem.fromDate
                              ? `${formatDateWithDayKo(reqItem.fromDate)} ${reqItem.fromStartTime || ''}`
                              : reqItem.current
                              ? `매주 ${WEEKDAY_LABELS_KO[Number(reqItem.current.weekday)]}요일 ${reqItem.current.startTime}`
                              : '고정 예약'
                            : reqItem.current
                            ? `매주 ${WEEKDAY_LABELS_KO[Number(reqItem.current.weekday)]}요일 ${reqItem.current.startTime}`
                            : '미등록';
                          const nextText = isOneTime
                            ? `${formatDateWithDayKo(reqItem.toDate)} ${reqItem.toStartTime} (이번 주 1회만 이동 · 다음 주 유지)`
                            : reqItem.requested
                            ? `매주 ${WEEKDAY_LABELS_KO[Number(reqItem.requested.weekday)]}요일 ${reqItem.requested.startTime} (${getClinicPurposeInfo(reqItem.requested.purpose).label})`
                            : '';
                          return (
                            <div
                              key={reqItem.studentId}
                              className="bg-white rounded-xl border border-amber-200 p-3 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div className="text-xs space-y-1">
                                <div className="font-black text-slate-900 flex items-center gap-1.5 flex-wrap">
                                  <span
                                    className={`text-[10px] px-2 py-0.5 rounded-full font-black ${
                                      isOneTime
                                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                        : 'bg-amber-100 text-amber-800 border border-amber-200'
                                    }`}
                                  >
                                    {isOneTime ? '📅 이번 주 1회 이동' : '🔁 매주 고정 변경'}
                                  </span>
                                  <span>👤 {reqItem.studentName} 학생 ·</span>
                                  <span className="text-slate-500">{curText}</span>
                                  <span>→</span>
                                  <span className={isOneTime ? 'text-emerald-700' : 'text-indigo-700'}>
                                    {nextText}
                                  </span>
                                </div>
                                <div className="text-slate-600 font-semibold">사유: {reqItem.reason}</div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={submitting}
                                  onClick={() => handleProcessRegularRequest(reqItem.studentId, 'APPROVE')}
                                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer"
                                >
                                  ✓ 승인
                                </button>
                                <button
                                  type="button"
                                  disabled={submitting}
                                  onClick={() => handleProcessRegularRequest(reqItem.studentId, 'REJECT')}
                                  className="px-3 py-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 text-xs font-black cursor-pointer"
                                >
                                  반려
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {currentSchedule && (
                    <div className="bg-slate-50/80 rounded-3xl p-4 sm:p-5 border border-slate-200 space-y-4">
                      {/* 🕒 시간대별 등원 예정 + 현재 실제 재실 인원 요약 바 */}
                      {Array.isArray(currentSchedule.hourlyOccupancy) &&
                        currentSchedule.hourlyOccupancy.length > 0 && (
                          <div className="bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center gap-2">
                            <span className="text-xs font-black px-2.5 py-1 rounded-xl bg-emerald-600 text-white shrink-0">
                              🟢 현재 실제 재실:{' '}
                              {(currentSchedule.bookings || []).filter(
                                (b) => b.status === 'ATTENDED' && !b.departed_at
                              ).length}
                              명
                            </span>
                            <span className="text-xs font-black text-indigo-900 shrink-0">
                              🕒 시간대별 등원 예정:
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {currentSchedule.hourlyOccupancy.map((h) => (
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
                                  {h.hourLabel} {h.arrivals}명
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      
                      {/* 선택된 클리닉 일정 요약 헤더 및 컨트롤 바 */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-base sm:text-lg font-black text-slate-900">
                              {currentSchedule.date} {currentSchedule.title}
                            </h3>
                            <span className="text-xs bg-blue-100 text-blue-800 font-extrabold px-2.5 py-0.5 rounded-lg border border-blue-200">
                              ⏰ {currentSchedule.start_time} ~ {currentSchedule.end_time}
                            </span>
                            <span className={`text-xs font-extrabold px-2.5 py-0.5 rounded-lg border ${
                              currentSchedule.max_capacity
                                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            }`}>
                              {currentSchedule.max_capacity ? `👤 타임당 최대 ${currentSchedule.max_capacity}명` : '👥 무제한 수용'}
                            </span>
                            {currentSchedule.teacher_name && (
                              <span className="text-xs bg-slate-100 text-slate-700 font-extrabold px-2.5 py-0.5 rounded-lg border border-slate-200">
                                👨‍🏫 개설: {currentSchedule.teacher_name}
                              </span>
                            )}
                            <span className="text-xs bg-purple-50 text-purple-800 font-extrabold px-2.5 py-0.5 rounded-lg border border-purple-200">
                              🎯 대상:{' '}
                              {currentSchedule.target_type === 'ALL'
                                ? '학원 전체 원생'
                                : currentSchedule.target_type === 'CLASS'
                                ? `반 (${
                                    Array.isArray(currentSchedule.target_class_ids) && currentSchedule.target_class_ids.length > 0
                                      ? currentSchedule.target_class_ids
                                          .map((id) => classes.find((c) => c.id === id)?.name)
                                          .filter(Boolean)
                                          .join(', ') || '지정 반'
                                      : classes.find((c) => c.id === currentSchedule.target_class_id)?.name || '지정 반'
                                  })`
                                : currentSchedule.target_type === 'STUDENTS'
                                ? `지정 학생 (${scheduleTargetStudents.length > 0 ? scheduleTargetStudents.length : (Array.isArray(currentSchedule.target_student_ids) ? currentSchedule.target_student_ids.length : 0)}명)`
                                : '내 담당 학생'}
                            </span>
                          </div>
                          {currentSchedule.notice && (
                            <p className="text-xs text-slate-600 font-semibold mt-1">
                              📝 전달 공지: {currentSchedule.notice}
                            </p>
                          )}
                        </div>

                        {/* 액션 버튼 그룹 */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            onClick={() => handleOpenProxyModal()}
                            className="text-xs bg-indigo-600 hover:bg-indigo-700 text-white font-black px-3 py-1.5 rounded-xl shadow-xs transition active:scale-95"
                          >
                            + 학생 직접 배정
                          </button>
                          <button
                            onClick={handleCopyKakaoSummary}
                            className="text-xs bg-amber-300 hover:bg-amber-400 text-amber-950 font-black px-3 py-1.5 rounded-xl shadow-xs transition active:scale-95"
                            title="단톡방 공지 텍스트 복사"
                          >
                            📋 명단 복사
                          </button>
                          {canManageSchedule && (
                            <>
                              <button
                                onClick={handleToggleScheduleActive}
                                className="text-xs bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold px-2.5 py-1.5 rounded-xl transition"
                              >
                                {currentSchedule.is_active ? '🔒 마감하기' : '🔓 다시 열기'}
                              </button>
                              <button
                                onClick={handleDeleteSchedule}
                                className="text-xs bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold px-2 py-1.5 rounded-xl transition border border-rose-200"
                                title="일정 삭제"
                              >
                                🗑️
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* 현황 요약 및 뷰 모드 토글 바 */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white p-3 rounded-2xl border border-slate-200">
                        <div className="flex items-center gap-2 text-xs font-black flex-wrap">
                          <span className="flex items-center gap-1.5 bg-indigo-50 text-indigo-900 border border-indigo-200 px-3 py-1 rounded-xl">
                            <span>👥 오늘 예약:</span>
                            <span className="text-indigo-600 font-black text-sm">{bookedStudentIdSet.size}명</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setRosterFilter('UNBOOKED');
                              setActiveTab('ROSTER');
                            }}
                            className="flex items-center gap-1.5 bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-200 px-3 py-1 rounded-xl transition cursor-pointer"
                            title="내 담당 학생 중 주간 고정 클리닉을 아직 등록하지 않은 인원 보기"
                          >
                            <span>⚠️ 고정 미신청:</span>
                            <span className="text-amber-700 font-black text-sm">
                              {myRosterSummary.unbookedCount}명 →
                            </span>
                          </button>
                        </div>

                        <div className="flex items-center gap-2 flex-wrap shrink-0">
                          {myRosterSummary.totalCount > 0 && (
                            <div className="flex items-center bg-indigo-50/80 p-0.5 rounded-xl text-xs font-black border border-indigo-200/80">
                              <button
                                type="button"
                                onClick={() => setStudentScopeFilter('MINE')}
                                className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                                  effectiveStudentScope === 'MINE'
                                    ? 'bg-indigo-600 text-white shadow-xs'
                                    : 'text-indigo-800 hover:text-indigo-950'
                                }`}
                              >
                                👤 내 담당 학생만
                              </button>
                              <button
                                type="button"
                                onClick={() => setStudentScopeFilter('ALL')}
                                className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                                  effectiveStudentScope === 'ALL'
                                    ? 'bg-indigo-600 text-white shadow-xs'
                                    : 'text-indigo-800 hover:text-indigo-950'
                                }`}
                              >
                                🏫 전체 학생
                              </button>
                            </div>
                          )}

                          <div className="flex items-center bg-slate-100 p-0.5 rounded-xl text-xs font-black shrink-0">
                            <button
                              onClick={() => setViewMode('TIMELINE')}
                              className={`px-3 py-1 rounded-lg transition ${
                                viewMode === 'TIMELINE' ? 'bg-white text-indigo-950 shadow-xs' : 'text-slate-600'
                              }`}
                            >
                              📊 30분 타임라인
                            </button>
                            <button
                              onClick={() => setViewMode('LIST')}
                              className={`px-3 py-1 rounded-lg transition ${
                                viewMode === 'LIST' ? 'bg-white text-indigo-950 shadow-xs' : 'text-slate-600'
                              }`}
                            >
                              📋 예약자 명단
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* 📩 학생 시간 변경 승인 대기 목록 패널 */}
                      {currentSchedule.rescheduleRequests && currentSchedule.rescheduleRequests.length > 0 && (
                        <div className="bg-purple-50/90 border-2 border-purple-300 rounded-2xl p-4 space-y-3 shadow-xs animate-in fade-in">
                          <div className="flex items-center justify-between flex-wrap gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-base">📩</span>
                              <h4 className="text-xs sm:text-sm font-black text-purple-950">
                                학생 시간 변경 승인 요청 ({currentSchedule.rescheduleRequests.length}건 대기 중)
                              </h4>
                            </div>
                            <span className="text-[11px] bg-purple-200 text-purple-900 font-bold px-2.5 py-0.5 rounded-full">
                              승인 시 예약 시간 자동 변경
                            </span>
                          </div>

                          <div className="space-y-2.5">
                            {currentSchedule.rescheduleRequests.map((req) => {
                              const student = students.find((s) => s.id === req.student_id) || req.user || { name: '학생' };
                              const curSummary = formatRangesSummary(req.current_ranges);
                              const reqSummary = formatRangesSummary(req.requested_ranges);

                              return (
                                <div
                                  key={req.id}
                                  className="bg-white p-3.5 sm:p-4 rounded-2xl border border-purple-200 shadow-2xs space-y-2.5"
                                >
                                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="text-xs sm:text-sm font-black text-slate-900">
                                        👤 {student.name}
                                      </span>
                                      {student.class_name && (
                                        <span className="text-[10.5px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-md font-bold">
                                          {student.class_name}
                                        </span>
                                      )}
                                      <span className="text-[11px] text-slate-400 font-normal">
                                        {student.parent_phone || ''}
                                      </span>
                                    </div>

                                    {/* 승인 / 반려 버튼 */}
                                    <div className="flex items-center gap-1.5 self-end sm:self-auto">
                                      <button
                                        type="button"
                                        disabled={submitting}
                                        onClick={() => handleApproveReschedule(req)}
                                        className="text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-black px-3 py-1.5 rounded-xl shadow-xs transition active:scale-95 flex items-center gap-1 disabled:opacity-50"
                                      >
                                        <span>✅</span>
                                        <span>승인 (시간 변경)</span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={submitting}
                                        onClick={() => handleRejectReschedule(req)}
                                        className="text-xs bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold px-2.5 py-1.5 rounded-xl transition active:scale-95 disabled:opacity-50"
                                      >
                                        <span>❌</span>
                                        <span>반려</span>
                                      </button>
                                    </div>
                                  </div>

                                  {/* 시간 비교 */}
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1 border-t border-slate-100">
                                    <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                                      <span className="text-[10.5px] font-bold text-slate-500 block mb-0.5">기존 예약 시간:</span>
                                      <span className="font-mono font-bold text-slate-600 line-through">
                                        {curSummary || '없음'}
                                      </span>
                                    </div>
                                    <div className="bg-indigo-50/70 p-2.5 rounded-xl border border-indigo-200">
                                      <span className="text-[10.5px] font-bold text-indigo-700 block mb-0.5">변경 희망 시간:</span>
                                      <span className="font-mono font-black text-indigo-900">
                                        {reqSummary}
                                      </span>
                                    </div>
                                  </div>

                                  {/* 학생 작성 변경 사유 */}
                                  <div className="bg-amber-50/80 p-2.5 rounded-xl border border-amber-200 text-xs">
                                    <span className="font-bold text-amber-900 mr-1.5">📝 학생 변경 사유:</span>
                                    <span className="text-slate-800 font-semibold">{req.reason}</span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* ⏱️ 실시간 재실 & 등원 경과 시간 패널 */}
                      <div className="bg-gradient-to-br from-indigo-50/90 via-slate-50 to-blue-50/60 border-2 border-indigo-200 rounded-3xl p-4 sm:p-5 shadow-sm space-y-4">
                        <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-indigo-100">
                          <div className="flex items-center gap-2.5">
                            <span className="text-xl">⏱️</span>
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <h4 className="text-sm sm:text-base font-black text-slate-900">
                                  실시간 재실 현황 (등원 경과 시간)
                                </h4>
                                <span className="bg-indigo-600 text-white text-[10.5px] font-black px-2.5 py-0.5 rounded-full shadow-2xs">
                                  재실 {clinicAttendanceGroups.activeList.length}명
                                </span>
                                {clinicAttendanceGroups.departedList.length > 0 && (
                                  <span className="bg-slate-200 text-slate-700 text-[10.5px] font-black px-2 py-0.5 rounded-full">
                                    퇴실 {clinicAttendanceGroups.departedList.length}명
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                                출석 시각부터 현재까지 공부한 경과 시간이 실시간으로 표시됩니다. 당일 분량 완료 시 [퇴실]을 눌러주세요.
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 flex-wrap justify-end">
                            {/* 🔀 한눈에 보기 / 카드 뷰 토글 스위치 */}
                            <div className="flex items-center bg-white p-0.5 rounded-xl border border-indigo-200/80 shadow-2xs">
                              <button
                                type="button"
                                onClick={() => handleToggleCountdownViewMode('SLIM_BAR')}
                                className={`px-2.5 py-1 rounded-lg text-xs font-black transition flex items-center gap-1 ${
                                  countdownViewMode === 'SLIM_BAR'
                                    ? 'bg-indigo-600 text-white shadow-2xs'
                                    : 'text-slate-600 hover:text-indigo-900'
                                }`}
                                title="한 줄로 많은 학생을 한눈에 보기"
                              >
                                <span>📋</span>
                                <span>한눈에 보기</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleCountdownViewMode('COMPACT_CARD')}
                                className={`px-2.5 py-1 rounded-lg text-xs font-black transition flex items-center gap-1 ${
                                  countdownViewMode === 'COMPACT_CARD'
                                    ? 'bg-indigo-600 text-white shadow-2xs'
                                    : 'text-slate-600 hover:text-indigo-900'
                                }`}
                                title="컴팩트 카드 형태로 보기"
                              >
                                <span>🗂️</span>
                                <span>카드 뷰</span>
                              </button>
                            </div>

                            <span className="hidden sm:flex text-[10px] text-indigo-700 bg-indigo-100 font-extrabold px-2 py-1 rounded-lg items-center gap-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                              <span>5초 주기 자동 갱신</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowCountdownSection((prev) => !prev)}
                              className="text-xs bg-white text-indigo-900 border border-indigo-200 font-bold px-2.5 py-1 rounded-xl hover:bg-indigo-50 transition"
                            >
                              {showCountdownSection ? '▲ 접기' : '▼ 펼치기'}
                            </button>
                          </div>
                        </div>

                        {showCountdownSection && (
                          <div className="space-y-4">
                            {/* 1. 현재 재실 중인 학생 카드 목록 */}
                            {clinicAttendanceGroups.activeList.length === 0 ? (
                              <div className="text-center py-6 px-4 bg-white/80 rounded-2xl border border-indigo-100/80">
                                <p className="text-xs sm:text-sm font-bold text-slate-500">
                                  🌱 현재 출석 체크된 재실 학생이 없습니다.
                                </p>
                                <p className="text-[11px] text-slate-400 mt-1">
                                  아래 시간표의 학생 카드를 누르면 등원(출석) 처리되며 경과 시간 측정이 시작됩니다.
                                </p>
                              </div>
                            ) : countdownViewMode === 'SLIM_BAR' ? (
                              /* 📋 모드 1: 한눈에 보기 (슬림 가로 바 목록 - 모니터 20~30명 / 모바일 8~10명 바로 보임) */
                              <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
                                {clinicAttendanceGroups.activeList.map((st) => {
                                  const elapsedMins = Math.max(0, (st.targetDuration || 0) - (st.remainingMins || 0));

                                  return (
                                    <div
                                      key={st.studentId}
                                      className={`px-3 py-2 rounded-xl border transition shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                                        st.isPaused
                                          ? 'bg-amber-50/90 border-amber-300 ring-1 ring-amber-400'
                                          : 'bg-white border-slate-200 hover:border-indigo-300'
                                      }`}
                                    >
                                      {/* Left: 이름 + 등원 경과 시간 뱃지 + 등원 시각 */}
                                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                                        <span className="text-xs sm:text-sm font-black text-slate-900 whitespace-nowrap">
                                          👤 {st.studentName}
                                        </span>

                                        {st.isPaused ? (
                                          <span className="bg-amber-500 text-white text-[10.5px] font-black px-2 py-0.5 rounded-md animate-pulse whitespace-nowrap flex items-center gap-0.5 shadow-2xs">
                                            <span>🏃</span>
                                            <span>외출 {st.curOutMins}분째</span>
                                          </span>
                                        ) : (
                                          <span className="bg-emerald-600 text-white text-[10.5px] font-black px-2 py-0.5 rounded-md whitespace-nowrap shadow-2xs">
                                            ⏱️ {formatDurationLabel(elapsedMins)} 경과
                                          </span>
                                        )}

                                        {/* 등원 시각 표시 (종료 시각 고정 없음) */}
                                        <span className="font-mono font-bold text-xs text-indigo-950 bg-indigo-50/70 border border-indigo-100 px-1.5 py-0.5 rounded-md whitespace-nowrap">
                                          🕒 {st.checkInStr} 등원
                                        </span>

                                        {/* 시간수정 버튼 */}
                                        {canManageStudentId(st.studentId) && (
                                          <button
                                            type="button"
                                            onClick={() => handleEditCheckInTime(st)}
                                            className="text-[10px] text-indigo-600 hover:text-indigo-800 hover:underline font-bold whitespace-nowrap px-1 py-0.5"
                                            title="등원(출석) 시간 수정"
                                          >
                                            ✏️수정
                                          </button>
                                        )}

                                        {st.totalPauseMins > 0 && !st.isPaused && (
                                          <span className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-1 py-0.2 rounded font-bold whitespace-nowrap">
                                            외출 {st.totalPauseMins}m 반영
                                          </span>
                                        )}
                                      </div>

                                      {/* Right: 액션 버튼들 */}
                                      {canManageStudentId(st.studentId) ? (
                                        <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-auto">
                                          {st.isPaused ? (
                                            <button
                                              type="button"
                                              onClick={() => handleResumeStudent(st)}
                                              className="text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white font-black px-2.5 py-1 rounded-lg shadow-2xs transition active:scale-95 whitespace-nowrap flex items-center gap-0.5 animate-pulse"
                                              title="복귀 처리"
                                            >
                                              <span>▶️</span>
                                              <span>복귀</span>
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => handlePauseStudent(st)}
                                              className="text-[11px] bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-black px-2 py-1 rounded-lg transition active:scale-95 whitespace-nowrap flex items-center gap-0.5"
                                              title="외출 처리"
                                            >
                                              <span>⏸️</span>
                                              <span>외출</span>
                                            </button>
                                          )}

                                          <button
                                            type="button"
                                            onClick={() => handleDepartStudent(st)}
                                            className="text-[11px] bg-indigo-600 hover:bg-indigo-700 text-white font-black px-2.5 py-1 rounded-lg shadow-2xs transition active:scale-95 whitespace-nowrap flex items-center gap-0.5"
                                            title="퇴실 처리"
                                          >
                                            <span>🚪</span>
                                            <span>퇴실</span>
                                          </button>

                                          <button
                                            type="button"
                                            onClick={() => handleCancelAttendanceForStudent(st)}
                                            className="text-xs text-slate-300 hover:text-rose-600 font-bold px-1.5 py-1 rounded transition whitespace-nowrap"
                                            title="출석 취소 (예약 상태로 복구)"
                                          >
                                            ✕
                                          </button>
                                        </div>
                                      ) : (
                                        <span className="text-[10.5px] text-slate-400 font-bold shrink-0 self-end sm:self-auto">
                                          타 담당 학생
                                        </span>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              /* 🗂️ 모드 2: 컴팩트 카드 뷰 (모바일 2열 / PC 4~5열로 고밀도 카드 배치) */
                              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
                                {clinicAttendanceGroups.activeList.map((st) => {
                                  const elapsedMins = Math.max(0, (st.targetDuration || 0) - (st.remainingMins || 0));

                                  return (
                                    <div
                                      key={st.studentId}
                                      className={`p-2.5 rounded-2xl border transition shadow-2xs flex flex-col justify-between gap-2 ${
                                        st.isPaused
                                          ? 'bg-amber-50/90 border-amber-300 ring-2 ring-amber-400'
                                          : 'bg-white border-slate-200 hover:border-indigo-300'
                                      }`}
                                    >
                                      {/* 상단: 이름 + 경과시간 뱃지 */}
                                      <div className="flex items-center justify-between gap-1">
                                        <span className="text-xs sm:text-sm font-black text-slate-900 truncate">
                                          👤 {st.studentName}
                                        </span>
                                        {st.isPaused ? (
                                          <span className="bg-amber-500 text-white text-[9.5px] font-black px-1.5 py-0.5 rounded-md animate-pulse whitespace-nowrap shrink-0">
                                            🏃 {st.curOutMins}m 외출
                                          </span>
                                        ) : (
                                          <span className="bg-emerald-600 text-white text-[9.5px] font-black px-1.5 py-0.5 rounded-md whitespace-nowrap shrink-0">
                                            ⏱️ {formatDurationLabel(elapsedMins)}
                                          </span>
                                        )}
                                      </div>

                                      {/* 중앙: 등원 시각 + 수정 */}
                                      <div className="bg-slate-50/90 rounded-lg p-1.5 border border-slate-200/80 space-y-1">
                                        <div className="flex items-center justify-between gap-1 text-[11px]">
                                          <span className="font-mono font-black text-indigo-950 whitespace-nowrap tracking-tight">
                                            🕒 {st.checkInStr} 등원
                                          </span>
                                          {canManageStudentId(st.studentId) && (
                                            <button
                                              type="button"
                                              onClick={() => handleEditCheckInTime(st)}
                                              className="text-[10px] text-indigo-600 hover:text-indigo-800 font-bold whitespace-nowrap px-0.5"
                                              title="등원(출석) 시간 수정"
                                            >
                                              ✏️
                                            </button>
                                          )}
                                        </div>
                                      </div>

                                      {/* 하단: 액션 버튼 2단 */}
                                      {canManageStudentId(st.studentId) ? (
                                        <div className="space-y-1 pt-1 border-t border-slate-100">
                                          <div className="grid grid-cols-2 gap-1">
                                            {st.isPaused ? (
                                              <button
                                                type="button"
                                                onClick={() => handleResumeStudent(st)}
                                                className="bg-emerald-600 hover:bg-emerald-700 text-white text-[10.5px] font-black py-1 px-1 rounded-lg shadow-2xs transition active:scale-95 whitespace-nowrap flex items-center justify-center gap-0.5 animate-pulse"
                                                title="복귀"
                                              >
                                                ▶️ 복귀
                                              </button>
                                            ) : (
                                              <button
                                                type="button"
                                                onClick={() => handlePauseStudent(st)}
                                                className="bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-[10.5px] font-black py-1 px-1 rounded-lg transition active:scale-95 whitespace-nowrap flex items-center justify-center gap-0.5"
                                                title="외출"
                                              >
                                                ⏸️ 외출
                                              </button>
                                            )}

                                            <button
                                              type="button"
                                              onClick={() => handleDepartStudent(st)}
                                              className="bg-indigo-600 hover:bg-indigo-700 text-white text-[10.5px] font-black py-1 px-1 rounded-lg shadow-2xs transition active:scale-95 whitespace-nowrap flex items-center justify-center gap-0.5"
                                              title="퇴실"
                                            >
                                              🚪 퇴실
                                            </button>
                                          </div>

                                          <div className="flex justify-end">
                                            <button
                                              type="button"
                                              onClick={() => handleCancelAttendanceForStudent(st)}
                                              className="text-[9.5px] text-slate-400 hover:text-rose-600 font-bold transition whitespace-nowrap"
                                              title="출석 취소"
                                            >
                                              ✕ 취소
                                            </button>
                                          </div>
                                        </div>
                                      ) : (
                                        <div className="pt-1 border-t border-slate-100 text-[10px] text-slate-400 font-bold text-right">
                                          타 담당 학생
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {/* 2. 퇴실 완료 명단 (별도 구분 섹션) */}
                            {clinicAttendanceGroups.departedList.length > 0 && (
                              <div className="bg-white/80 border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center gap-2">
                                    <span className="text-sm">🚪</span>
                                    <span className="text-xs sm:text-sm font-black text-slate-800">
                                      퇴실 완료 학생 ({clinicAttendanceGroups.departedList.length}명)
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setShowDepartedList((prev) => !prev)}
                                    className="text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-2 py-1 rounded-lg transition"
                                  >
                                    {showDepartedList ? '▲ 접기' : '▼ 펼치기'}
                                  </button>
                                </div>

                                {showDepartedList && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 pt-1">
                                    {clinicAttendanceGroups.departedList.map((st) => (
                                      <div
                                        key={st.studentId}
                                        className="bg-slate-50 p-2.5 rounded-xl border border-slate-200/80 flex items-center justify-between text-xs"
                                      >
                                        <div>
                                          <div className="font-extrabold text-slate-800 flex items-center gap-1">
                                            <span>👤</span>
                                            <span>{st.studentName}</span>
                                            <span className="text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-1 rounded font-bold">
                                              퇴실
                                            </span>
                                          </div>
                                          <div className="text-[10.5px] font-mono text-slate-500 mt-0.5">
                                            {st.checkInStr} ~ {st.checkOutStr} ({formatDurationLabel(st.actualStayMins)} 체류)
                                          </div>
                                        </div>

                                        {canManageStudentId(st.studentId) && (
                                          <button
                                            type="button"
                                            onClick={() => handleReenterStudent(st)}
                                            className="text-[10.5px] bg-white hover:bg-slate-100 text-slate-700 font-extrabold px-2.5 py-1 rounded-lg border border-slate-200 transition shrink-0 whitespace-nowrap active:scale-95"
                                            title="퇴실 취소하고 다시 재실 상태로 복구"
                                          >
                                            ↩️ 재입실
                                          </button>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* 1. 타임라인(시간표) 뷰 */}
                      {viewMode === 'TIMELINE' && (
                        <div className="space-y-2 bg-white p-4 rounded-2xl border border-slate-200">
                          {currentSchedule.timetableGrid?.map((interval, idx) => {
                            // ⏰ LIVE 현재 시간대 판별 (오늘 일정이고 현재 시각이 해당 구간에 속하는지)
                            const now = new Date();
                            const curYear = now.getFullYear();
                            const curMonth = String(now.getMonth() + 1).padStart(2, '0');
                            const curDay = String(now.getDate()).padStart(2, '0');
                            const todayStr = `${curYear}-${curMonth}-${curDay}`;
                            const curMins = now.getHours() * 60 + now.getMinutes();
                            const isTodaySchedule = currentSchedule.date === todayStr;
                            const isCurrentSlot = isTodaySchedule && curMins >= interval.startMins && curMins < interval.endMins;

                            // 👤 내 담당 학생만(기본) vs 전체 학생 필터 적용
                            const scopedBookings = (interval.bookings || []).filter(
                              (b) => effectiveStudentScope !== 'MINE' || myStudentIdSet.has(String(b.student_id))
                            );

                            // 🎯 학생 카드 정렬: 이번 타임 등원(시작) 학생 우선 -> 재실 학습 중 학생 -> 귀가(종료) 학생 순
                            const sortedBookings = [...scopedBookings].sort((a, b) => {
                              const aStart = timeToMinutes(a.start_time);
                              const aEnd = timeToMinutes(a.end_time);
                              const bStart = timeToMinutes(b.start_time);
                              const bEnd = timeToMinutes(b.end_time);
                              const aIsStart = aStart >= interval.startMins && aStart < interval.endMins;
                              const aIsEnd = aEnd > interval.startMins && aEnd <= interval.endMins;
                              const bIsStart = bStart >= interval.startMins && bStart < interval.endMins;
                              const bIsEnd = bEnd > interval.startMins && bEnd <= interval.endMins;

                              const aPriority = aIsStart ? 0 : aIsEnd ? 2 : 1;
                              const bPriority = bIsStart ? 0 : bIsEnd ? 2 : 1;
                              if (aPriority !== bPriority) return aPriority - bPriority;
                              return (a.users?.name || '').localeCompare(b.users?.name || '');
                            });

                            return (
                              <div
                                key={idx}
                                className={`p-3 rounded-xl border transition flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                                  isCurrentSlot
                                    ? 'bg-indigo-50/90 border-indigo-400 ring-2 ring-indigo-500 shadow-md'
                                    : sortedBookings.length > 0
                                    ? 'bg-indigo-50/30 border-indigo-200/80'
                                    : 'bg-slate-50/50 border-slate-200/60'
                                }`}
                              >
                                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                                  <span
                                    className={`font-mono text-xs font-black px-2.5 py-1 rounded-lg border shadow-2xs ${
                                      isCurrentSlot
                                        ? 'bg-indigo-600 text-white border-indigo-700'
                                        : 'bg-white text-slate-800 border-slate-200'
                                    }`}
                                  >
                                    ⏱️ {interval.label}
                                  </span>

                                  {/* 🔴 LIVE 현재 시간 뱃지 */}
                                  {isCurrentSlot && (
                                    <span className="bg-rose-500 text-white text-[10px] font-black px-2 py-0.5 rounded-full animate-pulse flex items-center gap-1 shadow-xs">
                                      <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                                      <span>LIVE 현재</span>
                                    </span>
                                  )}

                                  <span
                                    className={`text-[11px] font-extrabold px-2 py-0.5 rounded-md ${
                                      sortedBookings.length > 0
                                        ? 'bg-indigo-100 text-indigo-800'
                                        : 'bg-slate-100 text-slate-400'
                                    }`}
                                  >
                                    {effectiveStudentScope === 'MINE' ? '내 담당 등원' : '등원 예정'}: {sortedBookings.length}명
                                  </span>
                                </div>

                                {/* 해당 30분 구간 도착 학생들 칩 */}
                                <div className="flex items-center gap-1.5 flex-wrap flex-1 justify-start sm:justify-end">
                                  {sortedBookings.length === 0 ? (
                                    <span className="text-xs text-slate-400 font-medium italic">
                                      비어 있음
                                    </span>
                                  ) : (
                                    sortedBookings.map((b) => {
                                      const canEdit = canManageBooking(b);
                                      let cardStyle = 'bg-white text-slate-800 border-slate-200';
                                      if (b.departed_at) {
                                        cardStyle = 'bg-slate-100 text-slate-500 border-slate-300 opacity-75';
                                      } else if (b.status === 'ATTENDED') {
                                        cardStyle = 'bg-emerald-50/80 text-emerald-950 border-emerald-300 ring-1 ring-emerald-400/30';
                                      } else if (b.status === 'ABSENT') {
                                        cardStyle = 'bg-slate-100 text-slate-400 border-slate-300 opacity-60';
                                      }

                                      return (
                                        <div
                                          key={b.id}
                                          onClick={() => {
                                            if (canEdit) handleToggleAttendance(b);
                                          }}
                                          title={
                                            !canEdit
                                              ? '타 담당 선생님 학생 (조회 전용)'
                                              : b.status === 'ATTENDED'
                                              ? '카드 클릭 시 출석 취소'
                                              : '카드 클릭 시 출석 완료 체크'
                                          }
                                          className={`text-xs px-2.5 py-1.5 rounded-xl font-bold border flex items-center gap-1.5 shadow-2xs transition select-none ${
                                            canEdit
                                              ? 'cursor-pointer hover:ring-2 hover:ring-emerald-400/50 active:scale-[0.98]'
                                              : 'cursor-default opacity-85'
                                          } ${cardStyle}`}
                                        >
                                          <span className="bg-emerald-600 text-white text-[9px] px-1.5 py-0.2 rounded font-black shrink-0">
                                            🟢 {b.start_time}
                                          </span>

                                          <span className="font-extrabold flex items-center gap-0.5">
                                            👤 {b.users?.name || '학생'}
                                          </span>
                                          {(() => {
                                            const pInfo = getClinicPurposeInfo(b.purpose || b.subject);
                                            return (
                                              <span
                                                className={`text-[9.5px] px-1.5 py-0.5 rounded font-black border ${pInfo.badgeClass}`}
                                              >
                                                {pInfo.emoji} {pInfo.label}
                                              </span>
                                            );
                                          })()}
                                          {b.is_main && (
                                            <span className="text-[9.5px] px-1 py-0.5 rounded bg-indigo-50 text-indigo-700 font-black">
                                              {b.one_time_moved ? '1회이동' : '고정'}
                                            </span>
                                          )}
                                          <span className="text-[10px] text-slate-400 font-normal">
                                            ({b.start_time})
                                          </span>
                                          {b.test_score && (
                                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 font-black">
                                              {b.test_score}
                                            </span>
                                          )}
                                          {b.wrong_variant_done && (
                                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-black">
                                              오답✓
                                            </span>
                                          )}

                                          {/* 출석 상태 표시 뱃지 (카드 전체 클릭으로 토글) */}
                                          <span
                                            className={`text-[10px] px-1.5 py-0.5 rounded font-black transition ${
                                              b.status === 'ATTENDED'
                                                ? 'bg-emerald-600 text-white shadow-2xs'
                                                : 'bg-white text-slate-600 border border-slate-200'
                                            }`}
                                          >
                                            {b.status === 'ATTENDED' ? '✓ 출석' : '출석'}
                                          </span>

                                          {/* 예약 취소 버튼 (본인 담당 학생 또는 원장/관리자만 표시) */}
                                          {canEdit && (
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                handleDeleteBooking(b.id, b.users?.name);
                                              }}
                                              className="text-slate-400 hover:text-rose-600 text-xs px-1 font-bold cursor-pointer"
                                              title="예약 취소"
                                            >
                                              ✕
                                            </button>
                                          )}
                                        </div>
                                      );
                                    })
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* 2. 명단 테이블 뷰 */}
                      {viewMode === 'LIST' && (
                        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-black">
                                <tr>
                                  <th className="p-3">학생명</th>
                                  <th className="p-3">신청 시간</th>
                                  <th className="p-3">질문/학습 내용</th>
                                  <th className="p-3">출결 상태</th>
                                  <th className="p-3 text-right">관리</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 font-semibold text-slate-800">
                                {(() => {
                                  const listRows = (currentSchedule.bookings || []).filter(
                                    (b) =>
                                      b.status !== 'CANCELLED' &&
                                      (effectiveStudentScope !== 'MINE' || myStudentIdSet.has(String(b.student_id)))
                                  );
                                  if (listRows.length === 0) {
                                    return (
                                      <tr>
                                        <td colSpan={5} className="p-8 text-center text-slate-400 font-bold">
                                          {effectiveStudentScope === 'MINE'
                                            ? '오늘 예약된 내 담당 학생이 없습니다.'
                                            : '아직 신청한 학생이 없습니다.'}
                                        </td>
                                      </tr>
                                    );
                                  }
                                  return listRows.map((b) => {
                                    const canEdit = canManageBooking(b);
                                    return (
                                      <tr key={b.id} className="hover:bg-slate-50 transition">
                                        <td className="p-3 font-extrabold text-slate-900">
                                          👤 {b.users?.name || '학생'}
                                        </td>
                                        <td className="p-3 font-mono font-bold text-indigo-700">
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <span>⏰ {b.start_time} 도착</span>
                                            {(() => {
                                              const pInfo = getClinicPurposeInfo(b.purpose || b.subject);
                                              return (
                                                <span className={`font-sans text-[10px] px-1.5 py-0.5 rounded border font-black ${pInfo.badgeClass}`}>
                                                  {pInfo.emoji} {pInfo.label}
                                                </span>
                                              );
                                            })()}
                                            <span className="font-sans text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-black">
                                              {b.is_main ? '⭐고정' : '+추가'}
                                            </span>
                                          </div>
                                        </td>
                                        <td className="p-3 text-slate-600 max-w-xs">
                                          <div className="space-y-1">
                                            {(b.test_score || b.wrong_variant_done) && (
                                              <div className="flex items-center gap-1 flex-wrap">
                                                {b.test_score && (
                                                  <span className="text-[11px] font-black px-2 py-0.5 rounded bg-purple-100 text-purple-800">
                                                    📝 {b.test_score}
                                                  </span>
                                                )}
                                                {b.wrong_variant_done && (
                                                  <span className="text-[11px] font-black px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">
                                                    오답+변형✓
                                                  </span>
                                                )}
                                              </div>
                                            )}
                                            {b.assistant_memo && (
                                              <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1 text-[11px] font-bold text-emerald-900">
                                                🧑‍💻 {b.assistant_memo_by ? `${b.assistant_memo_by}: ` : ''}
                                                {b.assistant_memo}
                                              </div>
                                            )}
                                            {!b.test_score && !b.wrong_variant_done && !b.assistant_memo && (
                                              <span className="text-slate-400 text-xs">-</span>
                                            )}
                                          </div>
                                        </td>
                                        <td className="p-3">
                                          <span className={`px-2 py-0.5 rounded-md text-[11px] font-black ${
                                            b.status === 'ATTENDED'
                                              ? 'bg-emerald-100 text-emerald-800'
                                              : b.status === 'ABSENT'
                                              ? 'bg-rose-100 text-rose-800'
                                              : 'bg-blue-100 text-blue-800'
                                          }`}>
                                            {b.status === 'ATTENDED' ? '✅ 출석' : b.status === 'ABSENT' ? '🚨 결석' : '📅 예약완료'}
                                          </span>
                                        </td>
                                        <td className="p-3 text-right space-x-1">
                                          {canEdit ? (
                                            <>
                                              <button
                                                onClick={() => handleToggleAttendance(b)}
                                                className={`px-2 py-1 font-black rounded-lg transition ${
                                                  b.status === 'ATTENDED'
                                                    ? 'bg-emerald-600 text-white shadow-2xs'
                                                    : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                                                }`}
                                                title={b.status === 'ATTENDED' ? '출석 취소 (카운트다운 해제)' : '출석 완료 체크 & 카운트다운 시작'}
                                              >
                                                {b.status === 'ATTENDED' ? '✓ 출석완료' : '출석'}
                                              </button>
                                              <button
                                                onClick={() => handleUpdateBookingStatus(b.id, 'ABSENT')}
                                                className="px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 font-black rounded-lg transition"
                                              >
                                                결석
                                              </button>
                                              <button
                                                onClick={() => handleDeleteBooking(b.id, b.users?.name)}
                                                className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 font-black rounded-lg transition"
                                              >
                                                취소
                                              </button>
                                            </>
                                          ) : (
                                            <span className="text-[11px] text-slate-400 font-bold">
                                              타 담당 학생
                                            </span>
                                          )}
                                        </td>
                                      </tr>
                                    );
                                  });
                                })()}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* 👥 탭: 내 담당 학생별 클리닉 신청(고정 요일·시간) 및 미신청 현황 */}
          {activeTab === 'ROSTER' && (
            <div className="space-y-4">
              {/* 상단 요약 카드 */}
              <div className="bg-gradient-to-r from-indigo-50 via-white to-amber-50 border border-indigo-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap text-xs font-black">
                  <span className="bg-white border border-slate-200 text-slate-800 px-3 py-1.5 rounded-xl">
                    👥 내 담당 학생: {myRosterSummary.totalCount}명
                  </span>
                  <span className="bg-emerald-100 border border-emerald-200 text-emerald-900 px-3 py-1.5 rounded-xl">
                    ✅ 고정 신청 완료: {myRosterSummary.bookedCount}명
                  </span>
                  <span className="bg-rose-100 border border-rose-200 text-rose-800 px-3 py-1.5 rounded-xl">
                    ⚠️ 미신청: {myRosterSummary.unbookedCount}명
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyRegularUnbookedList}
                  className="px-3.5 py-2 rounded-xl bg-amber-300 hover:bg-amber-400 text-amber-950 text-xs font-black shadow-2xs cursor-pointer"
                >
                  📋 미신청자 명단 복사 ({myRosterSummary.unbookedCount}명)
                </button>
              </div>

              {/* 필터 & 검색 바 */}
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-3 rounded-2xl border border-slate-200">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { k: 'ALL', l: `전체 (${myRosterSummary.totalCount})` },
                    { k: 'BOOKED', l: `✅ 신청 완료 (${myRosterSummary.bookedCount})` },
                    { k: 'UNBOOKED', l: `⚠️ 미신청 (${myRosterSummary.unbookedCount})` },
                  ].map((tab) => (
                    <button
                      key={tab.k}
                      type="button"
                      onClick={() => setRosterFilter(tab.k)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer ${
                        rosterFilter === tab.k
                          ? 'bg-indigo-600 text-white shadow-2xs'
                          : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {tab.l}
                    </button>
                  ))}

                  <select
                    value={rosterWeekdayFilter}
                    onChange={(e) => setRosterWeekdayFilter(e.target.value)}
                    className="bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-700"
                  >
                    <option value="ALL">전체 요일</option>
                    {WEEKDAY_LABELS_KO.map((lbl, idx) => (
                      <option key={lbl} value={String(idx)}>
                        {lbl}요일
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto justify-between sm:justify-end">
                  <div className="inline-flex items-center bg-white p-0.5 rounded-xl border border-slate-200 text-xs font-black">
                    <button
                      type="button"
                      onClick={() => setRosterViewMode('WEEKDAY')}
                      className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                        rosterViewMode === 'WEEKDAY'
                          ? 'bg-indigo-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      📅 요일별 보기
                    </button>
                    <button
                      type="button"
                      onClick={() => setRosterViewMode('LIST')}
                      className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                        rosterViewMode === 'LIST'
                          ? 'bg-indigo-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      📋 학생별 목록
                    </button>
                  </div>

                  <input
                    type="text"
                    value={rosterSearch}
                    onChange={(e) => setRosterSearch(e.target.value)}
                    placeholder="🔍 학생 이름/반 검색..."
                    className="bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-800 flex-1 sm:flex-none sm:w-44"
                  />
                </div>
              </div>

              {/* 인라인 고정 시간/목적 수정 박스 */}
              {editingRegularStudent && (
                <div className="bg-indigo-50 border-2 border-indigo-300 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs font-black text-indigo-950">
                    ⭐ [{editingRegularStudent.student.name}] 고정 클리닉 설정:
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <select
                      value={editingRegularStudent.purpose || 'TEST'}
                      onChange={(e) =>
                        setEditingRegularStudent((prev) => ({ ...prev, purpose: e.target.value }))
                      }
                      className="bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5 text-xs font-black"
                    >
                      {CLINIC_PURPOSE_LIST.map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.emoji} {p.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={editingRegularStudent.weekday}
                      onChange={(e) =>
                        setEditingRegularStudent((prev) => ({ ...prev, weekday: Number(e.target.value) }))
                      }
                      className="bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5 text-xs font-black"
                    >
                      {WEEKDAY_LABELS_KO.map((lbl, idx) => (
                        <option key={lbl} value={idx}>
                          매주 {lbl}요일
                        </option>
                      ))}
                    </select>
                    <input
                      type="time"
                      step="1800"
                      value={editingRegularStudent.startTime}
                      onChange={(e) =>
                        setEditingRegularStudent((prev) => ({ ...prev, startTime: e.target.value }))
                      }
                      className="bg-white border border-indigo-200 rounded-lg px-2.5 py-1.5 text-xs font-black"
                    />
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handleSaveAdminRegular}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black cursor-pointer"
                    >
                      저장
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingRegularStudent(null)}
                      className="px-2.5 py-1.5 rounded-lg bg-white text-slate-600 border border-slate-200 text-xs font-bold cursor-pointer"
                    >
                      취소
                    </button>
                  </div>
                </div>
              )}

              {/* 📅 요일별 보기 vs 📋 학생별 목록 */}
              {rosterViewMode === 'WEEKDAY' ? (
                <div className="space-y-3">
                  {rosterFilter !== 'UNBOOKED' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {WEEKDAY_LABELS_KO.map((dayLabel, dayIdx) => {
                        if (rosterWeekdayFilter !== 'ALL' && String(rosterWeekdayFilter) !== String(dayIdx)) {
                          return null;
                        }
                        const dayRows = filteredRosterRows
                          .filter((r) => r.hasRegular && Number(r.regular.weekday) === dayIdx)
                          .sort((a, b) => {
                            const tDiff = (a.regular.startTime || '').localeCompare(b.regular.startTime || '');
                            if (tDiff !== 0) return tDiff;
                            return (a.student.name || '').localeCompare(b.student.name || '', 'ko');
                          });
                        const isOpEnabled = Boolean(operatingHours[dayIdx]?.enabled);
                        // 미운영 주말이면서 배정 학생도 없으면 숨김 (단, 해당 요일을 직접 필터 선택한 경우 제외)
                        if (!isOpEnabled && dayRows.length === 0 && rosterWeekdayFilter === 'ALL') {
                          return null;
                        }

                        return (
                          <div
                            key={dayLabel}
                            className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs flex flex-col"
                          >
                            <div className="bg-slate-50 border-b border-slate-200 px-4 py-2.5 flex items-center justify-between">
                              <span className="text-xs sm:text-sm font-black text-slate-900 flex items-center gap-1.5">
                                <span>📅</span>
                                <span>매주 {dayLabel}요일</span>
                              </span>
                              <span
                                className={`text-[11px] font-black px-2 py-0.5 rounded-full ${
                                  dayRows.length > 0
                                    ? 'bg-indigo-100 text-indigo-800'
                                    : 'bg-slate-200 text-slate-500'
                                }`}
                              >
                                {dayRows.length}명
                              </span>
                            </div>

                            {dayRows.length === 0 ? (
                              <div className="p-5 text-center text-xs font-bold text-slate-400">
                                배정된 고정 학생 없음
                              </div>
                            ) : (
                              <div className="divide-y divide-slate-100">
                                {dayRows.map((row) => (
                                  <div
                                    key={row.student.id}
                                    className="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50/70"
                                  >
                                    <div className="min-w-0 space-y-0.5">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="font-mono text-xs font-black bg-indigo-50 text-indigo-800 border border-indigo-200 px-2 py-0.5 rounded-md">
                                          {row.regular.startTime}
                                        </span>
                                        <span className="text-xs font-black text-slate-900">
                                          👤 {row.student.name}
                                        </span>
                                        {(() => {
                                          const pInfo = getClinicPurposeInfo(row.regular.purpose);
                                          return (
                                            <span className={`text-[10px] px-1.5 py-0.5 rounded border font-black ${pInfo.badgeClass}`}>
                                              {pInfo.emoji} {pInfo.label}
                                            </span>
                                          );
                                        })()}
                                        {row.classNames.length > 0 && (
                                          <span className="text-[10.5px] text-slate-400 font-semibold">
                                            ({row.classNames.join(', ')})
                                          </span>
                                        )}
                                      </div>
                                      {row.extras.length > 0 && (
                                        <div className="flex flex-wrap gap-1 pt-0.5">
                                          {row.extras.map((ex) => {
                                            const pInfo = getClinicPurposeInfo(ex.purpose);
                                            return (
                                              <span
                                                key={ex.id}
                                                className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded font-bold"
                                              >
                                                +{formatDateWithDayKo(ex.date)} {ex.start_time} ({pInfo.emoji}
                                                {pInfo.label})
                                              </span>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </div>

                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setEditingRegularStudent({
                                            student: row.student,
                                            weekday: Number(row.regular.weekday),
                                            startTime: row.regular.startTime,
                                            purpose: row.regular.purpose || 'TEST',
                                          })
                                        }
                                        className="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-black cursor-pointer"
                                      >
                                        변경
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveAdminRegular(row.student)}
                                        className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 text-[11px] font-bold cursor-pointer"
                                      >
                                        해제
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* ⚠️ 고정 클리닉 미신청 학생 카드 */}
                  {rosterFilter !== 'BOOKED' && rosterWeekdayFilter === 'ALL' && (() => {
                    const unbookedFiltered = filteredRosterRows.filter((r) => !r.hasRegular);
                    if (unbookedFiltered.length === 0 && rosterFilter !== 'UNBOOKED') return null;
                    return (
                      <div className="bg-rose-50/60 border border-rose-200 rounded-2xl overflow-hidden">
                        <div className="bg-rose-100/70 border-b border-rose-200 px-4 py-2.5 flex items-center justify-between">
                          <span className="text-xs sm:text-sm font-black text-rose-900">
                            ⚠️ 고정 클리닉 미신청 학생 ({unbookedFiltered.length}명)
                          </span>
                        </div>
                        {unbookedFiltered.length === 0 ? (
                          <div className="p-5 text-center text-xs font-bold text-emerald-700">
                            🎉 모든 담당 학생이 고정 클리닉을 신청했습니다!
                          </div>
                        ) : (
                          <div className="p-3 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                            {unbookedFiltered.map((row) => (
                              <div
                                key={row.student.id}
                                className="bg-white rounded-xl border border-rose-200 px-3 py-2 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-black text-slate-900 truncate">
                                    👤 {row.student.name}
                                  </div>
                                  {row.classNames.length > 0 && (
                                    <div className="text-[10.5px] text-slate-400 font-semibold truncate">
                                      {row.classNames.join(', ')}
                                    </div>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingRegularStudent({
                                      student: row.student,
                                      weekday: 0,
                                      startTime: '16:00',
                                    })
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-black shrink-0 cursor-pointer"
                                >
                                  + 고정 지정
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              ) : (
              /* 학생별 신청/미신청 표 */
              <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 font-black border-b border-slate-200">
                      <th className="p-3">학생 / 반</th>
                      <th className="p-3">매주 고정 클리닉</th>
                      <th className="p-3">향후 추가 방문</th>
                      <th className="p-3 text-right">관리</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRosterRows.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="p-8 text-center text-slate-400 font-bold">
                          해당 조건에 맞는 학생이 없습니다.
                        </td>
                      </tr>
                    ) : (
                      filteredRosterRows.map((row) => (
                        <tr key={row.student.id} className="hover:bg-slate-50/70">
                          <td className="p-3">
                            <div className="font-black text-slate-900">👤 {row.student.name}</div>
                            <div className="text-[11px] text-slate-400 font-semibold">
                              {row.classNames.join(', ') || '-'}
                            </div>
                          </td>
                          <td className="p-3">
                            {row.hasRegular ? (
                              <span className="inline-flex items-center gap-1.5 bg-indigo-50 text-indigo-900 border border-indigo-200 px-2.5 py-1 rounded-lg font-black flex-wrap">
                                <span>⭐ 매주 {WEEKDAY_LABELS_KO[Number(row.regular.weekday)]}요일</span>
                                <span className="font-mono">{row.regular.startTime} 도착</span>
                                {(() => {
                                  const pInfo = getClinicPurposeInfo(row.regular.purpose);
                                  return (
                                    <span className={`text-[10px] px-1.5 py-0.5 rounded border font-black ${pInfo.badgeClass}`}>
                                      {pInfo.emoji} {pInfo.label}
                                    </span>
                                  );
                                })()}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 bg-rose-50 text-rose-700 border border-rose-200 px-2.5 py-1 rounded-lg font-black">
                                ⚠️ 미신청
                              </span>
                            )}
                          </td>
                          <td className="p-3">
                            {row.extras.length === 0 ? (
                              <span className="text-slate-300">-</span>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {row.extras.map((ex) => {
                                  const pInfo = getClinicPurposeInfo(ex.purpose);
                                  return (
                                    <span
                                      key={ex.id}
                                      className="text-[11px] bg-slate-100 text-slate-700 px-2 py-0.5 rounded-md font-bold"
                                    >
                                      {formatDateWithDayKo(ex.date)} {ex.start_time} ({pInfo.emoji}
                                      {pInfo.label})
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                          <td className="p-3 text-right whitespace-nowrap space-x-1">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingRegularStudent({
                                  student: row.student,
                                  weekday: row.hasRegular ? Number(row.regular.weekday) : 0,
                                  startTime: row.hasRegular ? row.regular.startTime : '16:00',
                                  purpose: row.hasRegular ? row.regular.purpose || 'TEST' : 'TEST',
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-black cursor-pointer"
                            >
                              {row.hasRegular ? '시간 변경' : '+ 고정 지정'}
                            </button>
                            {row.hasRegular && (
                              <button
                                type="button"
                                onClick={() => handleRemoveAdminRegular(row.student)}
                                className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold cursor-pointer"
                              >
                                해제
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              )}
            </div>
          )}

          {/* ⚙️ 탭 3: 요일별 상시 클리닉 자동 운영 시간 설정 (원장/관리자 전용) */}
          {activeTab === 'OPERATING_HOURS' && isDirectorOrAdmin && (
            <div className="space-y-4 max-w-2xl mx-auto bg-slate-50/80 p-5 sm:p-6 rounded-3xl border border-slate-200">
              <div className="border-b border-slate-200 pb-3">
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <span>⚙️</span>
                  <span>요일별 상시 클리닉 자동 운영 시간</span>
                </h3>
                <p className="text-xs text-slate-600 font-semibold mt-1">
                  여기서 한 번만 설정해 두면 매주 일정을 새로 개설할 필요 없이 이번 주·다음 주 클리닉이 자동으로 열리고,
                  고정 학생들도 자동 배치됩니다. (공휴일·휴원일만 시간표 탭에서 &lsquo;🔒 마감하기&rsquo;로 닫으시면 됩니다.)
                </p>
              </div>

              <div className="space-y-2">
                {operatingHours.map((cfg) => (
                  <div
                    key={cfg.dayIdx}
                    className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border ${
                      cfg.enabled
                        ? 'bg-white border-indigo-200 shadow-2xs'
                        : 'bg-slate-100/70 border-slate-200 opacity-60'
                    }`}
                  >
                    <label className="flex items-center gap-2.5 cursor-pointer min-w-[90px]">
                      <input
                        type="checkbox"
                        checked={cfg.enabled}
                        onChange={(e) =>
                          setOperatingHours((prev) =>
                            prev.map((item) =>
                              item.dayIdx === cfg.dayIdx ? { ...item, enabled: e.target.checked } : item
                            )
                          )
                        }
                        className="w-4 h-4 accent-indigo-600 rounded"
                      />
                      <span className="text-sm font-black text-slate-800">매주 {cfg.label}요일</span>
                    </label>
                    <div className="flex items-center gap-1.5 text-xs">
                      <input
                        type="time"
                        step="1800"
                        disabled={!cfg.enabled}
                        value={cfg.startTime}
                        onChange={(e) =>
                          setOperatingHours((prev) =>
                            prev.map((item) =>
                              item.dayIdx === cfg.dayIdx ? { ...item, startTime: e.target.value } : item
                            )
                          )
                        }
                        className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 font-bold text-slate-800 disabled:bg-slate-100"
                      />
                      <span className="text-slate-400 font-bold">~</span>
                      <input
                        type="time"
                        step="1800"
                        disabled={!cfg.enabled}
                        value={cfg.endTime}
                        onChange={(e) =>
                          setOperatingHours((prev) =>
                            prev.map((item) =>
                              item.dayIdx === cfg.dayIdx ? { ...item, endTime: e.target.value } : item
                            )
                          )
                        }
                        className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 font-bold text-slate-800 disabled:bg-slate-100"
                      />
                    </div>
                  </div>
                ))}
              </div>

              {/* 👨‍🏫 자습실 질문가능 선생님 배치 설정 & 실시간 미리보기 */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <h4 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                      <span>👨‍🏫</span>
                      <span>자습실 질문가능 선생님 배치표</span>
                    </h4>
                    <p className="text-[11px] text-slate-500 font-semibold mt-0.5">
                      학생 앱·로비 키오스크 클리닉 신청 화면에 요일·시간대별 담당 선생님이 바로 표시됩니다.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setDutySchedule((prev) => [
                        ...prev,
                        { dayIdx: 0, startTime: '14:00', endTime: '17:00', staffName: '' },
                      ])
                    }
                    className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-black cursor-pointer"
                  >
                    + 담당 시간 추가
                  </button>
                </div>

                <div className="space-y-1.5 max-h-64 overflow-y-auto pr-0.5">
                  {dutySchedule.map((slot, idx) => (
                    <div
                      key={idx}
                      className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-2 text-xs"
                    >
                      <select
                        value={slot.dayIdx}
                        onChange={(e) =>
                          setDutySchedule((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, dayIdx: Number(e.target.value) } : item
                            )
                          )
                        }
                        className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-black text-slate-800"
                      >
                        {WEEKDAY_LABELS_KO.map((lbl, dIdx) => (
                          <option key={lbl} value={dIdx}>
                            {lbl}요일
                          </option>
                        ))}
                      </select>
                      <input
                        type="time"
                        step="1800"
                        value={slot.startTime}
                        onChange={(e) =>
                          setDutySchedule((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, startTime: e.target.value } : item
                            )
                          )
                        }
                        className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold text-slate-800"
                      />
                      <span className="text-slate-400 font-bold">~</span>
                      <input
                        type="time"
                        step="1800"
                        value={slot.endTime}
                        onChange={(e) =>
                          setDutySchedule((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, endTime: e.target.value } : item
                            )
                          )
                        }
                        className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-bold text-slate-800"
                      />
                      <input
                        type="text"
                        placeholder="선생님 이름"
                        value={slot.staffName}
                        onChange={(e) =>
                          setDutySchedule((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, staffName: e.target.value } : item
                            )
                          )
                        }
                        className="flex-1 min-w-[80px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1 font-black text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setDutySchedule((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 font-black cursor-pointer"
                        title="삭제"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>

                <ClinicDutyTimetableCard dutySchedule={dutySchedule} defaultExpanded compact />
              </div>

              <button
                type="button"
                disabled={savingOperatingHours}
                onClick={handleSaveOperatingHours}
                className="w-full py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-sm shadow-md transition cursor-pointer disabled:opacity-50"
              >
                {savingOperatingHours ? '저장 및 자동 생성 중...' : '💾 운영 시간 & 질문 담당표 저장'}
              </button>
            </div>
          )}

          {/* 2️⃣ 탭 2: 신규 클리닉 일정 개설 폼 */}
          {activeTab === 'CREATE' && (
            <form onSubmit={handleCreateSchedule} className="space-y-5 max-w-2xl mx-auto bg-slate-50/80 p-5 sm:p-6 rounded-3xl border border-slate-200">
              <div className="border-b border-slate-200/80 pb-3">
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <span>➕</span>
                  <span>새 클리닉 운영 일정 만들기</span>
                </h3>
                <p className="text-xs text-slate-500 font-semibold mt-0.5">
                  날짜와 시간대를 정해 오픈하면 학생들이 30분 단위로 원하는 시간대를 골라 예약할 수 있습니다.
                </p>
              </div>

              {/* 개설 방식 토글: 주간 일괄 개설 (월~일) vs 하루 지정 개설 */}
              <div className="grid grid-cols-2 gap-2 bg-white p-1.5 rounded-2xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setCreateMode('WEEKLY')}
                  className={`py-2.5 px-3 rounded-xl text-xs font-black transition cursor-pointer ${
                    createMode === 'WEEKLY'
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  📅 주간 일괄 개설 (월~일)
                </button>
                <button
                  type="button"
                  onClick={() => setCreateMode('SINGLE')}
                  className={`py-2.5 px-3 rounded-xl text-xs font-black transition cursor-pointer ${
                    createMode === 'SINGLE'
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  📆 하루 지정 개설 (단일 날짜)
                </button>
              </div>

              {createMode === 'WEEKLY' ? (
                <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-black text-slate-800">
                      📅 개설할 주(월~일) 및 요일별 운영 시간
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const { todayStr } = getNowKSTDateAndTime();
                          setWeekStartDate(getWeekRange(todayStr).weekStart);
                        }}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                      >
                        이번 주
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const { todayStr } = getNowKSTDateAndTime();
                          const mon = new Date(`${getWeekRange(todayStr).weekStart}T00:00:00Z`);
                          mon.setUTCDate(mon.getUTCDate() + 7);
                          setWeekStartDate(mon.toISOString().slice(0, 10));
                        }}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 cursor-pointer"
                      >
                        다음 주
                      </button>
                      <button
                        type="button"
                        onClick={handleCopyPreviousWeek}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 cursor-pointer"
                      >
                        📋 최근 주 시간표 복사
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold text-slate-500 whitespace-nowrap">기준 날짜 선택:</span>
                    <input
                      type="date"
                      value={weekStartDate}
                      onChange={(e) => {
                        if (e.target.value) setWeekStartDate(getWeekRange(e.target.value).weekStart);
                      }}
                      className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-800"
                    />
                    <span className="text-[11px] font-extrabold text-indigo-700">
                      ({formatDateWithDayKo(getWeekRange(weekStartDate).weekStart)} ~ {formatDateWithDayKo(getWeekRange(weekStartDate).weekEnd)})
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    {(() => {
                      const weekDates = getWeekRange(weekStartDate).dates;
                      return weeklyDayConfigs.map((cfg) => (
                        <div
                          key={cfg.dayIdx}
                          className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 px-3 py-2 rounded-xl border transition ${
                            cfg.enabled
                              ? 'bg-indigo-50/60 border-indigo-200'
                              : 'bg-slate-50/60 border-slate-200/70 opacity-60'
                          }`}
                        >
                          <label className="flex items-center gap-2 cursor-pointer min-w-[115px]">
                            <input
                              type="checkbox"
                              checked={cfg.enabled}
                              onChange={(e) =>
                                setWeeklyDayConfigs((prev) =>
                                  prev.map((item) =>
                                    item.dayIdx === cfg.dayIdx ? { ...item, enabled: e.target.checked } : item
                                  )
                                )
                              }
                              className="w-4 h-4 accent-indigo-600 rounded"
                            />
                            <span
                              className={`text-xs font-black ${
                                cfg.dayIdx === 5
                                  ? 'text-blue-700'
                                  : cfg.dayIdx === 6
                                  ? 'text-rose-600'
                                  : 'text-slate-800'
                              }`}
                            >
                              {formatDateWithDayKo(weekDates[cfg.dayIdx])}
                            </span>
                          </label>

                          <div className="flex items-center gap-1.5 text-xs">
                            <input
                              type="time"
                              step="1800"
                              disabled={!cfg.enabled}
                              value={cfg.startTime}
                              onChange={(e) =>
                                setWeeklyDayConfigs((prev) =>
                                  prev.map((item) =>
                                    item.dayIdx === cfg.dayIdx ? { ...item, startTime: e.target.value } : item
                                  )
                                )
                              }
                              className="bg-white border border-slate-200 rounded-lg px-2 py-1 font-bold text-slate-800 disabled:bg-slate-100"
                            />
                            <span className="text-slate-400 font-bold">~</span>
                            <input
                              type="time"
                              step="1800"
                              disabled={!cfg.enabled}
                              value={cfg.endTime}
                              onChange={(e) =>
                                setWeeklyDayConfigs((prev) =>
                                  prev.map((item) =>
                                    item.dayIdx === cfg.dayIdx ? { ...item, endTime: e.target.value } : item
                                  )
                                )
                              }
                              className="bg-white border border-slate-200 rounded-lg px-2 py-1 font-bold text-slate-800 disabled:bg-slate-100"
                            />
                          </div>
                        </div>
                      ));
                    })()}
                  </div>
                </div>
              ) : (
                /* 하루 지정 날짜 선택 */
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-slate-700">📅 클리닉 진행 날짜</label>
                  <input
                    type="date"
                    value={newDate}
                    onChange={(e) => setNewDate(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm font-bold text-slate-800 focus:outline-indigo-500"
                    required
                  />
                </div>
              )}

              {/* 제목 */}
              <div className="space-y-1.5">
                <label className="text-xs font-black text-slate-700">🏷️ 클리닉 명칭</label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="예: 주말 클리닉, 시험대비 집중 클리닉"
                  className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm font-bold text-slate-800 focus:outline-indigo-500"
                  required
                />
              </div>

              {/* 🎯 신청 대상 설정 (노출 범위) */}
              <div className="space-y-3 bg-white p-4 rounded-2xl border border-slate-200">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                    <span>🎯</span>
                    <span>신청 대상 설정 (누구에게 보일지 선택)</span>
                  </label>
                  <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md">
                    {targetType === 'ALL'
                      ? '학원 전체 원생'
                      : targetType === 'TEACHER_STUDENTS'
                      ? '내 담당 학생'
                      : targetType === 'CLASS'
                      ? `특정 반 (${targetClassIds.length}개 반)`
                      : `지정 학생 (${targetStudentIds.length}명)`}
                  </span>
                </div>

                {/* 4가지 대상 라디오 카드 */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setTargetType('ALL')}
                    className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between gap-1.5 cursor-pointer ${
                      targetType === 'ALL'
                        ? 'bg-indigo-50/90 border-indigo-400 text-indigo-950 font-black shadow-xs ring-2 ring-indigo-400'
                        : 'bg-slate-50 border-slate-200 text-slate-700 font-bold hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="text-base">🌐</span>
                      <span>학원 전체 원생</span>
                    </div>
                    <p className="text-[10.5px] text-slate-500 font-normal leading-tight">
                      담당 선생님과 무관하게 학원 전체 재원생에게 노출
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTargetType('TEACHER_STUDENTS')}
                    className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between gap-1.5 cursor-pointer ${
                      targetType === 'TEACHER_STUDENTS'
                        ? 'bg-indigo-50/90 border-indigo-400 text-indigo-950 font-black shadow-xs ring-2 ring-indigo-400'
                        : 'bg-slate-50 border-slate-200 text-slate-700 font-bold hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="text-base">👨‍🏫</span>
                      <span>내 담당 학생</span>
                    </div>
                    <p className="text-[10.5px] text-slate-500 font-normal leading-tight">
                      내게 배정된 학생 및 내 반 학생 전체
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTargetType('CLASS')}
                    className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between gap-1.5 cursor-pointer ${
                      targetType === 'CLASS'
                        ? 'bg-indigo-50/90 border-indigo-400 text-indigo-950 font-black shadow-xs ring-2 ring-indigo-400'
                        : 'bg-slate-50 border-slate-200 text-slate-700 font-bold hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="text-base">🏫</span>
                      <span>특정 반 지정 (복수 선택 가능)</span>
                    </div>
                    <p className="text-[10.5px] text-slate-500 font-normal leading-tight">
                      선택한 반 소속 학생들에게만 노출
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTargetType('STUDENTS')}
                    className={`p-3.5 rounded-2xl border text-left transition flex flex-col justify-between gap-1.5 cursor-pointer ${
                      targetType === 'STUDENTS'
                        ? 'bg-indigo-50/90 border-indigo-400 text-indigo-950 font-black shadow-xs ring-2 ring-indigo-400'
                        : 'bg-slate-50 border-slate-200 text-slate-700 font-bold hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="text-base">👤</span>
                      <span>특정 학생 개별 지정</span>
                    </div>
                    <p className="text-[10.5px] text-slate-500 font-normal leading-tight">
                      보충이 필요한 특정 학생들만 1:1 지정
                    </p>
                  </button>
                </div>

                {/* 복수 반 선택 서브 패널 */}
                {targetType === 'CLASS' && (
                  <div className="pt-2 border-t border-slate-100 space-y-2 animate-in fade-in">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-700">
                        대상 반 선택 ({targetClassIds.length}개 반 선택됨)
                      </label>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setTargetClassIds(classes.map((c) => c.id))}
                          className="text-[11px] text-indigo-600 font-bold hover:underline"
                        >
                          전체 선택
                        </button>
                        <span className="text-slate-300 text-xs">|</span>
                        <button
                          type="button"
                          onClick={() => setTargetClassIds([])}
                          className="text-[11px] text-rose-600 font-bold hover:underline"
                        >
                          선택 초기화
                        </button>
                      </div>
                    </div>

                    {classes.length === 0 ? (
                      <p className="text-xs text-slate-400 py-2">개설된 반이 없습니다.</p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto p-1">
                        {classes.map((c) => {
                          const isChecked = targetClassIds.includes(c.id);
                          return (
                            <label
                              key={c.id}
                              className={`flex items-center gap-2.5 p-2.5 rounded-xl border cursor-pointer transition text-xs font-bold ${
                                isChecked
                                  ? 'bg-indigo-50/90 border-indigo-300 text-indigo-950 ring-1 ring-indigo-300 shadow-2xs'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setTargetClassIds((prev) => [...prev, c.id]);
                                  } else {
                                    setTargetClassIds((prev) => prev.filter((id) => id !== c.id));
                                  }
                                }}
                                className="w-4 h-4 text-indigo-600 rounded focus:ring-indigo-500"
                              />
                              <span>🏫 {c.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* 특정 학생 선택 서브 패널 */}
                {targetType === 'STUDENTS' && (
                  <div className="pt-2 border-t border-slate-100 space-y-2 animate-in fade-in">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-700">
                        보충 대상 학생 선택 ({targetStudentIds.length}명 선택됨)
                      </label>
                      {targetStudentIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setTargetStudentIds([])}
                          className="text-[10px] text-rose-600 font-bold hover:underline"
                        >
                          선택 초기화
                        </button>
                      )}
                    </div>

                    <input
                      type="text"
                      value={studentSearchKeyword}
                      onChange={(e) => setStudentSearchKeyword(e.target.value)}
                      placeholder="학생 이름 또는 번호 검색..."
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-800"
                    />

                    <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-xl p-2 bg-slate-50 divide-y divide-slate-100 space-y-1">
                      {filteredStudentsForTarget.length === 0 ? (
                        <div className="p-3 text-center text-xs text-slate-400 font-bold">
                          검색된 학생이 없습니다.
                        </div>
                      ) : (
                        filteredStudentsForTarget.map((s) => {
                          const isChecked = targetStudentIds.includes(s.id);
                          return (
                            <label
                              key={s.id}
                              className="flex items-center justify-between p-1.5 hover:bg-white rounded-lg cursor-pointer transition text-xs font-bold text-slate-800"
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setTargetStudentIds((prev) => [...prev, s.id]);
                                    } else {
                                      setTargetStudentIds((prev) => prev.filter((id) => id !== s.id));
                                    }
                                  }}
                                  className="w-4 h-4 text-indigo-600 rounded focus:ring-indigo-500"
                                />
                                <span>{s.name}</span>
                              </div>
                              <span className="text-[10.5px] text-slate-400 font-normal">
                                {s.parent_phone || '전화번호 없음'}
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* 하루 지정 모드 전용 운영 시간대 (시작 ~ 종료) */}
              {createMode === 'SINGLE' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-slate-700">⏰ 시작 시간</label>
                  <div className="flex gap-2">
                    <select
                      value={(newStartTime || '14:00').split(':')[0]}
                      onChange={(e) => setNewStartTime(`${e.target.value}:${(newStartTime || '14:00').split(':')[1]}`)}
                      className="w-1/2 bg-slate-50 border border-slate-200 rounded-xl px-2 py-2.5 text-sm font-bold text-slate-800 focus:outline-indigo-500"
                    >
                      {Array.from({ length: 24 }).map((_, i) => {
                        const h = i.toString().padStart(2, '0');
                        const label = i < 12 ? `오전 ${i === 0 ? 12 : i}시` : `오후 ${i === 12 ? 12 : i - 12}시`;
                        return <option key={h} value={h}>{label}</option>;
                      })}
                    </select>
                    <select
                      value={(newStartTime || '14:00').split(':')[1]}
                      onChange={(e) => setNewStartTime(`${(newStartTime || '14:00').split(':')[0]}:${e.target.value}`)}
                      className="w-1/2 bg-slate-50 border border-slate-200 rounded-xl px-2 py-2.5 text-sm font-bold text-slate-800 focus:outline-indigo-500"
                    >
                      {['00', '10', '20', '30', '40', '50'].map(m => (
                        <option key={m} value={m}>{m}분</option>
                      ))}
                    </select>
                  </div>
                </div>
                
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-slate-700">⏰ 종료 시간</label>
                  <div className="flex gap-2">
                    <select
                      value={(newEndTime || '16:00').split(':')[0]}
                      onChange={(e) => setNewEndTime(`${e.target.value}:${(newEndTime || '16:00').split(':')[1]}`)}
                      className="w-1/2 bg-slate-50 border border-slate-200 rounded-xl px-2 py-2.5 text-sm font-bold text-slate-800 focus:outline-indigo-500"
                    >
                      {Array.from({ length: 24 }).map((_, i) => {
                        const h = i.toString().padStart(2, '0');
                        const label = i < 12 ? `오전 ${i === 0 ? 12 : i}시` : `오후 ${i === 12 ? 12 : i - 12}시`;
                        return <option key={h} value={h}>{label}</option>;
                      })}
                    </select>
                    <select
                      value={(newEndTime || '16:00').split(':')[1]}
                      onChange={(e) => setNewEndTime(`${(newEndTime || '16:00').split(':')[0]}:${e.target.value}`)}
                      className="w-1/2 bg-slate-50 border border-slate-200 rounded-xl px-2 py-2.5 text-sm font-bold text-slate-800 focus:outline-indigo-500"
                    >
                      {['00', '10', '20', '30', '40', '50'].map(m => (
                        <option key={m} value={m}>{m}분</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
              )}

              {/* 👥 정원 제한 옵션 */}
              <div className="space-y-2 bg-white p-4 rounded-2xl border border-slate-200">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-slate-800">👥 수용 정원 설정</span>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isUnlimitedCapacity}
                      onChange={(e) => setIsUnlimitedCapacity(e.target.checked)}
                      className="w-4 h-4 text-indigo-600 rounded focus:ring-indigo-500"
                    />
                    <span className="text-xs font-black text-indigo-700">인원 제한 없음 (무제한 자유 신청)</span>
                  </label>
                </div>

                {!isUnlimitedCapacity && (
                  <div className="pt-2 border-t border-slate-100 flex items-center gap-3">
                    <span className="text-xs font-bold text-slate-600">시간대별 동시 수용 최대 정원:</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min="1"
                        max="50"
                        value={newMaxCapacity}
                        onChange={(e) => setNewMaxCapacity(e.target.value)}
                        className="w-20 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1 text-sm font-black text-center text-slate-900"
                        required
                      />
                      <span className="text-xs font-bold text-slate-600">명</span>
                    </div>
                  </div>
                )}
              </div>

              {/* 전달 공지사항 */}
              <div className="space-y-1.5">
                <label className="text-xs font-black text-slate-700">📝 학생 전달 공지 / 준비물</label>
                <textarea
                  value={newNotice}
                  onChange={(e) => setNewNotice(e.target.value)}
                  placeholder="학생들에게 전달할 준비물이나 안내사항을 입력하세요."
                  rows={2}
                  className="w-full bg-white border border-slate-200 rounded-xl p-3 text-xs font-semibold text-slate-800 focus:outline-indigo-500"
                />
              </div>

              {/* 푸시 알림 전송 옵션 */}
              <label className="flex items-center gap-2 cursor-pointer bg-white p-3 rounded-xl border border-slate-200">
                <input
                  type="checkbox"
                  checked={sendPushOnCreate}
                  onChange={(e) => setSendPushOnCreate(e.target.checked)}
                  className="w-4 h-4 text-indigo-600 rounded focus:ring-indigo-500"
                />
                <span className="text-xs font-bold text-slate-700">
                  📲 학생들에게 '클리닉 시간 선택 오픈' 스마트폰 푸시 알림 즉시 발송
                </span>
              </label>

              {/* 개설 완료 버튼 */}
              <button
                type="submit"
                disabled={submitting}
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-black py-3.5 rounded-2xl shadow-md shadow-indigo-600/20 transition text-sm flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {submitting ? '일정 개설 중...' : '✨ 클리닉 일정 개설 및 오픈하기'}
              </button>
            </form>
          )}

        </div>
      </div>

      {/* 👤 학생 직접 추가/대리 배정 팝업 모달 */}
      {showAddStudentModal && (
        <div className="fixed inset-0 z-60 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in">
          <div className="bg-white rounded-3xl p-5 sm:p-6 w-full max-w-lg shadow-2xl border border-slate-200 space-y-4 my-auto max-h-[90vh] flex flex-col">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3 shrink-0">
              <h4 className="text-base font-black text-slate-900 flex items-center gap-1.5">
                <span>👤</span>
                <span>학생 클리닉 대리 배정</span>
              </h4>
              <button
                onClick={() => setShowAddStudentModal(false)}
                className="text-slate-400 hover:text-slate-700 font-bold p-1"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleProxyAddStudent} className="space-y-4 overflow-y-auto flex-1 pr-1">
              {/* 학생 선택 */}
              <div className="space-y-1.5">
                <label className="text-xs font-black text-slate-700">배정 대상 학생</label>
                <select
                  value={proxyStudentId}
                  onChange={(e) => handleProxyStudentChange(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs font-bold text-slate-800 focus:outline-indigo-500"
                  required
                >
                  <option value="">학생을 선택하세요</option>
                  {[...students]
                    .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'))
                    .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} {s.class_name ? `[${s.class_name}]` : ''} ({s.parent_phone || '번호 없음'})
                    </option>
                  ))}
                </select>
              </div>

              {/* 도착 시간 1개 선택 (30분 단위) + 방문 목적 3종 */}
              <div className="space-y-3 bg-slate-50/80 p-3.5 rounded-2xl border border-slate-200">
                <div className="space-y-1.5">
                  <label className="text-xs font-black text-slate-800">1. 방문 목적 선택</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {CLINIC_PURPOSE_LIST.map((p) => (
                      <button
                        key={p.code}
                        type="button"
                        onClick={() => setProxyPurpose(p.code)}
                        className={`py-2 rounded-xl border text-xs font-black cursor-pointer ${
                          proxyPurpose === p.code
                            ? 'bg-indigo-600 text-white border-indigo-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'
                        }`}
                      >
                        {p.emoji} {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-black text-slate-800">
                    2. 도착 시간 선택 (30분 단위)
                  </label>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 max-h-44 overflow-y-auto p-0.5">
                    {proxyIntervals.map((intv) => {
                      const isSelected = proxySelectedBlocks[0] === intv.startTime;
                      return (
                        <button
                          key={intv.startTime}
                          type="button"
                          onClick={() => setProxySelectedBlocks([intv.startTime])}
                          className={`p-2 rounded-xl text-center border transition text-xs cursor-pointer ${
                            isSelected
                              ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs font-black'
                              : 'bg-white text-slate-800 border-slate-200 hover:border-indigo-300 font-bold'
                          }`}
                        >
                          <div className="font-mono">{intv.startTime}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 질문 / 학습 교재 */}
              <div className="space-y-1.5">
                <label className="text-xs font-black text-slate-700">질문 / 학습 교재 (선택)</label>
                <input
                  type="text"
                  value={proxySubject}
                  onChange={(e) => setProxySubject(e.target.value)}
                  placeholder="예: 수2 적분 오답노트"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-indigo-500"
                />
              </div>

              {/* 버튼 그룹 */}
              <div className="flex justify-end gap-2 pt-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowAddStudentModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold rounded-xl text-xs transition"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={submitting || proxySelectedBlocks.length === 0}
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-xl text-xs shadow-md shadow-indigo-600/20 transition disabled:opacity-50 active:scale-95"
                >
                  {submitting ? '배정 중...' : `배정 완료 (${proxySelectedBlocks[0] ? `${proxySelectedBlocks[0]} 도착` : '시간 선택'})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}

