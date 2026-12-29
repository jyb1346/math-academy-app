'use client';
import { compressImage } from '@/lib/imageCompressor';

import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import CategoryTabs from './components/CategoryTabs';
import PostCreateForm from './components/PostCreateForm';
import PostEditModal from './components/PostEditModal';
import { getClientCache, setClientCache, invalidateClientCache } from '@/lib/clientCache';

function getYouTubeId(url) {
  if (!url) return null;
  const match = url.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=))([\w-]{11})/);
  return match ? match[1] : null;
}

// 🔍 첨부파일(URL 및 원본 파일명) 추출 헬퍼
function extractAttachment(text) {
  if (!text) return null;
  const match = text.match(/📎 첨부파일(?: 링크)?:\s*(\S+)(?:\s*\|\s*([^\n]+))?/);
  if (match) {
    const url = match[1];
    let name = match[2]?.trim();
    if (!name || name.startsWith('.') || name === '첨부파일') {
      const rawName = decodeURIComponent(url.split('/').pop() || '');
      const ext = rawName.split('.').pop() || 'pdf';
      const stripped = rawName.replace(/^\d+_[a-z0-9]+_/, '').replace(/^\d+_/, '').replace(/\.[^/.]+$/, '');
      if (stripped && !/^[a-z0-9]{8,15}$/i.test(stripped)) {
        name = `${stripped}.${ext}`;
      } else {
        name = `첨부파일.${ext}`;
      }
    }
    return { url, name };
  }
  const driveMatch = text.match(/(https?:\/\/drive\.google\.com\/\S+)/);
  if (driveMatch) return { url: driveMatch[1], name: '구글 드라이브 수업자료' };
  return null;
}

function extractFileUrl(text) {
  const att = extractAttachment(text);
  return att ? att.url : null;
}

// 🔍 구글 폼 URL 추출 헬퍼
function extractGoogleFormUrl(text) {
  if (!text) return null;
  const match = text.match(/📋 구글 폼 링크:\s*(\S+)/);
  if (match) return match[1];
  const formsMatch = text.match(/(https?:\/\/(?:docs\.google\.com\/forms|forms\.gle)\S*)/);
  if (formsMatch) return formsMatch[1];
  return null;
}

// 🔍 첨부파일 및 구글폼 링크, 빈 메모를 제거한 깔끔한 본문 렌더링 헬퍼
function cleanContentForDisplay(text) {
  if (!text) return '';
  let cleaned = text
    .replace(/📎 첨부파일(?: 링크)?:\s*\S+(?:\s*\|\s*[^\n]+)?/g, '')
    .replace(/📋 구글 폼 링크:\s*\S+/g, '')
    .replace(/📝 메모:\s*$/g, '')
    .replace(/📝 메모:\s*\n\s*$/g, '')
    .trim();

  if (cleaned.endsWith('📝 메모:')) {
    cleaned = cleaned.replace(/\n*📝 메모:$/, '').trim();
  }
  return cleaned;
}

// 🔍 숙제 게시글 내용 파싱 헬퍼 (교재별 목록, 대상 학생, 메모 분리)
function parseHomeworkPostContent(rawContent) {
  if (!rawContent) return { books: [], memo: '', hasBooks: false };

  const lines = rawContent.split('\n');
  const books = [];
  const otherLines = [];
  let isParsingMemo = false;
  const memoLines = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 첨부파일 및 구글 폼 링크 라인은 건너뜀
    if (line.match(/^📎 첨부파일/)) continue;
    if (line.match(/^📋 구글 폼 링크:/)) continue;

    if (line.startsWith('📝 메모:')) {
      isParsingMemo = true;
      continue;
    }

    if (isParsingMemo) {
      memoLines.push(line);
      continue;
    }

    if (line.startsWith('📘 [')) {
      const match = line.match(/^📘 \[(.*?)\] (.*?)(?: \(대상: (.*?)\))?$/);
      if (match) {
        const bookTitle = match[1]?.trim() || '';
        const range = match[2]?.trim() || '';
        const targetStr = match[3]?.trim() || '';
        const targetStudentNames = targetStr ? targetStr.split(',').map((s) => s.trim()).filter(Boolean) : [];
        books.push({
          bookTitle,
          range,
          targetType: targetStudentNames.length > 0 ? 'SELECTED' : 'ALL',
          targetStudentNames,
        });
        continue;
      }
    }

    if (line.trim()) {
      otherLines.push(line);
    }
  }

  const memo = [...otherLines, ...memoLines].join('\n').trim();
  return {
    books,
    memo,
    hasBooks: books.length > 0,
  };
}

// 🎨 스마트 숙제 본문 렌더러 컴포넌트
function HomeworkContentRenderer({ post, user, isExpanded, onToggleExpand }) {
  const rawContent = post.content || '';
  const parsed = parseHomeworkPostContent(rawContent);

  // 교재 목록 파싱이 안 된 일반 텍스트인 경우
  if (!parsed.hasBooks) {
    const displayContent = cleanContentForDisplay(rawContent);
    if (!displayContent) return null;
    return (
      <div className="text-base sm:text-lg text-slate-800 leading-relaxed sm:leading-loose whitespace-pre-wrap bg-slate-50/90 p-5 sm:p-6 rounded-2xl border border-slate-200 font-semibold">
        {displayContent}
      </div>
    );
  }

  const isStudent = user?.role === 'STUDENT';
  const studentName = user?.name || '';

  // 1️⃣ 학생 시점: [내 숙제 맞춤 섹션] + [다른 친구들 숙제 접기/펼치기]
  if (isStudent) {
    const myBooks = parsed.books.filter(
      (b) => b.targetType === 'ALL' || b.targetStudentNames.includes(studentName)
    );
    const otherBooks = parsed.books.filter(
      (b) => b.targetType === 'SELECTED' && !b.targetStudentNames.includes(studentName)
    );

    return (
      <div className="space-y-3.5">
        {/* ⭐ 내 숙제 섹션 */}
        <div className="bg-gradient-to-br from-indigo-50/90 via-indigo-50/50 to-purple-50/40 p-4 sm:p-5 rounded-2xl border border-indigo-200/90 shadow-2xs space-y-3">
          <div className="flex items-center justify-between border-b border-indigo-200/80 pb-2.5">
            <div className="flex items-center gap-2">
              <span className="text-lg">⭐</span>
              <span className="text-sm sm:text-base font-black text-indigo-950">
                [{studentName}] 학생의 과제 목록
              </span>
              <span className="bg-indigo-600 text-white text-[11px] font-extrabold px-2.5 py-0.5 rounded-full shadow-2xs">
                {myBooks.length}개
              </span>
            </div>
            <span className="text-[11px] font-extrabold text-indigo-700 bg-white px-2.5 py-1 rounded-xl border border-indigo-200 shadow-2xs">
              내 맞춤 숙제
            </span>
          </div>

          {myBooks.length === 0 ? (
            <div className="p-4 text-center text-xs text-indigo-900/80 font-bold bg-white/90 rounded-xl border border-indigo-100">
              🎉 이번 과제에는 [{studentName}] 학생에게 배정된 별도 개별 과제가 없습니다.
            </div>
          ) : (
            <div className="space-y-2.5">
              {myBooks.map((b, idx) => (
                <div
                  key={idx}
                  className="bg-white p-4 rounded-xl border border-indigo-200/90 shadow-xs space-y-2 hover:border-indigo-400 transition"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs sm:text-sm font-black text-indigo-950 bg-indigo-100/80 border border-indigo-300 px-3 py-1 rounded-lg">
                      📘 {b.bookTitle}
                    </span>
                    <span
                      className={`text-[10.5px] sm:text-xs font-black px-2.5 py-0.5 rounded-md ${
                        b.targetType === 'ALL'
                          ? 'bg-slate-100 text-slate-700 border border-slate-200'
                          : 'bg-amber-100 text-amber-950 border border-amber-300'
                      }`}
                    >
                      {b.targetType === 'ALL' ? '👥 반 전체 공통' : '⭐ 내 맞춤 과제'}
                    </span>
                  </div>
                  <p className="text-base sm:text-lg font-black text-slate-900 leading-snug pl-1">
                    {b.range}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 📂 다른 친구들 과제 (기본 접힘) */}
        {otherBooks.length > 0 && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={onToggleExpand}
              className="w-full text-xs font-bold bg-slate-100/90 hover:bg-slate-200/80 text-slate-700 px-4 py-2.5 rounded-xl border border-slate-200 transition flex items-center justify-between shadow-2xs"
            >
              <span className="flex items-center gap-1.5">
                <span>📂</span>
                <span>다른 친구들 과제 ({otherBooks.length}개)</span>
              </span>
              <span className="text-[11px] font-black text-indigo-600 bg-white px-2 py-0.5 rounded-md border border-slate-200">
                {isExpanded ? '▲ 접기' : '▼ 펼쳐서 확인'}
              </span>
            </button>

            {isExpanded && (
              <div className="p-3.5 bg-slate-100/70 rounded-2xl border border-slate-200 space-y-2 animate-in fade-in">
                {otherBooks.map((b, idx) => (
                  <div key={idx} className="bg-white p-3 rounded-xl border border-slate-200 space-y-1.5 text-xs shadow-2xs">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-extrabold text-slate-800 bg-slate-100 px-2.5 py-0.5 rounded-lg border border-slate-200">
                        📘 {b.bookTitle}
                      </span>
                      <span className="text-[10.5px] font-bold text-slate-500 bg-slate-50 px-2 py-0.5 rounded border border-slate-200">
                        대상: {b.targetStudentNames.join(', ')}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm font-semibold text-slate-700 pl-1 leading-relaxed">
                      {b.range}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 📝 선생님 메모 */}
        {parsed.memo && (
          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-1.5">
            <span className="text-xs font-black text-slate-700 flex items-center gap-1">
              <span>📝</span>
              <span>선생님 전달 메모</span>
            </span>
            <p className="text-sm sm:text-base text-slate-800 whitespace-pre-wrap font-semibold leading-relaxed pl-1">
              {parsed.memo}
            </p>
          </div>
        )}
      </div>
    );
  }

  // 2️⃣ 선생님 / 원장님 시점: 교재/학교별 정돈된 카드 및 학생 칩 UI
  return (
    <div className="space-y-3.5">
      <div className="bg-slate-50/90 p-4 sm:p-5 rounded-2xl border border-slate-200 space-y-3">
        <div className="flex items-center justify-between border-b border-slate-200/80 pb-2">
          <span className="text-xs sm:text-sm font-black text-slate-900 flex items-center gap-1.5">
            <span>📚</span>
            <span>교재 및 학교별 숙제 목록</span>
            <span className="text-xs bg-indigo-100 text-indigo-800 font-bold px-2 py-0.5 rounded-full">
              총 {parsed.books.length}건
            </span>
          </span>
        </div>

        <div className="space-y-2.5">
          {parsed.books.map((b, idx) => (
            <div
              key={idx}
              className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs space-y-2 hover:border-indigo-300 transition"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs sm:text-sm font-black text-indigo-950 bg-indigo-50 border border-indigo-200 px-2.5 py-1 rounded-lg">
                  📘 {b.bookTitle}
                </span>
                <span
                  className={`text-[10.5px] font-extrabold px-2.5 py-0.5 rounded-md ${
                    b.targetType === 'ALL'
                      ? 'bg-blue-50 text-blue-800 border border-blue-200'
                      : 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                  }`}
                >
                  {b.targetType === 'ALL' ? '👥 반 전체 대상' : `👤 특정 대상 (${b.targetStudentNames.length}명)`}
                </span>
              </div>

              <p className="text-sm sm:text-base font-black text-slate-900 pl-1 leading-snug">
                {b.range}
              </p>

              {b.targetStudentNames && b.targetStudentNames.length > 0 && (
                <div className="pt-2 border-t border-slate-100 flex items-center gap-1.5 flex-wrap text-xs">
                  <span className="text-[11px] font-bold text-slate-500 shrink-0">대상 학생:</span>
                  <div className="flex items-center gap-1 flex-wrap">
                    {b.targetStudentNames.map((name) => (
                      <span
                        key={name}
                        className="text-[11px] font-black bg-indigo-100/80 text-indigo-900 px-2 py-0.5 rounded-md border border-indigo-200"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 📝 선생님 메모 */}
      {parsed.memo && (
        <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-1.5">
          <span className="text-xs font-black text-slate-700 flex items-center gap-1">
            <span>📝</span>
            <span>메모</span>
          </span>
          <p className="text-sm sm:text-base text-slate-800 whitespace-pre-wrap font-semibold leading-relaxed pl-1">
            {parsed.memo}
          </p>
        </div>
      )}
    </div>
  );
}

// ⚡ 초고속 렌더링을 위한 전역 캐시 (0초 즉시 화면 표시용)
function getCachedBoardData() {
  return getClientCache('board_data');
}

function setCachedBoardData(data) {
  setClientCache('board_data', data);
}

// 🎨 깜빡임 없는 스켈레톤(뼈대) 로딩 컴포넌트
function BoardSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      {[1, 2, 3].map((i) => (
        <div key={i} className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-xs space-y-4">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-2">
              <div className="w-28 h-6 bg-slate-200 rounded-full" />
              <div className="w-20 h-6 bg-slate-100 rounded-full" />
            </div>
            <div className="w-20 h-4 bg-slate-100 rounded" />
          </div>
          <div className="w-3/5 h-6 bg-slate-200 rounded-lg" />
          <div className="space-y-2 pt-1">
            <div className="w-full h-4 bg-slate-100 rounded" />
            <div className="w-4/5 h-4 bg-slate-100 rounded" />
          </div>
          <div className="pt-3 border-t border-slate-100 flex justify-between items-center">
            <div className="w-20 h-7 bg-slate-100 rounded-xl" />
            <div className="w-28 h-7 bg-slate-100 rounded-xl" />
          </div>
        </div>
      ))}
    </div>
  );
}

function BoardMain() {
  const [classes, setClasses] = useState([]);
  const [myClasses, setMyClasses] = useState([]);
  const [myClassIds, setMyClassIds] = useState([]);
  const [allStudents, setAllStudents] = useState([]);
  const [classStudents, setClassStudents] = useState([]);
  
  const [targetClassId, setTargetClassId] = useState('');
  const [selectedClassId, setSelectedClassId] = useState('ALL');
  const [category, setCategory] = useState('ALL');
  const [newCategory, setNewCategory] = useState('HOMEWORK');
  const [dueDate, setDueDate] = useState('');
  const [postDate, setPostDate] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [posts, setPosts] = useState([]);
  const [googleFormUrl, setGoogleFormUrl] = useState('');
  const [homeworkList, setHomeworkList] = useState([{ bookTitle: '', range: '' }]);
  const [attachedFile, setAttachedFile] = useState(null);
  const [uploading, setUploading] = useState(false);

  // 🎯 읽음 확인 (post_confirmations) 상태
  const [confirmations, setConfirmations] = useState({}); // post_id -> Set of student_id
  const [confirmationDates, setConfirmationDates] = useState({}); // post_id -> { student_id: created_at }
  const [activeConfirmModalPost, setActiveConfirmModalPost] = useState(null); // 모달로 열린 게시글
  const [expandedOtherHomeworkPosts, setExpandedOtherHomeworkPosts] = useState({}); // post_id -> boolean (다른 친구들 숙제 펼침 여부)

  // 수정 모달 상태
  const [editingPost, setEditingPost] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editCategory, setEditCategory] = useState('HOMEWORK');
  const [editTargetClassId, setEditTargetClassId] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editPostDate, setEditPostDate] = useState('');
  const [editGoogleFormUrl, setEditGoogleFormUrl] = useState('');
  const [editYoutubeUrl, setEditYoutubeUrl] = useState('');
  const [editHomeworkList, setEditHomeworkList] = useState([]);
  const [editExistingAttachment, setEditExistingAttachment] = useState(null);
  const [editNewFile, setEditNewFile] = useState(null);
  const [editUploading, setEditUploading] = useState(false);

  const [user, setUser] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        const u = localStorage.getItem('user');
        return u ? JSON.parse(u) : null;
      } catch (e) {}
    }
    return null;
  });
  const [loading, setLoading] = useState(true);

  const router = useRouter();

  const searchParams = useSearchParams();

  useEffect(() => {
    const catParam = searchParams.get('category');
    if (catParam === 'HOMEWORK' || catParam === 'NOTICE_HOMEWORK') {
      setCategory('HOMEWORK');
    } else if (catParam === 'NOTICE') {
      setCategory('NOTICE');
    } else if (catParam === 'VIDEO') {
      setCategory('VIDEO');
    } else if (catParam === 'ALL') {
      setCategory('ALL');
    }
  }, [searchParams]);

  const applyBoardData = (data, currentUser) => {
    setClasses(data.classes || []);
    setClassStudents(data.classStudents || []);
    setAllStudents(data.allStudents || []);

    const myC = data.myClasses || [];
    setMyClasses(myC);

    if (currentUser.role !== 'STUDENT') {
      if (myC.length > 0) {
        setSelectedClassId((prev) => (prev && prev !== 'PUBLIC' && prev !== 'ALL' ? prev : String(myC[0].id)));
        setTargetClassId((prev) => (prev && prev !== 'ALL_STUDENTS' ? prev : String(myC[0].id)));
      } else {
        setSelectedClassId('PUBLIC');
        setTargetClassId('ALL_STUDENTS');
      }
    } else {
      setMyClassIds(data.myClassIds || []);
      // 학생의 경우 기본값을 'ALL'(전체 글 보기)로 설정하여 본인 소속 반 공지와 전체 공지를 모두 바로 볼 수 있도록 함
      setSelectedClassId((prev) => (prev ? prev : 'ALL'));
    }

    const filtered = (data.posts || []).filter((p) => {
      try {
        const m = JSON.parse(p.content || '{}');
        return !m.isLuckyEvent;
      } catch {
        return true;
      }
    });
    setPosts(filtered);

    const confirmMap = {};
    const dateMap = {};
    (data.confirmations || []).forEach((item) => {
      if (!confirmMap[item.post_id]) {
        confirmMap[item.post_id] = new Set();
        dateMap[item.post_id] = {};
      }
      confirmMap[item.post_id].add(item.student_id);
      dateMap[item.post_id][item.student_id] = item.created_at;
    });
    setConfirmations(confirmMap);
    setConfirmationDates(dateMap);
  };

  const loadBoardData = async (currentUser, showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const res = await fetch('/api/board');
      if (res.status === 401) {
        // 세션 만료 시 무작정 빈 화면으로 방치하지 않고 캐시 정리 후 재로그인 유도
        invalidateClientCache();
        localStorage.removeItem('user');
        alert('로그인 세션이 만료되었습니다. 다시 로그인해 주세요.');
        router.push('/login');
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '조회 실패');

      setCachedBoardData(data);
      applyBoardData(data, currentUser);
    } catch (err) {
      console.error('loadBoardData error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const todayKst = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().split('T')[0];
    setDueDate(todayKst);
    setPostDate(todayKst);

    const userData = localStorage.getItem('user');
    if (!userData) {
      router.push('/login');
      return;
    }

    try {
      const parsedUser = JSON.parse(userData);
      setUser(parsedUser);

      // ⚡ 1. 캐시가 있다면 화면을 0초 만에 즉시 표시 (인스타/카톡 스타일)
      const cached = getCachedBoardData();
      if (cached) {
        applyBoardData(cached, parsedUser);
        setLoading(false);
        // 백그라운드에서 최신 변경 사항 조용히 갱신
        loadBoardData(parsedUser, false);
      } else {
        // 캐시가 없는 첫 진입 시 스켈레톤 UI를 띄우며 로드
        loadBoardData(parsedUser, true);
      }
    } catch (e) {
      console.error(e);
      router.push('/login');
    }
  }, []);

  // 🎯 학생: 게시글 [확인했습니다] 토글
  const handleToggleConfirm = async (postId) => {
    if (!user || user.role !== 'STUDENT') return;

    try {
      const res = await fetch(`/api/board/${postId}/confirm`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '요청 실패');

      if (data.confirmed) {
        setConfirmations((prev) => {
          const next = { ...prev };
          const s = new Set(next[postId] || []);
          s.add(user.id);
          next[postId] = s;
          return next;
        });
        setConfirmationDates((prev) => ({
          ...prev,
          [postId]: { ...(prev[postId] || {}), [user.id]: data.createdAt || new Date().toISOString() },
        }));
      } else {
        setConfirmations((prev) => {
          const next = { ...prev };
          if (next[postId]) {
            next[postId] = new Set(next[postId]);
            next[postId].delete(user.id);
          }
          return next;
        });
      }
    } catch (err) {
      alert('확인 상태 변경에 실패했습니다: ' + err.message);
    }
  };

  const handleAddBook = () => setHomeworkList([...homeworkList, { bookTitle: '', range: '', targetType: 'ALL', targetStudentNames: [] }]);
  const handleRemoveBook = (index) => setHomeworkList(homeworkList.filter((_, i) => i !== index));
  const handleBookChange = (index, field, value) => {
    const updated = [...homeworkList];
    updated[index][field] = value;
    setHomeworkList(updated);
  };
  const handleToggleStudent = (index, studentName) => {
    const updated = [...homeworkList];
    const current = updated[index].targetStudentNames || [];
    if (current.includes(studentName)) {
      updated[index].targetStudentNames = current.filter((n) => n !== studentName);
    } else {
      updated[index].targetStudentNames = [...current, studentName];
    }
    setHomeworkList(updated);
  };

  const handleEditAddBook = () => setEditHomeworkList([...editHomeworkList, { bookTitle: '', range: '', targetType: 'ALL', targetStudentNames: [] }]);
  const handleEditRemoveBook = (index) => setEditHomeworkList(editHomeworkList.filter((_, i) => i !== index));
  const handleEditBookChange = (index, field, value) => {
    const updated = [...editHomeworkList];
    updated[index][field] = value;
    setEditHomeworkList(updated);
  };
  const handleEditToggleStudent = (index, studentName) => {
    const updated = [...editHomeworkList];
    const current = updated[index].targetStudentNames || [];
    if (current.includes(studentName)) {
      updated[index].targetStudentNames = current.filter((n) => n !== studentName);
    } else {
      updated[index].targetStudentNames = [...current, studentName];
    }
    setEditHomeworkList(updated);
  };

  const getAvailableStudents = (clsId) => {
    if (!clsId || clsId === 'ALL_STUDENTS') {
      const myClassIds = (myClasses || []).map((c) => String(c.id));
      const myStudentIds = (classStudents || [])
        .filter((cs) => myClassIds.includes(String(cs.class_id)))
        .map((cs) => String(cs.student_id));
      const filtered = (allStudents || []).filter((st) => myStudentIds.includes(String(st.id)));
      return filtered.length > 0 ? filtered : (allStudents || []);
    }
    const enrolledStudentIds = (classStudents || [])
      .filter((cs) => String(cs.class_id) === String(clsId))
      .map((cs) => String(cs.student_id));
    return (allStudents || []).filter((st) => enrolledStudentIds.includes(String(st.id)));
  };

  // ⏰ 숙제 마감 임박 알림 수동 발송 (선생님 전용)
  const handleSendManualReminder = async (post) => {
    if (!confirm(`[${post.title}] 숙제 마감 알림을 해당 반 학생들에게 지금 즉시 발송하시겠습니까?`)) return;

    try {
      let targetUserIds = [];
      if (post.class_id) {
        targetUserIds = classStudents
          .filter((cs) => String(cs.class_id) === String(post.class_id))
          .map((cs) => cs.student_id);
      } else {
        const myClassIds = (myClasses || []).map((c) => String(c.id));
        targetUserIds = (classStudents || [])
          .filter((cs) => myClassIds.includes(String(cs.class_id)))
          .map((cs) => cs.student_id);
        targetUserIds = Array.from(new Set(targetUserIds));
        if (targetUserIds.length === 0 && (!myClasses || myClasses.length === 0)) {
          targetUserIds = allStudents.map((s) => s.id);
        }
      }

      if (targetUserIds.length === 0) {
        return alert('발송 대상 학생이 없습니다.');
      }

      const res = await fetch('/api/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userIds: targetUserIds,
          title: `🚨 [숙제 마감 알림] ${post.title}`,
          message: `제출 마감일: ${post.due_date || '기한 미지정'}. 잊지 말고 숙제를 확인해 주세요!`,
          url: '/board?category=HOMEWORK',
        }),
      });

      const data = await res.json();
      alert(`📲 해당 반 학생들에게 마감 리마인드 알림이 발송되었습니다! (수신 기기: ${data.count || 0}대)`);
    } catch (err) {
      alert('알림 발송 실패: ' + err.message);
    }
  };

  const handleCreatePost = async (e) => {
    e.preventDefault();
    if (!title.trim()) return alert('제목을 입력해 주세요.');

    try {
      setUploading(true);
      let filePublicUrl = null;

      if (attachedFile) {
        try {
          const fileToUpload = await compressImage(attachedFile);
          const uploadForm = new FormData();
          uploadForm.append('file', fileToUpload, attachedFile.name);
          const uploadRes = await fetch('/api/board/upload', { method: 'POST', body: uploadForm });
          const uploadData = await uploadRes.json();
          if (uploadRes.ok) {
            filePublicUrl = uploadData.url;
          } else {
            console.warn('Upload failed:', uploadData.error);
          }
        } catch (storageErr) {
          console.warn('Storage upload warning:', storageErr);
        }
      }

      let finalContent = content;
      if (newCategory === 'HOMEWORK') {
        const bookDetails = homeworkList
          .filter((item) => item.bookTitle.trim() !== '')
          .map((item) => {
            const studentTag = item.targetType === 'SELECTED' && item.targetStudentNames?.length > 0
              ? ` (대상: ${item.targetStudentNames.join(', ')})`
              : '';
            return `📘 [${item.bookTitle}] ${item.range}${studentTag}`;
          })
          .join('\n');

        const formLinkText = googleFormUrl.trim() ? `\n\n📋 구글 폼 링크: ${googleFormUrl.trim()}` : '';
        const memoText = content.trim() ? `\n\n📝 메모:\n${content.trim()}` : '';
        finalContent = `${bookDetails}${formLinkText}${memoText}`.trim();
      }

      if (filePublicUrl) {
        finalContent += `\n\n📎 첨부파일: ${filePublicUrl} | ${attachedFile.name}`;
      }

      // 💡 UUID 안전 매핑: classes에 존재하는 ID만 전달
      const matchedClass = myClasses.find((c) => String(c.id) === String(targetClassId)) ||
                           classes.find((c) => String(c.id) === String(targetClassId));
      const validClassId = (targetClassId === 'ALL_STUDENTS' || !matchedClass) ? null : matchedClass.id;

      let targetUserIds = [];
      if (validClassId) {
        targetUserIds = (classStudents || [])
          .filter((cs) => String(cs.class_id) === String(validClassId))
          .map((cs) => cs.student_id);
      } else {
        const myClassIds = (myClasses || []).map((c) => String(c.id));
        targetUserIds = (classStudents || [])
          .filter((cs) => myClassIds.includes(String(cs.class_id)))
          .map((cs) => cs.student_id);
        targetUserIds = Array.from(new Set(targetUserIds));
        if (targetUserIds.length === 0 && (!myClasses || myClasses.length === 0)) {
          targetUserIds = (allStudents || []).map((st) => st.id);
        }
      }

      const createRes = await fetch('/api/board', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          content: finalContent,
          category: newCategory,
          classId: validClassId,
          dueDate,
          postDate,
          pushTargetUserIds: targetUserIds,
          pushTitle: `[품수학 ${matchedClass ? matchedClass.name : '내 담당반 공지'}] ${title.trim()}`,
          pushMessage: newCategory === 'HOMEWORK' ? '새로운 숙제가 등록되었습니다. 기한을 확인하세요.' : '새로운 공지사항이 등록되었습니다.',
        }),
      });
      const createData = await createRes.json();
      if (!createRes.ok) throw new Error(createData.error || '등록 실패');

      setTitle('');
      setContent('');
      setGoogleFormUrl('');
      setAttachedFile(null);
      setHomeworkList([{ bookTitle: '', range: '', targetType: 'ALL', targetStudentNames: [] }]);
      loadBoardData(user);
      alert(`${matchedClass ? `[${matchedClass.name}] 반` : '내 담당반 전체'} 게시글이 성공적으로 등록되었습니다!`);
    } catch (err) {
      console.error(err);
      alert('등록 실패: ' + err.message);
    } finally {
      setUploading(false);
    }
  };

  const handleOpenEdit = (post) => {
    setEditingPost(post);
    setEditTitle(post.title || '');
    setEditCategory(post.category || 'HOMEWORK');
    setEditTargetClassId(post.class_id ? String(post.class_id) : 'ALL_STUDENTS');
    setEditDueDate(post.due_date || new Date().toISOString().split('T')[0]);
    const postCreatedKst = post.created_at
      ? new Date(new Date(post.created_at).getTime() + 9 * 60 * 60 * 1000).toISOString().split('T')[0]
      : new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().split('T')[0];
    setEditPostDate(postCreatedKst);

    const postContent = post.content || '';

    // 1. 구글 폼 링크 추출
    const formMatch = postContent.match(/📋 구글 폼 링크:\s*(\S+)/);
    setEditGoogleFormUrl(formMatch ? formMatch[1] : '');

    // 2. 유튜브 영상 링크 추출
    const ytMatch = postContent.match(/(https?:\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?v=|embed\/|v\/)|youtu\.be\/)[\w-]{11}[^\s]*)/);
    setEditYoutubeUrl(ytMatch ? ytMatch[1] : '');

    // 3. 첨부파일 추출
    const att = extractAttachment(postContent);
    setEditExistingAttachment(att);
    setEditNewFile(null);

    // 4. 숙제 교재 목록 파싱
    const lines = postContent.split('\n');
    const parsedBooks = [];
    lines.forEach((line) => {
      if (line.startsWith('📘 [')) {
        const match = line.match(/📘 \[(.*?)\] (.*?)(?: \(대상: (.*?)\))?$/);
        if (match) {
          const bookTitle = match[1];
          const range = match[2];
          const targetStr = match[3];
          const targetStudentNames = targetStr ? targetStr.split(',').map((s) => s.trim()).filter(Boolean) : [];
          parsedBooks.push({
            bookTitle,
            range,
            targetType: targetStudentNames.length > 0 ? 'SELECTED' : 'ALL',
            targetStudentNames,
          });
        }
      }
    });

    setEditHomeworkList(parsedBooks.length > 0 ? parsedBooks : [{ bookTitle: '', range: '', targetType: 'ALL', targetStudentNames: [] }]);

    // 5. 순수 본문 내용/메모 추출
    let pureContent = cleanContentForDisplay(postContent);
    
    // 유튜브 URL 제거
    if (ytMatch) {
      pureContent = pureContent.replace(ytMatch[1], '').trim();
    }

    const memoIndex = pureContent.indexOf('📝 메모:\n');
    if (memoIndex !== -1) {
      setEditContent(pureContent.substring(memoIndex + 7));
    } else if (parsedBooks.length > 0) {
      setEditContent('');
    } else {
      setEditContent(pureContent);
    }
  };

  const handleUpdatePost = async (e) => {
    e.preventDefault();
    if (!editTitle.trim()) return alert('제목을 입력해 주세요.');

    try {
      setEditUploading(true);

      // 1. 새 첨부파일이 선택된 경우 업로드 진행
      let filePublicUrl = null;
      let originalFileName = '';

      if (editNewFile) {
        const fileToUpload = await compressImage(editNewFile);
        const uploadForm = new FormData();
        uploadForm.append('file', fileToUpload, editNewFile.name);
        const uploadRes = await fetch('/api/board/upload', { method: 'POST', body: uploadForm });
        const uploadData = await uploadRes.json();
        if (!uploadRes.ok) {
          throw new Error('첨부파일 업로드 실패: ' + uploadData.error);
        }
        filePublicUrl = uploadData.url;
        originalFileName = editNewFile.name;
      } else if (editExistingAttachment) {
        filePublicUrl = editExistingAttachment.url;
        originalFileName = editExistingAttachment.name;
      }

      let finalContent = editContent;
      if (editCategory === 'HOMEWORK') {
        const bookDetails = editHomeworkList
          .filter((item) => item.bookTitle.trim() !== '')
          .map((item) => {
            const studentTag = item.targetType === 'SELECTED' && item.targetStudentNames?.length > 0
              ? ` (대상: ${item.targetStudentNames.join(', ')})`
              : '';
            return `📘 [${item.bookTitle}] ${item.range}${studentTag}`;
          })
          .join('\n');

        const formLinkText = editGoogleFormUrl.trim() ? `\n\n📋 구글 폼 링크: ${editGoogleFormUrl.trim()}` : '';
        const memoText = editContent.trim() ? `\n\n📝 메모:\n${editContent.trim()}` : '';
        finalContent = `${bookDetails}${formLinkText}${memoText}`.trim();
      } else if (editCategory === 'VIDEO') {
        const ytLink = editYoutubeUrl.trim();
        const descText = editContent.trim() ? `\n\n${editContent.trim()}` : '';
        finalContent = `${ytLink}${descText}`.trim();
      } else {
        // NOTICE 또는 MATERIAL
        finalContent = editContent.trim();
      }

      if (filePublicUrl) {
        finalContent += `\n\n📎 첨부파일: ${filePublicUrl} | ${originalFileName}`;
      }

      const matchedClass = classes.find((c) => String(c.id) === String(editTargetClassId));
      const validClassId = (editTargetClassId === 'ALL_STUDENTS' || !matchedClass) ? null : matchedClass.id;

      const updateRes = await fetch(`/api/board/${editingPost.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editTitle,
          content: finalContent,
          category: editCategory,
          classId: validClassId,
          dueDate: editDueDate,
          postDate: editPostDate,
        }),
      });
      const updateData = await updateRes.json();
      if (!updateRes.ok) throw new Error(updateData.error || '수정 실패');

      alert('게시글이 성공적으로 수정되었습니다.');
      setEditingPost(null);
      loadBoardData(user);
    } catch (err) {
      alert(`수정 실패: ${err.message}`);
    } finally {
      setEditUploading(false);
    }
  };

  const handleDeletePost = async (postId, postTitle) => {
    if (!confirm(`[${postTitle}] 게시글을 삭제하시겠습니까?`)) return;
    try {
      const res = await fetch(`/api/board/${postId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '삭제 실패');
      loadBoardData(user);
      alert('삭제되었습니다.');
    } catch (err) {
      alert(`삭제 실패: ${err.message}`);
    }
  };

  // 🎯 카테고리 & 반별 정밀 필터링 로직
  const visiblePosts = posts.filter((post) => {
    // 1. 접근 권한 필터
    if (user?.role === 'STUDENT') {
      // 학생은 내 담당반 전체 공지(class_id === null) 또는 본인이 소속된 반의 글만 허용
      if (post.class_id !== null && !myClassIds.includes(post.class_id)) {
        return false;
      }
    } else {
      // 선생님(원장님 포함)은 내 담당반 전체 공지 또는 본인 담당 반의 글만 허용
      const myClassIdList = myClasses.map((c) => c.id);
      if (post.class_id !== null && !myClassIdList.includes(post.class_id)) {
        return false;
      }
      // 일반 강사인 경우 다른 교사의 '내 담당반 전체' 공지는 제외
      if (user?.role === 'TEACHER' && post.class_id === null && post.author_id !== user.id) {
        return false;
      }
    }

    // 2. 반 탭 필터
    if (selectedClassId === 'ALL') {
      // '전체 글 보기' 선택 시 반 필터 없이 통과 (1번 접근 권한 필터에 의해 학생 본인 관련 글만 노출)
    } else if (selectedClassId === 'PUBLIC') {
      if (post.class_id !== null) return false;
    } else {
      if (String(post.class_id) !== String(selectedClassId)) return false;
    }

    // 3. 상단 카테고리 필터 (전체 / 숙제 / 공지사항 / 복습영상, 수업자료 탭 제거)
    if (category === 'HOMEWORK') {
      return post.category === 'HOMEWORK';
    } else if (category === 'NOTICE') {
      return post.category === 'NOTICE';
    } else if (category === 'VIDEO') {
      return post.category === 'VIDEO';
    }

    return post.category !== 'MATERIAL';
  });

  // 🎯 특정 게시글의 확인자 및 미확인자 목록 계산
  const getPostConfirmStats = (post) => {
    let targetStudents = [];
    if (post.class_id) {
      const enrolledStudentIds = classStudents
        .filter((cs) => String(cs.class_id) === String(post.class_id))
        .map((cs) => cs.student_id);
      targetStudents = allStudents.filter((st) => enrolledStudentIds.includes(st.id));
    } else {
      // 👥 내 담당반 전체 공지인 경우: 담당 반 학생들만 대상으로 집계
      const teacherClassIds = (myClasses || []).map((c) => String(c.id));
      const myStudentIds = (classStudents || [])
        .filter((cs) => teacherClassIds.includes(String(cs.class_id)))
        .map((cs) => cs.student_id);
      const myStudentIdSet = new Set(myStudentIds);
      targetStudents = allStudents.filter((st) => myStudentIdSet.has(st.id));
      if (targetStudents.length === 0 && (!myClasses || myClasses.length === 0)) {
        targetStudents = allStudents;
      }
    }

    const confirmedSet = confirmations[post.id] || new Set();
    const confirmedList = targetStudents.filter((st) => confirmedSet.has(st.id));
    const unconfirmedList = targetStudents.filter((st) => !confirmedSet.has(st.id));

    return { targetStudents, confirmedList, unconfirmedList };
  };

  return (
    <div className="min-h-screen bg-gray-50 pb-32 font-sans text-slate-800">
      
      {/* 헤더 */}
      <header className="bg-white border-b py-3.5 px-4 sm:px-6 shadow-xs flex justify-between items-center gap-3 sticky top-0 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <div
            onClick={() => router.push(user?.role === 'STUDENT' ? '/student/dashboard' : '/teacher/dashboard')}
            className="w-9 h-9 rounded-2xl bg-blue-600 text-white flex items-center justify-center text-sm font-black shadow-md shadow-blue-500/20 cursor-pointer shrink-0"
          >
            품
          </div>
          <div className="min-w-0">
            <h1
              onClick={() => router.push(user?.role === 'STUDENT' ? '/student/dashboard' : '/teacher/dashboard')}
              className="text-base font-black text-slate-800 cursor-pointer hover:text-blue-600 transition whitespace-nowrap"
            >
              품수학 학원 게시판
            </h1>
            <p className="text-[11px] text-slate-400 font-semibold mt-0.5 truncate">
              {user?.role === 'STUDENT' ? '소속 반 공지 및 숙제를 확인하세요.' : `${user?.name} 선생님 담당 반 공지사항`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* 1:1 Q&A 바로가기 버튼 */}
          <button
            onClick={() => router.push('/qna')}
            className="text-xs bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold px-3.5 py-2 rounded-xl transition flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <span>💬</span>
            <span className="hidden sm:inline">1:1 질의응답</span>
          </button>

          <button
            onClick={() => router.back()}
            className="text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-3 py-2 rounded-xl transition border border-slate-200 whitespace-nowrap shrink-0"
          >
            ← 뒤로가기
          </button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 mt-6 space-y-6">
        
        {/* 상단 탭 (스크롤 시에도 화면 상단에 착 붙어 유지되는 Sticky 탭 바) */}
        <div className="sticky top-[68px] z-20 bg-white/95 backdrop-blur-md p-3.5 sm:p-4 rounded-2xl border border-slate-200/90 shadow-md shadow-slate-900/5">
          <CategoryTabs
            category={category}
            setCategory={setCategory}
            selectedClassId={selectedClassId}
            setSelectedClassId={(clsId) => {
              setSelectedClassId(clsId);
              if (clsId === 'PUBLIC' || clsId === 'ALL') {
                setTargetClassId('ALL_STUDENTS');
              } else {
                setTargetClassId(clsId);
              }
            }}
            myClasses={myClasses}
            user={user}
          />
        </div>

        {/* 선생님용 게시글 작성 폼 */}
        {user?.role !== 'STUDENT' && (
          <PostCreateForm
            user={user}
            myClasses={myClasses}
            targetClassId={targetClassId}
            setTargetClassId={setTargetClassId}
            newCategory={newCategory}
            setNewCategory={setNewCategory}
            dueDate={dueDate}
            setDueDate={setDueDate}
            postDate={postDate}
            setPostDate={setPostDate}
            title={title}
            setTitle={setTitle}
            content={content}
            setContent={setContent}
            googleFormUrl={googleFormUrl}
            setGoogleFormUrl={setGoogleFormUrl}
            homeworkList={homeworkList}
            handleAddBook={handleAddBook}
            handleRemoveBook={handleRemoveBook}
            handleBookChange={handleBookChange}
            handleToggleStudent={handleToggleStudent}
            availableStudents={getAvailableStudents(targetClassId)}
            setAttachedFile={setAttachedFile}
            handleCreatePost={handleCreatePost}
            uploading={uploading}
          />
        )}

        {/* 게시글 목록 */}
        <div className="space-y-4">
          {loading && posts.length === 0 ? (
            <BoardSkeleton />
          ) : visiblePosts.length === 0 ? (
            <div className="bg-white p-12 rounded-2xl text-center border border-slate-200 shadow-xs space-y-2">
              <span className="text-3xl">📭</span>
              <p className="text-sm font-bold text-slate-700">해당 조건의 게시글이 없습니다.</p>
              <p className="text-xs text-slate-400">새로운 공지나 숙제가 등록되면 여기에 표시됩니다.</p>
            </div>
          ) : (
            visiblePosts.map((post) => {
              const matchedClassName = post.classes?.name || classes.find((c) => String(c.id) === String(post.class_id))?.name || '내 담당반 전체 공지';
              const isPublic = !post.class_id;
              const authorName = post.users?.name || '선생님';
              const rawContent = post.content || '';
              const ytId = getYouTubeId(rawContent);
              const attachment = extractAttachment(rawContent);

              const { confirmedList, unconfirmedList } = getPostConfirmStats(post);
              const isStudentConfirmed = user?.role === 'STUDENT' && confirmations[post.id]?.has(user.id);

              return (
                <div key={post.id} className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
                  <div className="flex justify-between items-start gap-2">
                    <div className="space-y-1 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={isPublic ? 'text-xs sm:text-sm font-black px-3.5 py-1 rounded-full border bg-slate-100 text-slate-700 border-slate-200 whitespace-nowrap' : 'text-xs sm:text-sm font-black px-3.5 py-1 rounded-full border bg-indigo-50 text-indigo-700 border-indigo-100 whitespace-nowrap'}>
                          {isPublic ? '👥 내 담당반 전체' : (`🎯 [${matchedClassName}]`)}
                        </span>
                        <span className="bg-slate-100 text-slate-600 text-xs sm:text-sm font-black px-3.5 py-1 rounded-full whitespace-nowrap">
                          {post.category === 'NOTICE' && '📢 일반 공지'}
                          {post.category === 'HOMEWORK' && '📝 숙제 공지'}
                          {post.category === 'VIDEO' && '🎥 복습 영상'}
                          {post.category === 'MATERIAL' && '📁 수업 자료'}
                        </span>
                        <span className="text-xs sm:text-sm text-slate-500 font-bold ml-1 whitespace-nowrap">
                          작성자: {authorName} • {new Date(post.created_at).toLocaleDateString()}
                        </span>
                      </div>
                      <h3 className="text-lg sm:text-2xl font-black text-slate-900 pt-1 leading-snug tracking-tight break-words">{post.title}</h3>
                    </div>

                    {user?.role !== 'STUDENT' && (
                      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 whitespace-nowrap">
                        {post.category === 'HOMEWORK' && (
                          <button
                            onClick={() => handleSendManualReminder(post)}
                            className="text-xs bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold px-2.5 py-1 rounded-lg transition flex items-center gap-1 shadow-2xs shrink-0 whitespace-nowrap"
                            title="해당 반 학생들에게 마감 리마인드 알림 발송"
                          >
                            <span>⏰</span>
                            <span className="hidden sm:inline">마감 알림 전송</span>
                          </button>
                        )}
                        <button
                          onClick={() => handleOpenEdit(post)}
                          className="text-xs text-slate-600 hover:text-indigo-600 font-bold px-2.5 py-1 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 shrink-0 whitespace-nowrap transition"
                        >
                          수정
                        </button>
                        <button
                          onClick={() => handleDeletePost(post.id, post.title)}
                          className="text-xs text-rose-500 hover:text-rose-700 font-bold px-2 py-1 shrink-0 whitespace-nowrap transition"
                        >
                          삭제
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 🎯 구글 폼 제출 대형 바로가기 버튼 */}
                  {extractGoogleFormUrl(rawContent) && (
                    <div className="pt-1">
                      <a
                        href={extractGoogleFormUrl(rawContent)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2.5 bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-700 hover:from-purple-700 hover:to-indigo-700 text-white px-5 py-3 rounded-2xl font-black text-sm sm:text-base shadow-md shadow-purple-600/20 transition transform hover:scale-[1.01]"
                      >
                        <span className="text-lg">📋</span>
                        <span>구글 폼으로 숙제 제출하기</span>
                        <span className="text-xs opacity-80">↗</span>
                      </a>
                    </div>
                  )}

                  {/* 🎯 게시글 본문 (숙제 공지는 맞춤 카드 렌더러, 일반 공지는 기본 본문) */}
                  {post.category === 'HOMEWORK' ? (
                    <HomeworkContentRenderer
                      post={post}
                      user={user}
                      isExpanded={!!expandedOtherHomeworkPosts[post.id]}
                      onToggleExpand={() =>
                        setExpandedOtherHomeworkPosts((prev) => ({
                          ...prev,
                          [post.id]: !prev[post.id],
                        }))
                      }
                    />
                  ) : (
                    cleanContentForDisplay(rawContent) && (
                      <div className="text-base sm:text-lg text-slate-800 leading-relaxed sm:leading-loose whitespace-pre-wrap bg-slate-50/90 p-5 sm:p-6 rounded-2xl border border-slate-200 font-semibold">
                        {cleanContentForDisplay(rawContent)}
                      </div>
                    )
                  )}

                  {/* 🎬 유튜브 영상 자동 임베드 */}
                  {ytId && (
                    <div className="aspect-video w-full rounded-xl overflow-hidden shadow-xs border border-slate-200 bg-black">
                      <iframe
                        src={'https://www.youtube.com/embed/' + ytId}
                        title="수업 복습 영상"
                        className="w-full h-full border-0"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                      ></iframe>
                    </div>
                  )}

                  {/* 마감일 & 자료 다운로드 링크 & 읽음 확인 영역 */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                    <div className="flex flex-wrap items-center gap-2.5 text-xs">
                      {post.due_date && (
                        <span className="bg-amber-50 text-amber-800 border border-amber-200 px-3 py-1 rounded-xl font-bold">
                          ⏰ 제출 마감일: {post.due_date}
                        </span>
                      )}

                      {attachment && (
                        <a
                          href={attachment.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 px-3.5 py-2 rounded-xl font-black transition text-xs sm:text-sm shadow-xs group max-w-full"
                          title="클릭하여 파일 다운로드 / 열기"
                        >
                          <span className="text-base">📄</span>
                          <span className="truncate max-w-[170px] sm:max-w-[280px] text-emerald-950 underline underline-offset-2">
                            {attachment.name}
                          </span>
                          <span className="bg-emerald-200/80 text-emerald-900 text-[10px] sm:text-[11px] px-2 py-0.5 rounded-lg shrink-0 font-bold">
                            받기 ⬇️
                          </span>
                        </a>
                      )}
                    </div>

                    {/* 🎯 3번 요구사항: 게시글 읽음 확인 UI */}
                    <div>
                      {user?.role === 'STUDENT' ? (
                        /* 학생: [확인했습니다] 토글 버튼 */
                        <button
                          onClick={() => handleToggleConfirm(post.id)}
                          className={`text-sm sm:text-base font-black px-5 py-2.5 rounded-2xl transition flex items-center gap-2 shadow-sm ${
                            isStudentConfirmed
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                              : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200'
                          }`}
                        >
                          <span>{isStudentConfirmed ? '✅ 확인 완료' : '⬜'}</span>
                          <span>{isStudentConfirmed ? '(클릭 시 취소)' : '확인했습니다'}</span>
                        </button>
                      ) : (
                        /* 선생님: [확인 N명 / 미확인 N명] 클릭 시 상세 명단 모달 */
                        <button
                          onClick={() => setActiveConfirmModalPost(post)}
                          className="text-sm bg-slate-100 hover:bg-slate-200 text-slate-800 font-black px-4 py-2.5 rounded-2xl transition border border-slate-200 flex items-center gap-2"
                        >
                          <span>👀 읽음 현황:</span>
                          <span className="text-emerald-700 font-extrabold">확인 {confirmedList.length}명</span>
                          <span className="text-slate-300">/</span>
                          <span className="text-rose-600 font-extrabold">미확인 {unconfirmedList.length}명</span>
                          <span className="text-[10px] text-slate-400">상세보기 ↗</span>
                        </button>
                      )}
                    </div>

                  </div>
                </div>
              );
            })
          )}
        </div>

      </main>

      {/* 🎯 3번 요구사항: 선생님용 확인/미확인 학생 명단 모달 */}
      {activeConfirmModalPost && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-3xl p-6 w-full max-w-lg space-y-5 shadow-2xl animate-in fade-in zoom-in-95 my-8">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div>
                <span className="text-[10px] font-bold bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-md">
                  {activeConfirmModalPost.class_id ? '반별 공지' : '내 담당반 전체 공지'}
                </span>
                <h3 className="text-base font-black text-slate-800 pt-1">
                  [{activeConfirmModalPost.title}] 읽음 확인 현황
                </h3>
              </div>
              <button
                onClick={() => setActiveConfirmModalPost(null)}
                className="text-slate-400 hover:text-slate-600 font-bold text-xs"
              >
                ✕ 닫기
              </button>
            </div>

            {(() => {
              const { confirmedList, unconfirmedList } = getPostConfirmStats(activeConfirmModalPost);
              const postDates = confirmationDates[activeConfirmModalPost.id] || {};

              return (
                <div className="space-y-4">
                  {/* 확인한 학생 목록 */}
                  <div className="bg-emerald-50/70 p-4 rounded-2xl border border-emerald-200/80 space-y-2">
                    <h4 className="text-xs font-black text-emerald-900 flex items-center justify-between">
                      <span>✅ 공지를 확인한 학생</span>
                      <span className="bg-emerald-200 text-emerald-900 px-2 py-0.5 rounded-full text-[10px]">
                        {confirmedList.length}명
                      </span>
                    </h4>
                    {confirmedList.length === 0 ? (
                      <p className="text-xs text-emerald-700/80 py-2 text-center">아직 확인한 학생이 없습니다.</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-2 pt-1 max-h-36 overflow-y-auto">
                        {confirmedList.map((st) => (
                          <div key={st.id} className="bg-white p-2 rounded-xl border border-emerald-100 text-xs font-bold text-slate-800 flex justify-between items-center">
                            <span>👤 {st.name}</span>
                            <span className="text-[10px] text-emerald-600 font-medium">
                              {postDates[st.id] ? new Date(postDates[st.id]).toLocaleDateString() : '확인됨'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 미확인 학생 목록 */}
                  <div className="bg-rose-50/70 p-4 rounded-2xl border border-rose-200/80 space-y-2">
                    <h4 className="text-xs font-black text-rose-900 flex items-center justify-between">
                      <span>⏳ 아직 확인하지 않은 학생</span>
                      <span className="bg-rose-200 text-rose-900 px-2 py-0.5 rounded-full text-[10px]">
                        {unconfirmedList.length}명
                      </span>
                    </h4>
                    {unconfirmedList.length === 0 ? (
                      <p className="text-xs text-emerald-700 py-2 text-center font-bold">🎉 모든 대상 학생이 확인했습니다!</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-2 pt-1 max-h-36 overflow-y-auto">
                        {unconfirmedList.map((st) => (
                          <div key={st.id} className="bg-white p-2 rounded-xl border border-rose-100 text-xs font-bold text-slate-800 flex items-center gap-1.5">
                            <span className="text-rose-500">⚪</span>
                            <span>{st.name}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            <button
              onClick={() => setActiveConfirmModalPost(null)}
              className="w-full bg-slate-100 hover:bg-slate-200 text-slate-700 py-2.5 rounded-2xl text-xs font-bold transition"
            >
              닫기
            </button>
          </div>
        </div>
      )}

      {/* 수정 모달 */}
      {editingPost && (
        <PostEditModal
          editingPost={editingPost}
          setEditingPost={setEditingPost}
          myClasses={myClasses}
          editTargetClassId={editTargetClassId}
          setEditTargetClassId={setEditTargetClassId}
          editCategory={editCategory}
          setEditCategory={setEditCategory}
          editDueDate={editDueDate}
          setEditDueDate={setEditDueDate}
          editPostDate={editPostDate}
          setEditPostDate={setEditPostDate}
          editTitle={editTitle}
          setEditTitle={setEditTitle}
          editContent={editContent}
          setEditContent={setEditContent}
          editYoutubeUrl={editYoutubeUrl}
          setEditYoutubeUrl={setEditYoutubeUrl}
          editGoogleFormUrl={editGoogleFormUrl}
          setEditGoogleFormUrl={setEditGoogleFormUrl}
          editHomeworkList={editHomeworkList}
          handleEditAddBook={handleEditAddBook}
          handleEditRemoveBook={handleEditRemoveBook}
          handleEditBookChange={handleEditBookChange}
          handleEditToggleStudent={handleEditToggleStudent}
          availableStudents={getAvailableStudents(editTargetClassId)}
          editExistingAttachment={editExistingAttachment}
          setEditExistingAttachment={setEditExistingAttachment}
          editNewFile={editNewFile}
          setEditNewFile={setEditNewFile}
          editUploading={editUploading}
          handleUpdatePost={handleUpdatePost}
        />
      )}
    </div>
  );
}


export default function BoardPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center font-bold text-slate-500">게시판 로딩 중...</div>}>
      <BoardMain />
    </Suspense>
  );
}
