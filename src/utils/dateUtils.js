/**
 * Tiện ích xử lý ngày tháng chuẩn hành chính Việt Nam:
 *  - Ngày: dd/MM/yyyy
 *  - Giờ: HHgmm (ví dụ: 08g00, 14g30)
 *  - Tuần ISO (Thứ Hai -> Chủ nhật)
 */

export const VN_WEEKDAYS = [
  'Chủ nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
];

export const SESSION_LABELS = {
  morning: 'Sáng',
  afternoon: 'Chiều',
  evening: 'Tối',
};

export const SESSION_ORDER = {
  morning: 1,
  afternoon: 2,
  evening: 3,
};

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatDateVn(isoDateStr) {
  if (!isoDateStr) return '';
  const [y, m, d] = isoDateStr.split('-');
  if (!y || !m || !d) return isoDateStr;
  return `${pad2(d)}/${pad2(m)}/${y}`;
}

/**
 * Trả về ngày hôm nay dạng YYYY-MM-DD theo múi giờ địa phương Việt Nam (tránh lệch ngày UTC trước 7g sáng).
 */
export function getTodayIsoVn() {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

/**
 * Phân tích chuỗi ngày Việt Nam (dd/MM/yyyy, dd-MM-yyyy, ddMMyyyy) về chuẩn nội bộ YYYY-MM-DD.
 * Trả về null nếu không hợp lệ.
 */
export function parseDateVnToIso(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  let d;
  let m;
  let y;
  const sepMatch = raw.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/);
  if (sepMatch) {
    d = Number(sepMatch[1]);
    m = Number(sepMatch[2]);
    y = Number(sepMatch[3]);
  } else if (/^\d{8}$/.test(raw)) {
    d = Number(raw.slice(0, 2));
    m = Number(raw.slice(2, 4));
    y = Number(raw.slice(4, 8));
  } else {
    return null;
  }
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const check = new Date(y, m - 1, d);
  if (check.getFullYear() !== y || check.getMonth() !== m - 1 || check.getDate() !== d) {
    return null;
  }
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

export function formatTimeHHgmm(hhmm) {
  if (!hhmm) return '';
  const clean = String(hhmm).trim();
  if (clean.includes('g')) return clean;
  const [h, m] = clean.split(':');
  return `${pad2(h)}g${pad2(m || '00')}`;
}

export function parseHHgmmToHHmm(label) {
  if (!label) return '08:00';
  const clean = String(label).replace('g', ':');
  const [h, m] = clean.split(':');
  return `${pad2(h || '08')}:${pad2(m || '00')}`;
}

export function formatTimestampVn(ts) {
  if (!ts) return '';
  const d = ts?.toDate ? ts.toDate() : new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} ${pad2(d.getHours())}g${pad2(d.getMinutes())}`;
}

export function getWeekdayNameVn(isoDateStr) {
  const [y, m, d] = isoDateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return VN_WEEKDAYS[dt.getDay()];
}

export function getIsoWeekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${pad2(weekNo)}`;
}

/**
 * Trả về mảng 7 ngày (Thứ Hai -> Chủ nhật) từ weekKey dạng '2026-W51'.
 */
export function getWeekDaysFromKey(weekKey) {
  const [yearStr, wStr] = weekKey.split('-W');
  const year = Number(yearStr);
  const week = Number(wStr);

  // Ngày 4 tháng 1 luôn thuộc tuần 1 ISO
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7;
  const mondayWeek1 = new Date(Date.UTC(year, 0, 4 - (jan4Day - 1)));
  const monday = new Date(mondayWeek1.getTime() + (week - 1) * 7 * 86400000);

  const days = [];
  for (let i = 0; i < 7; i++) {
    const dt = new Date(monday.getTime() + i * 86400000);
    const iso = `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
    days.push({
      iso,
      vnDate: formatDateVn(iso),
      weekday: VN_WEEKDAYS[dt.getUTCDay()],
      isWeekend: i >= 5,
      isSaturday: i === 5,
      isSunday: i === 6,
    });
  }
  return days;
}

export function shiftWeekKey(weekKey, deltaWeeks) {
  const days = getWeekDaysFromKey(weekKey);
  const [y, m, d] = days[0].iso.split('-').map(Number);
  const shifted = new Date(y, m - 1, d + deltaWeeks * 7);
  return getIsoWeekKey(shifted);
}

/**
 * Tạo chuỗi ISO theo múi giờ Việt Nam (+07:00) từ ngày YYYY-MM-DD và giờ HH:mm.
 */
export function buildVnIsoDateTime(dateStr, hhmm) {
  const clean = parseHHgmmToHHmm(hhmm);
  return `${dateStr}T${clean}:00+07:00`;
}

export function inferSessionFromTime(hhmm) {
  const hour = Number(parseHHgmmToHHmm(hhmm).split(':')[0]);
  if (hour < 12) return 'morning';
  if (hour < 18) return 'afternoon';
  return 'evening';
}
