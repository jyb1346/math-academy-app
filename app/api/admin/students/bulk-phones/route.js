import { NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { loadScoreStore, saveScoreStore } from '@/lib/scoreStore';

function cleanDigits(val) {
  return String(val || '').replace(/[^0-9]/g, '');
}

// POST /api/admin/students/bulk-phones — 엑셀(.xlsx/.xls/.csv)에서 비어있는 학생 본인 연락처 일괄 채우기 (원장 전용)
export async function POST(req) {
  const { error } = requireRole(req, ['HEAD_TEACHER']);
  if (error) return error;

  try {
    const formData = await req.formData();
    const file = formData.get('file');
    if (!file || typeof file.arrayBuffer !== 'function') {
      return NextResponse.json({ error: '업로드할 엑셀 파일을 선택해 주세요.' }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      return NextResponse.json({ error: '엑셀 시트를 읽을 수 없습니다.' }, { status: 400 });
    }

    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheetName], {
      header: 1,
      defval: '',
    });

    // 헤더 행 자동 탐색 ('원생명' 또는 '이름' 또는 '학생명' 포함 행)
    let headerIdx = -1;
    let nameCol = -1;
    let studentPhoneCol = -1;
    let motherPhoneCol = -1;
    let fatherPhoneCol = -1;
    let gradeCol = -1;

    for (let r = 0; r < Math.min(rows.length, 15); r++) {
      const cols = (rows[r] || []).map((c) => String(c || '').replace(/\s+/g, '').trim());
      const nIdx = cols.findIndex((c) => c === '원생명' || c === '이름' || c === '학생명');
      const spIdx = cols.findIndex(
        (c) =>
          c.includes('휴대폰(원생)') ||
          c.includes('학생휴대폰') ||
          c.includes('학생연락처') ||
          c.includes('본인연락처') ||
          c === '원생휴대폰'
      );
      if (nIdx >= 0 && spIdx >= 0) {
        headerIdx = r;
        nameCol = nIdx;
        studentPhoneCol = spIdx;
        motherPhoneCol = cols.findIndex((c) => c.includes('학부모(모)') || c.includes('학부모연락처') || c.includes('학부모휴대폰'));
        fatherPhoneCol = cols.findIndex((c) => c.includes('학부모(부)'));
        gradeCol = cols.findIndex((c) => c === '학년');
        break;
      }
    }

    if (headerIdx < 0 || nameCol < 0 || studentPhoneCol < 0) {
      return NextResponse.json(
        { error: '엑셀에서 [원생명]과 [휴대폰(원생)] 열을 찾지 못했습니다.' },
        { status: 400 }
      );
    }

    // 엑셀 데이터 행 추출
    const excelEntries = [];
    for (let r = headerIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const name = String(row[nameCol] || '').trim();
      const studentPhone = cleanDigits(row[studentPhoneCol]);
      const motherPhone = motherPhoneCol >= 0 ? cleanDigits(row[motherPhoneCol]) : '';
      const fatherPhone = fatherPhoneCol >= 0 ? cleanDigits(row[fatherPhoneCol]) : '';
      const gradeText = gradeCol >= 0 ? String(row[gradeCol] || '').trim() : '';

      if (!name || !studentPhone) continue;
      excelEntries.push({
        name,
        studentPhone,
        parentPhones: [motherPhone, fatherPhone].filter(Boolean),
        gradeText,
      });
    }

    if (excelEntries.length === 0) {
      return NextResponse.json(
        { error: '엑셀에서 유효한 원생명·연락처 데이터를 찾지 못했습니다.' },
        { status: 400 }
      );
    }

    const db = getSupabaseAdmin(req);
    const [{ data: students, error: stErr }, store] = await Promise.all([
      db.from('users').select('id, name, parent_phone').eq('role', 'STUDENT'),
      loadScoreStore(db),
    ]);

    if (stErr) return NextResponse.json({ error: stErr.message }, { status: 500 });

    const studentProfiles = { ...(store.studentProfiles || {}) };
    const nowIso = new Date().toISOString();

    let updatedCount = 0;
    let skippedAlreadyFilled = 0;
    const updatedNames = [];
    const unmatchedNames = [];

    // 이름별 학생 목록 맵 (동명이인 대응)
    const studentsByName = new Map();
    (students || []).forEach((st) => {
      const key = String(st.name || '').trim();
      if (!studentsByName.has(key)) studentsByName.set(key, []);
      studentsByName.get(key).push(st);
    });

    for (const entry of excelEntries) {
      const candidates = studentsByName.get(entry.name) || [];
      if (candidates.length === 0) {
        unmatchedNames.push(entry.name);
        continue;
      }

      let matched = null;
      if (candidates.length === 1) {
        matched = candidates[0];
      } else {
        // 동명이인(예: 김도윤 중1 / 김도윤 고1): 학부모 연락처로 1순위 매칭
        matched = candidates.find((c) => {
          const dbParent = cleanDigits(c.parent_phone);
          return dbParent && entry.parentPhones.includes(dbParent);
        });
        // 학부모 연락처로도 안 잡히면 학년 라벨로 2순위 매칭
        if (!matched && entry.gradeText) {
          matched = candidates.find((c) => {
            const prof = studentProfiles[c.id] || {};
            const code = String(prof.grade_code || '');
            const labelMap = {
              E4: '초4', E5: '초5', E6: '초6',
              M1: '중1', M2: '중2', M3: '중3',
              H1: '고1', H2: '고2', H3: '고3',
            };
            return labelMap[code] === entry.gradeText;
          });
        }
      }

      if (!matched) {
        unmatchedNames.push(`${entry.name}(동명이인 미매칭)`);
        continue;
      }

      const prevProf = studentProfiles[matched.id] || {};
      const existingStudentPhone = cleanDigits(prevProf.student_phone);
      if (existingStudentPhone) {
        skippedAlreadyFilled++;
        continue;
      }

      studentProfiles[matched.id] = {
        ...prevProf,
        student_phone: entry.studentPhone,
        updated_at: nowIso,
      };
      updatedCount++;
      updatedNames.push(entry.name);
    }

    if (updatedCount > 0) {
      store.studentProfiles = studentProfiles;
      await saveScoreStore(db, store);
    }

    return NextResponse.json({
      ok: true,
      updatedCount,
      skippedAlreadyFilled,
      unmatchedCount: unmatchedNames.length,
      updatedNames,
      unmatchedNames,
    });
  } catch (err) {
    console.error('POST /api/admin/students/bulk-phones error:', err);
    return NextResponse.json({ error: err.message || '엑셀 처리 실패' }, { status: 500 });
  }
}
