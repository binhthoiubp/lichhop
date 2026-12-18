import React, { useEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';
import { formatTimeHHgmm, pad2 } from '../utils/dateUtils';

const QUICK_TIMES = [
  '07:00', '07:30', '08:00', '08:30', '09:00', '09:30',
  '10:00', '10:30', '11:00', '11:30', '13:30', '14:00',
  '14:30', '15:00', '15:30', '16:00', '16:30', '17:00',
  '18:00', '19:00',
];

function parseVnTimeToHHmm(raw) {
  const cleaned = String(raw || '').trim().toLowerCase();
  if (!cleaned) return null;
  let h;
  let m;
  const sepMatch = cleaned.match(/^(\d{1,2})\s*[g:h.]\s*(\d{0,2})$/);
  if (sepMatch) {
    h = Number(sepMatch[1]);
    m = sepMatch[2] === '' ? 0 : Number(sepMatch[2]);
  } else if (/^\d{3,4}$/.test(cleaned)) {
    const padded = cleaned.padStart(4, '0');
    h = Number(padded.slice(0, 2));
    m = Number(padded.slice(2, 4));
  } else if (/^\d{1,2}$/.test(cleaned)) {
    h = Number(cleaned);
    m = 0;
  } else {
    return null;
  }
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return `${pad2(h)}:${pad2(m)}`;
}

/**
 * Ô nhập giờ chuẩn hành chính Việt Nam 24 giờ (HHgmm: 08g00, 14g30), không hiện AM/PM kiểu Mỹ.
 * Giá trị vào/ra vẫn là HH:mm để tương thích hoàn toàn với API & Firestore.
 */
export default function VnTimeInput({
  value = '08:00',
  onChange,
  required = false,
  disabled = false,
  className = '',
  placeholder = '08g00',
}) {
  const [text, setText] = useState(formatTimeHHgmm(value));
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  useEffect(() => {
    setText(formatTimeHHgmm(value));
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
    const parsed = parseVnTimeToHHmm(raw);
    if (parsed && onChange) {
      onChange(parsed);
    }
  };

  const handleBlur = () => {
    const parsed = parseVnTimeToHHmm(text);
    if (parsed) {
      setText(formatTimeHHgmm(parsed));
      if (parsed !== value && onChange) onChange(parsed);
    } else {
      setText(formatTimeHHgmm(value));
    }
  };

  const selectHHmm = (hhmm) => {
    setText(formatTimeHHgmm(hhmm));
    if (onChange) onChange(hhmm);
    setOpen(false);
  };

  return (
    <div ref={containerRef} className="relative">
      <input
        type="text"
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
        title="Chọn nhanh giờ họp (24g)"
        aria-label="Chọn nhanh giờ họp"
      >
        <Clock className="h-4 w-4" />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-50 mt-1.5 w-60 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-xl">
          <div className="mb-2 text-[11px] font-bold text-slate-500">Chọn nhanh giờ (24 giờ)</div>
          <div className="grid grid-cols-4 gap-1">
            {QUICK_TIMES.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => selectHHmm(t)}
                className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                  value === t
                    ? 'bg-gov-700 text-white'
                    : 'bg-slate-50 text-slate-700 hover:bg-gov-50 hover:text-gov-800'
                }`}
              >
                {formatTimeHHgmm(t)}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
