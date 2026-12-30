'use client';

import React, { useMemo, useState, useEffect } from 'react';
import { parseEvaluationRecord, HOMEWORK_STATUS_OPTIONS } from '@/lib/evalUtils';

/**
 * 📊 학생별 진도 & 교재별 과제 체크표 (엑셀 과제표 + 일자별 카드 뷰)
 * @param {string} studentName - 학생 이름
 * @param {Array} evaluations - 학생의 일일 평가 레코드 목록
 * @param {boolean} isEditable - 선생님 수정 모드 활성화 여부
 * @param {Function} onStatusChange - (evalId, bookName, newStatus) => Promise<void>
 * @param {Function} onUpdateEvaluation - (evalId, updatedProgress, updatedBooks, testType, testScore) => Promise<void>
 * @param {Function} onDeleteEvaluation - (evalId, formattedDate) => Promise<void>
 */
export default function StudentHomeworkTable({
  studentName = '학생',
  evaluations = [],
  isEditable = false,
  currentUserId = null,
  userRole = null,
  ownedClassIds = [],
  usedBooks = [],
  onStatusChange,
  onUpdateEvaluation,
  onDeleteEvaluation,
  defaultViewMode = null,
  defaultShowDailyCards = null,
  defaultOnlyIncomplete = null,
}) {
  const ownedClassIdSet = useMemo(
    () => new Set((ownedClassIds || []).map((cid) => String(cid))),
    [ownedClassIds]
  );
  // 모달 수정 상태: { isOpen, evalId, rawDate, formattedDate, lessonProgress, books: [{ id, name, range, status }] }
  const [editingRow, setEditingRow] = useState(null);
  const [newBookNameInModal, setNewBookNameInModal] = useState('');
  const [showAddBookInModal, setShowAddBookInModal] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  // 📜 이전 수업 기록 접기/펼치기 상태 (기본 6개 최근 수업만 노출)
  const [showAllRows, setShowAllRows] = useState(false);
  const DEFAULT_VISIBLE_COUNT = 6;

  // 🎯 뷰 모드: 'TABLE' (엑셀 표 뷰) | 'CARDS' (일자별 세로 카드 뷰)
  // defaultViewMode가 지정되면 우선 적용, 미지정 시 학생 모바일 접속에서 자동 카드 뷰 활성화
  const [viewMode, setViewMode] = useState(defaultViewMode || 'TABLE');
  // 🔥 학생 카드 뷰에서 완료된 숙제는 숨기고 안 한 숙제만 보기 (기본: 학생 true, 선생님 false)
  const [onlyIncomplete, setOnlyIncomplete] = useState(
    defaultOnlyIncomplete !== null ? Boolean(defaultOnlyIncomplete) : !isEditable
  );
  // 📅 학생 카드 뷰에서 아래 일자별 상세 카드는 기본 접힘 (학부모 리포트 등은 defaultShowDailyCards=true)
  const [showDailyCards, setShowDailyCards] = useState(
    defaultShowDailyCards !== null ? Boolean(defaultShowDailyCards) : isEditable
  );

  useEffect(() => {
    if (!defaultViewMode && !isEditable && typeof window !== 'undefined' && window.innerWidth < 640) {
      setViewMode('CARDS');
    }
  }, [defaultViewMode, isEditable]);

  // 📌 최근 진행 중인 교재만 필터링 여부 (기본 true)
  const [onlyActiveBooks, setOnlyActiveBooks] = useState(true);

  // 1. 모든 평가 레코드에서 사용된 고유 교재명 목록 추출 및 최신 사용순 정렬
  const { tableRows, allBookNames, activeBookNames } = useMemo(() => {
    // 날짜 오름차순(과거 ➔ 최신순) 정렬
    const sortedEvals = [...evaluations].sort(
      (a, b) => new Date(a.eval_date).getTime() - new Date(b.eval_date).getTime()
    );

    // 각 교재별 가장 최근에 등장한 날짜 기록 { bookName: timestamp }
    const bookLatestTimestamp = {};
    const bookOrder = [];
    const rows = [];

    sortedEvals.forEach((ev) => {
      const parsed = parseEvaluationRecord(ev);
      const rowBooks = {};
      const evalTimestamp = new Date(ev.eval_date).getTime();

      (parsed.homeworkBooks || []).forEach((b) => {
        if (b.name && b.name.trim()) {
          const trimmedName = b.name.trim();
          if (!bookOrder.includes(trimmedName)) {
            bookOrder.push(trimmedName);
          }
          bookLatestTimestamp[trimmedName] = Math.max(
            bookLatestTimestamp[trimmedName] || 0,
            evalTimestamp
          );
          rowBooks[trimmedName] = {
            range: b.range || '-',
            status: b.status || '미체크',
          };
        }
      });

      // 날짜 포맷 (예: 2026-03-05 ➔ 3/5)
      const dateParts = (ev.eval_date || '').split('-');
      const formattedDate =
        dateParts.length >= 3
          ? `${parseInt(dateParts[1], 10)}/${parseInt(dateParts[2], 10)}`
          : ev.eval_date;
      const teacherName = ev.users?.name || ev.teacher_name || ev.teacher?.name || '';

      rows.push({
        id: ev.id,
        rawDate: ev.eval_date,
        formattedDate,
        teacherId: ev.teacher_id,
        teacherName,
        classId: parsed.classId || '',
        className: parsed.className || '',
        lessonProgress: parsed.lessonProgress || '-',
        testType: parsed.testType,
        testScore: parsed.testScore,
        rawHomeworkBooks: parsed.homeworkBooks || [],
        rowBooks,
      });
    });

    // ⚡ 최신 수업에 사용된 교재가 왼쪽(앞쪽)에 오도록 정렬
    const sortedAllBooks = [...bookOrder].sort(
      (a, b) => (bookLatestTimestamp[b] || 0) - (bookLatestTimestamp[a] || 0)
    );

    // 현재 표시되는 행(최근 N회)에서 실제 숙제가 부여된 교재 추출
    const recentRows = rows.slice(-DEFAULT_VISIBLE_COUNT);
    const activeSet = new Set();
    recentRows.forEach((r) => {
      Object.keys(r.rowBooks).forEach((bName) => {
        if (r.rowBooks[bName] && r.rowBooks[bName].range !== '-') {
          activeSet.add(bName);
        }
      });
    });

    const activeBooks = sortedAllBooks.filter((b) => activeSet.has(b));

    return {
      tableRows: rows,
      allBookNames: sortedAllBooks,
      activeBookNames: activeBooks.length > 0 ? activeBooks : sortedAllBooks,
    };
  }, [evaluations]);

  const hasMoreRows = tableRows.length > DEFAULT_VISIBLE_COUNT;
  const displayedRows = useMemo(() => {
    if (showAllRows || !hasMoreRows) {
      return tableRows;
    }
    return tableRows.slice(-DEFAULT_VISIBLE_COUNT);
  }, [tableRows, showAllRows, hasMoreRows]);

  // 표에 렌더링할 최종 교재 컬럼 목록 (진행 중 교재만 or 전체 교재)
  const displayedBookNames = useMemo(() => {
    if (onlyActiveBooks && activeBookNames.length > 0) {
      return activeBookNames;
    }
    return allBookNames;
  }, [onlyActiveBooks, activeBookNames, allBookNames]);

  // 🏷️ 모달 내 기존 교재 빠른 추가 칩 목록 (학생 과거 교재 + 상위 전달 교재 + 로컬 스토리지)
  const quickSelectBooks = useMemo(() => {
    let fromStorage = [];
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem('poom_recent_homework_books');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed)) fromStorage = parsed.filter(Boolean);
        }
      } catch (e) {}
    }
    const combined = [...new Set([...(usedBooks || []), ...(allBookNames || []), ...fromStorage])];
    return combined.map((n) => n?.trim()).filter(Boolean);
  }, [usedBooks, allBookNames]);

  const renderStatusBadge = (status) => {
    if (status === '완료') {
      return (
        <span className="inline-block bg-emerald-600 text-white text-[10px] font-black px-1.5 py-0.5 rounded leading-none shadow-2xs whitespace-nowrap">
          완료
        </span>
      );
    }
    if (status === '일부완료') {
      return (
        <span className="inline-block bg-sky-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded leading-none shadow-2xs whitespace-nowrap">
          일부완료
        </span>
      );
    }
    if (status === '미완료') {
      return (
        <span className="inline-block bg-rose-600 text-white text-[10px] font-black px-1.5 py-0.5 rounded leading-none shadow-2xs whitespace-nowrap">
          미완료
        </span>
      );
    }
    if (status === '질문남음') {
      return (
        <span className="inline-block bg-amber-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded leading-none shadow-2xs whitespace-nowrap">
          질문남음
        </span>
      );
    }
    return <span className="text-slate-300 text-[11px]">-</span>;
  };

  // 모달 열기
  const handleOpenEditModal = (row) => {
    setEditingRow({
      evalId: row.id,
      rawDate: row.rawDate,
      formattedDate: row.formattedDate,
      teacherName: row.teacherName,
      lessonProgress: row.lessonProgress !== '-' ? row.lessonProgress : '',
      testType: row.testType || '단원평가',
      testScore: row.testScore && row.testScore !== '-' ? String(row.testScore) : '',
      books: (row.rawHomeworkBooks || []).map((b, idx) => ({
        id: `edit_book_${Date.now()}_${idx}`,
        name: b.name,
        range: b.range || '',
        status: b.status || '미체크',
      })),
    });
    setShowAddBookInModal(false);
    setNewBookNameInModal('');
  };

  // 모달 내 기존 교재 칩 클릭 시 즉시 추가
  const handleAddBookFromChipInModal = (bookName) => {
    if (!editingRow) return;
    const trimmed = bookName?.trim();
    if (!trimmed) return;
    if (editingRow.books.some((b) => b.name === trimmed)) return;

    setEditingRow((prev) => ({
      ...prev,
      books: [
        ...prev.books,
        {
          id: `book_chip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: trimmed,
          range: '',
          status: '미체크',
        },
      ],
    }));
  };

  // 모달 내 교재 직접 추가
  const handleAddBookInModal = () => {
    const trimmed = newBookNameInModal.trim();
    if (!trimmed) return alert('교재명을 입력해 주세요.');
    if (editingRow.books.some((b) => b.name === trimmed)) {
      return alert('이미 존재하는 교재명입니다.');
    }
    setEditingRow((prev) => ({
      ...prev,
      books: [
        ...prev.books,
        { id: `book_${Date.now()}`, name: trimmed, range: '', status: '미체크' },
      ],
    }));

    // 최근 교재 로컬 스토리지에 저장
    try {
      const stored = localStorage.getItem('poom_recent_homework_books');
      const list = stored ? JSON.parse(stored) : [];
      if (Array.isArray(list)) {
        localStorage.setItem(
          'poom_recent_homework_books',
          JSON.stringify([...new Set([...list, trimmed])])
        );
      }
    } catch (e) {}

    setNewBookNameInModal('');
    setShowAddBookInModal(false);
  };

  // 모달 저장
  const handleSaveModal = async () => {
    if (!editingRow || !onUpdateEvaluation) return;

    setSavingEdit(true);
    try {
      const validBooks = editingRow.books
        .filter((b) => b.name && b.name.trim())
        .map((b) => ({
          name: b.name.trim(),
          range: (b.range || '').trim(),
          status: b.status || '미체크',
        }));

      await onUpdateEvaluation(
        editingRow.evalId,
        editingRow.lessonProgress.trim(),
        validBooks,
        editingRow.testType?.trim() || '단원평가',
        editingRow.testScore?.trim() || ''
      );
      setEditingRow(null);
    } catch (err) {
      console.error(err);
      alert('과제표 수정 저장 중 오류가 발생했습니다.');
    } finally {
      setSavingEdit(false);
    }
  };

  // 행 삭제
  const handleDeleteRow = async (row) => {
    if (
      !confirm(
        `[${studentName}] 학생의 ${row.formattedDate} (${row.rawDate}) 피드백 및 과제 기록을 정말 삭제하시겠습니까?\n\n⚠️ 삭제 후에는 복구할 수 없습니다.`
      )
    ) {
      return;
    }
    if (onDeleteEvaluation) {
      await onDeleteEvaluation(row.id, row.formattedDate);
    }
  };

  if (tableRows.length === 0) {
    return (
      <div className="p-8 text-center bg-slate-50 rounded-2xl border border-slate-200 text-slate-400 text-xs font-bold">
        아직 등록된 진도 및 과제 기록이 없습니다.
      </div>
    );
  }

  return (
    <div className="w-full space-y-3">
      {/* 표 상단 툴바 (제목 + 뷰 모드 전환 + 교재 필터 토글) */}
      <div className="flex justify-between items-center border-b-2 border-slate-800 pb-2 flex-wrap gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <h3 className="text-base sm:text-lg font-black text-slate-900 tracking-tight flex items-center gap-1.5">
            <span>📑</span>
            <span>{studentName} 과제표</span>
          </h3>
          {isEditable && (
            <span className="text-[10px] font-extrabold bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full border border-blue-200">
              ⚡ 실시간 수정 가능
            </span>
          )}
        </div>

        {/* 뷰 모드 및 교재 필터 버튼 그룹 */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {/* 1. 진행 중 교재만 보기 필터 (엑셀 표 모드일 때) */}
          {viewMode === 'TABLE' && allBookNames.length > activeBookNames.length && (
            <button
              type="button"
              onClick={() => setOnlyActiveBooks(!onlyActiveBooks)}
              className={`text-xs font-black px-2.5 py-1 rounded-xl border transition flex items-center gap-1 ${
                onlyActiveBooks
                  ? 'bg-amber-500 text-white border-amber-600 shadow-2xs'
                  : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
              }`}
              title="최근 수업에 나간 교재만 모아서 가로 스크롤을 대폭 줄입니다"
            >
              <span>{onlyActiveBooks ? '📌 진행 중 교재만' : '🌐 전체 교재 펼침'}</span>
              <span className={`text-[10px] px-1 py-0.2 rounded-full ${
                onlyActiveBooks ? 'bg-amber-700 text-white' : 'bg-slate-200 text-slate-700'
              }`}>
                {onlyActiveBooks ? activeBookNames.length : allBookNames.length}권
              </span>
            </button>
          )}

          {/* 1-B. 학생/카드 뷰: 안 한 숙제만 vs 완료 포함 전체 토글 */}
          {viewMode === 'CARDS' && (
            <button
              type="button"
              onClick={() => setOnlyIncomplete((prev) => !prev)}
              className={`text-xs font-black px-2.5 py-1 rounded-xl border transition flex items-center gap-1 cursor-pointer ${
                onlyIncomplete
                  ? 'bg-amber-500 text-white border-amber-600 shadow-2xs'
                  : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
              }`}
              title="완료된 숙제를 숨기고 아직 남은 숙제만 표시합니다"
            >
              <span>{onlyIncomplete ? '🔥 안 한 숙제만' : '📋 완료 포함 전체'}</span>
            </button>
          )}

          {/* 2. 뷰 모드 전환 토글 (표 ↔ 카드) */}
          <div className="inline-flex bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-xs font-black">
            <button
              type="button"
              onClick={() => setViewMode('TABLE')}
              className={`px-2.5 py-1 rounded-lg transition flex items-center gap-1 ${
                viewMode === 'TABLE'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <span>📊</span>
              <span>엑셀 표</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('CARDS')}
              className={`px-2.5 py-1 rounded-lg transition flex items-center gap-1 ${
                viewMode === 'CARDS'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <span>📋</span>
              <span>일자별 카드</span>
            </button>
          </div>
        </div>
      </div>

      {/* ========================================================= */}
      {/* 1. 📊 엑셀 스타일 테이블 뷰 (상단 헤더 Sticky + 좌측 [날짜]만 Sticky 고정) */}
      {/* ========================================================= */}
      {viewMode === 'TABLE' && (
        <div className="relative overflow-auto max-h-[72vh] rounded-xl border border-slate-300 shadow-xs bg-white">
          <table className="w-full border-collapse text-center text-xs">
            <thead className="sticky top-0 z-30 shadow-xs">
              <tr className="bg-slate-100 text-slate-800 border-b border-slate-300 font-extrabold text-[11px] sm:text-xs">
                {/* 📌 1. 날짜 (상단 + 좌측 교차 Sticky Top-0 & Left-0) */}
                <th className="py-2.5 px-2 border-r border-slate-300 w-14 sm:w-16 min-w-[56px] sm:min-w-[64px] whitespace-nowrap sticky left-0 top-0 z-40 bg-slate-100 shadow-[2px_0_4px_rgba(0,0,0,0.06)]">
                  날짜
                </th>
                {/* 📌 2. 진도 (상단 Sticky Top-0) */}
                <th className="py-2.5 px-3 border-r border-slate-300 w-[130px] sm:w-[150px] min-w-[130px] sm:min-w-[150px] text-left sticky top-0 z-30 bg-slate-100">
                  진도
                </th>
                {/* 📌 3. 테스트 점수 (상단 Sticky Top-0) */}
                <th className="py-2.5 px-2 border-r-2 border-slate-300 w-[85px] sm:w-[95px] min-w-[85px] sm:min-w-[95px] whitespace-nowrap sticky top-0 z-30 bg-amber-100 text-amber-950 font-black">
                  📝 테스트
                </th>

                {/* 📚 교재별 컬럼 (상단 Sticky Top-0) */}
                {displayedBookNames.map((bName) => (
                  <th
                    key={bName}
                    colSpan={2}
                    className="py-2.5 px-2 border-r border-slate-300 min-w-[125px] sm:min-w-[140px] whitespace-nowrap sticky top-0 z-30 bg-slate-100 text-slate-800"
                  >
                    <div className="truncate max-w-[180px] mx-auto" title={bName}>
                      {bName}
                    </div>
                  </th>
                ))}

                {/* ⚙️ 관리 버튼 컬럼 (상단 Sticky Top-0) */}
                {isEditable && (
                  <th className="py-2.5 px-3 min-w-[120px] whitespace-nowrap sticky top-0 z-30 bg-slate-200/90 text-slate-700">
                    관리
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {displayedRows.map((row, idx) => {
                const canEditThisRow =
                  isEditable &&
                  Boolean(
                    currentUserId &&
                      (!row.teacherId ||
                        String(row.teacherId) === String(currentUserId) ||
                        (row.classId && ownedClassIdSet.has(String(row.classId))))
                  );
                const isEven = idx % 2 === 1;
                const rowBg = isEven ? 'bg-slate-50/70' : 'bg-white';

                return (
                  <tr
                    key={row.id || idx}
                    className={`border-b border-slate-200 hover:bg-indigo-50/40 transition group ${rowBg}`}
                  >
                    {/* 📌 1. 날짜 & 담당 선생님 뱃지 (좌측만 Sticky Left-0) */}
                    <td
                      className={`py-2.5 px-1 border-r border-slate-200 font-black text-slate-700 text-xs sm:text-sm whitespace-nowrap text-center sticky left-0 z-20 ${rowBg} group-hover:bg-indigo-50/90 shadow-[2px_0_4px_rgba(0,0,0,0.06)]`}
                    >
                      <div className="flex flex-col items-center justify-center">
                        <span>{row.formattedDate}</span>
                        {row.className && (
                          <span className="inline-block mt-0.5 text-[9px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.2 rounded-md leading-tight whitespace-nowrap max-w-[76px] truncate" title={row.className}>
                            {row.className}
                          </span>
                        )}
                        {row.teacherName && (
                          <span className="inline-block mt-0.5 text-[9.5px] font-black bg-indigo-50 text-indigo-700 border border-indigo-200/90 px-1.5 py-0.2 rounded-md leading-tight whitespace-nowrap shadow-2xs">
                            {row.teacherName}T
                          </span>
                        )}
                      </div>
                    </td>

                    {/* 📌 2. 진도 (일반 스크롤) */}
                    <td
                      className="py-3 px-3 border-r border-slate-200 text-left font-bold text-slate-800 text-xs sm:text-sm"
                    >
                      {row.lessonProgress && row.lessonProgress !== '-' ? (
                        <span className="text-slate-900 line-clamp-2">{row.lessonProgress}</span>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>

                    {/* 📌 3. 📝 테스트 점수 (일반 스크롤) */}
                    <td
                      className="py-3 px-1 border-r-2 border-slate-300 whitespace-nowrap text-center bg-amber-50/70 group-hover:bg-amber-100/90"
                    >
                      {row.testScore &&
                      String(row.testScore).trim() &&
                      String(row.testScore).trim() !== '-' ? (
                        <div className="flex flex-col items-center justify-center gap-0.5">
                          <span className="inline-block bg-amber-100 text-amber-950 border border-amber-300/90 font-black px-1.5 py-0.5 rounded-lg text-[11px] shadow-2xs">
                            {String(row.testScore).includes('점')
                              ? row.testScore
                              : `${row.testScore}점`}
                          </span>
                          {row.testType && (
                            <span className="text-[9.5px] font-bold text-amber-800/80 leading-tight truncate max-w-[80px]">
                              {row.testType}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-300 text-xs">-</span>
                      )}
                    </td>

                    {/* 📚 교재별 과제 범위 & 체크 상태 */}
                    {displayedBookNames.map((bName) => {
                      const bookData = row.rowBooks[bName];
                      const hasData = Boolean(
                        bookData && bookData.range && bookData.range !== '-'
                      );

                      return (
                        <React.Fragment key={bName}>
                          {/* 과제 범위 */}
                          <td className="py-3 px-2.5 border-r border-slate-200 font-semibold text-slate-700 text-xs sm:text-[13px] min-w-[130px] sm:min-w-[160px] break-keep">
                            {hasData ? (
                              bookData.range
                            ) : (
                              <span className="text-slate-200">-</span>
                            )}
                          </td>

                          {/* 체크 상태 드롭다운 / 뱃지 */}
                          <td className="py-3 px-1 border-r border-slate-200 min-w-[70px]">
                            {hasData ? (
                              canEditThisRow ? (
                                <select
                                  value={bookData.status || '미체크'}
                                  onChange={(e) =>
                                    onStatusChange?.(row.id, bName, e.target.value)
                                  }
                                  className={`text-[10px] font-black py-0.5 px-1 rounded border cursor-pointer transition shadow-2xs ${
                                    bookData.status === '완료'
                                      ? 'bg-emerald-600 text-white border-emerald-700'
                                      : bookData.status === '일부완료'
                                      ? 'bg-sky-500 text-white border-sky-600'
                                      : bookData.status === '미완료'
                                      ? 'bg-rose-600 text-white border-rose-700'
                                      : bookData.status === '질문남음'
                                      ? 'bg-amber-500 text-white border-amber-600'
                                      : 'bg-slate-100 text-slate-600 border-slate-300'
                                  }`}
                                  title="클릭하여 과제 상태를 즉시 변경할 수 있습니다"
                                >
                                  {HOMEWORK_STATUS_OPTIONS.map((opt) => (
                                    <option
                                      key={opt.value}
                                      value={opt.value}
                                      className="bg-white text-slate-900 font-bold"
                                    >
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                renderStatusBadge(bookData.status)
                              )
                            ) : (
                              <span className="text-slate-200">-</span>
                            )}
                          </td>
                        </React.Fragment>
                      );
                    })}

                    {/* ⚙️ 수정 / 삭제 버튼 */}
                    {isEditable && (
                      <td className="py-3 px-2 text-center whitespace-nowrap">
                        {canEditThisRow ? (
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenEditModal(row)}
                              className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-bold px-2 py-1 rounded-lg transition shadow-2xs flex items-center gap-0.5"
                              title="이 날짜의 진도 및 교재별 과제 범위를 수정합니다"
                            >
                              <span>✏️</span>
                              <span>수정</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleDeleteRow(row)}
                              className="bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-[11px] font-bold px-2 py-1 rounded-lg transition shadow-2xs flex items-center gap-0.5"
                              title="이 날짜의 기록을 삭제합니다"
                            >
                              <span>🗑️</span>
                              <span>삭제</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-[10px] font-extrabold text-slate-400 bg-slate-100 px-2 py-1 rounded-lg">
                            🔒 타 강사
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ========================================================= */}
      {/* 2. 📋 일자별 과제 카드 뷰 (최신순 + 모바일 특화 + 완료 숙제 숨김 옵션) */}
      {/* ========================================================= */}
      {viewMode === 'CARDS' && (() => {
        const newestFirstRows = [...displayedRows].reverse();

        // 🔥 최근 수업 중 아직 '완료'가 아닌 숙제만 모아보기
        const pendingHomeworkItems = [];
        newestFirstRows.forEach((row) => {
          (row.rawHomeworkBooks || []).forEach((b) => {
            if (!b.name || !b.name.trim() || !b.range || b.range === '-') return;
            if (b.status !== '완료') {
              pendingHomeworkItems.push({
                evalId: row.id,
                formattedDate: row.formattedDate,
                bookName: b.name.trim(),
                range: b.range,
                status: b.status || '미체크',
              });
            }
          });
        });

        // 안 한 숙제만 보기 모드일 때는 미완료 숙제가 있는 날짜만 표시 (당일 숙제가 모두 완료되었거나 과제가 없는 날은 자동 숨김)
        const cardRowsToRender = onlyIncomplete
          ? newestFirstRows.filter((row) =>
              (row.rawHomeworkBooks || []).some(
                (b) => b.name && b.name.trim() && b.range && b.range !== '-' && b.status !== '완료'
              )
            )
          : newestFirstRows;
        const hiddenDoneDaysCount = newestFirstRows.length - cardRowsToRender.length;

        return (
        <div className="space-y-3">
          {/* 🔥 학생용 맨 위 요약: 지금 해야 할 숙제 모아보기 */}
          {!isEditable && (
            pendingHomeworkItems.length > 0 ? (
              <div className="bg-amber-50/90 border-2 border-amber-300 rounded-2xl p-3.5 space-y-2 shadow-2xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-black text-amber-950 flex items-center gap-1.5">
                    <span>🔥</span>
                    <span>지금 해야 할 숙제 ({pendingHomeworkItems.length}개)</span>
                  </span>
                  <span className="text-[11px] font-bold text-amber-800">완료된 숙제는 자동 숨김</span>
                </div>
                <div className="space-y-1.5">
                  {pendingHomeworkItems.map((item, pIdx) => (
                    <div
                      key={`${item.evalId}_${item.bookName}_${pIdx}`}
                      className="bg-white rounded-xl border border-amber-200 px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-black text-slate-900">
                          {item.bookName}{' '}
                          <span className="text-[11px] font-bold text-slate-400">· {item.formattedDate}</span>
                        </div>
                        <div className="text-xs font-semibold text-slate-600 break-keep mt-0.5">
                          {item.range}
                        </div>
                      </div>
                      <div className="shrink-0">{renderStatusBadge(item.status)}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3 text-xs font-black text-emerald-800 flex items-center justify-between gap-2">
                <span>🎉 최근 부여된 숙제를 모두 완료했습니다!</span>
                {!showDailyCards && (
                  <button
                    type="button"
                    onClick={() => {
                      setOnlyIncomplete(false);
                      setShowDailyCards(true);
                    }}
                    className="text-[11px] bg-white border border-emerald-300 text-emerald-800 px-2.5 py-1 rounded-lg font-black cursor-pointer shrink-0"
                  >
                    완료 기록 보기
                  </button>
                )}
              </div>
            )
          )}

          {/* 📅 학생/학부모용: 아래 일자별 수업·진도·숙제 기록 펼치기/접기 버튼 (표시할 카드가 있을 때만 노출) */}
          {!isEditable && cardRowsToRender.length > 0 && (
            <button
              type="button"
              onClick={() => setShowDailyCards((prev) => !prev)}
              className="w-full py-2.5 px-4 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-black text-slate-700 flex items-center justify-between transition cursor-pointer"
            >
              <span>
                📅 일자별 수업 · 진도 · 숙제 상세 보기 ({cardRowsToRender.length}회
                {onlyIncomplete && hiddenDoneDaysCount > 0 ? ` · 완료 ${hiddenDoneDaysCount}일 숨김` : ''})
              </span>
              <span className="text-slate-500">{showDailyCards ? '접기 ▲' : '펼치기 ▼'}</span>
            </button>
          )}

          {(isEditable || showDailyCards) && cardRowsToRender.map((row, idx) => {
            const canEditThisRow =
              isEditable &&
              Boolean(
                currentUserId &&
                  (!row.teacherId ||
                    String(row.teacherId) === String(currentUserId) ||
                    (row.classId && ownedClassIdSet.has(String(row.classId))))
              );
            const allBooksInThisRow = (row.rawHomeworkBooks || []).filter(
              (b) => b.name && b.name.trim() && b.range && b.range !== '-'
            );
            const activeBooksInThisRow = onlyIncomplete
              ? allBooksInThisRow.filter((b) => b.status !== '완료')
              : allBooksInThisRow;
            const hiddenCompletedCount = allBooksInThisRow.length - activeBooksInThisRow.length;

            return (
              <div
                key={row.id || idx}
                className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3 hover:border-indigo-300 transition"
              >
                {/* 카드 상단 헤더: 날짜, 강사, 테스트 점수, 관리 버튼 */}
                <div className="flex justify-between items-start border-b border-slate-100 pb-2.5 gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-black text-slate-900 bg-slate-100 px-2.5 py-1 rounded-xl">
                      {idx === 0 ? '🆕 ' : '📅 '}
                      {row.formattedDate} ({row.rawDate})
                    </span>
                    {row.className && (
                      <span className="text-xs font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg">
                        📘 {row.className}
                      </span>
                    )}
                    {row.teacherName && (
                      <span className="text-xs font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-lg">
                        {row.teacherName}T
                      </span>
                    )}
                    {row.testScore &&
                      String(row.testScore).trim() &&
                      String(row.testScore).trim() !== '-' && (
                        <span className="text-xs font-black text-amber-900 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-lg flex items-center gap-1">
                          <span>📝 {row.testType || '테스트'}:</span>
                          <span>
                            {String(row.testScore).includes('점')
                              ? row.testScore
                              : `${row.testScore}점`}
                          </span>
                        </span>
                      )}
                  </div>

                  {/* 관리 버튼 */}
                  {isEditable && (
                    <div className="flex items-center gap-1 shrink-0">
                      {canEditThisRow ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleOpenEditModal(row)}
                            className="bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold px-2.5 py-1 rounded-lg border border-indigo-200"
                          >
                            ✏️ 수정
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteRow(row)}
                            className="bg-rose-50 hover:bg-rose-100 text-rose-600 text-xs font-bold px-2 py-1 rounded-lg border border-rose-200"
                          >
                            🗑️ 삭제
                          </button>
                        </>
                      ) : (
                        <span className="text-[10px] text-slate-400 font-bold bg-slate-100 px-2 py-1 rounded">
                          🔒 타 강사
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* 진도 내용 */}
                <div className="text-xs font-bold text-slate-800 bg-slate-50 p-2.5 rounded-xl border border-slate-200/80">
                  <span className="text-indigo-600 font-black mr-1.5">🎯 진도:</span>
                  <span>{row.lessonProgress !== '-' ? row.lessonProgress : '기록 없음'}</span>
                </div>

                {/* 당일 부여된 교재 과제 리스트 */}
                <div className="space-y-1.5">
                  <span className="text-[11px] font-black text-slate-500 block">
                    {onlyIncomplete
                      ? `📚 남은 과제 (${activeBooksInThisRow.length}개${hiddenCompletedCount > 0 ? ` · 완료 ${hiddenCompletedCount}개 숨김` : ''}):`
                      : `📚 당일 부여된 과제 (${activeBooksInThisRow.length}개):`}
                  </span>
                  {activeBooksInThisRow.length === 0 ? (
                    <p className="text-xs text-emerald-700 font-bold py-1">
                      {hiddenCompletedCount > 0
                        ? `✅ 이 날 과제 ${hiddenCompletedCount}개를 모두 완료했습니다.`
                        : '부여된 과제가 없습니다.'}
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {activeBooksInThisRow.map((b, bIdx) => (
                        <div
                          key={bIdx}
                          className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex justify-between items-center gap-2"
                        >
                          <div className="min-w-0">
                            <span className="text-xs font-black text-slate-900 block">
                              {b.name}
                            </span>
                            <span className="text-xs text-slate-600 font-semibold block break-keep mt-0.5">
                              {b.range || '-'}
                            </span>
                          </div>

                          <div className="shrink-0">
                            {canEditThisRow ? (
                              <select
                                value={b.status || '미체크'}
                                onChange={(e) =>
                                  onStatusChange?.(row.id, b.name, e.target.value)
                                }
                                className={`text-[10px] font-black py-1 px-1.5 rounded-lg border cursor-pointer ${
                                  b.status === '완료'
                                    ? 'bg-emerald-600 text-white border-emerald-700'
                                    : b.status === '일부완료'
                                    ? 'bg-sky-500 text-white border-sky-600'
                                    : b.status === '미완료'
                                    ? 'bg-rose-600 text-white border-rose-700'
                                    : b.status === '질문남음'
                                    ? 'bg-amber-500 text-white border-amber-600'
                                    : 'bg-white text-slate-700 border-slate-300'
                                }`}
                              >
                                {HOMEWORK_STATUS_OPTIONS.map((opt) => (
                                  <option
                                    key={opt.value}
                                    value={opt.value}
                                    className="bg-white text-slate-900 font-bold"
                                  >
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              renderStatusBadge(b.status)
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        );
      })()}

      {/* 📜 이전 수업 과제 기록 더보기 / 접기 버튼 */}
      {hasMoreRows && (viewMode === 'TABLE' || isEditable || showDailyCards) && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => setShowAllRows(!showAllRows)}
            className="w-full sm:w-auto text-xs font-black px-5 py-2.5 rounded-2xl border border-slate-300/80 bg-slate-50 hover:bg-slate-100 text-slate-700 shadow-2xs transition flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
          >
            <span>{showAllRows ? '🔼' : '📜'}</span>
            <span>
              {showAllRows
                ? `최근 ${DEFAULT_VISIBLE_COUNT}개 수업만 보기 (접기)`
                : `이전 수업 과제 기록 더보기 (총 ${tableRows.length}회 중 ${tableRows.length - DEFAULT_VISIBLE_COUNT}개 이전 수업) ▾`}
            </span>
          </button>
        </div>
      )}

      {/* 하단 상태 범례 */}
      {allBookNames.length > 0 && (
        <div className="flex items-center gap-3 text-[11px] font-bold text-slate-600 justify-end flex-wrap pt-1">
          <span className="text-slate-400 font-semibold">숙제 상태:</span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block"></span> 완료
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-sky-500 inline-block"></span> 일부완료
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block"></span> 질문남음
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-600 inline-block"></span> 미완료
          </span>
        </div>
      )}

      {/* 🛠️ 과거 수업 진도 & 과제 빠른 수정 모달 */}
      {editingRow && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-5 animate-scale-up">
            {/* 모달 헤더 */}
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div>
                <h4 className="text-base font-black text-slate-900 flex items-center gap-1.5 flex-wrap">
                  <span>✏️</span>
                  <span>
                    {editingRow.formattedDate}{' '}
                    {editingRow.teacherName ? `(${editingRow.teacherName}T)` : ''} 수업 진도 및 과제
                    수정
                  </span>
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  과거에 잘못 등록된 진도 내용이나 숙제 범위를 바로잡습니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="text-slate-400 hover:text-slate-600 text-sm font-bold p-1 rounded-lg"
              >
                ✕
              </button>
            </div>

            {/* 진도 내용 수정 */}
            <div className="space-y-1">
              <label className="block text-xs font-black text-slate-700">
                🎯 {editingRow.formattedDate} 학습 진도:
              </label>
              <input
                type="text"
                value={editingRow.lessonProgress}
                onChange={(e) =>
                  setEditingRow({ ...editingRow, lessonProgress: e.target.value })
                }
                placeholder="예: 02. 항등식과 나머지정리 (p.24~31)"
                className="w-full p-2.5 border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:border-indigo-600 bg-slate-50 focus:bg-white"
              />
            </div>

            {/* 📝 테스트 점수 및 시험 종류 수정 */}
            <div className="grid grid-cols-2 gap-2.5 p-3 bg-amber-50/70 rounded-2xl border border-amber-200">
              <div className="space-y-1">
                <label className="block text-[11px] font-black text-amber-950">
                  📝 시험 종류:
                </label>
                <input
                  type="text"
                  value={editingRow.testType || ''}
                  onChange={(e) =>
                    setEditingRow({ ...editingRow, testType: e.target.value })
                  }
                  placeholder="예: 일일테스트, 단원평가"
                  className="w-full p-2 bg-white border border-amber-300 rounded-xl text-xs font-bold text-slate-900 focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-black text-amber-950">
                  💯 획득 점수:
                </label>
                <input
                  type="text"
                  value={editingRow.testScore || ''}
                  onChange={(e) =>
                    setEditingRow({ ...editingRow, testScore: e.target.value })
                  }
                  placeholder="예: 95점 / 100점 (없으면 빈칸)"
                  className="w-full p-2 bg-white border border-amber-300 rounded-xl text-xs font-black text-amber-900 focus:outline-none"
                />
              </div>
            </div>

            {/* 교재별 과제 범위 및 상태 수정 */}
            <div className="space-y-3">
              <div className="flex justify-between items-center">
                <label className="text-xs font-black text-slate-700">
                  📚 부여된 교재 및 과제 범위:
                </label>
                <button
                  type="button"
                  onClick={() => setShowAddBookInModal(!showAddBookInModal)}
                  className="text-[11px] font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-lg border border-indigo-200 transition"
                >
                  {showAddBookInModal ? '✕ 닫기' : '+ 새 교재 직접 입력'}
                </button>
              </div>

              {/* 🏷️ 기존 사용 교재 빠른 추가 칩 목록 */}
              {quickSelectBooks.length > 0 && (
                <div className="p-2.5 bg-indigo-50/70 rounded-xl border border-indigo-100 space-y-1.5">
                  <span className="text-[11px] font-extrabold text-indigo-900 flex items-center gap-1">
                    <span>🏷️</span>
                    <span>기존 사용 교재 빠른 추가 (클릭 시 추가):</span>
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {quickSelectBooks.map((name) => {
                      const isAlreadyAdded = editingRow.books.some((b) => b.name === name);
                      return (
                        <button
                          key={name}
                          type="button"
                          onClick={() => handleAddBookFromChipInModal(name)}
                          disabled={isAlreadyAdded}
                          className={`text-xs px-2.5 py-1 rounded-lg font-bold transition flex items-center gap-1 ${
                            isAlreadyAdded
                              ? 'bg-indigo-200/50 text-indigo-400 cursor-not-allowed border border-indigo-200/30'
                              : 'bg-white hover:bg-indigo-600 hover:text-white text-indigo-800 border border-indigo-300 shadow-2xs active:scale-95'
                          }`}
                        >
                          <span>{isAlreadyAdded ? '✓' : '+'}</span>
                          <span>{name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 모달 내 새 교재 추가 인라인 폼 */}
              {showAddBookInModal && (
                <div className="p-2.5 bg-indigo-50 rounded-xl border border-indigo-200 flex gap-1.5 items-center animate-fade-in">
                  <input
                    type="text"
                    value={newBookNameInModal}
                    onChange={(e) => setNewBookNameInModal(e.target.value)}
                    placeholder="새 교재명 직접 입력"
                    className="flex-1 p-1.5 bg-white border border-indigo-300 rounded-lg text-xs font-bold text-slate-900 focus:outline-none"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddBookInModal();
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleAddBookInModal}
                    className="bg-indigo-600 text-white text-xs font-bold px-2.5 py-1.5 rounded-lg shrink-0 shadow-xs"
                  >
                    추가
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddBookInModal(false);
                      setNewBookNameInModal('');
                    }}
                    className="text-slate-400 text-xs px-1.5"
                  >
                    취소
                  </button>
                </div>
              )}

              {/* 교재 리스트 */}
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {editingRow.books.length === 0 ? (
                  <p className="text-xs text-slate-400 italic py-2 text-center">
                    등록된 교재가 없습니다. (+ 교재 추가 버튼을 눌러보세요)
                  </p>
                ) : (
                  editingRow.books.map((b) => (
                    <div
                      key={b.id}
                      className="p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <input
                          type="text"
                          value={b.name}
                          onChange={(e) =>
                            setEditingRow({
                              ...editingRow,
                              books: editingRow.books.map((item) =>
                                item.id === b.id ? { ...item, name: e.target.value } : item
                              ),
                            })
                          }
                          className="text-xs font-black text-slate-900 bg-white border border-slate-200 rounded-lg px-2 py-1 w-32 focus:border-indigo-600 focus:outline-none"
                          placeholder="교재명"
                        />

                        {/* 상태 선택 드롭다운 */}
                        <select
                          value={b.status || '미체크'}
                          onChange={(e) =>
                            setEditingRow({
                              ...editingRow,
                              books: editingRow.books.map((item) =>
                                item.id === b.id ? { ...item, status: e.target.value } : item
                              ),
                            })
                          }
                          className="text-xs font-bold p-1 rounded-lg border border-slate-300 bg-white text-slate-800 focus:outline-none"
                        >
                          {HOMEWORK_STATUS_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() =>
                            setEditingRow({
                              ...editingRow,
                              books: editingRow.books.filter((item) => item.id !== b.id),
                            })
                          }
                          className="text-slate-400 hover:text-rose-500 font-bold text-xs p-1"
                          title="이 교재 삭제"
                        >
                          ✕
                        </button>
                      </div>

                      <input
                        type="text"
                        value={b.range}
                        onChange={(e) =>
                          setEditingRow({
                            ...editingRow,
                            books: editingRow.books.map((item) =>
                              item.id === b.id ? { ...item, range: e.target.value } : item
                            ),
                          })
                        }
                        placeholder="과제 범위 (예: p.10~25)"
                        className="w-full p-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-800 focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* 모달 하단 버튼 */}
            <div className="flex gap-2 justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleSaveModal}
                disabled={savingEdit}
                className="px-5 py-2 text-xs font-black text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-md transition disabled:opacity-50"
              >
                {savingEdit ? '저장 중...' : '💾 수정 완료 및 저장'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
