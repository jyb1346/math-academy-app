'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  parseEvaluationRecord,
  isEvalMatchingClass,
  HOMEWORK_STATUS_OPTIONS,
  analyzeStudentLearningState,
} from '@/lib/evalUtils';
import StudentDiagnosticCard from '@/components/StudentDiagnosticCard';

/**
 * 📋 반 전체 과제 일괄 검사표 & AI 학습 상태 정밀 진단 모달
 * - [🌐 전체 반 보기]: 반 구분 없이 담당하는 모든 반의 학생들을 한 화면에서 일괄 검사
 * - [⏳ 가장 최근 숙제 제외]: 오늘/직전 회차 최신 과제를 제외하고, 과거에 밀린 미완료 과제만 집중 검사
 * - [✅ 완료 과제 자동 숨김]: 완료 클릭 시 화면에서 즉시 사라지는 실시간 체크리스트 모드
 * - [🧠 AI 학습 상태 정밀 진단]: 출결 리듬 + 정시/지연 이행도 + 미완료 원인(태도/분량/난이도) + 성취도 교차 검증
 */
export default function ClassHomeworkInspectionModal({
  isOpen,
  onClose,
  selectedClassId = 'ALL',
  selectedClassIds = null,
  classes = [],
  onSelectClass,
  onSelectClasses,
  students = [],
  classAllEvals = [],
  allScores = [],
  onStatusChange,
  onMemoChange,
  onBulkUpdateStudentStatus,
  onBulkUpdateStudentAllPending,
  onOpenStudentModal,
  showToast,
  isLoading = false,
}) {
  // 1. 과제가 부여된 과거/현재 수업 날짜 목록 추출 (반을 옮긴 학생의 이전 반 과제도 자연스럽게 포함)
  const availableDates = useMemo(() => {
    if (!isOpen) return [];
    const datesMap = new Map();
    (classAllEvals || []).forEach((ev) => {
      const parsed = parseEvaluationRecord(ev);
      if (parsed.homeworkBooks && parsed.homeworkBooks.length > 0) {
        datesMap.set(ev.eval_date, (datesMap.get(ev.eval_date) || 0) + 1);
      }
    });

    return Array.from(datesMap.keys()).sort((a, b) => new Date(b) - new Date(a));
  }, [isOpen, classAllEvals]);

  // 2. 검사 범위 필터: 'ALL' (모든 날짜 누적 통합) | 'YYYY-MM-DD' (특정 날짜)
  const [selectedDateFilter, setSelectedDateFilter] = useState('ALL');

  // 3. ⏳ 가장 최근에 올라온 숙제 제외하고 보기 토글 (과거 밀린 숙제만 보기)
  const [excludeLatestHomework, setExcludeLatestHomework] = useState(false);

  // 4. ✅ 완료된 과제 숨기기 토글 (실시간 검사: 완료 체크 시 화면에서 즉시 사라짐)
  const [hideCompletedTasks, setHideCompletedTasks] = useState(true);

  // 개별 학생별 완료 과제 수동 펼침 상태 Set
  const [expandedCompletedStudentIds, setExpandedCompletedStudentIds] = useState(new Set());

  // 📝 내부 전용: 조교가 기록한 클리닉 테스트 점수 (학부모/학생 비공개)
  const [clinicTestScores, setClinicTestScores] = useState({});

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    fetch('/api/clinic/scores', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.clinicTestScores) {
          setClinicTestScores(data.clinicTestScores);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const toggleExpandCompleted = (studentId) => {
    setExpandedCompletedStudentIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) {
        next.delete(studentId);
      } else {
        next.add(studentId);
      }
      return next;
    });
  };

  // 🧠 개별 학생별 AI 정밀 진단 카드 펼침 상태 Set & 전체 진단 펼침 토글 & 진단 기간 범위 ('RECENT_4W' | 'ALL')
  const [expandedDiagnosticStudentIds, setExpandedDiagnosticStudentIds] = useState(new Set());
  const [showAllDiagnostics, setShowAllDiagnostics] = useState(false);
  const [diagnosticPeriodScope, setDiagnosticPeriodScope] = useState('RECENT_4W');

  const toggleDiagnosticForStudent = (studentId) => {
    setExpandedDiagnosticStudentIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) {
        next.delete(studentId);
      } else {
        next.add(studentId);
      }
      return next;
    });
  };

  // 5. 필터 탭: 'INCOMPLETE' (미완료 학생 - 기본) | 'CARE_NEEDED' (AI 집중케어/지연군) | 'ALL' (전체) | 'COMPLETED' (전체 완료)
  const [filterTab, setFilterTab] = useState('INCOMPLETE');

  // 6. 뷰 모드: 'CARDS' (학생별 카드 뷰) | 'TABLE' (엑셀 매트릭스 표 뷰)
  const [viewMode, setViewMode] = useState('CARDS');

  // 7. 검색어 (학생 이름 또는 반 이름) & 다중 반 선택 팝오버 상태
  const [searchQuery, setSearchQuery] = useState('');
  const [showClassPicker, setShowClassPicker] = useState(false);

  const effectiveSelectedClassIds = useMemo(() => {
    if (Array.isArray(selectedClassIds)) return selectedClassIds.map(String);
    if (selectedClassId && selectedClassId !== 'ALL') return [String(selectedClassId)];
    return [];
  }, [selectedClassIds, selectedClassId]);

  const isAllClasses = effectiveSelectedClassIds.length === 0;
  const selectedClassObjs = useMemo(() => {
    const idSet = new Set(effectiveSelectedClassIds);
    return (classes || []).filter((c) => idSet.has(String(c.id)));
  }, [classes, effectiveSelectedClassIds]);

  const handleToggleClassInPicker = (classIdStr) => {
    const targetStr = String(classIdStr);
    const exists = effectiveSelectedClassIds.includes(targetStr);
    const nextIds = exists
      ? effectiveSelectedClassIds.filter((id) => id !== targetStr)
      : [...effectiveSelectedClassIds, targetStr];
    if (onSelectClasses) {
      onSelectClasses(nextIds);
    } else if (onSelectClass) {
      onSelectClass(nextIds.length === 1 ? nextIds[0] : 'ALL');
    }
  };

  const handleSelectAllClasses = () => {
    if (onSelectClasses) {
      onSelectClasses([]);
    } else if (onSelectClass) {
      onSelectClass('ALL');
    }
    setShowClassPicker(false);
  };

  // 다중 반 선택(2개 이상) 시 ALL 데이터에서 선택한 반 소속 학생만 필터링
  const scopedStudents = useMemo(() => {
    if (effectiveSelectedClassIds.length <= 1) return students || [];
    const selectedSet = new Set(effectiveSelectedClassIds);
    return (students || []).filter((st) => {
      if (Array.isArray(st.classIds) && st.classIds.some((cid) => selectedSet.has(String(cid)))) {
        return true;
      }
      if (st.classId && selectedSet.has(String(st.classId))) {
        return true;
      }
      return false;
    });
  }, [students, effectiveSelectedClassIds]);

  // 📝 과제별 선생님 전용 한 줄 메모 입력 임시 상태 ({ [`${evalId}_${bookName}`]: text })
  const [memoDrafts, setMemoDrafts] = useState({});

  const commitMemoDraft = (task) => {
    const key = `${task.evalId}_${task.bookName}`;
    if (memoDrafts[key] === undefined) return;
    const nextVal = String(memoDrafts[key] || '').trim();
    const prevVal = String(task.teacherMemo || '').trim();
    if (nextVal !== prevVal && onMemoChange) {
      onMemoChange(task.evalId, task.bookName, nextVal);
    }
    setMemoDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  // 8. 학생별 과제 데이터 및 AI 정밀 학습 상태 집계 (모달 닫혀 있을 땐 연산 생략, O(N) 해시맵 그룹핑)
  const studentInspectionRows = useMemo(() => {
    if (!isOpen || !scopedStudents || scopedStudents.length === 0) return [];

    const evalsByStudentMap = new Map();
    (classAllEvals || []).forEach((ev) => {
      const list = evalsByStudentMap.get(ev.student_id) || [];
      list.push(ev);
      evalsByStudentMap.set(ev.student_id, list);
    });

    const scoresByStudentMap = new Map();
    (allScores || []).forEach((sc) => {
      const sid = String(sc.student_id);
      const list = scoresByStudentMap.get(sid) || [];
      list.push(sc);
      scoresByStudentMap.set(sid, list);
    });

    return scopedStudents.map((st) => {
      const studentEvals = evalsByStudentMap.get(st.id) || [];
      const studentScores = scoresByStudentMap.get(String(st.id)) || [];

      // 🧠 학생 기록 + 시험 성적 기반 AI 학습 상태 정밀 진단 실행
      const diagnostic = analyzeStudentLearningState(studentEvals, {
        periodScope: diagnosticPeriodScope,
        studentScores,
      });

      // 과제가 부여된 평가들을 최신순 정렬
      const evalsWithBooks = studentEvals
        .map((e) => ({ ...e, parsed: parseEvaluationRecord(e) }))
        .filter((e) => (e.parsed.homeworkBooks || []).length > 0)
        .sort((a, b) => new Date(b.eval_date) - new Date(a.eval_date));

      // ⏳ 가장 최근 숙제 제외 옵션 적용
      let candidateEvals = evalsWithBooks;
      if (excludeLatestHomework && evalsWithBooks.length > 0) {
        const latestDate = evalsWithBooks[0].eval_date;
        candidateEvals = evalsWithBooks.filter((e) => e.eval_date !== latestDate);
      }

      // 날짜 필터 적용
      let targetEvals = candidateEvals;
      if (selectedDateFilter !== 'ALL') {
        targetEvals = candidateEvals.filter((e) => e.eval_date === selectedDateFilter);
      }

      // 전체 과제 항목(Task) 목록 플랫화
      const allTasks = [];
      targetEvals.forEach((ev) => {
        const dateParts = (ev.eval_date || '').split('-');
        const formattedDate =
          dateParts.length >= 3 ? `${parseInt(dateParts[1], 10)}/${parseInt(dateParts[2], 10)}` : ev.eval_date;

        (ev.parsed.homeworkBooks || []).forEach((b) => {
          allTasks.push({
            evalId: ev.id,
            evalDate: ev.eval_date,
            formattedDate,
            classId: ev.parsed.classId || '',
            className: ev.parsed.className || '',
            bookName: b.name,
            range: b.range || '',
            status: b.status || '미체크',
            teacherMemo: b.teacherMemo || '',
            firstStatus: b.firstStatus || null,
            firstCheckedAt: b.firstCheckedAt || null,
            completedAt: b.completedAt || null,
          });
        });
      });

      const totalTasksCount = allTasks.length;
      const completedTasksCount = allTasks.filter((t) => t.status === '완료').length;
      const incompleteTasks = allTasks.filter(
        (t) =>
          t.status === '미완료' ||
          t.status === '일부완료' ||
          t.status === '질문남음' ||
          t.status === '미체크' ||
          !t.status
      );
      const incompleteTasksCount = incompleteTasks.length;

      const hasTasks = totalTasksCount > 0;
      const allCompleted = hasTasks && incompleteTasksCount === 0;
      const hasIncomplete = incompleteTasksCount > 0;

      const isCareNeeded =
        diagnostic.grade.level === 'CRITICAL' ||
        diagnostic.grade.level === 'WARNING' ||
        diagnostic.achievement.isSuperficialSuspect;

      return {
        student: st,
        className: st.className || '',
        diagnostic,
        isCareNeeded,
        targetEvals,
        allTasks,
        incompleteTasks,
        totalTasksCount,
        completedTasksCount,
        incompleteTasksCount,
        hasTasks,
        allCompleted,
        hasIncomplete,
      };
    });
  }, [isOpen, scopedStudents, classAllEvals, allScores, selectedDateFilter, excludeLatestHomework, diagnosticPeriodScope]);

  // 9. 통계 계산
  const stats = useMemo(() => {
    const totalStudents = studentInspectionRows.length;
    let completedCount = 0;
    let incompleteCount = 0;
    let noHomeworkCount = 0;
    let totalPendingTasks = 0;
    let careNeededCount = 0;

    studentInspectionRows.forEach((row) => {
      totalPendingTasks += row.incompleteTasksCount;
      if (row.isCareNeeded) careNeededCount++;

      if (!row.hasTasks) {
        noHomeworkCount++;
      } else if (row.allCompleted) {
        completedCount++;
      } else {
        incompleteCount++;
      }
    });

    return { totalStudents, completedCount, incompleteCount, noHomeworkCount, totalPendingTasks, careNeededCount };
  }, [studentInspectionRows]);

  // 10. 필터 및 검색 적용된 행 목록
  const filteredRows = useMemo(() => {
    return studentInspectionRows.filter((row) => {
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchName = (row.student.name || '').toLowerCase().includes(q);
        const matchClass = (row.className || '').toLowerCase().includes(q);
        if (!matchName && !matchClass) return false;
      }
      if (filterTab === 'COMPLETED') {
        return row.hasTasks && row.allCompleted;
      }
      if (filterTab === 'INCOMPLETE') {
        return row.hasTasks && row.hasIncomplete;
      }
      if (filterTab === 'CARE_NEEDED') {
        return row.isCareNeeded;
      }
      return true;
    });
  }, [studentInspectionRows, filterTab, searchQuery]);

  // 11. 미완료자 명단 클립보드 복사 핸들러
  const handleCopyIncompleteStudents = () => {
    const incompleteRows = studentInspectionRows.filter((r) => r.hasTasks && r.hasIncomplete);

    if (incompleteRows.length === 0) {
      alert('🎉 현재 미완료 과제가 있는 학생이 없습니다!');
      return;
    }

    const className = isAllClasses
      ? '품수학 전체 반'
      : selectedClassObjs.map((c) => c.name).join(', ') || '해당 반';
    const isAllMode = selectedDateFilter === 'ALL';
    const scopeLabel = isAllMode
      ? excludeLatestHomework
        ? '과거 밀린 누적(최근 과제 제외)'
        : '전체 누적'
      : `${selectedDateFilter}`;

    const lines = [
      `🚨 [${className}] ${scopeLabel} 과제 미완료 학생 명단 (총 ${incompleteRows.length}명 / 미완료 ${stats.totalPendingTasks}건)`,
      '----------------------------------------',
    ];

    incompleteRows.forEach((r) => {
      const classTag = (isAllClasses || effectiveSelectedClassIds.length > 1) && r.className ? `[${r.className}] ` : '';
      lines.push(`• ${classTag}${r.student.name} (${r.diagnostic.grade.shortLabel}):`);
      r.incompleteTasks.forEach((t) => {
        const dateTag = isAllMode ? `[${t.formattedDate}] ` : '';
        lines.push(`   - ${dateTag}${t.bookName}(${t.range}): ${t.status}`);
      });
    });

    lines.push('----------------------------------------');
    lines.push('※ 빠른 확인 및 다음 등원 전까지 과제 보완 부탁드립니다.');

    const textToCopy = lines.join('\n');
    navigator.clipboard
      .writeText(textToCopy)
      .then(() => {
        if (showToast) {
          showToast('📋 미완료 학생 명단이 클립보드에 복사되었습니다!');
        } else {
          alert('📋 미완료 학생 명단이 복사되었습니다!\n카카오톡 단체방이나 문자 메시지에 붙여넣기(Ctrl+V)하세요.');
        }
      })
      .catch(() => {
        prompt('아래 명단을 복사해 주세요:', textToCopy);
      });
  };

  // 12. 학생의 모든 누적 미완료 과제 일괄 완료 처리
  const handleCompleteAllForStudent = async (studentId) => {
    if (!studentId) return;
    if (onBulkUpdateStudentAllPending) {
      await onBulkUpdateStudentAllPending(studentId, '완료');
    } else if (onBulkUpdateStudentStatus) {
      const row = studentInspectionRows.find((r) => r.student.id === studentId);
      if (row && row.targetEvals.length > 0) {
        for (const ev of row.targetEvals) {
          await onBulkUpdateStudentStatus(ev.id, '완료');
        }
      }
    }
  };

  // 13. 엑셀 표(Matrix) 뷰를 위한 고유 날짜/교재 열 목록 추출
  const matrixColumns = useMemo(() => {
    if (viewMode !== 'TABLE') return [];

    const colMap = new Map();
    studentInspectionRows.forEach((row) => {
      row.allTasks.forEach((task) => {
        const colKey = `${task.evalDate}_${task.bookName}`;
        if (!colMap.has(colKey)) {
          colMap.set(colKey, {
            key: colKey,
            evalDate: task.evalDate,
            formattedDate: task.formattedDate,
            bookName: task.bookName,
          });
        }
      });
    });

    return Array.from(colMap.values()).sort(
      (a, b) => new Date(b.evalDate).getTime() - new Date(a.evalDate).getTime()
    );
  }, [studentInspectionRows, viewMode]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-2 sm:p-4 animate-fade-in">
      <div className="bg-white rounded-3xl max-w-6xl xl:max-w-7xl w-full max-h-[94vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        {/* 모달 상단 헤더 */}
        <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50/90 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xl">📋</span>
              <div>
                <h3 className="text-base sm:text-lg font-black text-slate-800 flex items-center gap-2 flex-wrap">
                  <span>반 전체 과제 일괄 검사 & AI 학습 상태 진단</span>
                  {isAllClasses ? (
                    <span className="text-xs font-black px-2.5 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200">
                      🌐 전체 반 통합
                    </span>
                  ) : (
                    selectedClassObjs.map((cls) => (
                      <span
                        key={cls.id}
                        className="text-xs font-black px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200"
                      >
                        {cls.name}
                      </span>
                    ))
                  )}
                </h3>
                <p className="text-xs text-slate-500 font-medium mt-0.5">
                  완료 버튼을 누르면 화면에서 즉시 정리되며, 출결·과제 이행 패턴을 바탕으로 각 학생의 현재 학습 상태를 자동 진단합니다.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-slate-700 font-black text-xl p-1.5 rounded-xl hover:bg-slate-200 transition cursor-pointer"
              title="닫기"
            >
              ✕
            </button>
          </div>

          {/* 컨트롤 바: 반 선택(다중 선택 지원) / 검사 범위 / 최신 숙제 제외 / 완료 숨김 / AI 진단 전체 펼침 / 뷰 모드 / 검색 */}
          <div className="mt-3.5 pt-3 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              {/* 1. 🌐 다중 반 선택 드롭다운 */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowClassPicker((prev) => !prev)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border shadow-2xs text-xs font-black transition cursor-pointer ${
                    showClassPicker
                      ? 'bg-indigo-50 border-indigo-400 text-indigo-900'
                      : 'bg-white border-slate-200 hover:border-indigo-300 text-slate-800'
                  }`}
                >
                  <span className="font-bold text-slate-500">반:</span>
                  <span>
                    {isAllClasses
                      ? '🌐 전체 반'
                      : selectedClassObjs.length === 1
                      ? selectedClassObjs[0].name
                      : `${selectedClassObjs[0]?.name || ''} 외 ${selectedClassObjs.length - 1}개 반`}
                  </span>
                  <span className="text-[10px] text-slate-400 ml-0.5">{showClassPicker ? '▲' : '▼'}</span>
                </button>

                {showClassPicker && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setShowClassPicker(false)}
                    />
                    <div className="absolute left-0 top-full mt-1.5 z-50 w-64 bg-white rounded-2xl border border-slate-200 shadow-xl p-2.5 space-y-2">
                      <button
                        type="button"
                        onClick={handleSelectAllClasses}
                        className={`w-full text-left px-3 py-2 rounded-xl text-xs font-black transition cursor-pointer flex items-center justify-between ${
                          isAllClasses
                            ? 'bg-purple-600 text-white shadow-2xs'
                            : 'bg-slate-50 hover:bg-slate-100 text-slate-700'
                        }`}
                      >
                        <span>🌐 전체 반 (모두 보기)</span>
                        {isAllClasses && <span>✓</span>}
                      </button>

                      <div className="border-t border-slate-100 pt-1.5 max-h-60 overflow-y-auto space-y-1">
                        <div className="px-2 text-[10.5px] font-bold text-slate-400">
                          여러 반을 체크해 한 번에 검사할 수 있습니다
                        </div>
                        {classes.map((c) => {
                          const checked = effectiveSelectedClassIds.includes(String(c.id));
                          return (
                            <label
                              key={c.id}
                              className={`flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-bold cursor-pointer transition ${
                                checked
                                  ? 'bg-indigo-50 text-indigo-900 border border-indigo-200'
                                  : 'hover:bg-slate-50 text-slate-700 border border-transparent'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleClassInPicker(c.id)}
                                className="w-3.5 h-3.5 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                              />
                              <span className="truncate flex-1">{c.name}</span>
                            </label>
                          );
                        })}
                      </div>

                      <div className="border-t border-slate-100 pt-2 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-500 px-1">
                          {isAllClasses ? '전체 반 선택됨' : `${effectiveSelectedClassIds.length}개 반 선택됨`}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowClassPicker(false)}
                          className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black cursor-pointer"
                        >
                          적용
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* 2. 검사 범위 */}
              <div className="flex items-center gap-1.5 bg-white px-2.5 py-1 rounded-xl border border-indigo-200 shadow-2xs">
                <span className="text-xs font-bold text-indigo-900">검사 범위:</span>
                <select
                  value={selectedDateFilter}
                  onChange={(e) => setSelectedDateFilter(e.target.value)}
                  className="text-xs font-black text-indigo-700 bg-transparent focus:outline-none cursor-pointer"
                >
                  <option value="ALL">🌐 전체 기간 (모든 과제 누적 통합)</option>
                  {availableDates.map((date, idx) => (
                    <option key={date} value={date}>
                      📅 {date} {idx === 0 ? '(최근 수업)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* 3. ⏳ 가장 최근 숙제 제외 */}
              <label
                className={`flex items-center gap-1.5 cursor-pointer px-2.5 py-1 rounded-xl border text-xs font-black transition select-none shadow-2xs ${
                  excludeLatestHomework
                    ? 'bg-amber-100 border-amber-400 text-amber-950 ring-1 ring-amber-300'
                    : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                }`}
                title="오늘/직전 회차에 새로 부여된 숙제를 제외하고, 과거에 부여되었으나 아직 안 끝난 밀린 과제만 확인합니다"
              >
                <input
                  type="checkbox"
                  checked={excludeLatestHomework}
                  onChange={(e) => setExcludeLatestHomework(e.target.checked)}
                  className="w-3.5 h-3.5 rounded text-amber-600 focus:ring-amber-500 cursor-pointer"
                />
                <span>⏳ 최근 숙제 제외</span>
              </label>

              {/* 4. ✅ 완료된 과제 즉시 숨김 토글 */}
              <label
                className={`flex items-center gap-1.5 cursor-pointer px-2.5 py-1 rounded-xl border text-xs font-black transition select-none shadow-2xs ${
                  hideCompletedTasks
                    ? 'bg-emerald-100 border-emerald-400 text-emerald-950 ring-1 ring-emerald-300'
                    : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                }`}
                title="체크 완료된 과제는 화면에서 즉시 숨겨, 검사할 남은 숙제만 집중해서 봅니다"
              >
                <input
                  type="checkbox"
                  checked={hideCompletedTasks}
                  onChange={(e) => setHideCompletedTasks(e.target.checked)}
                  className="w-3.5 h-3.5 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                />
                <span>✅ 완료 과제 숨김</span>
              </label>

              {/* 5. 🧠 AI 진단 기간 범위 & 리포트 일괄 펼침 토글 */}
              <div className="flex items-center p-0.5 bg-slate-200/70 rounded-xl border border-slate-200 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setDiagnosticPeriodScope('RECENT_4W')}
                  className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    diagnosticPeriodScope === 'RECENT_4W'
                      ? 'bg-white text-indigo-700 font-extrabold shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="최근 4주(28일)간의 수업·과제 수행 패턴으로 현재 상태를 집중 진단합니다"
                >
                  ⚡ 최근 4주 진단
                </button>
                <button
                  type="button"
                  onClick={() => setDiagnosticPeriodScope('ALL')}
                  className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    diagnosticPeriodScope === 'ALL'
                      ? 'bg-white text-slate-900 font-extrabold shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="첫 수업부터 전체 누적 데이터를 기준으로 진단합니다"
                >
                  📚 전체 누적 진단
                </button>
              </div>

              <label
                className={`flex items-center gap-1.5 cursor-pointer px-2.5 py-1 rounded-xl border text-xs font-black transition select-none shadow-2xs ${
                  showAllDiagnostics
                    ? 'bg-indigo-600 border-indigo-700 text-white'
                    : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                }`}
                title="모든 학생의 AI 정밀 학습 진단 리포트 카드를 한꺼번에 펼쳐서 봅니다"
              >
                <input
                  type="checkbox"
                  checked={showAllDiagnostics}
                  onChange={(e) => setShowAllDiagnostics(e.target.checked)}
                  className="w-3.5 h-3.5 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                />
                <span>🧠 전체 정밀 진단 펼치기</span>
              </label>

              {/* 6. 뷰 모드 전환 버튼 */}
              <div className="flex items-center p-0.5 bg-slate-200/70 rounded-xl border border-slate-200 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setViewMode('CARDS')}
                  className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    viewMode === 'CARDS'
                      ? 'bg-white text-indigo-700 font-extrabold shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  📑 카드 뷰
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('TABLE')}
                  className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    viewMode === 'TABLE'
                      ? 'bg-white text-indigo-700 font-extrabold shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  📊 엑셀 표 뷰
                </button>
              </div>
            </div>

            {/* 학생 검색 */}
            <div className="relative">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="학생명 / 반 이름 검색..."
                className="w-40 sm:w-48 p-1.5 pl-7 bg-white border border-slate-200 rounded-xl text-xs font-bold placeholder:text-slate-400 focus:outline-none focus:border-indigo-400"
              />
              <span className="absolute left-2.5 top-2 text-xs text-slate-400">🔍</span>
            </div>
          </div>
        </div>

        {/* 통계 요약 바 & 필터 탭 */}
        <div className="px-4 sm:px-5 py-2.5 bg-indigo-50/50 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          {/* 필터 탭 */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setFilterTab('INCOMPLETE')}
              className={`px-3 py-1 rounded-xl text-xs font-extrabold transition cursor-pointer flex items-center gap-1 ${
                filterTab === 'INCOMPLETE'
                  ? 'bg-rose-600 text-white shadow-2xs'
                  : 'bg-white text-rose-700 border border-rose-200 hover:bg-rose-50'
              }`}
            >
              <span>🚨 미완료 학생</span>
              <span className="px-1.5 py-0.2 rounded-full bg-rose-100 text-rose-800 text-[10.5px]">
                {stats.incompleteCount}명 ({stats.totalPendingTasks}건)
              </span>
            </button>

            <button
              type="button"
              onClick={() => setFilterTab('CARE_NEEDED')}
              className={`px-3 py-1 rounded-xl text-xs font-extrabold transition cursor-pointer flex items-center gap-1 ${
                filterTab === 'CARE_NEEDED'
                  ? 'bg-amber-600 text-white shadow-2xs'
                  : 'bg-white text-amber-800 border border-amber-300 hover:bg-amber-50'
              }`}
              title="슬럼프 급락, 만성 지연 완료, 분량/난이도 병목, 형식적 숙제 의심 등 집중 관리가 필요한 학생만 모아봅니다"
            >
              <span>🧠 AI 집중케어 대상</span>
              <span className="px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-900 text-[10.5px]">
                {stats.careNeededCount}명
              </span>
            </button>

            <button
              type="button"
              onClick={() => setFilterTab('ALL')}
              className={`px-3 py-1 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                filterTab === 'ALL'
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              전체 학생 ({stats.totalStudents}명)
            </button>

            <button
              type="button"
              onClick={() => setFilterTab('COMPLETED')}
              className={`px-3 py-1 rounded-xl text-xs font-extrabold transition cursor-pointer flex items-center gap-1 ${
                filterTab === 'COMPLETED'
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'bg-white text-emerald-700 border border-emerald-200 hover:bg-emerald-50'
              }`}
            >
              <span>🟢 전체 완료</span>
              <span className="px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-800 text-[10.5px]">
                {stats.completedCount}명
              </span>
            </button>
          </div>

          {/* 우측 퀵 액션: 미완료자 명단 복사 */}
          <button
            type="button"
            onClick={handleCopyIncompleteStudents}
            className="px-3 py-1 text-xs font-extrabold bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 rounded-xl shadow-2xs transition flex items-center gap-1 active:scale-95 cursor-pointer"
            title="미완료 학생 명단과 누적 교재 현황을 복사하여 알림 등에 활용합니다"
          >
            <span>📋</span>
            <span>미완료자 명단 복사</span>
          </button>
        </div>

        {/* 로딩 표시 */}
        {isLoading && (
          <div className="p-3 bg-indigo-50 border-b border-indigo-200 text-center text-xs font-bold text-indigo-700 animate-pulse">
            전체 학생 및 과제 데이터를 불러오는 중입니다...
          </div>
        )}

        {/* 메인 내용: 뷰 모드에 따른 렌더링 */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {filteredRows.length === 0 ? (
            <div className="p-12 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 space-y-2">
              <span className="text-3xl">🎉</span>
              <p className="text-xs sm:text-sm font-bold text-slate-600">
                {filterTab === 'INCOMPLETE'
                  ? excludeLatestHomework
                    ? '가장 최근 숙제를 제외했을 때, 과거 밀린 과제가 있는 학생이 없습니다! (과거 과제 전원 완료 🎉)'
                    : '현재 미완료 과제가 있는 학생이 없습니다! 모든 과제가 완료되었습니다.'
                  : filterTab === 'CARE_NEEDED'
                  ? '현재 슬럼프 경보나 집중 케어가 필요한 위험군 학생이 없습니다!'
                  : filterTab === 'COMPLETED'
                  ? '아직 과제를 전체 완료한 학생이 없습니다.'
                  : '조건에 해당하는 학생이 없습니다.'}
              </p>
            </div>
          ) : viewMode === 'TABLE' ? (
            /* 📊 1. 엑셀 매트릭스 표 뷰 */
            <div className="overflow-x-auto rounded-2xl border border-slate-200 shadow-2xs">
              <table className="w-full text-xs text-left border-collapse bg-white">
                <thead className="bg-slate-100/80 text-slate-700 font-extrabold border-b border-slate-200 sticky top-0 z-10">
                  <tr>
                    <th className="p-3 whitespace-nowrap min-w-[140px]">
                      {isAllClasses ? '반 / 학생명' : '학생명'}
                    </th>
                    <th className="p-3 text-center whitespace-nowrap min-w-[130px] border-l border-slate-200">
                      🧠 AI 학습 진단
                    </th>
                    <th className="p-3 text-center whitespace-nowrap min-w-[100px] border-l border-slate-200">
                      정시 / 최종률
                    </th>
                    {matrixColumns.map((col) => (
                      <th
                        key={col.key}
                        className="p-2.5 text-center border-l border-slate-200 min-w-[165px] bg-slate-50"
                      >
                        <div className="text-[10px] font-black text-indigo-700">{col.formattedDate}</div>
                        <div className="text-xs font-extrabold text-slate-800 truncate max-w-[155px]" title={col.bookName}>
                          📖 {col.bookName}
                        </div>
                      </th>
                    ))}
                    <th className="p-3 text-center whitespace-nowrap border-l border-slate-200 min-w-[110px]">
                      빠른 조작
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredRows.map((row) => (
                    <tr
                      key={row.student.id}
                      className={`hover:bg-slate-50/80 transition ${
                        row.allCompleted ? 'bg-emerald-50/20' : row.hasIncomplete ? 'bg-white' : 'bg-slate-50/40'
                      }`}
                    >
                      {/* 반 / 학생명 */}
                      <td className="p-3 font-extrabold text-slate-800 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {isAllClasses && row.className && (
                            <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-purple-100 text-purple-800">
                              {row.className}
                            </span>
                          )}
                          <span>{row.student.name}</span>
                          {(() => {
                            const latestClinic = (clinicTestScores[row.student.id] || [])[0];
                            if (!latestClinic || (!latestClinic.score && !latestClinic.wrong_variant_done)) return null;
                            return (
                              <span
                                title={`클리닉 테스트 (${latestClinic.date}${latestClinic.note ? ` · ${latestClinic.note}` : ''}${latestClinic.scored_by ? ` · 기록: ${latestClinic.scored_by}` : ''})`}
                                className="text-[10px] font-black px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 border border-purple-200 whitespace-nowrap"
                              >
                                📝 {latestClinic.date?.slice(5)} {latestClinic.score || '체크'}
                                {latestClinic.wrong_variant_done ? ' · 오답✓' : ''}
                              </span>
                            );
                          })()}
                        </div>
                      </td>

                      {/* AI 학습 진단 뱃지 */}
                      <td className="p-2.5 text-center border-l border-slate-100 whitespace-nowrap">
                        <span
                          className={`inline-block text-[10.5px] font-black px-2 py-0.5 rounded-lg border ${row.diagnostic.grade.colorClass}`}
                        >
                          {row.diagnostic.grade.badgeText}
                        </span>
                      </td>

                      {/* 정시 / 최종 완료율 */}
                      <td className="p-2.5 text-center border-l border-slate-100 whitespace-nowrap text-[11px] font-bold">
                        <span className="text-emerald-700 font-black">{row.diagnostic.homework.onTimeRate}%</span>
                        <span className="text-slate-300 mx-1">/</span>
                        <span className="text-indigo-700 font-black">{row.diagnostic.homework.finalCompletionRate}%</span>
                      </td>

                      {/* 각 날짜/교재별 셀 */}
                      {matrixColumns.map((col) => {
                        const task = row.allTasks.find(
                          (t) => t.evalDate === col.evalDate && t.bookName === col.bookName
                        );

                        if (!task) {
                          return (
                            <td key={col.key} className="p-2 text-center text-slate-300 border-l border-slate-100">
                              -
                            </td>
                          );
                        }

                        const currentStatus = task.status || '미체크';

                        return (
                          <td key={col.key} className="p-2 border-l border-slate-100">
                            <div className="space-y-1">
                              <div className="text-xs text-slate-800 font-extrabold text-center truncate" title={task.range || '범위 미지정'}>
                                {task.range || '범위 미지정'}
                              </div>
                              <div className="flex items-center justify-center gap-0.5">
                                {HOMEWORK_STATUS_OPTIONS.map((opt) => {
                                  const isSelected = currentStatus === opt.value;
                                  return (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      onClick={() =>
                                        onStatusChange && onStatusChange(task.evalId, task.bookName, opt.value)
                                      }
                                      className={`px-1 py-0.5 text-[9.5px] font-extrabold rounded transition ${
                                        isSelected
                                          ? opt.value === '완료'
                                            ? 'bg-emerald-600 text-white shadow-2xs font-black'
                                            : opt.value === '일부완료'
                                            ? 'bg-sky-500 text-white shadow-2xs font-black'
                                            : opt.value === '미완료'
                                            ? 'bg-rose-600 text-white shadow-2xs font-black'
                                            : opt.value === '질문남음'
                                            ? 'bg-amber-500 text-white shadow-2xs font-black'
                                            : 'bg-slate-700 text-white shadow-2xs'
                                          : 'bg-slate-100 hover:bg-slate-200 text-slate-500'
                                      }`}
                                    >
                                      {opt.value === '일부완료' ? '일부' : opt.value === '질문남음' ? '질문' : opt.value}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </td>
                        );
                      })}

                      {/* 빠른 조작 */}
                      <td className="p-3 text-center border-l border-slate-200 whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1">
                          {row.hasIncomplete && (
                            <button
                              type="button"
                              onClick={() => handleCompleteAllForStudent(row.student.id)}
                              className="text-[11px] font-black bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-lg transition active:scale-95"
                              title="이 학생의 모든 미완료 과제를 완료로 변경"
                            >
                              ⚡ 모두 완료
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              onOpenStudentModal && onOpenStudentModal({ ...row.student, student_id: row.student.id })
                            }
                            className="text-[11px] font-bold text-indigo-700 hover:bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded-lg transition"
                          >
                            과제표 ↗
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            /* 📑 2. 학생별 카드 뷰 (상세 리스트 + AI 상태 정밀 진단) */
            <div className="space-y-3">
              {filteredRows.map((row) => {
                const isDiagOpen = showAllDiagnostics || expandedDiagnosticStudentIds.has(row.student.id);

                return (
                  <div
                    key={row.student.id}
                    className={`p-3.5 sm:p-4 rounded-2xl border transition space-y-3 ${
                      row.allCompleted
                        ? 'bg-emerald-50/40 border-emerald-200/90'
                        : row.hasIncomplete
                        ? 'bg-white border-rose-200/90 shadow-2xs hover:border-rose-300'
                        : 'bg-slate-50/60 border-slate-200 opacity-75'
                    }`}
                  >
                    {/* 학생 헤더 행 */}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        {isAllClasses && row.className && (
                          <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200">
                            {row.className}
                          </span>
                        )}
                        <span className="text-sm font-black text-slate-800">{row.student.name}</span>
                        <span className="text-[11px] text-slate-400 font-medium">({row.student.email})</span>
                        {(() => {
                          const latestList = (clinicTestScores[row.student.id] || []).slice(0, 2);
                          if (latestList.length === 0) return null;
                          return latestList.map((rec) => {
                            if (!rec.score && !rec.wrong_variant_done) return null;
                            return (
                              <span
                                key={rec.id}
                                title={`클리닉 테스트 (${rec.date}${rec.note ? ` · ${rec.note}` : ''}${rec.scored_by ? ` · 기록: ${rec.scored_by}` : ''})`}
                                className="text-[11px] font-black px-2 py-0.5 rounded-lg bg-purple-50 text-purple-800 border border-purple-200"
                              >
                                📝 클리닉 {rec.date?.slice(5)}: {rec.score || '응시'}
                                {rec.wrong_variant_done ? ' · 오답+변형✓' : ''}
                              </span>
                            );
                          });
                        })()}

                        {/* 🧠 AI 학습 상태 정밀 진단 뱃지 (클릭 시 상세 리포트 토글) */}
                        <button
                          type="button"
                          onClick={() => toggleDiagnosticForStudent(row.student.id)}
                          className={`text-[11px] font-black px-2.5 py-0.5 rounded-lg border transition cursor-pointer flex items-center gap-1 hover:brightness-95 ${row.diagnostic.grade.colorClass}`}
                          title="클릭하여 이 학생의 출결·과제 정시성·원인 분석 상세 리포트를 확인합니다"
                        >
                          <span>{row.diagnostic.grade.badgeText}</span>
                          <span className="text-[9.5px] opacity-80">{isDiagOpen ? '▲' : '▼'}</span>
                        </button>

                        {/* 잔여 과제 요약 뱃지 */}
                        {!row.hasTasks ? (
                          <span className="text-[10.5px] font-bold text-slate-400 bg-slate-100 px-2 py-0.5 rounded-md">
                            {excludeLatestHomework ? '과거 밀린 과제 없음 (전원 완료 🟢)' : '부여된 과제 없음'}
                          </span>
                        ) : row.allCompleted ? (
                          <span className="text-[10.5px] font-black text-emerald-800 bg-emerald-100 px-2.5 py-0.5 rounded-md flex items-center gap-1">
                            <span>🟢</span>
                            <span>
                              {excludeLatestHomework ? '과거 과제 전체 완료' : '전체 완료'} ({row.completedTasksCount}건)
                            </span>
                          </span>
                        ) : (
                          <span className="text-[10.5px] font-black text-rose-800 bg-rose-100 px-2.5 py-0.5 rounded-md flex items-center gap-1">
                            <span>🚨</span>
                            <span>
                              남은 숙제 {row.incompleteTasksCount}건 / 완료 {row.completedTasksCount}건
                            </span>
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        {/* 🧠 정밀 진단 리포트 보기 버튼 */}
                        <button
                          type="button"
                          onClick={() => toggleDiagnosticForStudent(row.student.id)}
                          className={`text-xs font-extrabold px-2.5 py-1 rounded-xl border transition shadow-2xs active:scale-95 cursor-pointer flex items-center gap-1 ${
                            isDiagOpen
                              ? 'bg-slate-800 text-white border-slate-900'
                              : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                          }`}
                          title="출결·정시율·미완료 원인·학부모 상담 멘트 등 정밀 분석 보기"
                        >
                          <span>🧠</span>
                          <span>{isDiagOpen ? '진단 닫기' : '상태 진단'}</span>
                        </button>

                        {/* 누적 미완료 과제 일괄 완료 버튼 */}
                        {row.hasIncomplete && (
                          <button
                            type="button"
                            onClick={() => handleCompleteAllForStudent(row.student.id)}
                            className="text-xs font-extrabold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 px-2.5 py-1 rounded-xl transition shadow-2xs active:scale-95 cursor-pointer"
                            title="이 학생의 모든 미완료 과제를 '완료 🟢' 상태로 일괄 변경합니다"
                          >
                            ⚡ 모두 완료
                          </button>
                        )}

                        {/* 개별 과제표 모달 열기 */}
                        <button
                          type="button"
                          onClick={() =>
                            onOpenStudentModal && onOpenStudentModal({ ...row.student, student_id: row.student.id })
                          }
                          className="text-xs font-bold text-indigo-700 hover:bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-xl transition shadow-2xs active:scale-95 flex items-center gap-0.5 cursor-pointer"
                          title="누적 과제표 및 상세 히스토리 보기"
                        >
                          <span>📑</span>
                          <span>과제표</span>
                        </button>
                      </div>
                    </div>

                    {/* 🧠 펼쳐지는 AI 학습 상태 정밀 진단 리포트 카드 */}
                    {isDiagOpen && (
                      <div className="pt-1">
                        <StudentDiagnosticCard
                          studentName={row.student.name}
                          diagnostic={row.diagnostic}
                          defaultExpanded={true}
                          periodScope={diagnosticPeriodScope}
                          onPeriodScopeChange={setDiagnosticPeriodScope}
                        />
                      </div>
                    )}

                    {/* 과제 태스크 리스트 (완료 과제 자동 숨김 + 1클릭 상태 변경) */}
                    {row.hasTasks ? (
                      (() => {
                        const isExpanded = expandedCompletedStudentIds.has(row.student.id);
                        const tasksToDisplay =
                          hideCompletedTasks && !isExpanded
                            ? row.allTasks.filter((t) => t.status !== '완료')
                            : row.allTasks;

                        if (tasksToDisplay.length === 0) {
                          return (
                            <div className="pt-2 border-t border-slate-100 space-y-2">
                              <div className="flex items-center justify-between p-2.5 bg-emerald-50/70 border border-emerald-200/90 rounded-xl text-xs">
                                <span className="font-extrabold text-emerald-800 flex items-center gap-1.5">
                                  <span>🎉</span>
                                  <span>모든 과제 검사가 완료되었습니다! ({row.completedTasksCount}건 완료)</span>
                                </span>
                                {row.completedTasksCount > 0 && hideCompletedTasks && (
                                  <button
                                    type="button"
                                    onClick={() => toggleExpandCompleted(row.student.id)}
                                    className="text-[11px] font-bold text-emerald-700 hover:text-emerald-900 underline cursor-pointer"
                                  >
                                    {isExpanded
                                      ? '완료 과제 접기 ▲'
                                      : `완료 내역 보기 (${row.completedTasksCount}건) ▼`}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        }

                        return (
                          <div className="space-y-2 pt-1 border-t border-slate-100">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                              {tasksToDisplay.map((task, idx) => {
                                const currentStatus = task.status || '미체크';
                                const hadInitialFailure =
                                  task.firstStatus &&
                                  task.firstStatus !== '미체크' &&
                                  task.firstStatus !== '완료';

                                return (
                                  <div
                                    key={`${task.evalId}_${task.bookName}_${idx}`}
                                    className={`p-2.5 rounded-xl border transition space-y-1.5 ${
                                      currentStatus === '완료'
                                        ? 'bg-slate-50/70 border-slate-200'
                                        : 'bg-white border-rose-200/90 shadow-2xs ring-1 ring-rose-100'
                                    }`}
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        {/* 날짜 태그 */}
                                        <span className="text-[11px] font-black px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 shrink-0">
                                          {task.formattedDate}
                                        </span>
                                        {task.className && (
                                          <span className="text-[10.5px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                                            {task.className}
                                          </span>
                                        )}
                                        <span
                                          className="text-sm font-black text-slate-900 truncate"
                                          title={task.bookName}
                                        >
                                          📖 {task.bookName}
                                        </span>
                                        {currentStatus === '완료' && hadInitialFailure && (
                                          <span
                                            className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 shrink-0"
                                            title={`최초 검사(${task.firstCheckedAt || '-'}): ${task.firstStatus} ➔ 완료(${task.completedAt || '-'})`}
                                          >
                                            지연완료(최초:{task.firstStatus})
                                          </span>
                                        )}
                                      </div>
                                      <span
                                        className="text-sm font-black text-indigo-900 bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 rounded-lg leading-snug"
                                        title={task.range || '범위 미지정'}
                                      >
                                        {task.range || '범위 미지정'}
                                      </span>
                                    </div>

                                    {/* 5가지 상태 선택 버튼 바 (1클릭 변경) */}
                                    <div className="grid grid-cols-5 gap-1 pt-0.5">
                                      {HOMEWORK_STATUS_OPTIONS.map((opt) => {
                                        const isSelected = currentStatus === opt.value;

                                        return (
                                          <button
                                            key={opt.value}
                                            type="button"
                                            onClick={() =>
                                              onStatusChange &&
                                              onStatusChange(task.evalId, task.bookName, opt.value)
                                            }
                                            className={`py-1 text-[10.5px] font-extrabold rounded-lg border transition text-center cursor-pointer active:scale-95 ${
                                              isSelected
                                                ? opt.value === '완료'
                                                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs ring-1 ring-emerald-300'
                                                  : opt.value === '일부완료'
                                                  ? 'bg-sky-500 text-white border-sky-600 shadow-xs ring-1 ring-sky-300'
                                                  : opt.value === '미완료'
                                                  ? 'bg-rose-600 text-white border-rose-700 shadow-xs ring-1 ring-rose-300'
                                                  : opt.value === '질문남음'
                                                  ? 'bg-amber-500 text-white border-amber-600 shadow-xs ring-1 ring-amber-300'
                                                  : 'bg-slate-700 text-white border-slate-800 shadow-xs'
                                                : 'bg-slate-50 hover:bg-slate-100 text-slate-600 border-slate-200'
                                            }`}
                                            title={`${task.formattedDate} [${task.bookName}] 과제 상태를 '${opt.value}'(으)로 변경`}
                                          >
                                            {opt.value}
                                          </button>
                                        );
                                      })}
                                    </div>

                                    {/* 📝 과제별 선생님 전용 한 줄 메모 (학부모 비공개 · Enter/포커스 해제 시 자동 저장) */}
                                    {(() => {
                                      const memoKey = `${task.evalId}_${task.bookName}`;
                                      const isEditingMemo = memoDrafts[memoKey] !== undefined;
                                      const currentMemoVal = isEditingMemo
                                        ? memoDrafts[memoKey]
                                        : task.teacherMemo || '';
                                      const hasSavedMemo = Boolean((task.teacherMemo || '').trim());
                                      const isDirty =
                                        isEditingMemo &&
                                        String(memoDrafts[memoKey] || '').trim() !==
                                          String(task.teacherMemo || '').trim();

                                      return (
                                        <div className="flex items-center gap-1.5 pt-1">
                                          <input
                                            type="text"
                                            value={currentMemoVal}
                                            onChange={(e) =>
                                              setMemoDrafts((prev) => ({
                                                ...prev,
                                                [memoKey]: e.target.value,
                                              }))
                                            }
                                            onKeyDown={(e) => {
                                              if (e.key === 'Enter') {
                                                e.preventDefault();
                                                commitMemoDraft(task);
                                                e.currentTarget.blur();
                                              }
                                            }}
                                            onBlur={() => commitMemoDraft(task)}
                                            placeholder="✏️ 선생님 메모 (예: 42번까지 완료, 50번 질문 · 학부모 비공개)"
                                            className={`flex-1 text-xs rounded-lg px-2.5 py-1.5 font-bold transition focus:outline-hidden ${
                                              hasSavedMemo || isEditingMemo
                                                ? 'bg-amber-50/80 border border-amber-300 text-amber-950 focus:bg-white focus:border-indigo-400'
                                                : 'bg-slate-50/80 border border-slate-200/80 text-slate-700 focus:bg-white focus:border-indigo-400'
                                            }`}
                                          />
                                          {isDirty && (
                                            <button
                                              type="button"
                                              onMouseDown={(e) => {
                                                e.preventDefault();
                                                commitMemoDraft(task);
                                              }}
                                              className="px-2.5 py-1.5 rounded-lg text-[11px] font-black bg-indigo-600 hover:bg-indigo-700 text-white shrink-0 cursor-pointer"
                                            >
                                              저장
                                            </button>
                                          )}
                                        </div>
                                      );
                                    })()}
                                  </div>
                                );
                              })}
                            </div>

                            {/* 완료 과제 접기/펼치기 보조 안내 버튼 */}
                            {hideCompletedTasks && !isExpanded && row.completedTasksCount > 0 && (
                              <div className="flex justify-end pt-0.5">
                                <button
                                  type="button"
                                  onClick={() => toggleExpandCompleted(row.student.id)}
                                  className="text-[11px] font-semibold text-slate-400 hover:text-indigo-600 transition cursor-pointer flex items-center gap-1"
                                >
                                  <span>✓ 완료된 과제 {row.completedTasksCount}건 숨김됨</span>
                                  <span className="underline">(펼쳐보기)</span>
                                </button>
                              </div>
                            )}
                            {isExpanded && row.completedTasksCount > 0 && (
                              <div className="flex justify-end pt-0.5">
                                <button
                                  type="button"
                                  onClick={() => toggleExpandCompleted(row.student.id)}
                                  className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-900 transition cursor-pointer"
                                >
                                  ▲ 완료된 과제 다시 숨기기
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })()
                    ) : (
                      <div className="text-[11px] text-slate-400 font-medium py-1">
                        {excludeLatestHomework
                          ? '가장 최근 숙제를 제외한 과거 미완료 과제가 없습니다.'
                          : '부여된 교재 과제 기록이 없습니다.'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 모달 하단 닫기 바 */}
        <div className="p-3 sm:p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-500 font-medium">
            💡 완료 버튼을 누르면 화면에서 즉시 숨겨지며, 최초 검사 상태와 최종 완료 시점이 자동 기록되어 정시/지연 이행도에 반영됩니다.
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 text-xs font-black bg-slate-800 hover:bg-slate-900 text-white rounded-xl shadow-xs transition cursor-pointer"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
