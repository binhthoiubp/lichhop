import * as XLSX from 'xlsx';
import { isValidVnPhone10 } from './phoneMask.js';

export const STAFF_GROUP_OPTIONS = [
  { code: 'ubnd_leader', label: 'Lãnh đạo UBND phường', aliases: ['lanh dao ubnd', 'lanh dao ubnd phuong', 'ubnd', 'ubnd_leader'] },
  { code: 'vp_leader', label: 'Lãnh đạo Văn phòng', aliases: ['lanh dao van phong', 'lanh dao vp', 'vp_leader'] },
  { code: 'ttpvhcc_leader', label: 'Lãnh đạo TTPVHCC', aliases: ['lanh dao ttpvhcc', 'lanh dao trung tam', 'ttpvhcc_leader'] },
  { code: 'ncth_vp_staff', label: 'Chuyên viên Văn phòng (Tổ NCTH)', aliases: ['chuyen vien van phong', 'chuyen vien vp', 'to ncth', 'ncth', 'ncth_vp_staff'] },
  { code: 'ttpvhcc_staff', label: 'Chuyên viên TTPVHCC', aliases: ['chuyen vien ttpvhcc', 'chuyen vien trung tam', 'ttpvhcc_staff'] },
  { code: 'specialist_other', label: 'Chuyên viên phòng chuyên môn khác', aliases: ['chuyen vien phong chuyen mon khac', 'chuyen vien phong khac', 'cong chuc', 'chuyen vien', 'specialist_other'] },
  { code: 'other_unit', label: 'Phòng chuyên môn khác', aliases: ['phong chuyen mon khac', 'phong ban khac', 'khac', 'other_unit', 'don vi khac'] },
];

export const NEIGHBORHOOD_ROLE_OPTIONS = [
  { code: 'bi_thu', label: 'Bí thư Chi bộ', aliases: ['bi thu', 'bi thu chi bo', 'btcb', 'bi_thu'] },
  { code: 'truong_kp', label: 'Trưởng Khu phố', aliases: ['truong khu pho', 'truong kp', 'tkp', 'truong_kp'] },
  { code: 'truong_ban_ctmt', label: 'Trưởng Ban công tác MTTQ', aliases: ['truong ban cong tac mat tran', 'truong ban cong tac mttq', 'truong ban ctmt', 'truong bctmttq', 'bctmttq', 'ctmt', 'mat tran', 'mttq', 'truong_ban_ctmt'] },
];

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function normalizeKey(str) {
  return String(str || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function normalizeVnPhoneFromExcel(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return '';
  // Excel thường tự xóa số 0 đầu tiên (VD: 0901234567 -> 901234567)
  if (digits.length === 9 && /^[35789]/.test(digits)) {
    return `0${digits}`;
  }
  return digits;
}

export function resolveStaffGroup(raw) {
  const cleaned = stripAccents(raw);
  if (!cleaned) return 'other_unit';
  for (const opt of STAFF_GROUP_OPTIONS) {
    if (cleaned === opt.code || cleaned === stripAccents(opt.label)) return opt.code;
    if (opt.aliases.some((a) => cleaned === a || cleaned.includes(a))) return opt.code;
  }
  return null;
}

function parseBoolLeader(raw, staffGroup) {
  const cleaned = stripAccents(raw);
  if (!cleaned) {
    return ['ubnd_leader', 'vp_leader', 'ttpvhcc_leader'].includes(staffGroup);
  }
  if (['co', 'yes', 'true', '1', 'x', 'y'].includes(cleaned)) return true;
  if (['khong', 'no', 'false', '0'].includes(cleaned)) return false;
  return ['ubnd_leader', 'vp_leader', 'ttpvhcc_leader'].includes(staffGroup);
}

/**
 * Tạo Workbook Excel mẫu để nhập danh mục Cán bộ / Lãnh đạo.
 * Dùng chung được cho cả trình duyệt (tải xuống) và Node script.
 */
export function buildStaffTemplateWorkbook(units = []) {
  const wb = XLSX.utils.book_new();

  // ===== SHEET 1: DANH SÁCH CÁN BỘ =====
  const headers = [
    'STT',
    'Họ và tên (*)',
    'Chức danh viết tắt (*)',
    'Chức danh đầy đủ (*)',
    'Mã đơn vị',
    'Nhóm chức vụ',
    'Số điện thoại',
    'Kiểm tra trùng lịch LĐ',
  ];

  const sampleRows = [
    [1, 'Nguyễn Văn A (Mẫu)', 'CT.UBND', 'Phó Bí thư Đảng ủy, Chủ tịch UBND phường', 'VP', 'Lãnh đạo UBND phường', '0901000001', 'Có'],
    [2, 'Trần Văn B (Mẫu)', 'PCT.UBND', 'UVBTVĐU, Phó Chủ tịch UBND phường', 'VP', 'Lãnh đạo UBND phường', '0901000002', 'Có'],
    [3, 'Lê Thị C (Mẫu)', 'CVP', 'Chánh Văn phòng HĐND và UBND phường', 'VP', 'Lãnh đạo Văn phòng', '0901000003', 'Có'],
    [4, 'Phạm Văn D (Mẫu)', 'GĐ.TTPVHCC', 'Giám đốc Trung tâm Phục vụ Hành chính công', 'TTPVHCC', 'Lãnh đạo TTPVHCC', '0901000004', 'Có'],
    [5, 'Huỳnh Thị E (Mẫu)', 'CV.VP', 'Chuyên viên Văn phòng HĐND và UBND', 'VP', 'Chuyên viên Văn phòng (Tổ NCTH)', '0901000005', 'Không'],
    [6, 'Võ Văn F (Mẫu)', 'TP.VHXH', 'Trưởng phòng Văn hóa - Xã hội', 'VHXH', 'Phòng chuyên môn khác', '0901000006', 'Không'],
  ];

  const wsData = [headers, ...sampleRows];
  const ws = XLSX.utils.aoa_to_sheet(wsData);

  // Định dạng cột Số điện thoại (cột G - index 6) dạng Text '@' để Excel không cắt mất số 0 đầu
  for (let r = 1; r <= sampleRows.length + 50; r++) {
    const addr = XLSX.utils.encode_cell({ r, c: 6 });
    if (ws[addr]) {
      ws[addr].t = 's';
      ws[addr].z = '@';
    }
  }

  ws['!cols'] = [
    { wch: 7 },  // STT
    { wch: 26 }, // Họ và tên
    { wch: 20 }, // Viết tắt
    { wch: 44 }, // Đầy đủ
    { wch: 15 }, // Mã đơn vị
    { wch: 30 }, // Nhóm chức vụ
    { wch: 16 }, // SĐT
    { wch: 22 }, // Kiểm tra trùng lịch
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'Danh_sach_Can_bo');

  // ===== SHEET 2: HƯỚNG DẪN & MÃ HỢP LỆ =====
  const guideRows = [
    ['HƯỚNG DẪN NHẬP FILE EXCEL DANH MỤC CÁN BỘ / LÃNH ĐẠO'],
    ['1. Nhập dữ liệu tại sheet "Danh_sach_Can_bo" (xóa 6 dòng mẫu trước khi nhập danh sách thật).'],
    ['2. Các cột đánh dấu (*) là bắt buộc: Họ và tên, Chức danh viết tắt (hiển thị Lịch tuần), Chức danh đầy đủ (hiển thị Giấy mời).'],
    ['3. Cột STT có thể để trống: hệ thống tự động xếp theo cấp bậc hành chính (CT.UBND -> PCT.UBND -> Chánh VP -> Phó CVP -> GĐ TTPVHCC -> Chuyên viên).'],
    ['4. Cột Số điện thoại: đúng 10 chữ số Việt Nam (VD: 0901234567). Không được trùng SĐT giữa 2 cán bộ khác nhau.'],
    ['5. Cột Nhóm chức vụ: có thể nhập tên tiếng Việt hoặc mã tiếng Anh theo bảng bên dưới.'],
    [''],
    ['BẢNG MÃ NHÓM CHỨC VỤ HỢP LỆ', 'Tên tiếng Việt (nhập trực tiếp được)', 'Ghi chú lọc tự động'],
    ['ubnd_leader', 'Lãnh đạo UBND phường', 'Hiện trong mục Trực Lãnh đạo UBND cuối tuần & kiểm tra trùng lịch'],
    ['vp_leader', 'Lãnh đạo Văn phòng', 'Hiện trong Trực LĐ VP cuối tuần & LĐ ký hồ sơ TTHC sáng Thứ 7'],
    ['ttpvhcc_leader', 'Lãnh đạo TTPVHCC', 'Hiện trong LĐ ký hồ sơ TTHC sáng Thứ 7'],
    ['ncth_vp_staff', 'Chuyên viên Văn phòng (Tổ NCTH)', 'Hiện trong Tổ NCTH trực cuối tuần & Chuyên viên TTHC sáng Thứ 7'],
    ['ttpvhcc_staff', 'Chuyên viên TTPVHCC', 'Hiện trong Chuyên viên tiếp nhận/trả kết quả TTHC sáng Thứ 7'],
    ['other_unit', 'Phòng chuyên môn khác', 'Cán bộ, công chức các phòng chuyên môn / đơn vị trực thuộc'],
    [''],
    ['DANH SÁCH MÃ ĐƠN VỊ HIỆN CÓ TRONG HỆ THỐNG', 'Tên đầy đủ đơn vị', 'Tên viết tắt'],
  ];

  const unitList =
    Array.isArray(units) && units.length > 0
      ? units
      : [
          { code: 'VP', name: 'Văn phòng HĐND và UBND', shortName: 'VP.HĐND&UBND' },
          { code: 'VHXH', name: 'Phòng Văn hóa - Xã hội', shortName: 'Phòng VHXH' },
          { code: 'KTHTDT', name: 'Phòng Kinh tế, Hạ tầng và Đô thị', shortName: 'Phòng KTHTĐT' },
          { code: 'TTPVHCC', name: 'Trung tâm Phục vụ Hành chính công', shortName: 'TTPVHCC' },
        ];

  unitList.forEach((u) => {
    guideRows.push([u.code || '', u.name || '', u.shortName || '']);
  });

  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 42 }, { wch: 42 }, { wch: 52 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Huong_dan_va_Ma');

  return wb;
}

export function downloadStaffImportTemplate(units = []) {
  const wb = buildStaffTemplateWorkbook(units);
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Mau_Import_Can_Bo_Lanh_Dao.xlsx';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function findColumnIndex(headersNorm, candidates) {
  for (const cand of candidates) {
    const idx = headersNorm.findIndex((h) => h === cand || h.includes(cand));
    if (idx !== -1) return idx;
  }
  return -1;
}

/**
 * Đọc & kiểm tra hợp lệ toàn bộ dòng trong file Excel (.xlsx / .xls / .csv) trước khi Import.
 */
export async function parseStaffExcelFile(file, { units = [], existingStaff = [], privatePhones = {} } = {}) {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', raw: false });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('File Excel không có trang tính (sheet) nào.');
  }

  const ws = wb.Sheets[firstSheetName];
  const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', blankrows: false });
  if (!matrix || matrix.length < 2) {
    throw new Error('File Excel chưa có dữ liệu (cần ít nhất 1 dòng tiêu đề và 1 dòng cán bộ).');
  }

  // Tìm dòng tiêu đề trong 5 dòng đầu tiên
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(5, matrix.length); i++) {
    const rowNorm = matrix[i].map(stripAccents);
    if (rowNorm.some((c) => c.includes('ho va ten') || c.includes('ho ten'))) {
      headerRowIdx = i;
      break;
    }
  }

  const headersNorm = matrix[headerRowIdx].map(stripAccents);
  const colMap = {
    order: findColumnIndex(headersNorm, ['stt', 'thu tu']),
    fullName: findColumnIndex(headersNorm, ['ho va ten', 'ho ten', 'fullname']),
    shortTitle: findColumnIndex(headersNorm, ['chuc danh viet tat', 'viet tat', 'shorttitle']),
    fullTitle: findColumnIndex(headersNorm, ['chuc danh day du', 'day du', 'fulltitle']),
    unit: findColumnIndex(headersNorm, ['ma don vi', 'don vi']),
    staffGroup: findColumnIndex(headersNorm, ['nhom chuc vu', 'nhom', 'staffgroup']),
    phone: findColumnIndex(headersNorm, ['so dien thoai', 'sdt', 'dien thoai', 'phone']),
    isLeader: findColumnIndex(headersNorm, ['kiem tra trung lich', 'trung lich', 'isleader']),
  };

  if (colMap.fullName === -1 || colMap.shortTitle === -1 || colMap.fullTitle === -1) {
    throw new Error(
      'Không nhận diện được các cột bắt buộc ("Họ và tên", "Chức danh viết tắt", "Chức danh đầy đủ"). Vui lòng dùng đúng File Excel mẫu.'
    );
  }

  // Tạo map tra cứu nhanh dữ liệu hiện có trong hệ thống
  const existingByPhone = new Map();
  Object.entries(privatePhones || {}).forEach(([sid, p]) => {
    const cleanP = String(p || '').replace(/\D/g, '');
    if (cleanP) existingByPhone.set(cleanP, sid);
  });

  const existingByNameTitle = new Map();
  const existingById = new Map();
  existingStaff.forEach((s) => {
    existingById.set(s.id, s);
    existingByNameTitle.set(`${normalizeKey(s.fullName)}|${normalizeKey(s.shortTitle)}`, s.id);
  });

  const seenPhonesInFile = new Map();
  const seenNameTitleInFile = new Map();

  const rows = [];
  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const rawRow = matrix[r];
    if (!rawRow || rawRow.every((cell) => String(cell ?? '').trim() === '')) continue;

    const excelRowNum = r + 1;
    const getCell = (idx) => (idx >= 0 ? String(rawRow[idx] ?? '').trim() : '');

    const fullName = getCell(colMap.fullName);
    const shortTitle = getCell(colMap.shortTitle);
    const fullTitle = getCell(colMap.fullTitle);
    const rawOrder = getCell(colMap.order);
    const rawUnit = getCell(colMap.unit);
    const rawGroup = getCell(colMap.staffGroup);
    const rawPhone = getCell(colMap.phone);
    const rawLeader = getCell(colMap.isLeader);

    const issues = [];
    const warnings = [];

    if (!fullName) issues.push('Thiếu Họ và tên');
    if (!shortTitle) issues.push('Thiếu Chức danh viết tắt');
    if (!fullTitle) issues.push('Thiếu Chức danh đầy đủ');

    const staffGroup = resolveStaffGroup(rawGroup);
    if (!staffGroup) {
      issues.push(`Nhóm chức vụ "${rawGroup}" không hợp lệ (xem sheet Hướng dẫn)`);
    }

    const phone = normalizeVnPhoneFromExcel(rawPhone);
    if (phone && !isValidVnPhone10(phone)) {
      issues.push(`SĐT "${rawPhone}" không đúng 10 chữ số Việt Nam`);
    } else if (rawPhone && phone !== rawPhone.replace(/\D/g, '')) {
      warnings.push(`Đã tự khôi phục số 0 đầu SĐT (${phone})`);
    }

    // Khớp đơn vị theo Mã / Tên / Viết tắt
    let unitId = null;
    let unitName = '';
    if (rawUnit) {
      const unitKey = normalizeKey(rawUnit);
      const matchedUnit = units.find(
        (u) =>
          normalizeKey(u.code) === unitKey ||
          normalizeKey(u.name) === unitKey ||
          normalizeKey(u.shortName) === unitKey
      );
      if (matchedUnit) {
        unitId = matchedUnit.id;
        unitName = matchedUnit.name;
      } else {
        unitName = rawUnit;
        warnings.push(`Chưa có đơn vị "${rawUnit}" trong tab Đơn vị (vẫn lưu tên chữ)`);
      }
    }

    // Kiểm tra trùng ngay trong cùng file Excel
    if (phone && isValidVnPhone10(phone)) {
      if (seenPhonesInFile.has(phone)) {
        issues.push(`Trùng SĐT ${phone} với dòng ${seenPhonesInFile.get(phone)} trong file`);
      } else {
        seenPhonesInFile.set(phone, excelRowNum);
      }
    }

    const nameTitleKey = `${normalizeKey(fullName)}|${normalizeKey(shortTitle)}`;
    if (fullName && shortTitle) {
      if (seenNameTitleInFile.has(nameTitleKey)) {
        issues.push(`Trùng Họ tên & Chức danh với dòng ${seenNameTitleInFile.get(nameTitleKey)} trong file`);
      } else {
        seenNameTitleInFile.set(nameTitleKey, excelRowNum);
      }
    }

    // Kiểm tra trùng với dữ liệu đã có trong hệ thống
    let matchedStaffId = null;
    let matchReason = '';
    if (phone && existingByPhone.has(phone)) {
      matchedStaffId = existingByPhone.get(phone);
      const ex = existingById.get(matchedStaffId);
      matchReason = `Trùng SĐT với "${ex?.fullName || matchedStaffId}" đã có`;
    } else if (fullName && shortTitle && existingByNameTitle.has(nameTitleKey)) {
      matchedStaffId = existingByNameTitle.get(nameTitleKey);
      matchReason = 'Cán bộ đã tồn tại (trùng Họ tên & Chức danh viết tắt)';
    }

    const parsedOrder = rawOrder && Number(rawOrder) > 0 ? Math.floor(Number(rawOrder)) : null;
    const isLeader = parseBoolLeader(rawLeader, staffGroup || 'other_unit');

    let status = 'valid';
    if (issues.length > 0) status = 'error';
    else if (matchedStaffId) status = 'duplicate_existing';

    rows.push({
      rowNumber: excelRowNum,
      status,
      matchedStaffId,
      matchReason,
      issues,
      warnings,
      data: {
        order: parsedOrder,
        fullName,
        shortTitle,
        fullTitle,
        unitId,
        unitName,
        staffGroup: staffGroup || 'other_unit',
        phone,
        isLeader,
      },
    });
  }

  const summary = {
    total: rows.length,
    validNew: rows.filter((r) => r.status === 'valid').length,
    existingMatches: rows.filter((r) => r.status === 'duplicate_existing').length,
    errors: rows.filter((r) => r.status === 'error').length,
  };

  return { rows, summary };
}

/**
 * Tải file Excel mẫu riêng cho Tab Công chức / Chuyên viên.
 */
export function downloadSpecialistImportTemplate(units = []) {
  const wb = XLSX.utils.book_new();
  const headers = [
    'STT',
    'Họ và tên (*)',
    'Chức danh viết tắt (*)',
    'Chức danh đầy đủ (*)',
    'Mã đơn vị',
    'Nhóm chức vụ',
    'Số điện thoại',
  ];
  const sampleRows = [
    [1, 'Nguyễn Thị A (Mẫu)', 'CV.VP', 'Chuyên viên Văn phòng HĐND và UBND', 'VP', 'Chuyên viên Văn phòng (Tổ NCTH)', '0902000001'],
    [2, 'Trần Văn B (Mẫu)', 'CV.TTPVHCC', 'Chuyên viên Trung tâm Phục vụ Hành chính công', 'TTPVHCC', 'Chuyên viên TTPVHCC', '0902000002'],
    [3, 'Lê Thị C (Mẫu)', 'CV.VHXH', 'Chuyên viên Phòng Văn hóa - Xã hội', 'VHXH', 'Chuyên viên phòng chuyên môn khác', '0902000003'],
  ];
  const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
  for (let r = 1; r <= sampleRows.length + 50; r++) {
    const addr = XLSX.utils.encode_cell({ r, c: 6 });
    if (ws[addr]) {
      ws[addr].t = 's';
      ws[addr].z = '@';
    }
  }
  ws['!cols'] = [{ wch: 7 }, { wch: 26 }, { wch: 18 }, { wch: 44 }, { wch: 14 }, { wch: 32 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Danh_sach_Cong_chuc');

  const guide = [
    ['HƯỚNG DẪN IMPORT DANH SÁCH CÔNG CHỨC / CHUYÊN VIÊN'],
    ['Nhóm chức vụ hợp lệ cho Chuyên viên:', 'Tên tiếng Việt', 'Ghi chú'],
    ['ncth_vp_staff', 'Chuyên viên Văn phòng (Tổ NCTH)', 'Tự hiện trong Tổ NCTH cuối tuần & Sáng T7 TTHC'],
    ['ttpvhcc_staff', 'Chuyên viên TTPVHCC', 'Tự hiện trong Chuyên viên tiếp nhận/trả kết quả Sáng T7 TTHC'],
    ['specialist_other', 'Chuyên viên phòng chuyên môn khác', 'Chuyên viên các phòng chuyên môn khác'],
    [''],
    ['Mã đơn vị hiện có', 'Tên đầy đủ đơn vị', 'Viết tắt'],
    ...(units || []).map((u) => [u.code || '', u.name || '', u.shortName || '']),
  ];
  const wsGuide = XLSX.utils.aoa_to_sheet(guide);
  wsGuide['!cols'] = [{ wch: 34 }, { wch: 38 }, { wch: 48 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Huong_dan_va_Ma');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Mau_Import_Cong_Chuc_Chuyen_Vien.xlsx';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function resolveNeighborhoodRole(raw) {
  const cleaned = stripAccents(raw);
  if (!cleaned) return null;
  for (const opt of NEIGHBORHOOD_ROLE_OPTIONS) {
    if (cleaned === opt.code || cleaned === stripAccents(opt.label)) return opt.code;
    if (opt.aliases.some((a) => cleaned === a || cleaned.includes(a))) return opt.code;
  }
  return null;
}

/**
 * Tải file Excel mẫu gọn 15 dòng (mỗi dòng = 1 Khu phố với đủ 3 chức danh: Bí thư Chi bộ, Trưởng Khu phố, Trưởng Ban CT MTTQ).
 */
export function downloadNeighborhoodOfficialsTemplate(neighborhoods = []) {
  const wb = XLSX.utils.book_new();
  const headers = [
    'STT',
    'Khu phố (*)',
    'Bí thư Chi bộ',
    'SĐT Bí thư',
    'Trưởng Khu phố',
    'SĐT Trưởng KP',
    'Trưởng Ban công tác MTTQ',
    'SĐT Trưởng Ban CT MTTQ',
  ];

  const nbSource =
    neighborhoods.length > 0
      ? neighborhoods
      : Array.from({ length: 15 }, (_, i) => ({ name: `Khu phố ${i + 1}`, code: `KP${i + 1}` }));

  const sampleRows = nbSource.map((n, idx) => [
    idx + 1,
    n.name,
    idx === 0 ? 'Nguyễn Văn A (Mẫu)' : '',
    idx === 0 ? '0903000001' : '',
    idx === 0 ? 'Trần Văn B (Mẫu)' : '',
    idx === 0 ? '0903000002' : '',
    idx === 0 ? 'Lê Thị C (Mẫu)' : '',
    idx === 0 ? '0903000003' : '',
  ]);

  const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
  for (let r = 1; r <= sampleRows.length + 30; r++) {
    [3, 5, 7].forEach((c) => {
      const addr = XLSX.utils.encode_cell({ r, c });
      if (ws[addr]) {
        ws[addr].t = 's';
        ws[addr].z = '@';
      }
    });
  }
  ws['!cols'] = [
    { wch: 6 },
    { wch: 15 },
    { wch: 24 },
    { wch: 14 },
    { wch: 24 },
    { wch: 14 },
    { wch: 26 },
    { wch: 16 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Danh_sach_15_Khu_pho');

  const guide = [
    ['HƯỚNG DẪN IMPORT DANH SÁCH 15 KHU PHỐ (BÍ THƯ CHI BỘ, TRƯỞNG KHU PHỐ, TRƯỞNG BAN CT MTTQ)'],
    ['1. Mỗi dòng tương ứng 1 Khu phố (đã tạo sẵn từ Khu phố 1 đến Khu phố 15).'],
    ['2. Điền Họ và tên và SĐT (10 chữ số) vào đúng cột chức danh tương ứng; cột nào chưa có người thì để trống.'],
    ['3. Nhớ bấm "Khởi tạo nhanh 15 Khu phố" trong tab Khu phố trước khi Import nếu hệ thống chưa có 15 Khu phố.'],
  ];
  const wsGuide = XLSX.utils.aoa_to_sheet(guide);
  wsGuide['!cols'] = [{ wch: 90 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Huong_dan');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Mau_Import_15_Khu_Pho.xlsx';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Đọc & kiểm tra hợp lệ file Excel Cán bộ Khu phố (tự động nhận diện cả mẫu ngang 15 dòng/15 KP lẫn mẫu dọc).
 */
export async function parseNeighborhoodOfficialsExcel(file, { neighborhoods = [], existingOfficials = [] } = {}) {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', raw: false });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) throw new Error('File Excel không có trang tính nào.');

  const matrix = XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { header: 1, defval: '', blankrows: false });
  if (!matrix || matrix.length < 2) throw new Error('File Excel chưa có dữ liệu.');

  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(5, matrix.length); i++) {
    const rowNorm = matrix[i].map(stripAccents);
    if (rowNorm.some((c) => c.includes('khu pho') || c.includes('bi thu') || c.includes('ho va ten'))) {
      headerRowIdx = i;
      break;
    }
  }
  const headersNorm = matrix[headerRowIdx].map(stripAccents);

  const isWideFormat =
    headersNorm.some((h) => h.includes('bi thu')) && headersNorm.some((h) => h.includes('truong khu pho') || h.includes('truong kp'));

  // Chuyển đổi về danh sách bản ghi chuẩn { rowNum, rawNb, rawRole, fullName, rawPhone }
  const extracted = [];
  if (isWideFormat) {
    const colNb = findColumnIndex(headersNorm, ['khu pho', 'ma khu pho', 'kp']);
    const colBiThu = findColumnIndex(headersNorm, ['bi thu chi bo', 'bi thu']);
    const colBiThuPhone = findColumnIndex(headersNorm, ['sdt bi thu', 'dien thoai bi thu']);
    const colTruongKp = findColumnIndex(headersNorm, ['truong khu pho', 'truong kp']);
    const colTruongKpPhone = findColumnIndex(headersNorm, ['sdt truong kp', 'sdt truong khu pho']);
    const colCtmt = findColumnIndex(headersNorm, ['truong ban cong tac', 'truong ban ct', 'bctmttq', 'mttq', 'mat tran']);
    const colCtmtPhone = findColumnIndex(headersNorm, ['sdt truong ban', 'sdt ctmt', 'sdt mttq']);

    for (let r = headerRowIdx + 1; r < matrix.length; r++) {
      const rawRow = matrix[r];
      if (!rawRow || rawRow.every((c) => String(c ?? '').trim() === '')) continue;
      const getC = (idx) => (idx >= 0 ? String(rawRow[idx] ?? '').trim() : '');
      const rawNb = getC(colNb);
      const triplets = [
        { rawRole: 'bi_thu', fullName: getC(colBiThu), rawPhone: getC(colBiThuPhone) },
        { rawRole: 'truong_kp', fullName: getC(colTruongKp), rawPhone: getC(colTruongKpPhone) },
        { rawRole: 'truong_ban_ctmt', fullName: getC(colCtmt), rawPhone: getC(colCtmtPhone) },
      ];
      triplets.forEach((t) => {
        if (t.fullName || t.rawPhone) {
          extracted.push({ rowNum: r + 1, rawNb, ...t });
        }
      });
    }
  } else {
    const colMap = {
      neighborhood: findColumnIndex(headersNorm, ['khu pho', 'ma khu pho', 'kp']),
      role: findColumnIndex(headersNorm, ['chuc danh', 'chuc vu', 'vai tro']),
      fullName: findColumnIndex(headersNorm, ['ho va ten', 'ho ten']),
      phone: findColumnIndex(headersNorm, ['so dien thoai', 'sdt', 'dien thoai']),
    };
    if (colMap.neighborhood === -1 || colMap.role === -1 || colMap.fullName === -1) {
      throw new Error('Không nhận diện được các cột chuẩn. Vui lòng dùng đúng File Excel mẫu 15 Khu phố.');
    }
    for (let r = headerRowIdx + 1; r < matrix.length; r++) {
      const rawRow = matrix[r];
      if (!rawRow || rawRow.every((c) => String(c ?? '').trim() === '')) continue;
      const getC = (idx) => (idx >= 0 ? String(rawRow[idx] ?? '').trim() : '');
      extracted.push({
        rowNum: r + 1,
        rawNb: getC(colMap.neighborhood),
        rawRole: getC(colMap.role),
        fullName: getC(colMap.fullName),
        rawPhone: getC(colMap.phone),
      });
    }
  }

  const existingByPhone = new Map();
  const existingByNbRole = new Map();
  existingOfficials.forEach((o) => {
    const p = String(o.phone || '').replace(/\D/g, '');
    if (p) existingByPhone.set(p, o);
    if (o.neighborhoodId && o.roleType) existingByNbRole.set(`${o.neighborhoodId}|${o.roleType}`, o);
  });

  const seenPhone = new Map();
  const seenNbRole = new Map();
  const rows = [];

  extracted.forEach(({ rowNum, rawNb, rawRole, fullName, rawPhone }) => {
    const issues = [];
    const warnings = [];
    if (!fullName) issues.push('Thiếu Họ và tên');

    const nbKey = normalizeKey(rawNb);
    const matchedNb = neighborhoods.find(
      (n) => normalizeKey(n.code) === nbKey || normalizeKey(n.name) === nbKey || String(n.order || '') === rawNb
    );
    if (!matchedNb) {
      issues.push(`Không tìm thấy "${rawNb}" trong danh sách Khu phố (hãy bấm Khởi tạo 15 Khu phố trước)`);
    }

    const roleType = resolveNeighborhoodRole(rawRole);
    const roleObj = NEIGHBORHOOD_ROLE_OPTIONS.find((x) => x.code === roleType);
    if (!roleType) {
      issues.push(`Chức danh "${rawRole}" không hợp lệ`);
    }

    const phone = normalizeVnPhoneFromExcel(rawPhone);
    if (phone && !isValidVnPhone10(phone)) {
      issues.push(`SĐT "${rawPhone}" không đúng 10 chữ số`);
    } else if (rawPhone && phone !== rawPhone.replace(/\D/g, '')) {
      warnings.push(`Đã tự khôi phục số 0 đầu (${phone})`);
    }

    if (phone && isValidVnPhone10(phone)) {
      if (seenPhone.has(phone)) issues.push(`Trùng SĐT với dòng ${seenPhone.get(phone)} trong file`);
      else seenPhone.set(phone, rowNum);
    }

    const nbRoleKey = matchedNb && roleType ? `${matchedNb.id}|${roleType}` : '';
    if (nbRoleKey) {
      if (seenNbRole.has(nbRoleKey)) issues.push(`Trùng chức danh ${matchedNb.name} với dòng ${seenNbRole.get(nbRoleKey)} trong file`);
      else seenNbRole.set(nbRoleKey, rowNum);
    }

    let matchReason = '';
    let matchedId = null;
    if (phone && existingByPhone.has(phone)) {
      const ex = existingByPhone.get(phone);
      matchedId = ex.id;
      matchReason = `Trùng SĐT với "${ex.fullName}" (${ex.neighborhoodName})`;
    } else if (nbRoleKey && existingByNbRole.has(nbRoleKey)) {
      const ex = existingByNbRole.get(nbRoleKey);
      matchedId = ex.id;
      matchReason = `${ex.neighborhoodName} đã có ${ex.roleLabel}: "${ex.fullName}"`;
    }

    let status = 'valid';
    if (issues.length > 0) status = 'error';
    else if (matchedId) status = 'duplicate_existing';

    rows.push({
      rowNumber: `${rowNum}-${roleType || 'x'}`,
      displayRow: rowNum,
      status,
      matchReason,
      issues,
      warnings,
      data: {
        neighborhoodId: matchedNb?.id || null,
        neighborhoodName: matchedNb?.name || rawNb,
        roleType: roleType || '',
        roleLabel: roleObj?.label || rawRole,
        fullName,
        phone,
      },
    });
  });

  return {
    rows,
    summary: {
      total: rows.length,
      validNew: rows.filter((r) => r.status === 'valid').length,
      existingMatches: rows.filter((r) => r.status === 'duplicate_existing').length,
      errors: rows.filter((r) => r.status === 'error').length,
    },
  };
}
