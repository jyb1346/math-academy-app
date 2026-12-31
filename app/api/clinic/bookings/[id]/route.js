import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/session';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { loadScoreStore, saveScoreStore } from '@/lib/scoreStore';
import { isStudentInTeacherScope } from '@/lib/teacherScope';
import {
  getNowKSTDateAndTime,
  parseBookingMeta,
  mergeBookingMeta,
  normalizeClinicPurpose,
  getClinicPurposeInfo,
} from '@/lib/clinicUtils';

// PATCH /api/clinic/bookings/[id] — 클리닉 예약 상태 변경(출석/결석/취소), 시간 수정, 조교 인계 메모 저장
export async function PATCH(req, { params }) {
  const { user, error } = requireRole(req, ['TEACHER', 'HEAD_TEACHER', 'ADMIN', 'ASSISTANT']);
  if (error) return error;

  try {
    const { id } = await params;
    const body = await req.json();
    const db = getSupabaseAdmin(req);

    // 해당 예약 조회
    const { data: booking, error: fetchErr } = await db
      .from('clinic_bookings')
      .select('*')
      .eq('id', id)
      .single();

    if (fetchErr || !booking) {
      return NextResponse.json({ error: '존재하지 않는 예약입니다.' }, { status: 404 });
    }

    // 조교 권한: 오늘 날짜(KST) 일정의 예약만 수정 가능 / 일반 강사: 본인 개설 일정만 수정 가능
    if (user.role === 'ASSISTANT' || user.role === 'TEACHER') {
      const { data: sched } = await db
        .from('clinic_schedules')
        .select('date, teacher_id')
        .eq('id', booking.schedule_id)
        .maybeSingle();

      if (user.role === 'ASSISTANT') {
        const { todayStr } = getNowKSTDateAndTime();
        if (!sched || sched.date !== todayStr) {
          return NextResponse.json(
            { error: '조교는 오늘 날짜의 클리닉 예약만 관리할 수 있습니다.' },
            { status: 403 }
          );
        }
      } else if (user.role === 'TEACHER') {
        if (sched?.teacher_id && String(sched.teacher_id) !== String(user.id)) {
          return NextResponse.json(
            { error: '본인이 개설한 클리닉 예약만 수정할 수 있습니다.' },
            { status: 403 }
          );
        }
        // 공용(ALL) 클리닉에서는 본인 담당 학생 예약만 수정/취소 가능
        if (!sched?.teacher_id) {
          const inScope = await isStudentInTeacherScope(db, user.id, booking.student_id);
          if (!inScope) {
            return NextResponse.json(
              { error: '공용 클리닉에서는 본인 담당 학생의 예약만 수정할 수 있습니다.' },
              { status: 403 }
            );
          }
        }
      }
    }

    const updateData = {};
    if (body.status !== undefined) {
      updateData.status = body.status;
      // 출석 처리 시 attended_at 자동 기록
      if (body.status === 'ATTENDED' && !booking.attended_at && !body.attended_at) {
        updateData.attended_at = new Date().toISOString();
      } else if (body.status === 'BOOKED') {
        // 출석 취소 시 시간 초기화
        updateData.attended_at = null;
        updateData.departed_at = null;
        updateData.paused_at = null;
        updateData.total_pause_minutes = 0;
      }
    }
    if (body.attended_at !== undefined) updateData.attended_at = body.attended_at;
    if (body.departed_at !== undefined) updateData.departed_at = body.departed_at;
    if (body.paused_at !== undefined) updateData.paused_at = body.paused_at;
    if (body.total_pause_minutes !== undefined) updateData.total_pause_minutes = body.total_pause_minutes;
    if (body.startTime !== undefined) updateData.start_time = body.startTime;
    if (body.endTime !== undefined) updateData.end_time = body.endTime;
    if (body.subject !== undefined) updateData.subject = body.subject ? body.subject.trim() : null;

    const metaPatch = {};
    let hasMetaPatch = false;
    if (body.purpose !== undefined) {
      const pCode = normalizeClinicPurpose(body.purpose);
      const pInfo = getClinicPurposeInfo(pCode);
      updateData.subject = pInfo.label;
      metaPatch.purpose = pCode;
      hasMetaPatch = true;
    }
    if (body.assistant_memo !== undefined) {
      const cleanNote = String(body.assistant_memo || '').trim();
      metaPatch.assistant_memo = cleanNote || null;
      metaPatch.assistant_memo_by = cleanNote ? user.name || '조교' : null;
      metaPatch.assistant_memo_at = cleanNote ? new Date().toISOString() : null;
      hasMetaPatch = true;
    }
    if (
      body.test_score !== undefined ||
      body.test_note !== undefined ||
      body.wrong_variant_done !== undefined
    ) {
      if (body.test_score !== undefined) {
        metaPatch.test_score = String(body.test_score ?? '').trim() || null;
      }
      if (body.test_note !== undefined) {
        metaPatch.test_note = String(body.test_note ?? '').trim() || null;
      }
      if (body.wrong_variant_done !== undefined) {
        metaPatch.wrong_variant_done = Boolean(body.wrong_variant_done);
      }
      metaPatch.scored_by = user.name || '조교';
      metaPatch.scored_at = new Date().toISOString();
      hasMetaPatch = true;
    }

    if (hasMetaPatch) {
      updateData.memo = mergeBookingMeta(booking.memo, metaPatch);
    } else if (body.memo !== undefined) {
      updateData.memo = body.memo ? body.memo.trim() : null;
    }
    updateData.updated_at = new Date().toISOString();

    let { data: updated, error: updateErr } = await db
      .from('clinic_bookings')
      .update(updateData)
      .eq('id', id)
      .select('*')
      .single();

    if (
      updateErr &&
      (updateErr.code === '42703' ||
        updateErr.message?.includes('attended_at') ||
        updateErr.message?.includes('departed_at') ||
        updateErr.message?.includes('paused_at') ||
        updateErr.message?.includes('total_pause_minutes'))
    ) {
      // DB 컬럼이 아직 없는 경우 memo JSON fallback
      const fallbackData = { ...updateData };
      delete fallbackData.attended_at;
      delete fallbackData.departed_at;
      delete fallbackData.paused_at;
      delete fallbackData.total_pause_minutes;

      let meta = {};
      try {
        if (booking.memo && booking.memo.startsWith('{')) meta = JSON.parse(booking.memo);
      } catch {}

      if (updateData.attended_at !== undefined) {
        if (updateData.attended_at === null) delete meta.attended_at;
        else meta.attended_at = updateData.attended_at;
      }
      if (updateData.departed_at !== undefined) {
        if (updateData.departed_at === null) delete meta.departed_at;
        else meta.departed_at = updateData.departed_at;
      }
      if (updateData.paused_at !== undefined) {
        if (updateData.paused_at === null) delete meta.paused_at;
        else meta.paused_at = updateData.paused_at;
      }
      if (updateData.total_pause_minutes !== undefined) {
        if (updateData.total_pause_minutes === null) delete meta.total_pause_minutes;
        else meta.total_pause_minutes = updateData.total_pause_minutes;
      }

      fallbackData.memo = JSON.stringify(meta);

      const retryRes = await db
        .from('clinic_bookings')
        .update(fallbackData)
        .eq('id', id)
        .select('*')
        .single();

      if (retryRes.data) {
        updated = {
          ...retryRes.data,
          attended_at: meta.attended_at || null,
          departed_at: meta.departed_at || null,
          paused_at: meta.paused_at || null,
          total_pause_minutes: meta.total_pause_minutes || 0,
        };
        updateErr = null;
      } else {
        updateErr = retryRes.error;
      }
    }

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }

    if (updated) {
      const meta = parseBookingMeta(updated);
      updated = {
        ...updated,
        attended_at: meta.attended_at,
        departed_at: meta.departed_at,
        paused_at: meta.paused_at,
        total_pause_minutes: meta.total_pause_minutes,
        assistant_memo: meta.assistant_memo,
        assistant_memo_by: meta.assistant_memo_by,
        assistant_memo_at: meta.assistant_memo_at,
      };
    }

    const parsedUpdatedMeta = parseBookingMeta(updated);

    // 📝 조교/선생님이 테스트 점수 또는 오답·변형문제 완료를 기록한 경우, 선생님 과제표(내부용)에도 자동 연동
    if (
      body.test_score !== undefined ||
      body.test_note !== undefined ||
      body.wrong_variant_done !== undefined
    ) {
      try {
        const [{ data: schedRow }, store] = await Promise.all([
          db.from('clinic_schedules').select('date, title').eq('id', booking.schedule_id).maybeSingle(),
          loadScoreStore(db),
        ]);
        const stId = String(booking.student_id);
        if (!store.clinicTestScores) store.clinicTestScores = {};
        const list = Array.isArray(store.clinicTestScores[stId])
          ? [...store.clinicTestScores[stId]]
          : [];
        const recordId = `clinic_${booking.id}`;
        const nextEntry = {
          id: recordId,
          booking_id: booking.id,
          schedule_id: booking.schedule_id,
          date: schedRow?.date || getNowKSTDateAndTime().todayStr,
          purpose: parsedUpdatedMeta.purpose,
          score: parsedUpdatedMeta.test_score || '',
          note: parsedUpdatedMeta.test_note || '',
          wrong_variant_done: Boolean(parsedUpdatedMeta.wrong_variant_done),
          scored_by: user.name || '조교',
          updated_at: new Date().toISOString(),
        };
        const idx = list.findIndex((r) => r.id === recordId);
        if (idx >= 0) list[idx] = nextEntry;
        else list.unshift(nextEntry);
        list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        store.clinicTestScores[stId] = list.slice(0, 60);
        await saveScoreStore(db, store);
      } catch (syncErr) {
        console.warn('Sync clinicTestScores warning:', syncErr);
      }
    }

    return NextResponse.json({
      booking: {
        ...updated,
        ...parsedUpdatedMeta,
      },
    });
  } catch (err) {
    console.error('clinic booking PATCH error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// DELETE /api/clinic/bookings/[id] — 클리닉 예약 취소/삭제 (교사/관리자 전체 + 학생 본인 추가 방문 취소 허용)
export async function DELETE(req, { params }) {
  const { user, error } = requireRole(req, ['STUDENT', 'TEACHER', 'HEAD_TEACHER', 'ADMIN']);
  if (error) return error;

  try {
    const { id } = await params;
    const db = getSupabaseAdmin(req);

    const { data: booking, error: fetchErr } = await db
      .from('clinic_bookings')
      .select('*')
      .eq('id', id)
      .single();

    if (fetchErr || !booking) {
      return NextResponse.json({ error: '존재하지 않는 예약입니다.' }, { status: 404 });
    }

    if (user.role === 'STUDENT') {
      const meta = parseBookingMeta(booking);
      if (String(booking.student_id) !== String(user.id)) {
        return NextResponse.json({ error: '본인 예약만 취소할 수 있습니다.' }, { status: 403 });
      }
      if (meta.is_main) {
        return NextResponse.json(
          { error: '매주 고정 클리닉은 임의로 취소할 수 없습니다. 변경 요청을 이용해 주세요.' },
          { status: 403 }
        );
      }
      if (booking.status === 'ATTENDED') {
        return NextResponse.json({ error: '이미 출석 처리된 예약은 취소할 수 없습니다.' }, { status: 400 });
      }
    }

    if (user.role === 'TEACHER') {
      const { data: sched } = await db
        .from('clinic_schedules')
        .select('teacher_id')
        .eq('id', booking.schedule_id)
        .maybeSingle();
      if (sched?.teacher_id && String(sched.teacher_id) !== String(user.id)) {
        return NextResponse.json(
          { error: '본인이 개설한 클리닉 예약만 삭제할 수 있습니다.' },
          { status: 403 }
        );
      }
      if (!sched?.teacher_id) {
        const inScope = await isStudentInTeacherScope(db, user.id, booking.student_id);
        if (!inScope) {
          return NextResponse.json(
            { error: '공용 클리닉에서는 본인 담당 학생의 예약만 취소할 수 있습니다.' },
            { status: 403 }
          );
        }
      }
    }

    const { error: delErr } = await db
      .from('clinic_bookings')
      .delete()
      .eq('id', id);

    if (delErr) {
      return NextResponse.json({ error: delErr.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('clinic booking DELETE error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}


