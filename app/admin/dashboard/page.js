'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { logout } from '@/lib/useSession';
import PushSubscribersModal from '@/components/PushSubscribersModal';
import WithdrawStudentModal from '@/components/WithdrawStudentModal';
import WithdrawnRecordModal from '@/components/WithdrawnRecordModal';
import PromoteGradesModal from '@/components/PromoteGradesModal';
import { canAccessScoresFeature } from '@/lib/scoresAccess';

export default function AdminDashboard() {
  const [user, setUser] = useState(null);
  const [allTeachers, setAllTeachers] = useState([]);
  const [allClasses, setAllClasses] = useState([]);
  const [allStudents, setAllStudents] = useState([]);
  const [classStudents, setClassStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  
  // 알림 명단 모달 상태
  const [showPushModal, setShowPushModal] = useState(false);

  // 신규 반 생성 및 반 이름 수정 폼
  const [newClassName, setNewClassName] = useState('');
  const [selectedTeacherId, setSelectedTeacherId] = useState('');
  const [editingClassId, setEditingClassId] = useState(null);
  const [editingClassName, setEditingClassName] = useState('');
  const [savingClassName, setSavingClassName] = useState(false);
  const [changingTeacherClass, setChangingTeacherClass] = useState(null);
  const [targetClassTeacherId, setTargetClassTeacherId] = useState('');
  const [syncClassStudentsTeacher, setSyncClassStudentsTeacher] = useState(true);
  const [syncClassEvalsTeacher, setSyncClassEvalsTeacher] = useState(true);
  const [savingClassTeacher, setSavingClassTeacher] = useState(false);

  // 🎯 학생 반 일괄 배정 모달
  const [assignTargetClass, setAssignTargetClass] = useState(null);
  const [selectedStudentIds, setSelectedStudentIds] = useState([]);

  // 🔍 원생 검색, 강사 필터, 학년 필터, 반 개별 추가, 수정 모달 상태
  const [studentSearch, setStudentSearch] = useState('');
  const [filterTeacher, setFilterTeacher] = useState('ALL');
  const [studentGradeFilter, setStudentGradeFilter] = useState('ALL'); // ALL | MIDDLE | HIGH
  const [selectedClassMap, setSelectedClassMap] = useState({});
  const [editingStudent, setEditingStudent] = useState(null);
  const [studentArchiveTab, setStudentArchiveTab] = useState('ACTIVE'); // 'ACTIVE' | 'WITHDRAWN'
  const [withdrawTargetStudent, setWithdrawTargetStudent] = useState(null);
  const [viewingWithdrawnStudent, setViewingWithdrawnStudent] = useState(null);
  const [showPromoteModal, setShowPromoteModal] = useState(false);

  // ⚡ 학년·학교 빠른 편집 & 다중 선택 일괄 적용 상태 (1번 + 2번 통합)
  const [quickProfileMode, setQuickProfileMode] = useState(false);
  const [bulkProfileStudentIds, setBulkProfileStudentIds] = useState([]);
  const [bulkProfileGradeCode, setBulkProfileGradeCode] = useState('KEEP');
  const [bulkProfileSchoolName, setBulkProfileSchoolName] = useState('');
  const [inlineSchoolDrafts, setInlineSchoolDrafts] = useState({});
  const [savingProfileIds, setSavingProfileIds] = useState([]);
  const [customSchoolChips, setCustomSchoolChips] = useState([]);

  useEffect(() => {
    try {
      const savedChips = localStorage.getItem('poom_custom_school_chips');
      if (savedChips) {
        setCustomSchoolChips(JSON.parse(savedChips));
      }
    } catch (e) {}
  }, []);

  // 🎯 반 원생 배정 모달 내 실시간 검색 및 필터 상태
  const [assignModalSearch, setAssignModalSearch] = useState('');
  const [assignModalTeacherFilter, setAssignModalTeacherFilter] = useState('ALL');
  const [onlySelectedInModal, setOnlySelectedInModal] = useState(false);

  // 신규 강사 / 조교 계정 생성 폼
  const [teacherName, setTeacherName] = useState('');
  const [teacherEmail, setTeacherEmail] = useState('');
  const [teacherRole, setTeacherRole] = useState('TEACHER');
  const [uploadingPhones, setUploadingPhones] = useState(false);

  const router = useRouter();

  useEffect(() => {
    const userData = localStorage.getItem('user');
    if (!userData) {
      router.push('/login');
      return;
    }
    try {
      const parsedUser = JSON.parse(userData);
      if (parsedUser.role !== 'HEAD_TEACHER') {
        alert('원장님 전용 관리 페이지입니다.');
        router.push('/teacher/dashboard');
        return;
      }
      setUser(parsedUser);
      fetchAdminData(parsedUser.id);
    } catch (e) {
      console.error(e);
      router.push('/login');
    }
  }, []);

  const fetchAdminData = async (headTeacherId) => {
    try {
      const res = await fetch('/api/admin/data');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '조회 실패');

      const teachers = (data.teachers || []).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));
      setAllTeachers(teachers);

      if (teachers.length > 0 && !selectedTeacherId) {
        setSelectedTeacherId(headTeacherId || teachers[0]?.id || '');
      }

      setAllClasses((data.classes || []).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko')));
      setAllStudents((data.students || []).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko')));
      setClassStudents(data.classStudents || []);
    } catch (err) {
      console.error('Admin Fetch Error:', err);
    } finally {
      setLoading(false);
    }
  };

  // 신규 강사 / 조교 계정 생성
  const handleCreateTeacher = async (e) => {
    e.preventDefault();
    if (!teacherName.trim() || !teacherEmail.trim()) {
      return alert('이름과 이메일/아이디를 입력해 주세요.');
    }

    try {
      const res = await fetch('/api/admin/teachers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: teacherName.trim(),
          email: teacherEmail.trim(),
          role: teacherRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '생성 실패');

      const roleLabel =
        teacherRole === 'ASSISTANT'
          ? '클리닉 조교'
          : teacherRole === 'KIOSK'
          ? '로비 클리닉 키오스크'
          : '선생님';
      alert(`[${teacherName}] ${roleLabel} 계정이 생성되었습니다.\n초기 비밀번호: 1234`);
      setTeacherName('');
      setTeacherEmail('');
      setTeacherRole('TEACHER');
      fetchAdminData(user.id);
    } catch (err) {
      alert(`계정 생성 실패: ${err.message}`);
    }
  };

  // 강사 계정 삭제 기능
  const handleDeleteTeacher = async (teacherId, teacherName, teacherRole) => {
    if (teacherId === user.id || teacherRole === 'HEAD_TEACHER') {
      return alert('원장님 본인 계정은 삭제할 수 없습니다.');
    }

    if (!confirm(`[${teacherName}] 선생님 계정을 삭제하시겠습니까?\n해당 선생님이 담당하던 반과 학생 설정이 해제될 수 있습니다.`)) {
      return;
    }

    try {
      const res = await fetch(`/api/admin/teachers/${teacherId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '삭제 실패');

      alert(`[${teacherName}] 선생님 계정이 삭제되었습니다.`);
      fetchAdminData(user.id);
    } catch (err) {
      alert(`강사 삭제 실패: ${err.message}`);
    }
  };

  // 반 개설
  const handleCreateClass = async (e) => {
    e.preventDefault();
    if (!newClassName.trim()) return alert('반 이름을 입력해 주세요.');

    try {
      const res = await fetch('/api/admin/classes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newClassName.trim(), teacherId: selectedTeacherId || user.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '개설 실패');

      alert(`[${newClassName}] 반이 성공적으로 개설되었습니다.`);
      setNewClassName('');
      fetchAdminData(user.id);
    } catch (err) {
      alert(`반 개설 실패: ${err.message}`);
    }
  };

  // 반 이름 수정
  const handleSaveClassName = async (classId) => {
    const trimmed = editingClassName.trim();
    if (!trimmed) return alert('변경할 반 이름을 입력해 주세요.');
    setSavingClassName(true);
    try {
      const res = await fetch(`/api/admin/classes/${classId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '반 이름 수정 실패');

      setAllClasses((prev) =>
        prev.map((c) => (String(c.id) === String(classId) ? { ...c, name: trimmed } : c))
      );
      setEditingClassId(null);
      setEditingClassName('');
    } catch (err) {
      alert(`반 이름 수정 실패: ${err.message}`);
    } finally {
      setSavingClassName(false);
    }
  };

  // 반 담당 선생님 변경 모달 열기
  const openChangeClassTeacherModal = (cls) => {
    setChangingTeacherClass(cls);
    setTargetClassTeacherId(cls.teacher_id || (allTeachers[0]?.id ?? ''));
    setSyncClassStudentsTeacher(true);
    setSyncClassEvalsTeacher(true);
  };

  // 반 담당 선생님 변경 저장
  const handleSaveClassTeacher = async (e) => {
    e.preventDefault();
    if (!changingTeacherClass || !targetClassTeacherId) {
      return alert('변경할 담당 선생님을 선택해 주세요.');
    }
    setSavingClassTeacher(true);
    try {
      const res = await fetch(`/api/admin/classes/${changingTeacherClass.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          teacherId: targetClassTeacherId,
          syncStudentsTeacher: syncClassStudentsTeacher,
          syncClassEvals: syncClassEvalsTeacher,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '담당 선생님 변경 실패');

      const newTeacher = allTeachers.find((t) => t.id === targetClassTeacherId);
      const extraLines = [];
      if (syncClassStudentsTeacher && data.syncedStudentCount > 0) {
        extraLines.push(`• 소속 학생 ${data.syncedStudentCount}명의 직속 담당 선생님도 함께 변경되었습니다.`);
      }
      if (syncClassEvalsTeacher && data.syncedEvalCount > 0) {
        extraLines.push(`• 이 반의 기존 숙제·평가 기록 ${data.syncedEvalCount}건도 함께 인계되었습니다.`);
      }
      const syncMsg = extraLines.length > 0 ? `\n\n${extraLines.join('\n')}` : '';
      alert(`[${changingTeacherClass.name}] 반의 담당 선생님이 ${newTeacher?.name || ''} 선생님으로 변경되었습니다.${syncMsg}`);
      setChangingTeacherClass(null);
      fetchAdminData(user.id);
    } catch (err) {
      alert(`담당 선생님 변경 실패: ${err.message}`);
    } finally {
      setSavingClassTeacher(false);
    }
  };

  // 반 삭제
  const handleDeleteClass = async (classId, className) => {
    if (!confirm(`[${className}] 반을 삭제하시겠습니까?`)) return;
    try {
      const res = await fetch(`/api/admin/classes/${classId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '삭제 실패');
      fetchAdminData(user.id);
    } catch (err) {
      alert(`삭제 실패: ${err.message}`);
    }
  };

  // 학생 반 일괄 배정 모달 오픈
  const openClassAssignModal = (cls) => {
    setAssignTargetClass(cls);
    setAssignModalSearch('');
    setAssignModalTeacherFilter('ALL');
    setOnlySelectedInModal(false);
    const currentStudentIds = classStudents
      .filter((cs) => cs.class_id === cls.id)
      .map((cs) => cs.student_id);

    setSelectedStudentIds(currentStudentIds);
  };

  const toggleStudentSelection = (stId) => {
    if (selectedStudentIds.includes(stId)) {
      setSelectedStudentIds(selectedStudentIds.filter((id) => id !== stId));
    } else {
      setSelectedStudentIds([...selectedStudentIds, stId]);
    }
  };

  const handleSaveBatchClassAssign = async () => {
    if (!assignTargetClass) return;

    try {
      const res = await fetch('/api/admin/class-assignments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ classId: assignTargetClass.id, studentIds: selectedStudentIds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '배정 실패');

      alert(`[${assignTargetClass.name}] 반에 ${selectedStudentIds.length}명의 학생 배정이 완료되었습니다.`);
      setAssignTargetClass(null);
      fetchAdminData(user.id);
    } catch (err) {
      alert(`배정 실패: ${err.message}`);
    }
  };

  // 📘 원생 반 추가 배정 및 단일 반 배정 해제 (다중 수강/특강 지원)
  const handleAssignClass = async (studentId) => {
    const classId = selectedClassMap[studentId];
    if (!classId) return alert('추가 배정할 반을 선택해 주세요.');

    try {
      const res = await fetch(`/api/teacher/students/${studentId}/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ classId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '배정 실패');
      setSelectedClassMap((prev) => ({ ...prev, [studentId]: '' }));
      fetchAdminData(user.id);
    } catch (err) {
      alert(`반 추가 배정 실패: ${err.message}`);
    }
  };

  const handleUnassignSingleClass = async (studentId, classId, studentName, className) => {
    if (!confirm(`[${studentName}] 원생을 [${className}] 반에서만 배정 해제하시겠습니까?\n(다른 수강 중인 반은 그대로 유지됩니다)`)) {
      return;
    }
    try {
      const res = await fetch(`/api/teacher/students/${studentId}/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ classId, action: 'remove' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '배정 해제 실패');
      fetchAdminData(user.id);
    } catch (err) {
      alert(`배정 해제 실패: ${err.message}`);
    }
  };

  // 👨‍🏫 원생 담당 선생님 원클릭 즉시 변경
  const handleQuickChangeTeacher = async (studentId, newTeacherId) => {
    try {
      const res = await fetch(`/api/admin/students/${studentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teacherId: newTeacherId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '변경 실패');

      const teacherObj = allTeachers.find((t) => t.id === newTeacherId);
      alert(`담당 선생님이 [${teacherObj?.name || '선생님'}]으로 변경되었습니다.`);
      fetchAdminData(user.id);
    } catch (err) {
      alert(`담당 선생님 변경 실패: ${err.message}`);
    }
  };

  // 📲 엑셀 파일로 비어있는 학생 본인 연락처 일괄 채우기
  const handleBulkPhoneUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      setUploadingPhones(true);
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/admin/students/bulk-phones', {
        method: 'POST',
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '일괄 반영 실패');

      const lines = [
        `✅ 비어있던 학생 본인 연락처 ${data.updatedCount}명이 자동 채워졌습니다!`,
        data.skippedAlreadyFilled > 0
          ? `• 이미 입력되어 있어 건너뛴 학생: ${data.skippedAlreadyFilled}명`
          : null,
        data.unmatchedCount > 0
          ? `• 학원 명단과 일치하지 않은 이름(${data.unmatchedCount}건): ${(data.unmatchedNames || []).slice(0, 10).join(', ')}`
          : null,
      ].filter(Boolean);
      alert(lines.join('\n'));
      fetchAdminData(user.id);
    } catch (err) {
      alert(`학생 연락처 일괄 채우기 실패: ${err.message}`);
    } finally {
      setUploadingPhones(false);
    }
  };

  // ✏️ 원생 상세 정보 수정
  const handleUpdateStudent = async (e) => {
    e.preventDefault();
    if (!editingStudent) return;

    try {
      const res = await fetch(`/api/admin/students/${editingStudent.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editingStudent.name,
          email: editingStudent.email,
          parentPhone: editingStudent.parent_phone,
          studentPhone: editingStudent.student_phone ?? '',
          teacherId: editingStudent.teacher_id,
          schoolName: editingStudent.school_name ?? '',
          gradeCode: editingStudent.grade_code || 'H1',
          enrolledDate: editingStudent.enrolled_date ?? '',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '수정 실패');

      alert('원생 정보가 수정되었습니다.');
      setEditingStudent(null);
      fetchAdminData(user.id);
    } catch (err) {
      alert(`수정 실패: ${err.message}`);
    }
  };

  // 🔄 퇴원생 -> 재원생 원클릭 복구
  const handleRestoreStudent = async (studentId, studentName) => {
    if (!confirm(`[${studentName}] 학생을 재원생으로 복구하시겠습니까?\n기존 아이디와 과거 과제표·성적·피드백 그대로 복귀됩니다.`)) return;
    try {
      const res = await fetch(`/api/admin/students/${studentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '복구 실패');

      alert(`[${studentName}] 학생이 재원생으로 복구되었습니다.`);
      fetchAdminData(user.id);
    } catch (err) {
      alert(`복구 실패: ${err.message}`);
    }
  };

  // 🗑️ 휴지통으로 이동 (30일 보관 후 자동 영구 삭제)
  const handleMoveToTrash = async (studentId, studentName) => {
    if (!confirm(`[${studentName}] 학생을 휴지통으로 이동하시겠습니까?\n\n※ 30일간 휴지통에 보관되며, 그 전에는 언제든 복원할 수 있습니다.\n※ 30일 경과 시 계정 및 정보가 자동으로 영구 삭제됩니다.`)) return;
    try {
      const res = await fetch(`/api/admin/students/${studentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'trash' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '휴지통 이동 실패');

      alert(`[${studentName}] 학생이 휴지통으로 이동되었습니다.\n(자동 영구 삭제 예정일: ${data.delete_scheduled_date})`);
      fetchAdminData(user.id);
    } catch (err) {
      alert(`휴지통 이동 실패: ${err.message}`);
    }
  };

  // ♻️ 휴지통에서 복원
  const handleRestoreFromTrash = async (studentId, studentName) => {
    if (!confirm(`[${studentName}] 학생을 휴지통에서 복원하시겠습니까?`)) return;
    try {
      const res = await fetch(`/api/admin/students/${studentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore_from_trash' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '복원 실패');

      alert(`[${studentName}] 학생이 휴지통에서 복원되었습니다.`);
      fetchAdminData(user.id);
    } catch (err) {
      alert(`복원 실패: ${err.message}`);
    }
  };

  // 🗑️ 원생 즉시 영구 삭제 (휴지통 안에서만 사용)
  const handleDeleteStudent = async (studentId, studentName) => {
    if (!confirm(`⚠️ [${studentName}] 원생을 지금 즉시 영구 삭제하시겠습니까?\n\n※ 즉시 영구 삭제 시 30일 대기 없이 바로 제거되며 복구할 수 없습니다.`)) return;
    try {
      const res = await fetch(`/api/admin/students/${studentId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '삭제 실패');

      alert(`[${studentName}] 원생이 즉시 영구 삭제되었습니다.`);
      fetchAdminData(user.id);
    } catch (err) {
      alert(`원생 삭제 실패: ${err.message}`);
    }
  };

  const activeStudents = allStudents.filter((st) => !st.is_withdrawn && !st.is_deleted);
  const withdrawnStudents = allStudents
    .filter((st) => st.is_withdrawn && !st.is_deleted)
    .sort((a, b) => (b.withdrawn_date || '').localeCompare(a.withdrawn_date || ''));
  const trashedStudents = allStudents
    .filter((st) => st.is_deleted)
    .sort((a, b) => (b.deleted_date || '').localeCompare(a.deleted_date || ''));

  const filteredStudents = (
    studentArchiveTab === 'TRASH'
      ? trashedStudents
      : studentArchiveTab === 'WITHDRAWN'
      ? withdrawnStudents
      : activeStudents
  ).filter((st) => {
    const matchSearch = !studentSearch.trim() || 
      (st.name || '').toLowerCase().includes(studentSearch.toLowerCase()) || 
      (st.email || '').toLowerCase().includes(studentSearch.toLowerCase()) ||
      (st.school_name || '').toLowerCase().includes(studentSearch.toLowerCase());
    const matchTeacher = filterTeacher === 'ALL' || st.teacher_id === filterTeacher;
    const matchGrade =
      studentGradeFilter === 'ALL'
        ? true
        : studentGradeFilter === 'ELEMENTARY'
        ? st.school_level === 'ELEMENTARY'
        : studentGradeFilter === 'MIDDLE'
        ? st.school_level === 'MIDDLE'
        : st.school_level === 'HIGH';
    return matchSearch && matchTeacher && matchGrade;
  });

  const modalFilteredStudents = activeStudents.filter((st) => {
    const matchSearch =
      !assignModalSearch.trim() ||
      (st.name || '').toLowerCase().includes(assignModalSearch.toLowerCase()) ||
      (st.email || '').toLowerCase().includes(assignModalSearch.toLowerCase()) ||
      (st.school_name || '').toLowerCase().includes(assignModalSearch.toLowerCase());
    const matchTeacher =
      assignModalTeacherFilter === 'ALL' || st.teacher_id === assignModalTeacherFilter;
    const matchSelected = !onlySelectedInModal || selectedStudentIds.includes(st.id);
    return matchSearch && matchTeacher && matchSelected;
  });

  // 🏫 학원 내 등록된 학교명 + 사용자 추가 학교 칩 목록 자동 추출
  const availableSchoolChips = Array.from(
    new Set([
      ...customSchoolChips,
      ...allStudents.map((s) => (s.school_name || '').trim()).filter(Boolean),
    ])
  );

  const rememberSchoolChip = (schoolName) => {
    const clean = (schoolName || '').trim();
    if (!clean) return;
    setCustomSchoolChips((prev) => {
      if (prev.includes(clean)) return prev;
      const next = [clean, ...prev].slice(0, 20);
      try {
        localStorage.setItem('poom_custom_school_chips', JSON.stringify(next));
      } catch (e) {}
      return next;
    });
  };

  const applyUpdatedProfilesLocally = (updatedProfilesMap) => {
    if (!updatedProfilesMap) return;
    setAllStudents((prev) =>
      prev.map((st) => (updatedProfilesMap[st.id] ? { ...st, ...updatedProfilesMap[st.id] } : st))
    );
  };

  const toggleBulkProfileStudent = (stId) => {
    setBulkProfileStudentIds((prev) =>
      prev.includes(stId) ? prev.filter((id) => id !== stId) : [...prev, stId]
    );
  };

  const toggleSelectClassStudentsForProfile = (classId) => {
    const classStIds = classStudents
      .filter((cs) => String(cs.class_id) === String(classId))
      .map((cs) => cs.student_id)
      .filter((id) => allStudents.some((s) => s.id === id));

    if (classStIds.length === 0) {
      alert('해당 반에 배정된 원생이 없습니다.');
      return;
    }

    const allAlreadySelected = classStIds.every((id) => bulkProfileStudentIds.includes(id));
    if (allAlreadySelected) {
      setBulkProfileStudentIds((prev) => prev.filter((id) => !classStIds.includes(id)));
    } else {
      setBulkProfileStudentIds((prev) => Array.from(new Set([...prev, ...classStIds])));
    }
  };

  const handleBulkApplyProfiles = async () => {
    if (bulkProfileStudentIds.length === 0) {
      alert('일괄 적용할 학생을 먼저 체크해 주세요.');
      return;
    }
    const hasGrade = bulkProfileGradeCode && bulkProfileGradeCode !== 'KEEP';
    const cleanSchool = bulkProfileSchoolName.trim();
    if (!hasGrade && !cleanSchool) {
      alert('일괄 적용할 [학년]을 선택하거나 [학교명]을 입력해 주세요.');
      return;
    }

    setSavingProfileIds((prev) => Array.from(new Set([...prev, ...bulkProfileStudentIds])));
    try {
      const res = await fetch('/api/teacher/students/bulk-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentIds: bulkProfileStudentIds,
          gradeCode: hasGrade ? bulkProfileGradeCode : undefined,
          schoolName: cleanSchool || undefined,
          updateGrade: Boolean(hasGrade),
          updateSchool: Boolean(cleanSchool),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '일괄 적용 실패');

      if (cleanSchool) rememberSchoolChip(cleanSchool);
      applyUpdatedProfilesLocally(data.updatedProfiles);
      setInlineSchoolDrafts((prev) => {
        if (!cleanSchool) return prev;
        const next = { ...prev };
        bulkProfileStudentIds.forEach((id) => {
          next[id] = cleanSchool;
        });
        return next;
      });
      alert(`✅ 선택한 ${bulkProfileStudentIds.length}명의 학년·학교 정보가 한 번에 적용되었습니다!`);
      setBulkProfileStudentIds([]);
      fetchAdminData(user.id);
    } catch (err) {
      alert(`일괄 적용 실패: ${err.message}`);
    } finally {
      setSavingProfileIds((prev) => prev.filter((id) => !bulkProfileStudentIds.includes(id)));
    }
  };

  const handleInlineQuickGrade = async (st, gradeCode) => {
    const isElem = gradeCode.startsWith('E');
    const isMiddle = gradeCode.startsWith('M');
    const gradeNum = Number(gradeCode.slice(1)) || (isElem ? 4 : 1);
    const optimisticLabel = `${isElem ? '초' : isMiddle ? '중' : '고'}${gradeNum}`;

    applyUpdatedProfilesLocally({
      [st.id]: {
        school_level: isElem ? 'ELEMENTARY' : isMiddle ? 'MIDDLE' : 'HIGH',
        school_grade: gradeNum,
        grade_code: gradeCode,
        grade_label: optimisticLabel,
      },
    });
    setSavingProfileIds((prev) => Array.from(new Set([...prev, st.id])));

    try {
      const res = await fetch('/api/teacher/students/bulk-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: [{ studentId: st.id, gradeCode }],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '학년 저장 실패');
      applyUpdatedProfilesLocally(data.updatedProfiles);
    } catch (err) {
      alert(`학년 변경 실패: ${err.message}`);
      fetchAdminData(user.id);
    } finally {
      setSavingProfileIds((prev) => prev.filter((id) => id !== st.id));
    }
  };

  const handleInlineQuickSchool = async (st, schoolValueOverride) => {
    const rawVal =
      schoolValueOverride !== undefined
        ? schoolValueOverride
        : inlineSchoolDrafts[st.id] !== undefined
        ? inlineSchoolDrafts[st.id]
        : st.school_name || '';
    const cleanSchool = String(rawVal).trim();

    if (cleanSchool === (st.school_name || '').trim()) return;

    const inferElem = cleanSchool.endsWith('초') || cleanSchool.endsWith('초등학교');
    const inferMiddle = cleanSchool.endsWith('중') || cleanSchool.endsWith('중학교');
    applyUpdatedProfilesLocally({
      [st.id]: {
        school_name: cleanSchool,
      },
    });
    setInlineSchoolDrafts((prev) => ({ ...prev, [st.id]: cleanSchool }));
    setSavingProfileIds((prev) => Array.from(new Set([...prev, st.id])));

    try {
      const res = await fetch('/api/teacher/students/bulk-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: [
            {
              studentId: st.id,
              schoolName: cleanSchool,
              gradeCode: st.grade_code || (inferElem ? 'E4' : inferMiddle ? 'M1' : undefined),
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '학교명 저장 실패');
      if (cleanSchool) rememberSchoolChip(cleanSchool);
      applyUpdatedProfilesLocally(data.updatedProfiles);
    } catch (err) {
      alert(`학교명 저장 실패: ${err.message}`);
      fetchAdminData(user.id);
    } finally {
      setSavingProfileIds((prev) => prev.filter((id) => id !== st.id));
    }
  };

  if (loading) return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center font-bold text-slate-600">
      원장님 전용 대시보드 로딩 중...
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-100/80 pb-20 font-sans text-slate-800">
      
      {/* 👑 원장님 전용 헤더 */}
      <header className="bg-white/90 backdrop-blur-md border-b border-amber-200/80 sticky top-0 z-30 px-4 sm:px-6 py-3 sm:py-4 shadow-xs">
        <div className="max-w-6xl mx-auto flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3">
          <div className="flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-amber-500 to-amber-600 text-white flex items-center justify-center font-black text-lg shadow-md shadow-amber-500/20 cursor-pointer shrink-0" onClick={() => router.push('/')}>
                품
              </div>
              <div>
                <h1 onClick={() => router.push('/')} className="text-base font-extrabold text-slate-800 cursor-pointer leading-tight whitespace-nowrap">
                  품수학 원장님 통합 교무실
                </h1>
                <p className="text-[11px] text-slate-400 font-semibold flex items-center gap-1.5 mt-0.5 flex-wrap">
                  <span className="bg-amber-100 text-amber-900 border border-amber-300 font-black px-2 py-0.5 rounded-md text-[10px] whitespace-nowrap shrink-0">
                    👑 원장님 관리자 뷰
                  </span>
                  <span className="whitespace-nowrap">{user?.name} 원장님 환영합니다.</span>
                </p>
              </div>
            </div>
            <button
              onClick={async () => { await logout(); router.push('/login'); }}
              className="text-xs bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold px-3 py-1.5 rounded-xl transition lg:hidden whitespace-nowrap shrink-0"
            >
              로그아웃
            </button>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto lg:overflow-visible lg:flex-wrap lg:justify-end pb-0.5 lg:pb-0 scrollbar-none">
            {canAccessScoresFeature(user) && (
              <button
                onClick={() => router.push('/teacher/scores')}
                className="text-xs bg-indigo-600 hover:bg-indigo-700 text-white font-black px-3.5 py-2 rounded-xl transition shadow-xs whitespace-nowrap shrink-0"
              >
                📈 중·고등 성적 추이
              </button>
            )}
            <button
              onClick={() => setShowPushModal(true)}
              className="text-xs bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold px-3.5 py-2 rounded-xl transition border border-emerald-200 whitespace-nowrap shrink-0"
            >
              🔔 알림 켠 학생 명단 보기
            </button>
            <button
              onClick={() => router.push('/teacher/dashboard')}
              className="text-xs bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold px-3.5 py-2 rounded-xl transition border border-indigo-200 whitespace-nowrap shrink-0"
            >
              📘 내 수업 대시보드로 이동
            </button>
            <button
              onClick={async () => { await logout(); router.push('/login'); }}
              className="text-xs bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold px-3.5 py-2 rounded-xl transition whitespace-nowrap hidden lg:inline-block shrink-0"
            >
              로그아웃
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 mt-8 space-y-8">
        {showPushModal && <PushSubscribersModal onClose={() => setShowPushModal(false)} />}

        {/* 📊 학원 전체 현황 요약 카운트 */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white p-5 rounded-3xl border border-slate-200/80 shadow-xs flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-slate-400 block">👨‍🏫 학원 전체 강사 수</span>
              <span className="text-2xl font-black text-slate-800">{allTeachers.length}명</span>
            </div>
            <span className="text-2xl p-3 bg-amber-50 text-amber-600 rounded-2xl">👑</span>
          </div>

          <div className="bg-white p-5 rounded-3xl border border-slate-200/80 shadow-xs flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-slate-400 block">🏫 학원 전체 개설 반</span>
              <span className="text-2xl font-black text-slate-800">{allClasses.length}개 반</span>
            </div>
            <span className="text-2xl p-3 bg-indigo-50 text-indigo-600 rounded-2xl">📘</span>
          </div>

          <div className="bg-white p-5 rounded-3xl border border-slate-200/80 shadow-xs flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-slate-400 block">🎓 학원 전체 원생 수</span>
              <span className="text-2xl font-black text-slate-800">{allStudents.length}명</span>
            </div>
            <span className="text-2xl p-3 bg-blue-50 text-blue-600 rounded-2xl">👥</span>
          </div>
        </section>

        {/* 👑 1. 강사 계정 추가 및 삭제 관리 */}
        <section className="bg-white p-6 rounded-3xl border border-slate-200/80 shadow-xs space-y-5">
          <div className="flex justify-between items-center border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
                <span>👨‍🏫</span> 학원 강사 계정 생성 및 삭제 관리
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">신규 선생님 또는 클리닉 조교 계정을 생성·관리합니다. (초기 비밀번호: 1234 · 조교는 로그인 시 오늘의 클리닉 관제판만 열립니다)</p>
            </div>
            <span className="bg-amber-50 text-amber-900 border border-amber-200 text-xs font-bold px-3 py-1 rounded-full">
              총 {allTeachers.length}명
            </span>
          </div>

          <form onSubmit={handleCreateTeacher} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <select
              value={teacherRole}
              onChange={(e) => setTeacherRole(e.target.value)}
              className="p-3 bg-slate-50 border border-slate-200/80 rounded-2xl text-xs font-extrabold text-slate-800"
            >
              <option value="TEACHER">📘 선생님 (수업/교무실)</option>
              <option value="ASSISTANT">🧑‍💻 조교 (오늘의 클리닉 전용)</option>
              <option value="KIOSK">📱 로비 키오스크 (클리닉 신청 전용)</option>
            </select>
            <input
              type="text"
              placeholder={
                teacherRole === 'ASSISTANT'
                  ? '조교 이름 (예: 김조교)'
                  : teacherRole === 'KIOSK'
                  ? '기기 이름 (예: 로비태블릿)'
                  : '선생님 이름 (예: 이선생)'
              }
              value={teacherName}
              onChange={(e) => setTeacherName(e.target.value)}
              className="p-3 bg-slate-50 border border-slate-200/80 rounded-2xl text-xs font-semibold text-slate-800"
            />
            <input
              type="text"
              placeholder={
                teacherRole === 'ASSISTANT'
                  ? '아이디 (예: ta1)'
                  : teacherRole === 'KIOSK'
                  ? '아이디 (예: kiosk)'
                  : '아이디/이메일 (예: teacher2@test.com)'
              }
              value={teacherEmail}
              onChange={(e) => setTeacherEmail(e.target.value)}
              className="p-3 bg-slate-50 border border-slate-200/80 rounded-2xl text-xs font-semibold text-slate-800"
            />
            <button
              type="submit"
              className={`text-white font-bold py-3 rounded-2xl text-xs shadow-sm transition cursor-pointer ${
                teacherRole === 'ASSISTANT'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : teacherRole === 'KIOSK'
                  ? 'bg-indigo-600 hover:bg-indigo-700'
                  : 'bg-amber-600 hover:bg-amber-700'
              }`}
            >
              {teacherRole === 'ASSISTANT'
                ? '+ 조교 계정 생성'
                : teacherRole === 'KIOSK'
                ? '+ 키오스크 계정 생성'
                : '+ 선생님 계정 생성'}
            </button>
          </form>

          {/* 강사·조교·키오스크 태그 리스트 & 삭제 버튼 */}
          <div className="flex flex-wrap gap-2.5 pt-2">
            {allTeachers.map((t) => (
              <div
                key={t.id}
                className={`border pl-3.5 pr-2.5 py-2 rounded-2xl text-xs font-bold flex items-center gap-2.5 shadow-2xs ${
                  t.role === 'ASSISTANT'
                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                    : t.role === 'KIOSK'
                    ? 'bg-indigo-50/70 border-indigo-200 text-indigo-900'
                    : 'bg-slate-50 border-slate-200/90 text-slate-700'
                }`}
              >
                <span>
                  {t.role === 'HEAD_TEACHER'
                    ? '👑'
                    : t.role === 'ASSISTANT'
                    ? '🧑‍💻'
                    : t.role === 'KIOSK'
                    ? '📱'
                    : '📘'}{' '}
                  {t.name}
                </span>
                {t.role === 'ASSISTANT' && (
                  <span className="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-emerald-600 text-white">
                    조교
                  </span>
                )}
                {t.role === 'KIOSK' && (
                  <span className="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-indigo-600 text-white">
                    키오스크
                  </span>
                )}
                <span className="text-slate-400 font-normal">({t.email})</span>

                {t.role !== 'HEAD_TEACHER' && (
                  <button
                    type="button"
                    onClick={() => handleDeleteTeacher(t.id, t.name, t.role)}
                    className="text-rose-500 hover:text-rose-700 hover:bg-rose-50 font-bold text-[11px] px-1.5 py-0.5 rounded-lg transition cursor-pointer"
                    title="계정 삭제"
                  >
                    삭제
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* 🏫 2. 학원 전체 반 관리 및 담당 강사 지정 */}
        <section className="bg-white p-6 rounded-3xl border border-slate-200/80 shadow-xs space-y-5">
          <div className="flex justify-between items-center border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
                <span>🏫</span> 학원 전체 반 관리 및 강사 배정
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">반을 개설하고 담당 강사를 지정해 원생들을 일괄 배정하세요.</p>
            </div>
            <span className="bg-indigo-50 text-indigo-700 text-xs font-bold px-3 py-1 rounded-full border border-indigo-100">
              총 {allClasses.length}개 반
            </span>
          </div>

          <form onSubmit={handleCreateClass} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              placeholder="신규 반 이름 입력 (예: 고1 정시반)"
              value={newClassName}
              onChange={(e) => setNewClassName(e.target.value)}
              className="flex-1 p-3 bg-slate-50 border border-slate-200/80 rounded-2xl text-xs font-semibold text-slate-800"
            />
            <select
              value={selectedTeacherId}
              onChange={(e) => setSelectedTeacherId(e.target.value)}
              className="p-3 bg-slate-50 border border-slate-200/80 rounded-2xl text-xs font-bold text-slate-700"
            >
              {allTeachers
                .filter((t) => t.role !== 'ASSISTANT' && t.role !== 'KIOSK')
                .map((t) => (
                <option key={t.id} value={t.id}>
                  👨‍🏫 담당: {t.name} 선생님
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-6 py-3 rounded-2xl text-xs shadow-sm transition whitespace-nowrap"
            >
              + 반 개설
            </button>
          </form>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 pt-1">
            {allClasses.map((cls) => {
              const count = classStudents.filter((cs) => cs.class_id === cls.id).length;
              const teacherObj = allTeachers.find((t) => t.id === cls.teacher_id);

              return (
                <div
                  key={cls.id}
                  className="bg-slate-50/80 hover:bg-slate-50 border border-slate-200/80 p-4 rounded-2xl flex flex-col justify-between space-y-3 transition"
                >
                  <div className="flex justify-between items-start gap-2">
                    <div className="flex-1 min-w-0">
                      {editingClassId === cls.id ? (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <input
                            type="text"
                            value={editingClassName}
                            onChange={(e) => setEditingClassName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSaveClassName(cls.id);
                              } else if (e.key === 'Escape') {
                                setEditingClassId(null);
                              }
                            }}
                            autoFocus
                            className="flex-1 min-w-[110px] px-2.5 py-1 bg-white border border-indigo-300 rounded-lg text-xs font-extrabold text-slate-800 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                          <button
                            type="button"
                            disabled={savingClassName}
                            onClick={() => handleSaveClassName(cls.id)}
                            className="px-2 py-1 bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold rounded-lg cursor-pointer"
                          >
                            저장
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingClassId(null)}
                            className="px-2 py-1 bg-slate-200 hover:bg-slate-300 text-slate-700 text-[11px] font-bold rounded-lg cursor-pointer"
                          >
                            취소
                          </button>
                        </div>
                      ) : (
                        <span className="text-sm font-extrabold text-slate-800 block">📘 {cls.name}</span>
                      )}
                      <span className="text-[10px] text-indigo-600 font-bold">담당: {teacherObj?.name || '미지정'}T</span>
                    </div>
                    {editingClassId !== cls.id && (
                      <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openChangeClassTeacherModal(cls)}
                          className="text-xs text-emerald-600 font-bold hover:underline cursor-pointer whitespace-nowrap"
                        >
                          담당변경
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingClassId(cls.id);
                            setEditingClassName(cls.name || '');
                          }}
                          className="text-xs text-indigo-600 font-bold hover:underline cursor-pointer whitespace-nowrap"
                        >
                          이름수정
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteClass(cls.id, cls.name)}
                          className="text-xs text-rose-500 font-bold hover:underline cursor-pointer whitespace-nowrap"
                        >
                          삭제
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex justify-between items-center">
                    <span className="text-xs text-slate-500 font-bold">소속 원생: <span className="text-indigo-600 font-extrabold">{count}명</span></span>
                    
                    <button
                      onClick={() => openClassAssignModal(cls)}
                      className="bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold text-xs px-3 py-1.5 rounded-xl transition shadow-xs"
                    >
                      + 원생 지정 배정
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 🎓 3. 학원 전체 원생 관리 & 직속 담당 강사 지정 */}
        <section className="bg-white p-6 rounded-3xl border border-slate-200/80 shadow-xs space-y-5">
          <datalist id="admin-academy-schools-datalist">
            {availableSchoolChips.map((sch) => (
              <option key={sch} value={sch} />
            ))}
          </datalist>

          <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
                <span>🎓</span> 학원 전체 원생 관리 & 담당 선생님 배정
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                [⚡ 학년·학교 빠른 설정]을 켜면 모달을 열지 않고 여러 명 일괄 적용 또는 1클릭 즉시 변경이 가능합니다.
              </p>
            </div>
            <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
              <label
                className={`px-3 py-1.5 rounded-xl text-xs font-black border transition cursor-pointer flex items-center gap-1 ${
                  uploadingPhones
                    ? 'bg-slate-100 text-slate-400 border-slate-200'
                    : 'bg-sky-50 hover:bg-sky-100 text-sky-800 border-sky-200 shadow-2xs'
                }`}
                title="엑셀(.xlsx/.xls/.csv)에서 비어있는 학생 본인 연락처만 자동으로 채웁니다"
              >
                <span>📲</span>
                <span>{uploadingPhones ? '연락처 반영 중...' : '엑셀로 학생 연락처 채우기'}</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  disabled={uploadingPhones}
                  onChange={handleBulkPhoneUpload}
                  className="hidden"
                />
              </label>
              <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setStudentArchiveTab('ACTIVE')}
                  className={`px-3 py-1 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    studentArchiveTab === 'ACTIVE'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  재원생 {activeStudents.length}명
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStudentArchiveTab('WITHDRAWN');
                    setQuickProfileMode(false);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    studentArchiveTab === 'WITHDRAWN'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  📦 퇴원생 보관함 {withdrawnStudents.length}명
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStudentArchiveTab('TRASH');
                    setQuickProfileMode(false);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    studentArchiveTab === 'TRASH'
                      ? 'bg-rose-600 text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  🗑️ 휴지통 {trashedStudents.length}명
                </button>
              </div>
              {studentArchiveTab === 'ACTIVE' && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowPromoteModal(true)}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-extrabold border transition flex items-center gap-1.5 cursor-pointer shadow-2xs bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 whitespace-nowrap"
                    title="새 학기 진급 시 재원생 학년을 1학년씩 일괄 진급합니다 (고1 5등급제 자동 유지)"
                  >
                    <span>🎓</span>
                    <span>새 학기 일괄 진급</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickProfileMode((prev) => !prev)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-extrabold border transition flex items-center gap-1.5 cursor-pointer shadow-2xs whitespace-nowrap ${
                      quickProfileMode
                        ? 'bg-indigo-600 text-white border-indigo-600 ring-2 ring-indigo-200'
                        : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                    }`}
                  >
                    <span>⚡</span>
                    <span>{quickProfileMode ? '학년·학교 빠른 설정 닫기' : '학년·학교 빠른 일괄 설정'}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* 검색 및 필터 바 */}
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1 relative">
              <input
                type="text"
                placeholder="🔍 학생 이름, 학교명 또는 아이디로 검색..."
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                className="w-full p-3 bg-slate-50 border border-slate-200/80 rounded-2xl text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500"
              />
              {studentSearch && (
                <button
                  type="button"
                  onClick={() => setStudentSearch('')}
                  className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 text-xs font-bold"
                >
                  ✕
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {[
                { id: 'ALL', label: '전체 학년' },
                { id: 'ELEMENTARY', label: '초등 (초4~초6)' },
                { id: 'MIDDLE', label: '중등 (중1~중3)' },
                { id: 'HIGH', label: '고등 (고1~고3)' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStudentGradeFilter(tab.id)}
                  className={`px-3 py-2.5 rounded-2xl text-xs font-extrabold border transition whitespace-nowrap ${
                    studentGradeFilter === tab.id
                      ? 'bg-slate-800 text-white border-slate-800'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <select
              value={filterTeacher}
              onChange={(e) => setFilterTeacher(e.target.value)}
              className="p-3 bg-slate-50 border border-slate-200/80 rounded-2xl text-xs font-bold text-slate-700 focus:outline-none"
            >
              <option value="ALL">👨‍🏫 전체 담당 선생님 보기</option>
              {allTeachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.role === 'HEAD_TEACHER' ? '👑' : '👨‍🏫'} {t.name} 선생님 담당
                </option>
              ))}
            </select>
          </div>

          {/* ⚡ 1번 + 2번 통합: 체크박스/반별 다중 선택 + 학년·학교 일괄 적용 패널 */}
          {quickProfileMode && (() => {
            const visibleIds = filteredStudents.map((s) => s.id);
            const allVisibleSelected =
              visibleIds.length > 0 && visibleIds.every((id) => bulkProfileStudentIds.includes(id));
            const unenteredIds = filteredStudents
              .filter((s) => !(s.school_name || '').trim())
              .map((s) => s.id);

            return (
              <div className="bg-indigo-50/70 border-2 border-indigo-200/90 rounded-2xl p-4 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-indigo-200/60 pb-3">
                  <div>
                    <div className="text-xs font-black text-indigo-950 flex items-center gap-1.5">
                      <span>⚡</span>
                      <span>방법 1 · 다중 체크 후 학년·학교 한 번에 일괄 적용</span>
                      <span className="bg-indigo-600 text-white px-2 py-0.5 rounded-full text-[11px]">
                        선택됨 {bulkProfileStudentIds.length}명
                      </span>
                    </div>
                    <p className="text-[11px] text-indigo-700 font-semibold mt-0.5">
                      반 버튼을 눌러 반 학생 전체를 한 번에 체크하거나, 아래 학생 목록에서 바로 [중1~고3] 버튼을 눌러 1초 만에 수정하세요.
                    </p>
                  </div>
                  {bulkProfileStudentIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setBulkProfileStudentIds([])}
                      className="text-[11px] font-extrabold text-rose-600 hover:underline self-start sm:self-center cursor-pointer"
                    >
                      선택 전체 해제 ({bulkProfileStudentIds.length}명)
                    </button>
                  )}
                </div>

                {/* 빠른 학생 선택 버튼 줄 */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-extrabold text-slate-700 block">
                    1️⃣ 적용할 원생 빠르게 선택하기 (클릭 시 체크박스 자동 선택)
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        if (allVisibleSelected) {
                          setBulkProfileStudentIds((prev) =>
                            prev.filter((id) => !visibleIds.includes(id))
                          );
                        } else {
                          setBulkProfileStudentIds((prev) =>
                            Array.from(new Set([...prev, ...visibleIds]))
                          );
                        }
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                        allVisibleSelected
                          ? 'bg-slate-800 text-white border-slate-800'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {allVisibleSelected
                        ? `☑️ 현재 목록 전체 해제 (${visibleIds.length}명)`
                        : `☑️ 현재 목록 전체 선택 (${visibleIds.length}명)`}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (unenteredIds.length === 0) {
                          alert('현재 목록에 학교명이 비어 있는 원생이 없습니다.');
                          return;
                        }
                        setBulkProfileStudentIds(unenteredIds);
                      }}
                      className="px-3 py-1.5 rounded-xl text-xs font-extrabold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 transition cursor-pointer"
                    >
                      🔍 학교 미입력 원생만 선택 ({unenteredIds.length}명)
                    </button>

                    {allClasses.map((cls) => {
                      const clsStIds = classStudents
                        .filter((cs) => String(cs.class_id) === String(cls.id))
                        .map((cs) => cs.student_id)
                        .filter((id) => allStudents.some((s) => s.id === id));
                      if (clsStIds.length === 0) return null;
                      const isClsSelected = clsStIds.every((id) =>
                        bulkProfileStudentIds.includes(id)
                      );
                      return (
                        <button
                          key={cls.id}
                          type="button"
                          onClick={() => toggleSelectClassStudentsForProfile(cls.id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                            isClsSelected
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                              : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                          }`}
                        >
                          📘 {cls.name} 전체 선택 ({clsStIds.length}명)
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 일괄 적용할 학년 & 학교명 컨트롤 */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end bg-white p-3.5 rounded-2xl border border-indigo-100">
                  <div className="lg:col-span-5">
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1.5">
                      2️⃣ 일괄 변경할 학년 선택
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { code: 'KEEP', label: '변경안함' },
                        { code: 'E4', label: '초4' },
                        { code: 'E5', label: '초5' },
                        { code: 'E6', label: '초6' },
                        { code: 'M1', label: '중1' },
                        { code: 'M2', label: '중2' },
                        { code: 'M3', label: '중3' },
                        { code: 'H1', label: '고1' },
                        { code: 'H2', label: '고2' },
                        { code: 'H3', label: '고3' },
                      ].map((opt) => {
                        const active = bulkProfileGradeCode === opt.code;
                        const isElem = opt.code.startsWith('E');
                        const isMid = opt.code.startsWith('M');
                        return (
                          <button
                            key={opt.code}
                            type="button"
                            onClick={() => setBulkProfileGradeCode(opt.code)}
                            className={`px-3 py-2 rounded-xl text-xs font-extrabold border transition whitespace-nowrap cursor-pointer ${
                              active
                                ? isElem
                                  ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                                  : isMid
                                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                                  : opt.code === 'KEEP'
                                  ? 'bg-slate-700 text-white border-slate-700'
                                  : 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="lg:col-span-4">
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1.5">
                      3️⃣ 일괄 적용할 학교명 (비워두면 기존 학교 유지)
                    </label>
                    <input
                      type="text"
                      list="admin-academy-schools-datalist"
                      placeholder="예: 분당고, 낙생고, 서현중 (아래 칩 클릭 가능)"
                      value={bulkProfileSchoolName}
                      onChange={(e) => setBulkProfileSchoolName(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 placeholder-slate-400 focus:outline-none focus:border-indigo-500 focus:bg-white"
                    />
                  </div>

                  <div className="lg:col-span-3">
                    <button
                      type="button"
                      onClick={handleBulkApplyProfiles}
                      disabled={bulkProfileStudentIds.length === 0}
                      className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white font-black py-2.5 px-4 rounded-xl text-xs shadow-sm transition cursor-pointer whitespace-nowrap"
                    >
                      ⚡ 선택한 {bulkProfileStudentIds.length}명 일괄 적용
                    </button>
                  </div>

                  {/* 자주 쓰는 학교 빠른 선택 칩 */}
                  <div className="lg:col-span-12 pt-1 border-t border-slate-100 flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11px] font-extrabold text-slate-500 mr-1">
                      🏫 학교 빠른 칩 (클릭하여 선택):
                    </span>
                    {availableSchoolChips.length === 0 ? (
                      <span className="text-[11px] text-slate-400">
                        학교명을 한 번이라도 입력하면 이곳에 빠른 선택 칩 버튼이 자동 생성됩니다.
                      </span>
                    ) : (
                      availableSchoolChips.map((sch) => (
                        <button
                          key={sch}
                          type="button"
                          onClick={() =>
                            setBulkProfileSchoolName((prev) => (prev === sch ? '' : sch))
                          }
                          className={`px-2.5 py-1 rounded-lg text-xs font-extrabold border transition cursor-pointer ${
                            bulkProfileSchoolName === sch
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-indigo-50 hover:text-indigo-700'
                          }`}
                        >
                          🏫 {sch}
                        </button>
                      ))
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const added = prompt('자주 쓰는 학교명을 입력해 주세요 (예: 분당고, 낙생고, 서현중):');
                        if (added && added.trim()) {
                          rememberSchoolChip(added.trim());
                          setBulkProfileSchoolName(added.trim());
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-white hover:bg-slate-100 text-indigo-600 border border-dashed border-indigo-300 transition cursor-pointer"
                    >
                      + 학교 칩 추가
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* 원생 리스트 */}
          <div className="space-y-3">
            {filteredStudents.length === 0 ? (
              <div className="text-center py-10 text-slate-400 text-xs font-bold">
                검색 조건에 맞는 원생이 없습니다.
              </div>
            ) : (
              filteredStudents.map((st) => {
                const studentEnrolledClassIds = classStudents
                  .filter((cs) => cs.student_id === st.id)
                  .map((cs) => String(cs.class_id));

                const assignedClasses = allClasses.filter((c) =>
                  studentEnrolledClassIds.includes(String(c.id))
                );
                const availableClassesForSt = allClasses.filter(
                  (c) => !studentEnrolledClassIds.includes(String(c.id))
                );
                const teacherObj = allTeachers.find((t) => t.id === st.teacher_id);
                const isElem = st.school_level === 'ELEMENTARY';
                const isMiddle = st.school_level === 'MIDDLE';
                const displayGradeBadge =
                  st.grade_label ||
                  (st.school_name
                    ? `${isElem ? '초' : isMiddle ? '중' : '고'}${st.school_grade || (isElem ? 4 : 1)}`
                    : '');
                const isBulkChecked = bulkProfileStudentIds.includes(st.id);
                const isRowSaving = savingProfileIds.includes(st.id);
                const currentDraftSchool =
                  inlineSchoolDrafts[st.id] !== undefined
                    ? inlineSchoolDrafts[st.id]
                    : st.school_name || '';

                return (
                  <div
                    key={st.id}
                    className={`p-4 rounded-2xl border flex flex-col gap-3 transition ${
                      quickProfileMode && isBulkChecked
                        ? 'bg-indigo-50/60 border-indigo-300 ring-1 ring-indigo-200'
                        : 'bg-slate-50/80 hover:bg-slate-50 border-slate-200/80'
                    }`}
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div className="flex items-start gap-3">
                        {quickProfileMode && (
                          <input
                            type="checkbox"
                            checked={isBulkChecked}
                            onChange={() => toggleBulkProfileStudent(st.id)}
                            className="mt-1 w-4 h-4 accent-indigo-600 rounded cursor-pointer shrink-0"
                            title="체크하여 일괄 적용 대상에 포함"
                          />
                        )}
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              onClick={() => {
                                if (quickProfileMode) toggleBulkProfileStudent(st.id);
                              }}
                              className={`font-extrabold text-sm text-slate-800 ${
                                quickProfileMode ? 'cursor-pointer hover:text-indigo-700' : ''
                              }`}
                            >
                              {st.name}
                            </span>
                            {(displayGradeBadge || st.school_name) && (
                              <span
                                className={`px-2 py-0.5 rounded-md font-extrabold text-[11px] border whitespace-nowrap ${
                                  isElem
                                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                                    : isMiddle
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                }`}
                              >
                                {[displayGradeBadge, st.school_name].filter(Boolean).join(' · ')}
                              </span>
                            )}
                            <span className="text-slate-400 text-xs font-semibold">({st.email})</span>
                            {st.parent_phone ? (
                              <span className="bg-amber-100 text-amber-900 border border-amber-200 px-2 py-0.5 rounded-full font-bold text-[10px]">
                                📱 {st.parent_phone}
                              </span>
                            ) : (
                              <span className="bg-slate-200 text-slate-500 px-2 py-0.5 rounded-full font-semibold text-[10px]">
                                연락처 미등록
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-3 text-xs flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-slate-400 font-bold">수강 반({assignedClasses.length}):</span>
                              {assignedClasses.length > 0 ? (
                                assignedClasses.map((cls) => {
                                  const clsTeacher = allTeachers.find((t) => t.id === cls.teacher_id);
                                  return (
                                    <span
                                      key={cls.id}
                                      className="inline-flex items-center gap-1.5 bg-indigo-50 text-indigo-700 border border-indigo-200 pl-2.5 pr-1.5 py-0.5 rounded-full font-bold text-[11px]"
                                    >
                                      <span>
                                        📘 {cls.name}
                                        {clsTeacher ? ` (${clsTeacher.name}T)` : ''}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => handleUnassignSingleClass(st.id, cls.id, st.name, cls.name)}
                                        className="w-4 h-4 rounded-full bg-indigo-100 hover:bg-rose-500 hover:text-white text-indigo-600 text-[10px] font-black flex items-center justify-center transition cursor-pointer"
                                        title={`[${cls.name}] 반에서만 배정 해제`}
                                      >
                                        ✕
                                      </button>
                                    </span>
                                  );
                                })
                              ) : (
                                <span className="bg-rose-50 text-rose-600 border border-rose-100 px-2 py-0.5 rounded-lg font-bold text-[11px]">
                                  미배정
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5">
                              <span className="text-slate-400 font-bold">직속 담당:</span>
                              <span className="bg-amber-50 text-amber-900 border border-amber-200 px-2 py-0.5 rounded-lg font-extrabold text-[11px]">
                                {teacherObj?.role === 'HEAD_TEACHER' ? '👑' : '👨‍🏫'} {teacherObj?.name || '미지정'}T
                              </span>
                            </div>

                            {st.is_withdrawn && !st.is_deleted && (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="bg-amber-100 text-amber-950 border border-amber-300 px-2.5 py-0.5 rounded-lg font-extrabold text-[11px]">
                                  📅 퇴원일: {st.withdrawn_date || '미기재'}
                                </span>
                                {st.withdrawn_reason && (
                                  <span className="bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded-lg font-semibold text-[11px]">
                                    📝 {st.withdrawn_reason}
                                  </span>
                                )}
                              </div>
                            )}

                            {st.is_deleted && (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="bg-rose-50 text-rose-800 border border-rose-200 px-2.5 py-0.5 rounded-lg font-extrabold text-[11px]">
                                  🗑️ 삭제일: {st.deleted_date || '-'}
                                </span>
                                <span className="bg-rose-100 text-rose-950 border border-rose-300 px-2.5 py-0.5 rounded-lg font-extrabold text-[11px]">
                                  ⏰ 영구삭제 예정: {st.delete_scheduled_date || '-'}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                        {studentArchiveTab === 'TRASH' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setViewingWithdrawnStudent(st)}
                              className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold px-3 py-2 rounded-xl text-xs transition whitespace-nowrap shadow-2xs cursor-pointer"
                            >
                              📊 기록·과제표
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRestoreFromTrash(st.id, st.name)}
                              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-2 rounded-xl text-xs transition whitespace-nowrap shadow-xs cursor-pointer"
                            >
                              ♻️ 복원하기
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteStudent(st.id, st.name)}
                              className="text-rose-600 hover:text-rose-800 font-bold px-2 py-1 text-xs transition cursor-pointer"
                            >
                              즉시 영구삭제
                            </button>
                          </>
                        ) : studentArchiveTab === 'WITHDRAWN' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setViewingWithdrawnStudent(st)}
                              className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold px-3 py-2 rounded-xl text-xs transition whitespace-nowrap shadow-2xs cursor-pointer"
                            >
                              📊 기록·과제표
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRestoreStudent(st.id, st.name)}
                              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-2 rounded-xl text-xs transition whitespace-nowrap shadow-xs cursor-pointer"
                            >
                              🔄 재원 복구
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveToTrash(st.id, st.name)}
                              className="text-rose-500 hover:text-rose-700 font-bold px-2 py-1 text-xs transition cursor-pointer"
                              title="휴지통으로 이동 후 30일 뒤 자동 영구 삭제"
                            >
                              🗑️ 휴지통
                            </button>
                          </>
                        ) : (
                          <>
                            {/* 반 추가 배정 드롭다운 */}
                            <select
                              value={selectedClassMap[st.id] || ''}
                              onChange={(e) => setSelectedClassMap({ ...selectedClassMap, [st.id]: e.target.value })}
                              className="p-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700"
                            >
                              <option value="">
                                {availableClassesForSt.length > 0 ? '+ 반 추가 선택...' : '전체 반 배정됨'}
                              </option>
                              {availableClassesForSt.map((cls) => {
                                const clsTeacher = allTeachers.find((t) => t.id === cls.teacher_id);
                                return (
                                  <option key={cls.id} value={cls.id}>
                                    📘 {cls.name} ({clsTeacher?.name || '선생님'}T)
                                  </option>
                                );
                              })}
                            </select>

                            <button
                              type="button"
                              onClick={() => handleAssignClass(st.id)}
                              disabled={availableClassesForSt.length === 0}
                              className="bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white font-bold px-3 py-2 rounded-xl text-xs transition whitespace-nowrap shadow-xs cursor-pointer"
                            >
                              + 반 추가
                            </button>

                            {/* 빠른 담당 선생님 변경 드롭다운 */}
                            <select
                              value={st.teacher_id || ''}
                              onChange={(e) => handleQuickChangeTeacher(st.id, e.target.value)}
                              className="p-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700"
                              title="직속 담당 선생님 변경"
                            >
                              <option value="" disabled>-- 담당 강사 선택 --</option>
                              {allTeachers.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.role === 'HEAD_TEACHER' ? '👑' : '👨‍🏫'} {t.name} 선생님
                                </option>
                              ))}
                            </select>

                            <button
                              type="button"
                              onClick={() =>
                                setEditingStudent({
                                  ...st,
                                  grade_code:
                                    st.grade_code ||
                                    `${st.school_level === 'ELEMENTARY' ? 'E' : st.school_level === 'MIDDLE' ? 'M' : 'H'}${st.school_grade || (st.school_level === 'ELEMENTARY' ? 4 : 1)}`,
                                })
                              }
                              className="bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 font-bold px-3 py-2 rounded-xl text-xs transition whitespace-nowrap shadow-2xs"
                            >
                              ✏️ 수정
                            </button>

                            <button
                              type="button"
                              onClick={() => setWithdrawTargetStudent(st)}
                              className="bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold px-2.5 py-2 rounded-xl text-xs transition whitespace-nowrap cursor-pointer"
                              title="데이터를 보존한 채 퇴원 처리합니다"
                            >
                              📦 퇴원
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* ⚡ 방법 2: 모달 없이 학생 행에서 바로 누르는 1클릭 학년 버튼 + 인라인 학교 입력 */}
                    {quickProfileMode && (
                      <div className="pt-2.5 border-t border-slate-200/80 flex flex-col md:flex-row md:items-center justify-between gap-2.5 bg-white/90 p-2.5 rounded-xl">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[11px] font-extrabold text-slate-500 mr-1">
                            🎓 1클릭 학년:
                          </span>
                          {[
                            { code: 'E4', label: '초4' },
                            { code: 'E5', label: '초5' },
                            { code: 'E6', label: '초6' },
                            { code: 'M1', label: '중1' },
                            { code: 'M2', label: '중2' },
                            { code: 'M3', label: '중3' },
                            { code: 'H1', label: '고1' },
                            { code: 'H2', label: '고2' },
                            { code: 'H3', label: '고3' },
                          ].map((g) => {
                            const isCurrentGrade =
                              Boolean(displayGradeBadge) && st.grade_code === g.code;
                            const isElemG = g.code.startsWith('E');
                            const isMidG = g.code.startsWith('M');
                            return (
                              <button
                                key={g.code}
                                type="button"
                                onClick={() => handleInlineQuickGrade(st, g.code)}
                                className={`px-2.5 py-1 rounded-lg text-xs font-extrabold border transition cursor-pointer ${
                                  isCurrentGrade
                                    ? isElemG
                                      ? 'bg-amber-500 text-white border-amber-500 shadow-2xs'
                                      : isMidG
                                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                                      : 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                                }`}
                              >
                                {g.label}
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
                          <span className="text-[11px] font-extrabold text-slate-500 whitespace-nowrap">
                            🏫 학교:
                          </span>
                          <input
                            type="text"
                            list="admin-academy-schools-datalist"
                            placeholder="학교명 입력 후 Enter"
                            value={currentDraftSchool}
                            onChange={(e) =>
                              setInlineSchoolDrafts((prev) => ({
                                ...prev,
                                [st.id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleInlineQuickSchool(st, currentDraftSchool);
                              }
                            }}
                            onBlur={() => {
                              if (currentDraftSchool.trim() !== (st.school_name || '').trim()) {
                                handleInlineQuickSchool(st, currentDraftSchool);
                              }
                            }}
                            className="w-36 sm:w-44 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800 focus:outline-none focus:border-indigo-500 focus:bg-white"
                          />
                          <button
                            type="button"
                            onClick={() => handleInlineQuickSchool(st, currentDraftSchool)}
                            className="px-2.5 py-1 rounded-lg text-xs font-extrabold bg-slate-800 hover:bg-slate-900 text-white transition cursor-pointer whitespace-nowrap"
                          >
                            저장
                          </button>
                          {bulkProfileSchoolName.trim() &&
                            bulkProfileSchoolName.trim() !== (st.school_name || '').trim() && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleInlineQuickSchool(st, bulkProfileSchoolName.trim())
                                }
                                className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition cursor-pointer whitespace-nowrap"
                                title="상단에 선택된 학교명을 이 학생에게 1클릭으로 즉시 적용합니다"
                              >
                                🏫 &apos;{bulkProfileSchoolName.trim()}&apos; 찍기
                              </button>
                            )}
                          {isRowSaving && (
                            <span className="text-[10px] font-bold text-indigo-600 animate-pulse whitespace-nowrap">
                              저장중...
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

      </main>

      {/* 🎯 모달 1: 원생 지정 일괄 배정 */}
      {assignTargetClass && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-3xl p-6 w-full max-w-lg space-y-4 shadow-2xl animate-in fade-in zoom-in-95 my-8">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-800">
                  📘 [{assignTargetClass.name}] 반 원생 일괄 배정
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">배정할 원생들을 검색하거나 체크해 주세요.</p>
              </div>
              <button onClick={() => setAssignTargetClass(null)} className="text-slate-400 hover:text-slate-600 font-bold text-xs">✕</button>
            </div>

            {/* 🔍 실시간 원생 검색 & 강사 필터 */}
            <div className="space-y-2">
              <div className="flex gap-2">
                <div className="flex-1 relative">
                  <input
                    type="text"
                    placeholder="🔍 학생 이름 또는 아이디로 검색..."
                    value={assignModalSearch}
                    onChange={(e) => setAssignModalSearch(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:border-indigo-500"
                    autoFocus
                  />
                  {assignModalSearch && (
                    <button
                      type="button"
                      onClick={() => setAssignModalSearch('')}
                      className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 text-xs font-bold"
                    >
                      ✕
                    </button>
                  )}
                </div>

                <select
                  value={assignModalTeacherFilter}
                  onChange={(e) => setAssignModalTeacherFilter(e.target.value)}
                  className="p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:outline-none"
                >
                  <option value="ALL">전체 강사</option>
                  {allTeachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}T 담당
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-between items-center text-[11px] font-bold text-slate-500 px-1">
                <button
                  type="button"
                  onClick={() => setOnlySelectedInModal(!onlySelectedInModal)}
                  className={`px-2 py-1 rounded-lg border transition ${
                    onlySelectedInModal
                      ? 'bg-indigo-50 text-indigo-700 border-indigo-200 font-extrabold'
                      : 'bg-white text-slate-500 border-slate-200'
                  }`}
                >
                  {onlySelectedInModal ? '✓ 선택된 원생만 보기 중' : '선택된 원생만 모아보기'}
                </button>

                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const visibleIds = modalFilteredStudents.map((s) => s.id);
                      const merged = Array.from(new Set([...selectedStudentIds, ...visibleIds]));
                      setSelectedStudentIds(merged);
                    }}
                    className="text-indigo-600 hover:underline"
                  >
                    검색결과 전체선택
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={() => {
                      const visibleIds = modalFilteredStudents.map((s) => s.id);
                      setSelectedStudentIds(selectedStudentIds.filter((id) => !visibleIds.includes(id)));
                    }}
                    className="text-slate-400 hover:underline"
                  >
                    검색결과 전체해제
                  </button>
                </div>
              </div>
            </div>

            {/* 원생 목록 리스트 */}
            <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
              {modalFilteredStudents.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center font-bold">
                  {assignModalSearch.trim() ? `'${assignModalSearch}' 검색 결과가 없습니다.` : '등록된 원생이 없습니다.'}
                </p>
              ) : (
                modalFilteredStudents.map((st) => {
                  const isChecked = selectedStudentIds.includes(st.id);
                  const teacherObj = allTeachers.find((t) => t.id === st.teacher_id);
                  const otherClasses = classStudents
                    .filter((cs) => cs.student_id === st.id && cs.class_id !== assignTargetClass.id)
                    .map((cs) => allClasses.find((c) => c.id === cs.class_id)?.name)
                    .filter(Boolean);

                  return (
                    <label
                      key={st.id}
                      className={`flex items-center justify-between p-3 rounded-2xl border transition cursor-pointer ${
                        isChecked ? 'bg-indigo-50/90 border-indigo-300 shadow-2xs' : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleStudentSelection(st.id)}
                          className="w-4 h-4 text-indigo-600 accent-indigo-600 rounded"
                        />
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-black text-slate-800">{st.name}</span>
                            {st.grade_label && (
                              <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700">
                                {st.grade_label}
                              </span>
                            )}
                            <span className="text-[10px] text-slate-400">({st.email})</span>
                          </div>

                          <div className="flex items-center gap-2 mt-0.5 text-[10.5px]">
                            <span className="text-amber-800 font-bold">
                              담당: {teacherObj?.role === 'HEAD_TEACHER' ? '👑' : '👨‍🏫'} {teacherObj?.name || '미지정'}T
                            </span>
                            {otherClasses.length > 0 && (
                              <span className="bg-slate-200 text-slate-600 px-1.5 py-0.2 rounded text-[9.5px] font-semibold">
                                타반: {otherClasses.join(', ')}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {isChecked && (
                        <span className="text-xs font-black text-indigo-600 whitespace-nowrap">
                          선택됨 ✓
                        </span>
                      )}
                    </label>
                  );
                })
              )}
            </div>

            <div className="flex justify-between items-center bg-slate-50 p-3 rounded-xl text-xs font-bold border border-slate-200/60">
              <span className="text-slate-600">선택된 원생:</span>
              <span className="text-indigo-600 font-extrabold">{selectedStudentIds.length}명</span>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setAssignTargetClass(null)}
                className="w-1/2 bg-slate-100 hover:bg-slate-200 text-slate-600 py-3 rounded-2xl text-xs font-bold transition"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleSaveBatchClassAssign}
                className="w-1/2 bg-indigo-600 hover:bg-indigo-700 text-white py-3 rounded-2xl text-xs font-bold shadow-md transition"
              >
                배정 완료 저장
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ✏️ 모달 2: 원생 정보 및 담당 선생님 수정 */}
      {editingStudent && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl animate-in fade-in zoom-in-95 my-8">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <h4 className="text-base font-extrabold text-slate-800">✏️ 원생 정보 및 담당 선생님 수정</h4>
              <button onClick={() => setEditingStudent(null)} className="text-slate-400 hover:text-slate-600 font-bold text-xs">✕</button>
            </div>

            <form onSubmit={handleUpdateStudent} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">학생 이름</label>
                <input
                  type="text"
                  value={editingStudent.name || ''}
                  onChange={(e) => setEditingStudent({ ...editingStudent, name: e.target.value })}
                  className="w-full p-3 bg-slate-50 border border-slate-200/80 rounded-2xl text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">🎓 학년 구분 (초4~고3)</label>
                  <select
                    value={
                      editingStudent.grade_code ||
                      `${editingStudent.school_level === 'ELEMENTARY' ? 'E' : editingStudent.school_level === 'MIDDLE' ? 'M' : 'H'}${editingStudent.school_grade || (editingStudent.school_level === 'ELEMENTARY' ? 4 : 1)}`
                    }
                    onChange={(e) =>
                      setEditingStudent({ ...editingStudent, grade_code: e.target.value })
                    }
                    className="w-full p-3 bg-slate-50 border border-slate-200/80 rounded-2xl text-xs font-bold text-slate-800 focus:outline-none focus:border-indigo-500"
                  >
                    <optgroup label="초등학교 (초4~초6)">
                      <option value="E4">초등학교 4학년 (초4)</option>
                      <option value="E5">초등학교 5학년 (초5)</option>
                      <option value="E6">초등학교 6학년 (초6)</option>
                    </optgroup>
                    <optgroup label="중학교 (성취도 A~E + 고교 환산)">
                      <option value="M1">중학교 1학년 (중1)</option>
                      <option value="M2">중학교 2학년 (중2)</option>
                      <option value="M3">중학교 3학년 (중3)</option>
                    </optgroup>
                    <optgroup label="고등학교 (내신·모의고사 등급)">
                      <option value="H1">고등학교 1학년 (고1 · 5등급제)</option>
                      <option value="H2">고등학교 2학년 (고2 · 9등급제)</option>
                      <option value="H3">고등학교 3학년 (고3 · 9등급제)</option>
                    </optgroup>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">🏫 재학 학교명</label>
                  <input
                    type="text"
                    placeholder="예: 서현중, 분당고"
                    value={editingStudent.school_name || ''}
                    onChange={(e) =>
                      setEditingStudent({ ...editingStudent, school_name: e.target.value })
                    }
                    className="w-full p-3 bg-slate-50 border border-slate-200/80 rounded-2xl text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">아이디 / 이메일</label>
                  <input
                    type="text"
                    value={editingStudent.email || ''}
                    onChange={(e) => setEditingStudent({ ...editingStudent, email: e.target.value })}
                    className="w-full p-3 bg-slate-50 border border-slate-200/80 rounded-2xl text-xs font-semibold text-slate-800 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">📅 첫 등록 날짜</label>
                  <input
                    type="date"
                    value={editingStudent.enrolled_date || ''}
                    onChange={(e) => setEditingStudent({ ...editingStudent, enrolled_date: e.target.value })}
                    className="w-full p-3 bg-emerald-50/50 border border-emerald-200 rounded-2xl text-xs font-bold text-slate-800 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">📲 학생 본인 연락처 (클리닉 연락용)</label>
                  <input
                    type="tel"
                    placeholder="010-0000-0000"
                    value={editingStudent.student_phone || ''}
                    onChange={(e) => setEditingStudent({ ...editingStudent, student_phone: e.target.value })}
                    className="w-full p-3 bg-sky-50/50 border border-sky-200 rounded-2xl text-xs font-semibold text-slate-800 focus:outline-none focus:border-sky-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">📱 학부모 연락처 (알림톡 수신용)</label>
                  <input
                    type="tel"
                    placeholder="010-1234-5678"
                    value={editingStudent.parent_phone || ''}
                    onChange={(e) => setEditingStudent({ ...editingStudent, parent_phone: e.target.value })}
                    className="w-full p-3 bg-amber-50/50 border border-amber-200 rounded-2xl text-xs font-semibold text-slate-800 focus:outline-none focus:border-amber-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">👨‍🏫 직속 담당 선생님 (Q&A 및 관리)</label>
                <select
                  value={editingStudent.teacher_id || ''}
                  onChange={(e) => setEditingStudent({ ...editingStudent, teacher_id: e.target.value })}
                  className="w-full p-3 bg-indigo-50/60 border border-indigo-200 rounded-2xl text-xs font-bold text-slate-800 focus:outline-none focus:border-indigo-500"
                >
                  {allTeachers
                    .filter((t) => t.role !== 'ASSISTANT' && t.role !== 'KIOSK')
                    .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.role === 'HEAD_TEACHER' ? '👑' : '👨‍🏫'} {t.name} 선생님
                    </option>
                  ))}
                </select>
                <p className="text-[10.5px] text-slate-400 mt-1.5 leading-relaxed">
                  💡 담당 선생님을 변경하면 해당 선생님 교무실 및 1:1 Q&A 질문 수신자로 연동됩니다. (과거 작성된 평가/피드백 데이터는 100% 보존됩니다)
                </p>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingStudent(null)}
                  className="w-1/2 bg-slate-100 text-slate-600 py-3 rounded-2xl text-xs font-bold"
                >
                  취소
                </button>
                <button
                  type="submit"
                  className="w-1/2 bg-indigo-600 hover:bg-indigo-700 text-white py-3 rounded-2xl text-xs font-bold shadow-md transition"
                >
                  저장하기
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 📦 모달 3: 퇴원 처리 (퇴원일 + 사유 입력) */}
      <WithdrawStudentModal
        student={withdrawTargetStudent}
        onClose={() => setWithdrawTargetStudent(null)}
        onSuccess={() => fetchAdminData(user?.id)}
      />

      {/* 📊 모달 4: 퇴원생 보관 기록(과제표·성적) 열람 */}
      <WithdrawnRecordModal
        student={viewingWithdrawnStudent}
        onClose={() => setViewingWithdrawnStudent(null)}
      />

      {/* 🎓 모달 5: 새 학기 학년 일괄 진급 */}
      <PromoteGradesModal
        isOpen={showPromoteModal}
        onClose={() => setShowPromoteModal(false)}
        students={activeStudents}
        onSuccess={() => fetchAdminData(user?.id)}
      />

      {/* 👨‍🏫 모달 6: 반 담당 선생님 변경 (인계) */}
      {changingTeacherClass && (
        <div
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-50"
          onClick={() => !savingClassTeacher && setChangingTeacherClass(null)}
        >
          <div
            className="bg-white rounded-3xl w-full max-w-md p-6 shadow-2xl border border-slate-100 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-black text-slate-900">👨‍🏫 반 담당 선생님 변경</h3>
                <p className="text-xs text-slate-500 font-semibold mt-0.5">
                  📘 {changingTeacherClass.name} (현재 담당:{' '}
                  {allTeachers.find((t) => t.id === changingTeacherClass.teacher_id)?.name || '미지정'}T)
                </p>
              </div>
              <button
                type="button"
                disabled={savingClassTeacher}
                onClick={() => setChangingTeacherClass(null)}
                className="text-slate-400 hover:text-slate-600 font-bold text-lg px-2 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveClassTeacher} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1.5">
                  새로운 담당 선생님 선택
                </label>
                <select
                  value={targetClassTeacherId}
                  onChange={(e) => setTargetClassTeacherId(e.target.value)}
                  className="w-full p-3 bg-indigo-50/60 border border-indigo-200 rounded-2xl text-xs font-bold text-slate-800 focus:outline-none focus:border-indigo-500"
                >
                  {allTeachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.role === 'HEAD_TEACHER' ? '👑' : '👨‍🏫'} {t.name} 선생님
                      {t.id === changingTeacherClass.teacher_id ? ' (현재 담당)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {(() => {
                const enrolledCount = classStudents.filter(
                  (cs) => cs.class_id === changingTeacherClass.id
                ).length;
                return (
                  <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={syncClassStudentsTeacher}
                      onChange={(e) => setSyncClassStudentsTeacher(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-indigo-600 rounded"
                    />
                    <div className="space-y-1">
                      <span className="text-xs font-extrabold text-slate-800 block">
                        이 반 소속 학생({enrolledCount}명)의 직속 담당(Q&A)도 함께 변경
                      </span>
                      <span className="text-[11px] text-slate-500 font-medium leading-relaxed block">
                        정규반 인계 시 체크를 유지하면 학생 Q&A와 교무실도 새 선생님께 함께 넘어갑니다. 특강반처럼 학생별 담임이 따로 있으면 체크를 해제하세요.
                      </span>
                    </div>
                  </label>
                );
              })()}

              <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={syncClassEvalsTeacher}
                  onChange={(e) => setSyncClassEvalsTeacher(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-emerald-600 rounded"
                />
                <div className="space-y-1">
                  <span className="text-xs font-extrabold text-emerald-900 block">
                    이 반의 기존 숙제·평가 기록도 새 담당 선생님께 인계
                  </span>
                  <span className="text-[11px] text-emerald-700 font-medium leading-relaxed block">
                    이전 선생님이 남긴 미완료 숙제를 새 담당 선생님이 바로 완료 체크하고 이어서 관리할 수 있습니다.
                  </span>
                </div>
              </label>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  disabled={savingClassTeacher}
                  onClick={() => setChangingTeacherClass(null)}
                  className="w-1/2 bg-slate-100 hover:bg-slate-200 text-slate-600 py-3 rounded-2xl text-xs font-bold cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={savingClassTeacher}
                  className="w-1/2 bg-indigo-600 hover:bg-indigo-700 text-white py-3 rounded-2xl text-xs font-bold shadow-md transition cursor-pointer disabled:opacity-60"
                >
                  {savingClassTeacher ? '변경 중...' : '담당 변경 저장'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}