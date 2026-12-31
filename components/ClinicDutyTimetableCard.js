'use client';

import { useState, useMemo } from 'react';
import {
  WEEKDAY_LABELS_KO,
  DEFAULT_CLINIC_DUTY_SCHEDULE,
  getDutyStaffAtTime,
  getDutyStaffBadgeStyle,
  timeToMinutes,
  minutesToTime,
} from '@/lib/clinicUtils';

/**
 * 👨‍🏫 자습실 질문가능 담당 선생님/조교 시간표 (요일별 전체 표 + 선택 요일 한줄 요약)
 */
export default function ClinicDutyTimetableCard({
  dutySchedule = DEFAULT_CLINIC_DUTY_SCHEDULE,
  defaultExpanded = false,
  compact = false,
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const effectiveDuty = useMemo(
    () =>
      Array.isArray(dutySchedule) && dutySchedule.length > 0
        ? dutySchedule
        : DEFAULT_CLINIC_DUTY_SCHEDULE,
    [dutySchedule]
  );

  // 표시할 요일 (기본 월~금 + 토/일에 배정된 선생님이 있으면 함께 표시)
  const visibleDays = useMemo(() => {
    const base = [0, 1, 2, 3, 4];
    if (effectiveDuty.some((d) => Number(d.dayIdx) === 5)) base.push(5);
    if (effectiveDuty.some((d) => Number(d.dayIdx) === 6)) base.push(6);
    return base;
  }, [effectiveDuty]);

  // 30분 단위 행 생성 (13:00 ~ 22:00 또는 배정된 최소~최대 시간)
  const timeSlots = useMemo(() => {
    let minM = 13 * 60;
    let maxM = 22 * 60;
    effectiveDuty.forEach((d) => {
      const s = timeToMinutes(d.startTime);
      const e = timeToMinutes(d.endTime);
      if (s > 0 && s < minM) minM = s;
      if (e > maxM) maxM = e;
    });
    const rows = [];
    for (let m = minM; m < maxM; m += 30) {
      const start = minutesToTime(m);
      const end = minutesToTime(m + 30);
      const format12 = (hhmm) => {
        const [hh, mm] = hhmm.split(':').map(Number);
        const h12 = hh > 12 ? hh - 12 : hh;
        return `${h12}:${String(mm).padStart(2, '0')}`;
      };
      rows.push({
        start,
        end,
        label: `${format12(start)} ~ ${format12(end)}`,
      });
    }
    return rows;
  }, [effectiveDuty]);

  // 요일별 연속 같은 선생님 병합(rowSpan) 계산
  const cellMatrix = useMemo(() => {
    const matrix = {};
    visibleDays.forEach((dayIdx) => {
      const col = [];
      let i = 0;
      while (i < timeSlots.length) {
        const staff = getDutyStaffAtTime(effectiveDuty, dayIdx, timeSlots[i].start);
        let span = 1;
        while (
          i + span < timeSlots.length &&
          getDutyStaffAtTime(effectiveDuty, dayIdx, timeSlots[i + span].start) === staff
        ) {
          span++;
        }
        col[i] = { staff, rowSpan: span };
        for (let k = 1; k < span; k++) {
          col[i + k] = null; // 병합된 하위 셀
        }
        i += span;
      }
      matrix[dayIdx] = col;
    });
    return matrix;
  }, [effectiveDuty, visibleDays, timeSlots]);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xs">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 text-left transition hover:bg-slate-50 cursor-pointer ${
          compact ? 'px-3.5 py-2.5' : 'px-4 py-3'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-base shrink-0">👨‍🏫</span>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-black text-slate-900">
              자습실 질문가능 선생님 시간표
            </div>
            <div className="text-[11px] font-semibold text-slate-500 truncate">
              요일·시간대별 담당 선생님 배치를 확인하고 신청하세요
            </div>
          </div>
        </div>
        <span className="text-xs font-black px-2.5 py-1 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0 whitespace-nowrap">
          {expanded ? '접기 ▲' : '시간표 보기 ▼'}
        </span>
      </button>

      {expanded && (
        <div className="px-3 pb-3.5 pt-1 border-t border-slate-100 space-y-2.5">
          <div className="overflow-x-auto rounded-xl border border-slate-300">
            <table className="w-full border-collapse text-center text-[11px] sm:text-xs min-w-[340px]">
              <thead>
                <tr className="bg-slate-800 text-white font-black">
                  <th className="py-2 px-1.5 border-r border-slate-600 w-24 whitespace-nowrap">시간</th>
                  {visibleDays.map((dayIdx) => (
                    <th key={dayIdx} className="py-2 px-1.5 border-r border-slate-600 last:border-r-0">
                      {WEEKDAY_LABELS_KO[dayIdx]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {timeSlots.map((slot, rowIdx) => (
                  <tr key={slot.start} className="border-t border-slate-200">
                    <td className="py-1.5 px-1.5 bg-slate-100 border-r border-slate-300 font-mono font-bold text-[10.5px] sm:text-[11px] text-slate-700 whitespace-nowrap">
                      {slot.label}
                    </td>
                    {visibleDays.map((dayIdx) => {
                      const cell = cellMatrix[dayIdx]?.[rowIdx];
                      if (cell === null) return null;
                      const staff = cell?.staff || '';
                      const style = staff ? getDutyStaffBadgeStyle(staff) : null;
                      return (
                        <td
                          key={dayIdx}
                          rowSpan={cell?.rowSpan || 1}
                          className={`border-r border-slate-300 last:border-r-0 font-black align-middle px-1 py-1 ${
                            staff ? style.cell : 'bg-white text-slate-300 font-normal'
                          }`}
                        >
                          {staff || '-'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-500 font-semibold text-center">
            ※ 시간표에 선생님이 배정된 시간에는 자유 질문 및 클리닉 지도가 가능합니다.
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * 선택된 특정 요일의 질문가능 선생님 요약 바 (예: "화요일 질문 가능: 백혜선 13:30~17:30 · 장영배 17:30~22:00")
 */
export function DayDutySummaryBar({ dutySchedule = DEFAULT_CLINIC_DUTY_SCHEDULE, dayIdx }) {
  const list = Array.isArray(dutySchedule) && dutySchedule.length > 0 ? dutySchedule : DEFAULT_CLINIC_DUTY_SCHEDULE;
  const daySlots = list
    .filter((s) => Number(s.dayIdx) === Number(dayIdx))
    .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));

  if (daySlots.length === 0) return null;

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 flex items-center gap-1.5 flex-wrap text-[11px]">
      <span className="font-black text-slate-700 shrink-0">
        👨‍🏫 {WEEKDAY_LABELS_KO[Number(dayIdx)]}요일 질문 담당:
      </span>
      {daySlots.map((slot, idx) => {
        const style = getDutyStaffBadgeStyle(slot.staffName);
        return (
          <span
            key={`${slot.startTime}_${slot.staffName}_${idx}`}
            className={`font-black px-2 py-0.5 rounded-lg border whitespace-nowrap ${style.pill}`}
          >
            {slot.staffName} {slot.startTime}~{slot.endTime}
          </span>
        );
      })}
    </div>
  );
}
