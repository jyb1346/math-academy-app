import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { hashPassword } from '@/lib/securityUtils';
import { loadScoreStore, saveScoreStore } from '@/lib/scoreStore';

// POST /api/admin/teachers — 신규 강사 또는 조교 계정 생성 (원장 전용)
export async function POST(req) {
  const { error } = requireRole(req, ['HEAD_TEACHER']);
  if (error) return error;

  const body = await req.json();
  const { name, email, role } = body;
  if (!name || !name.trim() || !email || !email.trim()) {
    return NextResponse.json({ error: '이름과 이메일/아이디를 입력해 주세요.' }, { status: 400 });
  }

  const targetRole =
    role === 'ASSISTANT' ? 'ASSISTANT' : role === 'KIOSK' ? 'KIOSK' : 'TEACHER';

  const db = getSupabaseAdmin(req);
  // users_role_check 제약 호환을 위해 DB users.role은 'TEACHER'로 저장하고, 조교/키오스크 여부는 scoreStore.staffRoles에 기록
  const payload = {
    name: name.trim(),
    email: email.trim(),
    password: hashPassword('1234'),
    role: 'TEACHER',
  };

  const { data: inserted, error: insertErr } = await db
    .from('users')
    .insert([payload])
    .select('id, name, email, role')
    .single();
  if (insertErr) return NextResponse.json({ error: insertErr.message }, { status: 500 });

  if ((targetRole === 'ASSISTANT' || targetRole === 'KIOSK') && inserted?.id) {
    try {
      const store = await loadScoreStore(db);
      store.staffRoles = { ...(store.staffRoles || {}), [inserted.id]: targetRole };
      await saveScoreStore(db, store);
    } catch (e) {
      console.error('Failed to save staffRole:', e);
    }
  }

  return NextResponse.json({ ok: true, id: inserted?.id, role: targetRole });
}
