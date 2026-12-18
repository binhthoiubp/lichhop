import React, { useEffect, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatDateVn, getTodayIsoVn, pad2, parseDateVnToIso } from '../utils/dateUtils';

const WEEKDAY_HEADERS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

function getCalendarCells(year, monthIndex) {
  const firstDay = new Date(year, monthIndex, 1);
  // Chuyển Chủ nhật (0) thành 6, Thứ Hai (1) thành 0
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const prevMonthDays = new Date(year, monthIndex, 0).getDate();

  const cells = [];
  for (let i = startOffset - 1; i >= 0; i--) {
    const d = prevMonthDays - i;
    const dt = new Date(year, monthIndex - 1, d);
    cells.push({
      iso: `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`,
      day: d,
      inCurrentMonth: false,
    });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({
      iso: `${year}-${pad2(monthIndex + 1)}-${pad2(d)}`,
      day: d,
      inCurrentMonth: true,
    });
  }
  while (cells.length % 7 !== 0) {
    const d = cells.length - (startOffset + daysInMonth) + 1;
    const dt = new Date(year, monthIndex + 1, d);
    cells.push({
      iso: `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`,
      day: d,
      inCurrentMonth: false,
    });
  }
  return cells;
}

/**
 * Ô chọn ngày chuẩn hành chính Việt Nam (dd/MM/yyyy) + lịch bật lên tiếng Việt (T2 -> CN).
 * Giá trị vào/ra vẫn là ISO YYYY-MM-DD để tương thích hoàn toàn với API & Firestore.
 */
export default function VnDateInput({
  value = '',
  onChange,
  required = false,
  disabled = false,
  className = '',
  placeholder = 'dd/mm/yyyy',
}) {
  const [text, setText] = useState(formatDateVn(value));
  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(() => {
    const base = value || getTodayIsoVn();
    return Number(base.split('-')[0]) || new Date().getFullYear();
  });
  const [viewMonth, setViewMonth] = useState(() => {
    const base = value || getTodayIsoVn();
    return (Number(base.split('-')[1]) || new Date().getMonth() + 1) - 1;
  });

  const containerRef = useRef(null);

  useEffect(() => {
    setText(formatDateVn(value));
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [y, m] = value.split('-').map(Number);
      setViewYear(y);
      setViewMonth(m - 1);
    }
  }, [value]);

  useEffect(() => {
    if (!open) return undefined;
    const onOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  const handleTextChange = (e) => {
    const raw = e.target.value;
    setText(raw);
    const parsed = parseDateVnToIso(raw);
    if (parsed && onChange) {
      onChange(parsed);
    }
  };

  const handleBlur = () => {
    const parsed = parseDateVnToIso(text);
    if (parsed) {
      setText(formatDateVn(parsed));
      if (parsed !== value && onChange) onChange(parsed);
    } else {
      // Khôi phục ngày hợp lệ gần nhất nếu gõ sai định dạng
      setText(formatDateVn(value));
    }
  };

  const selectIso = (iso) => {
    setText(formatDateVn(iso));
    if (onChange) onChange(iso);
    setOpen(false);
  };

  const shiftMonth = (delta) => {
    const dt = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(dt.getFullYear());
    setViewMonth(dt.getMonth());
  };

  const todayIso = getTodayIsoVn();
  const cells = getCalendarCells(viewYear, viewMonth);

  return (
    <div ref={containerRef} className="relative">
      <input
        type="text"
        inputMode="numeric"
        required={required}
        disabled={disabled}
        placeholder={placeholder}
        className={`input-field pr-9 ${className}`}
        value={text}
        onChange={handleTextChange}
        onBlur={handleBlur}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-gov-700 disabled:opacity-40"
        title="Chọn ngày từ lịch"
        aria-label="Chọn ngày từ lịch"
      >
        <Calendar className="h-4 w-4" />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-50 mt-1.5 w-72 rounded-2xl border border-slate-200 bg-white p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
              aria-label="Tháng trước"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="text-xs font-extrabold text-slate-800">
              Tháng {pad2(viewMonth + 1)} / {viewYear}
            </div>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
              aria-label="Tháng sau"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="mb-1 grid grid-cols-7 text-center text-[11px] font-bold">
            {WEEKDAY_HEADERS.map((wd, idx) => (
              <div key={wd} className={`py-1 ${idx >= 5 ? 'text-amber-700' : 'text-slate-500'}`}>
                {wd}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
            {cells.map((c) => {
              const isSelected = c.iso === value;
              const isToday = c.iso === todayIso;
              return (
                <button
                  key={c.iso}
                  type="button"
                  onClick={() => selectIso(c.iso)}
                  className={`rounded-lg py-1.5 font-semibold transition ${
                    isSelected
                      ? 'bg-gov-700 text-white shadow-sm'
                      : c.inCurrentMonth
                      ? isToday
                        ? 'bg-gov-50 text-gov-800 ring-1 ring-gov-500'
                        : 'text-slate-700 hover:bg-slate-100'
                      : 'text-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {c.day}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-xs">
            <button
              type="button"
              onClick={() => selectIso(todayIso)}
              className="font-semibold text-gov-700 hover:underline"
            >
              Hôm nay ({formatDateVn(todayIso)})
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="font-semibold text-slate-500 hover:text-slate-800"
            >
              Đóng
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
