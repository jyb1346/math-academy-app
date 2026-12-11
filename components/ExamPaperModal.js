'use client';

import { useState, useMemo, useEffect } from 'react';
import {
  INTERNAL_EXAM_PERIODS,
  ALL_MATH_SUBJECTS,
  ALL_GRADE_OPTIONS,
  WEAK_UNIT_TAGS,
  parseGradeCode,
} from '@/lib/scoreUtils';

const DIFFICULTY_OPTIONS = [
  { value: 'LOW', label: '하 (기본)', badge: 'bg-slate-100 text-slate-700' },
  { value: 'MEDIUM', label: '중 (유형)', badge: 'bg-sky-50 text-sky-700' },
  { value: 'HIGH', label: '상 (심화)', badge: 'bg-amber-50 text-amber-800' },
  { value: 'KILLER', label: '최상 (킬러)', badge: 'bg-rose-50 text-rose-700' },
];

export default function ExamPaperModal({
  isOpen,
  onClose,
  initialMeta = {},
  editingPaper = null,
  existingPapers = [],
  onSaved,
}) {
  const [schoolName, setSchoolName] = useState('');
  const [examYear, setExamYear] = useState(new Date().getFullYear());
  const [gradeCode, setGradeCode] = useState('H1');
  const [examPeriod, setExamPeriod] = useState('1_MID');
  const [subject, setSubject] = useState('공통수학1');
  const [questions, setQuestions] = useState([]);

  // AI 분석 상태
  const [aiFiles, setAiFiles] = useState([]);
  const [parsingAi, setParsingAi] = useState(false);
  const [aiElapsedSec, setAiElapsedSec] = useState(0);
  const [aiNotes, setAiNotes] = useState('');

  // 배점 한 줄 빠른 생성 상태
  const [showQuickInput, setShowQuickInput] = useState(false);
  const [quickObjText, setQuickObjText] = useState('');
  const [quickEssayText, setQuickEssayText] = useState('');

  // 번호 구간 일괄 지정 상태
  const [rangeStart, setRangeStart] = useState('1');
  const [rangeEnd, setRangeEnd] = useState('5');
  const [rangeUnit, setRangeUnit] = useState(WEAK_UNIT_TAGS[0]);
  const [rangeDiff, setRangeDiff] = useState('MEDIUM');

  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (editingPaper) {
      setSchoolName(editingPaper.school_name || '');
      setExamYear(editingPaper.exam_year || new Date().getFullYear());
      setGradeCode(editingPaper.grade_code || 'H1');
      setExamPeriod(editingPaper.exam_period || '1_MID');
      setSubject(editingPaper.subject || '공통수학1');
      setQuestions(Array.isArray(editingPaper.questions) ? editingPaper.questions : []);
    } else {
      setSchoolName(initialMeta.school_name || '');
      setExamYear(initialMeta.exam_year || new Date().getFullYear());
      setGradeCode(initialMeta.grade_code || 'H1');
      setExamPeriod(initialMeta.exam_period || '1_MID');
      setSubject(initialMeta.subject || '공통수학1');
      setQuestions([]);
    }
    setAiFiles([]);
    setAiNotes('');
    setShowQuickInput(false);
    setQuickObjText('');
    setQuickEssayText('');
  }, [isOpen, editingPaper, initialMeta]);

  const totals = useMemo(() => {
    let objPts = 0;
    let essayPts = 0;
    let objCount = 0;
    let essayCount = 0;
    questions.forEach((q) => {
      const p = Number(q.points) || 0;
      if (q.q_type === 'ESSAY') {
        essayPts += p;
        essayCount++;
      } else {
        objPts += p;
        objCount++;
      }
    });
    const total = Number((objPts + essayPts).toFixed(2));
    return {
      objPts: Number(objPts.toFixed(2)),
      essayPts: Number(essayPts.toFixed(2)),
      objCount,
      essayCount,
      total,
    };
  }, [questions]);

  if (!isOpen) return null;

  // 이미지 자동 압축 헬퍼 (스마트폰 고화질 사진 -> Vercel 4.5MB 제한 내로 최적화)
  const compressImageFile = (file) =>
    new Promise((resolve) => {
      if (!file || !String(file.type || '').startsWith('image/')) {
        resolve(file);
        return;
      }
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(url);
        const MAX_DIM = 1600;
        let { width, height } = img;
        if (width > MAX_DIM || height > MAX_DIM) {
          if (width >= height) {
            height = Math.round((height * MAX_DIM) / width);
            width = MAX_DIM;
          } else {
            width = Math.round((width * MAX_DIM) / height);
            height = MAX_DIM;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (blob && blob.size < file.size) {
              resolve(new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }));
            } else {
              resolve(file);
            }
          },
          'image/jpeg',
          0.78
        );
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(file);
      };
      img.src = url;
    });

  // ✨ AI 시험지 사진/PDF 자동 분석 (백그라운드 비동기 폴링으로 타임아웃 원천 차단)
  const handleParseWithAI = async () => {
    if (!aiFiles || aiFiles.length === 0) {
      return alert('먼저 시험지 사진(JPG/PNG) 또는 PDF 파일을 선택해 주세요.');
    }
    setParsingAi(true);
    setAiElapsedSec(0);
    setAiNotes('');
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setAiElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);

    try {
      const processedFiles = await Promise.all(aiFiles.map((f) => compressImageFile(f)));
      const totalBytes = processedFiles.reduce((acc, f) => acc + (f?.size || 0), 0);
      if (totalBytes > 4.2 * 1024 * 1024) {
        alert(
          `업로드 파일 총 용량(${(totalBytes / 1024 / 1024).toFixed(1)}MB)이 서버 제한(4.2MB)을 초과합니다.\nPDF 용량이 크다면 시험지 페이지 사진(JPG/PNG)으로 올려주시거나 페이지 수를 줄여서 시도해 주세요.`
        );
        return;
      }

      const fd = new FormData();
      processedFiles.forEach((f) => fd.append('files', f));
      fd.append('school_name', schoolName);
      fd.append('grade_code', gradeCode);
      fd.append('subject', subject);

      const res = await fetch('/api/scores/parse-exam', {
        method: 'POST',
        body: fd,
      });
      const rawText = await res.text();
      let data = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        if (res.status === 413) {
          throw new Error('파일 용량이 너무 큽니다. 사진 장수를 줄이거나 해상도를 낮춰 다시 시도해 주세요.');
        }
        throw new Error(`서버 응답 오류 (HTTP ${res.status})`);
      }
      if (!res.ok) throw new Error(data?.error || 'AI 분석 시작 실패');

      let finalData = data;

      // 백그라운드 실행 중이면 3초마다 상태 폴링 (최대 3분 대기)
      if (data.status !== 'completed' && data.interactionId) {
        for (let attempt = 0; attempt < 60; attempt++) {
          await new Promise((r) => setTimeout(r, 3000));
          const pollRes = await fetch(
            `/api/scores/parse-exam?interactionId=${encodeURIComponent(data.interactionId)}`,
            { cache: 'no-store' }
          );
          const pollText = await pollRes.text();
          let pollData = null;
          try {
            pollData = JSON.parse(pollText);
          } catch {
            continue;
          }
          if (!pollRes.ok || pollData?.status === 'failed') {
            throw new Error(pollData?.error || 'AI 분석 중 오류가 발생했습니다.');
          }
          if (pollData?.status === 'completed') {
            finalData = pollData;
            break;
          }
        }
        if (finalData.status !== 'completed') {
          throw new Error('AI 분석 시간이 3분을 초과했습니다. 잠시 후 다시 시도해 주세요.');
        }
      }

      if (!Array.isArray(finalData.questions) || finalData.questions.length === 0) {
        alert('문항을 찾지 못했습니다. 사진이 선명한지 확인 후 다시 시도해 주세요.');
        return;
      }

      setQuestions(finalData.questions);
      setAiNotes(
        finalData.notes ||
          `총 ${finalData.questions.length}문항 (합계 ${finalData.totalPoints}점)을 자동 추출했습니다. 배점과 단원을 확인 후 저장해 주세요.`
      );
    } catch (err) {
      alert(`AI 시험지 분석 실패: ${err.message}`);
    } finally {
      clearInterval(timer);
      setParsingAi(false);
    }
  };

  // ⚡ 배점 한 줄 입력으로 자동 생성
  const handleQuickGenerate = () => {
    const parseNums = (txt) =>
      String(txt || '')
        .split(/[\s,;/]+/)
        .map((v) => Number(v.trim()))
        .filter((n) => !Number.isNaN(n) && n > 0);

    const objNums = parseNums(quickObjText);
    const essayNums = parseNums(quickEssayText);
    if (objNums.length === 0 && essayNums.length === 0) {
      return alert('객관식 또는 서술형 배점 숫자를 띄어쓰기로 입력해 주세요.');
    }

    const next = [
      ...objNums.map((pts, i) => ({
        q_no: String(i + 1),
        q_type: 'OBJECTIVE',
        points: pts,
        unit_tag: WEAK_UNIT_TAGS[0],
        topic: '',
        difficulty: i < objNums.length * 0.35 ? 'LOW' : i < objNums.length * 0.75 ? 'MEDIUM' : 'HIGH',
      })),
      ...essayNums.map((pts, i) => ({
        q_no: `서${i + 1}`,
        q_type: 'ESSAY',
        points: pts,
        unit_tag: '서술형·증명',
        topic: '',
        difficulty: i === essayNums.length - 1 ? 'KILLER' : 'HIGH',
      })),
    ];
    setQuestions(next);
    setShowQuickInput(false);
  };

  // 🎯 번호 구간 일괄 단원·난이도 적용
  const handleApplyRange = () => {
    const s = parseInt(rangeStart, 10);
    const e = parseInt(rangeEnd, 10);
    if (Number.isNaN(s) || Number.isNaN(e) || s > e) {
      return alert('올바른 문항 번호 구간을 입력해 주세요. (예: 1 ~ 6)');
    }
    setQuestions((prev) =>
      prev.map((q, idx) => {
        const num = parseInt(String(q.q_no).replace(/[^0-9]/g, ''), 10) || idx + 1;
        if (q.q_type === 'OBJECTIVE' && num >= s && num <= e) {
          return { ...q, unit_tag: rangeUnit, difficulty: rangeDiff };
        }
        return q;
      })
    );
  };

  const handleUpdateQuestion = (idx, field, value) => {
    setQuestions((prev) =>
      prev.map((q, i) => (i === idx ? { ...q, [field]: value } : q))
    );
  };

  const handleAddRow = (qType = 'OBJECTIVE') => {
    setQuestions((prev) => {
      const sameTypeCount = prev.filter((q) => q.q_type === qType).length;
      return [
        ...prev,
        {
          q_no: qType === 'ESSAY' ? `서${sameTypeCount + 1}` : String(sameTypeCount + 1),
          q_type: qType,
          points: qType === 'ESSAY' ? 6 : 4,
          unit_tag: qType === 'ESSAY' ? '서술형·증명' : WEAK_UNIT_TAGS[0],
          topic: '',
          difficulty: 'MEDIUM',
        },
      ];
    });
  };

  const handleDeleteRow = (idx) => {
    setQuestions((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!schoolName.trim()) return alert('학교명을 입력해 주세요.');
    if (questions.length === 0) return alert('최소 1개 이상의 문항을 등록해 주세요.');

    setSaving(true);
    try {
      const parsed = parseGradeCode(gradeCode);
      const res = await fetch('/api/scores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SAVE_EXAM_PAPER',
          examPaper: {
            id: editingPaper?.id || null,
            school_name: schoolName.trim(),
            exam_year: Number(examYear) || new Date().getFullYear(),
            grade_code: parsed.grade_code,
            school_level: parsed.school_level,
            school_grade: parsed.school_grade,
            exam_category: 'INTERNAL',
            exam_period: examPeriod,
            subject,
            questions,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '시험지 저장 실패');

      alert(
        `✅ [${schoolName.trim()}] 시험지 문항표 (${data.examPaper.questions.length}문항 · 총 ${data.examPaper.total_points}점)가 저장되었습니다!`
      );
      if (onSaved) onSaved(data.examPaper, data.examPapers || []);
      onClose();
    } catch (err) {
      alert(`시험지 저장 실패: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      onClick={() => !saving && !parsingAi && onClose()}
    >
      <div
        className="bg-white rounded-3xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 헤더 */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/70">
          <div>
            <h3 className="text-base sm:text-lg font-black text-slate-900">
              📝 학교별 시험지(문항표) {editingPaper ? '수정' : '등록'}
            </h3>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              학교 시험지를 한 번만 등록해 두면, 같은 학교 학생들의 틀린 문항만 클릭해 원점수·7대 감점·취약단원이 자동 계산됩니다.
            </p>
          </div>
          <button
            type="button"
            disabled={saving || parsingAi}
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 font-bold text-lg px-2 cursor-pointer"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {/* 1. 시험 메타 정보 */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div>
              <label className="block text-[11px] font-extrabold text-slate-700 mb-1">학교명 *</label>
              <input
                type="text"
                placeholder="예: 미사고"
                value={schoolName}
                onChange={(e) => setSchoolName(e.target.value)}
                className="w-full text-xs bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-900 focus:border-indigo-500 focus:outline-hidden"
              />
            </div>
            <div>
              <label className="block text-[11px] font-extrabold text-slate-700 mb-1">연도</label>
              <input
                type="number"
                value={examYear}
                onChange={(e) => setExamYear(e.target.value)}
                className="w-full text-xs bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-hidden"
              />
            </div>
            <div>
              <label className="block text-[11px] font-extrabold text-slate-700 mb-1">학년</label>
              <select
                value={gradeCode}
                onChange={(e) => setGradeCode(e.target.value)}
                className="w-full text-xs bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-900 focus:border-indigo-500 focus:outline-hidden"
              >
                {ALL_GRADE_OPTIONS.map((g) => (
                  <option key={g.code} value={g.code}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-extrabold text-slate-700 mb-1">시험 시기</label>
              <select
                value={examPeriod}
                onChange={(e) => setExamPeriod(e.target.value)}
                className="w-full text-xs bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-900 focus:border-indigo-500 focus:outline-hidden"
              >
                {INTERNAL_EXAM_PERIODS.filter((p) => !p.id.endsWith('_SEMESTER')).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-extrabold text-slate-700 mb-1">과목</label>
              <select
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full text-xs bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-900 focus:border-indigo-500 focus:outline-hidden"
              >
                {ALL_MATH_SUBJECTS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 2. ✨ AI 시험지 사진/PDF 자동 분석 카드 */}
          <div className="bg-gradient-to-r from-indigo-50 via-violet-50/70 to-sky-50 border border-indigo-200/90 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs sm:text-sm font-black text-indigo-950 flex items-center gap-1.5">
                  <span>✨</span>
                  <span>시험지 사진 / PDF 올리면 AI가 문항·배점·단원·난이도 자동 추출</span>
                </h4>
                <p className="text-[11px] text-indigo-700/90 font-medium mt-0.5">
                  시험지 PDF 1개 또는 앞·뒷면 사진 여러 장(JPG/PNG, 최대 10장)을 선택해 주세요.
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowQuickInput((v) => !v)}
                  className="text-[11px] font-extrabold px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 cursor-pointer whitespace-nowrap"
                >
                  ⚡ 배점 한 줄 직접 입력
                </button>
                {existingPapers.length > 0 && (
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const found = existingPapers.find((p) => p.id === e.target.value);
                      if (found && Array.isArray(found.questions)) {
                        setQuestions(found.questions.map((q) => ({ ...q })));
                      }
                      e.target.value = '';
                    }}
                    className="text-[11px] font-extrabold px-2.5 py-1.5 rounded-xl bg-white text-slate-700 border border-slate-200 focus:outline-hidden"
                  >
                    <option value="">📋 기존 시험지 구조 복사...</option>
                    {existingPapers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.school_name} {p.exam_year} {p.grade_code} {p.subject} ({p.questions?.length || 0}문항)
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                multiple
                onChange={(e) => setAiFiles(Array.from(e.target.files || []))}
                className="flex-1 text-xs bg-white border border-indigo-200 rounded-xl px-3 py-2 font-semibold text-slate-700 file:mr-3 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-extrabold file:bg-indigo-100 file:text-indigo-700 hover:file:bg-indigo-200"
              />
              <button
                type="button"
                disabled={parsingAi || aiFiles.length === 0}
                onClick={handleParseWithAI}
                className="px-4 py-2.5 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white shadow-sm transition cursor-pointer whitespace-nowrap"
              >
                {parsingAi
                  ? `⏳ AI 시험지 분석 중... (${aiElapsedSec}초 경과)`
                  : `✨ AI 자동 추출 (${aiFiles.length}개 파일)`}
              </button>
            </div>

            {aiNotes && (
              <div className="text-[11px] font-bold text-indigo-900 bg-white/90 border border-indigo-200 rounded-xl px-3 py-2">
                💡 {aiNotes}
              </div>
            )}

            {/* 보조: 배점 한 줄 입력 패널 */}
            {showQuickInput && (
              <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                      객관식 배점 (띄어쓰기/쉼표 구분)
                    </label>
                    <input
                      type="text"
                      placeholder="예: 3.8 3.9 4.0 4.1 4.2 4.3 4.5 4.6 4.8 5.0"
                      value={quickObjText}
                      onChange={(e) => setQuickObjText(e.target.value)}
                      className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                      서술형 배점 (띄어쓰기/쉼표 구분)
                    </label>
                    <input
                      type="text"
                      placeholder="예: 6 6 7 8"
                      value={quickEssayText}
                      onChange={(e) => setQuickEssayText(e.target.value)}
                      className="w-full text-xs border border-slate-300 rounded-lg px-2.5 py-1.5 font-semibold"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleQuickGenerate}
                    className="text-xs font-extrabold px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white cursor-pointer"
                  >
                    ⚡ 문항표 자동 생성
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 3. 배점 합계 바 + 구간 일괄 적용 바 */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-2xl px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
              <span
                className={`px-2.5 py-1 rounded-lg border tabular-nums whitespace-nowrap ${
                  Math.abs(totals.total - 100) < 0.01
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                총 {questions.length}문항 · 합계 {totals.total}점{' '}
                {Math.abs(totals.total - 100) < 0.01 ? '✅ (100점 일치)' : '(100점 확인 필요)'}
              </span>
              <span className="text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                객관식 {totals.objCount}문항 ({totals.objPts}점) · 서술형 {totals.essayCount}문항 ({totals.essayPts}점)
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleAddRow('OBJECTIVE')}
                className="text-[11px] font-extrabold px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 cursor-pointer whitespace-nowrap"
              >
                + 객관식 추가
              </button>
              <button
                type="button"
                onClick={() => handleAddRow('ESSAY')}
                className="text-[11px] font-extrabold px-2.5 py-1 rounded-lg bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 cursor-pointer whitespace-nowrap"
              >
                + 서술형 추가
              </button>
            </div>
          </div>

          {/* 번호 구간 일괄 지정 */}
          {questions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] bg-white border border-slate-200 rounded-xl px-3 py-2">
              <span className="font-black text-slate-700 whitespace-nowrap">🎯 객관식 구간 일괄 분류:</span>
              <input
                type="number"
                min="1"
                value={rangeStart}
                onChange={(e) => setRangeStart(e.target.value)}
                className="w-12 text-center border border-slate-300 rounded-md py-1 font-bold"
              />
              <span>~</span>
              <input
                type="number"
                min="1"
                value={rangeEnd}
                onChange={(e) => setRangeEnd(e.target.value)}
                className="w-12 text-center border border-slate-300 rounded-md py-1 font-bold"
              />
              <span>번 →</span>
              <select
                value={rangeUnit}
                onChange={(e) => setRangeUnit(e.target.value)}
                className="border border-slate-300 rounded-md px-2 py-1 font-bold text-slate-700"
              >
                {WEAK_UNIT_TAGS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
              <select
                value={rangeDiff}
                onChange={(e) => setRangeDiff(e.target.value)}
                className="border border-slate-300 rounded-md px-2 py-1 font-bold text-slate-700"
              >
                {DIFFICULTY_OPTIONS.map((d) => (
                  <option key={d.value} value={d.value}>
                    {d.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleApplyRange}
                className="px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold cursor-pointer whitespace-nowrap"
              >
                일괄 적용
              </button>
            </div>
          )}

          {/* 4. 문항표 편집 테이블 */}
          {questions.length === 0 ? (
            <div className="py-10 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-300 text-xs font-bold text-slate-400">
              위에서 시험지 사진/PDF를 올려 ✨ AI 자동 추출을 누르거나, ⚡ 배점 한 줄 입력으로 문항표를 만들어 주세요.
            </div>
          ) : (
            <div className="border border-slate-200 rounded-2xl overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100/80 text-slate-600 font-extrabold border-b border-slate-200">
                    <th className="py-2 px-2.5 text-left whitespace-nowrap">번호</th>
                    <th className="py-2 px-2 text-left whitespace-nowrap">구분</th>
                    <th className="py-2 px-2 text-right whitespace-nowrap">배점</th>
                    <th className="py-2 px-2 text-left whitespace-nowrap">단원 태그</th>
                    <th className="py-2 px-2 text-left whitespace-nowrap">세부 유형 (선택)</th>
                    <th className="py-2 px-2 text-left whitespace-nowrap">난이도</th>
                    <th className="py-2 px-2 text-center whitespace-nowrap">삭제</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {questions.map((q, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/70">
                      <td className="py-1.5 px-2">
                        <input
                          type="text"
                          value={q.q_no}
                          onChange={(e) => handleUpdateQuestion(idx, 'q_no', e.target.value)}
                          className="w-14 bg-white border border-slate-200 rounded-lg px-2 py-1 font-black text-slate-800"
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <select
                          value={q.q_type}
                          onChange={(e) => handleUpdateQuestion(idx, 'q_type', e.target.value)}
                          className="bg-white border border-slate-200 rounded-lg px-2 py-1 font-bold text-slate-700"
                        >
                          <option value="OBJECTIVE">객관식</option>
                          <option value="ESSAY">서술형</option>
                        </select>
                      </td>
                      <td className="py-1.5 px-2 text-right">
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={q.points}
                          onChange={(e) =>
                            handleUpdateQuestion(idx, 'points', e.target.value === '' ? '' : Number(e.target.value))
                          }
                          className="w-16 text-right bg-white border border-slate-200 rounded-lg px-2 py-1 font-black text-indigo-700 tabular-nums"
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <select
                          value={q.unit_tag || WEAK_UNIT_TAGS[0]}
                          onChange={(e) => handleUpdateQuestion(idx, 'unit_tag', e.target.value)}
                          className="bg-white border border-slate-200 rounded-lg px-2 py-1 font-bold text-slate-700"
                        >
                          {WEAK_UNIT_TAGS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-1.5 px-2">
                        <input
                          type="text"
                          placeholder="예: 합성함수 그래프"
                          value={q.topic || ''}
                          onChange={(e) => handleUpdateQuestion(idx, 'topic', e.target.value)}
                          className="w-36 sm:w-44 bg-white border border-slate-200 rounded-lg px-2 py-1 font-semibold text-slate-700"
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <select
                          value={q.difficulty || 'MEDIUM'}
                          onChange={(e) => handleUpdateQuestion(idx, 'difficulty', e.target.value)}
                          className="bg-white border border-slate-200 rounded-lg px-2 py-1 font-bold text-slate-700"
                        >
                          {DIFFICULTY_OPTIONS.map((d) => (
                            <option key={d.value} value={d.value}>
                              {d.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-1.5 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => handleDeleteRow(idx)}
                          className="text-rose-500 hover:text-rose-700 font-bold px-1.5 py-0.5 cursor-pointer"
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* 하단 버튼 */}
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              disabled={saving || parsingAi}
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={saving || parsingAi || questions.length === 0}
              className="px-5 py-2.5 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white shadow-sm cursor-pointer"
            >
              {saving ? '저장 중...' : '시험지 문항표 저장'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
