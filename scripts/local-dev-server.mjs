import http from 'http';
import crypto from 'crypto';
import { sortStaffAutoAfterImport } from '../api/_lib/staffSort.js';
import * as OTPAuth from 'otpauth';

const PORT = Number(process.env.LOCAL_API_PORT || 3000);
const STEP_MS = 30 * 1000;

/**
 * Tạo 1 tệp PDF hợp lệ tối thiểu (hiển thị thật trên PDF.js và trình duyệt) dùng làm tài liệu mẫu cục bộ.
 */
function buildSamplePdfBuffer(titleAscii = 'TAI LIEU HOP KHONG GIAY - UBND PHUONG BINH THOI') {
  const safeText = titleAscii.replace(/[()\\]/g, '');
  const stream = `BT\n/F1 16 Tf\n50 750 Td\n(${safeText}) Tj\n0 -30 Td\n/F1 12 Tf\n(Che do chay thu Local Sandbox - Ho tro xem truc tiep PDF.js va thu hoi khi dong cuoc hop.) Tj\n0 -24 Td\n(He thong Quan ly Lich cong tac tuan, Phong hop & Phong hop khong giay.) Tj\nET`;
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    `5 0 obj << /Length ${Buffer.byteLength(stream, 'utf8')} >> stream\n${stream}\nendstream endobj`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj + '\n';
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(pdf, 'utf8');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toIsoDate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function getIsoWeekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${pad2(weekNo)}`;
}

function getMondayOfCurrentWeek() {
  const now = new Date();
  const day = now.getDay() || 7;
  const mon = new Date(now);
  mon.setDate(now.getDate() - (day - 1));
  mon.setHours(0, 0, 0, 0);
  return mon;
}

function addDays(base, delta) {
  const d = new Date(base);
  d.setDate(d.getDate() + delta);
  return d;
}

function sha256Hex(v) {
  return crypto.createHash('sha256').update(String(v)).digest('hex');
}

function hmacSha256Hex(key, msg) {
  return crypto.createHmac('sha256', key).update(msg).digest('hex');
}

function maskPhone(phone) {
  const clean = String(phone || '').replace(/\D/g, '');
  if (clean.length !== 10) return clean;
  return `${clean.slice(0, 3)}****${clean.slice(7)}`;
}

function isValidVnPhone10(phone) {
  return /^0[35789]\d{8}$/.test(String(phone || '').trim());
}

function tsObj(ms = Date.now()) {
  return { __tsMs: ms };
}

function getMs(val) {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val.__tsMs === 'number') return val.__tsMs;
  const parsed = Date.parse(val);
  return Number.isNaN(parsed) ? 0 : parsed;
}

// ===== KHO DỮ LIỆU IN-MEMORY LOCAL SANDBOX =====
const store = new Map(); // path -> document object
const localFiles = new Map(); // fileId -> { buffer, mimeType, fileName }
const authPasswords = new Map(); // email -> { uid, password }

function setDoc(docPath, data, merge = false) {
  const prev = store.get(docPath) || {};
  store.set(docPath, merge ? { ...prev, ...data } : { ...data });
}

function getDoc(docPath) {
  return store.get(docPath) || null;
}

function deleteDoc(docPath) {
  store.delete(docPath);
}

function listCollection(colPath) {
  const prefix = `${colPath}/`;
  const results = [];
  for (const [k, v] of store.entries()) {
    if (!k.startsWith(prefix)) continue;
    const rest = k.slice(prefix.length);
    if (rest.includes('/')) continue; // Chỉ lấy direct children
    results.push({ id: rest, data: v });
  }
  return results;
}

function addAudit(actor, action, targetCollection, targetId, summary, reason = '') {
  const id = `log_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  setDoc(`audit_logs/${id}`, {
    action,
    actorUid: actor?.uid || 'system',
    actorName: actor?.fullName || actor?.email || 'Hệ thống',
    actorRole: actor?.role || 'system',
    targetCollection,
    targetId,
    summary,
    reason,
    ipAddress: '127.0.0.1 (Local)',
    createdAt: tsObj(Date.now()),
  });
}

function seedDemoData() {
  store.clear();
  localFiles.clear();
  authPasswords.clear();

  const now = new Date();
  const weekKey = getIsoWeekKey(now);
  const [yStr, wStr] = weekKey.split('-W');
  const mon = getMondayOfCurrentWeek();
  const thu = addDays(mon, 3);
  const sat = addDays(mon, 5);
  const sun = addDays(mon, 6);

  // 1. Cài đặt hệ thống
  setDoc('system_settings/default', {
    parentOrgName: 'ỦY BAN NHÂN DÂN THÀNH PHỐ HỒ CHÍ MINH',
    orgName: 'ỦY BAN NHÂN DÂN PHƯỜNG BÌNH THỚI',
    localityName: 'Bình Thới',
    defaultAddress: 'số 270 Bình Thới, phường Bình Thới, Thành phố Hồ Chí Minh',
    invitationSymbol: 'GM-UBND',
    defaultWeeklyReceivers: [
      'Đảng ủy phường;',
      'TT. HĐND, UBND, UBMTTQVN phường;',
      'Các phòng, ban chuyên môn thuộc phường;',
      'Công an, Quân sự phường;',
      'Lưu: VT.',
    ],
    driveRootFolderId: 'LOCAL_SANDBOX_DRIVE_FOLDER',
    attendanceWindowBeforeMin: 30,
    attendanceWindowAfterMin: 20,
    updatedAt: tsObj(),
  });

  // 2. Đơn vị
  const units = [
    { id: 'unit_vp', code: 'VP', name: 'Văn phòng HĐND và UBND', shortName: 'VP.HĐND&UBND', order: 1 },
    { id: 'unit_vhxh', code: 'VHXH', name: 'Phòng Văn hóa - Xã hội', shortName: 'Phòng VHXH', order: 2 },
    { id: 'unit_kthtdt', code: 'KTHTDT', name: 'Phòng Kinh tế, Hạ tầng và Đô thị', shortName: 'Phòng KTHTĐT', order: 3 },
    { id: 'unit_ttpvhcc', code: 'TTPVHCC', name: 'Trung tâm Phục vụ Hành chính công', shortName: 'TTPVHCC', order: 4 },
  ];
  units.forEach((u) => setDoc(`master_units/${u.id}`, { ...u, isInternalUnit: true, isActive: true }));

  // 3. Phòng họp & Địa điểm
  const locations = [
    {
      id: 'room_1',
      name: 'Phòng họp 1',
      type: 'internal_room',
      address: 'số 270 Bình Thới, phường Bình Thới, Thành phố Hồ Chí Minh',
      capacity: 50,
      order: 1,
    },
    {
      id: 'room_2',
      name: 'Phòng họp 2',
      type: 'internal_room',
      address: 'số 270 Bình Thới, phường Bình Thới, Thành phố Hồ Chí Minh',
      capacity: 25,
      order: 2,
    },
    {
      id: 'room_tiepdan',
      name: 'Phòng Tiếp công dân',
      type: 'internal_room',
      address: 'số 270 Bình Thới, phường Bình Thới, Thành phố Hồ Chí Minh',
      capacity: 15,
      order: 3,
    },
    {
      id: 'ext_ubnd_tp',
      name: 'Hội trường UBND TP.HCM',
      type: 'external_location',
      address: '86 Lê Thánh Tôn, Quận 1, TP.HCM',
      capacity: 200,
      order: 4,
    },
  ];
  locations.forEach((l) => setDoc(`master_locations/${l.id}`, { ...l, isActive: true }));

  // 4. Cán bộ / Lãnh đạo (Phân rõ staffGroup cho Lịch trực cuối tuần & TTHC sáng T7)
  const staff = [
    { id: 'staff_ct', fullName: 'Nguyễn Minh Quân', shortTitle: 'CT. UBND', fullTitle: 'Chủ tịch Ủy ban nhân dân phường Bình Thới', unitId: 'unit_vp', unitName: 'UBND phường', staffGroup: 'ubnd_leader', phone: '0901000001', isLeader: true, order: 1 },
    { id: 'staff_pct1', fullName: 'Lê Thị Thu Hà', shortTitle: 'PCT. UBND', fullTitle: 'Phó Chủ tịch Ủy ban nhân dân phường Bình Thới', unitId: 'unit_vp', unitName: 'UBND phường', staffGroup: 'ubnd_leader', phone: '0901000002', isLeader: true, order: 2 },
    { id: 'staff_cvp', fullName: 'Nguyễn Văn An', shortTitle: 'Chánh VP', fullTitle: 'Chánh Văn phòng HĐND và UBND phường Bình Thới', unitId: 'unit_vp', unitName: 'Văn phòng HĐND và UBND', staffGroup: 'vp_leader', phone: '0901112233', isLeader: true, order: 3 },
    { id: 'staff_pcvp', fullName: 'Võ Hoàng Nam', shortTitle: 'Phó CVP', fullTitle: 'Phó Chánh Văn phòng HĐND và UBND phường Bình Thới', unitId: 'unit_vp', unitName: 'Văn phòng HĐND và UBND', staffGroup: 'vp_leader', phone: '0901112244', isLeader: true, order: 4 },
    { id: 'staff_gd_tthc', fullName: 'Đặng Thị Mai Lan', shortTitle: 'GĐ. TTPVHCC', fullTitle: 'Giám đốc Trung tâm Phục vụ Hành chính công', unitId: 'unit_ttpvhcc', unitName: 'Trung tâm Phục vụ Hành chính công', staffGroup: 'ttpvhcc_leader', phone: '0901112255', isLeader: true, order: 5 },
    { id: 'staff_vp1', fullName: 'Trần Thị Bình', shortTitle: 'CV. VP', fullTitle: 'Chuyên viên Văn phòng (Tổ NCTH)', unitId: 'unit_vp', unitName: 'Văn phòng HĐND và UBND', staffGroup: 'ncth_vp_staff', phone: '0902223344', isLeader: false, order: 6 },
    { id: 'staff_vp2', fullName: 'Huỳnh Quốc Bảo', shortTitle: 'CV. VP', fullTitle: 'Chuyên viên Văn phòng (Tổ NCTH)', unitId: 'unit_vp', unitName: 'Văn phòng HĐND và UBND', staffGroup: 'ncth_vp_staff', phone: '0902223355', isLeader: false, order: 7 },
    { id: 'staff_tthc1', fullName: 'Nguyễn Thị Hoa', shortTitle: 'CV. TTPVHCC', fullTitle: 'Chuyên viên tiếp nhận hồ sơ TTPVHCC', unitId: 'unit_ttpvhcc', unitName: 'Trung tâm Phục vụ Hành chính công', staffGroup: 'ttpvhcc_staff', phone: '0902223366', isLeader: false, order: 8 },
    { id: 'staff_tthc2', fullName: 'Trần Minh Tâm', shortTitle: 'CV. TTPVHCC', fullTitle: 'Chuyên viên trả kết quả TTPVHCC', unitId: 'unit_ttpvhcc', unitName: 'Trung tâm Phục vụ Hành chính công', staffGroup: 'ttpvhcc_staff', phone: '0902223377', isLeader: false, order: 9 },
    { id: 'staff_vhxh', fullName: 'Lê Văn Cường', shortTitle: 'TP. VHXH', fullTitle: 'Trưởng phòng Văn hóa - Xã hội', unitId: 'unit_vhxh', unitName: 'Phòng Văn hóa - Xã hội', staffGroup: 'other_unit', phone: '0903334455', isLeader: false, order: 10 },
    { id: 'staff_kthtdt', fullName: 'Phạm Thị Dung', shortTitle: 'CV. KTHTĐT', fullTitle: 'Chuyên viên Phòng KTHTĐT', unitId: 'unit_kthtdt', unitName: 'Phòng Kinh tế, Hạ tầng và Đô thị', staffGroup: 'other_unit', phone: '0904445566', isLeader: false, order: 11 },
  ];
  staff.forEach((s) => {
    const { phone, ...pub } = s;
    setDoc(`master_staff/${s.id}`, { ...pub, phoneMasked: maskPhone(phone), isActive: true });
    setDoc(`master_staff_private/${s.id}`, { staffId: s.id, phone, updatedAt: tsObj() });
  });

  // 5. Thẩm quyền ký Giấy mời
  const signers = [
    { id: 'signer_cvp', label: 'TL. Chủ tịch - Chánh Văn phòng', headingLines: ['TL. CHỦ TỊCH', 'CHÁNH VĂN PHÒNG'], signerFullName: 'Nguyễn Văn An', order: 1 },
    { id: 'signer_ct', label: 'Chủ tịch UBND phường', headingLines: ['CHỦ TỊCH'], signerFullName: 'Nguyễn Minh Quân', order: 2 },
    { id: 'signer_pct', label: 'KT. Chủ tịch - Phó Chủ tịch', headingLines: ['KT. CHỦ TỊCH', 'PHÓ CHỦ TỊCH'], signerFullName: 'Lê Thị Thu Hà', order: 3 },
  ];
  signers.forEach((sg) => setDoc(`master_signers/${sg.id}`, { ...sg, isActive: true }));

  // 6. 5 Tài khoản mẫu tương ứng 5 vai trò nội bộ (Mật khẩu chung: 12345678)
  const demoUsers = [
    { uid: 'u_admin', email: 'admin@binhthoi.gov.vn', role: 'admin', staffId: null, unitId: 'unit_vp', unitName: 'Tổ CNTT - Chuyển đổi số', fullName: 'Trần Minh Khoa', shortTitle: 'Quản trị HT', fullTitle: 'Quản trị viên Hệ thống', phone: '0901999888', twoFactorEnabled: true, secret: 'JBSWY3DPEHPK3PXP' },
    { uid: 'u_leader', email: 'lanhdao@binhthoi.gov.vn', role: 'office_leader', staffId: 'staff_cvp', unitId: 'unit_vp', unitName: 'Văn phòng HĐND và UBND', fullName: 'Nguyễn Văn An', shortTitle: 'Chánh VP', fullTitle: 'Chánh Văn phòng HĐND và UBND', phone: '0901112233', twoFactorEnabled: true, secret: 'KRSXG5CTMVRXEZLU' },
    { uid: 'u_vp', email: 'vanphong@binhthoi.gov.vn', role: 'office_staff', staffId: null, unitId: 'unit_vp', unitName: 'Văn phòng HĐND và UBND', fullName: 'Trần Thị Bình', shortTitle: 'CV. VP', fullTitle: 'Chuyên viên Văn phòng', phone: '0902223344', twoFactorEnabled: false, secret: null },
    { uid: 'u_unit', email: 'vhxh@binhthoi.gov.vn', role: 'unit_user', staffId: 'staff_vhxh', unitId: 'unit_vhxh', unitName: 'Phòng Văn hóa - Xã hội', fullName: 'Lê Văn Cường', shortTitle: 'TP. VHXH', fullTitle: 'Trưởng phòng Văn hóa - Xã hội', phone: '0903334455', twoFactorEnabled: true, secret: 'NB2W45DFOIZA45DF' },
    { uid: 'u_delegate', email: 'daibieu@binhthoi.gov.vn', role: 'internal_delegate', staffId: 'staff_kthtdt', unitId: 'unit_kthtdt', unitName: 'Phòng Kinh tế, Hạ tầng và Đô thị', fullName: 'Phạm Thị Dung', shortTitle: 'CV. KTHTĐT', fullTitle: 'Chuyên viên Phòng KTHTĐT', phone: '0904445566', twoFactorEnabled: true, secret: 'MZXW6YTBOI6W45DF' },
  ];
  demoUsers.forEach((u) => {
    authPasswords.set(u.email, { uid: u.uid, password: '12345678' });
    setDoc(`users/${u.uid}`, {
      uid: u.uid,
      email: u.email,
      role: u.role,
      staffId: u.staffId,
      unitId: u.unitId,
      unitName: u.unitName,
      fullName: u.fullName,
      shortTitle: u.shortTitle,
      fullTitle: u.fullTitle,
      phone: u.phone,
      phoneMasked: maskPhone(u.phone),
      isActive: true,
      twoFactorEnabled: u.twoFactorEnabled,
      createdAt: tsObj(),
      updatedAt: tsObj(),
    });
    if (u.twoFactorEnabled && u.secret) {
      setDoc(`user_2fa_secrets/${u.uid}`, { base32Secret: u.secret, verified: true, lastUsedStep: 0 });
    }
  });

  // 7. Header Tuần hiện tại
  setDoc(`weekly_schedules/${weekKey}`, {
    weekKey,
    year: Number(yStr),
    weekNumber: Number(wStr),
    startDate: toIsoDate(mon),
    endDate: toIsoDate(sun),
    status: 'draft',
    isLocked: false,
    footerNote: 'Các đơn vị gửi báo cáo bằng file PDF trước giờ họp 30 phút để đưa lên Phòng họp không giấy.',
    updatedAt: tsObj(),
  });

  // 8. Cuộc họp ĐANG MỞ ĐIỂM DANH NGAY BÂY GIỜ (start = now + 5 phút -> nằm gọn trong khung -30p/+20p!)
  const liveStart = new Date(Date.now() + 5 * 60 * 1000);
  const liveEnd = new Date(Date.now() + 125 * 60 * 1000);
  const liveStartLabel = `${pad2(liveStart.getHours())}g${pad2(liveStart.getMinutes())}`;
  const liveEndLabel = `${pad2(liveEnd.getHours())}g${pad2(liveEnd.getMinutes())}`;
  const liveSession = liveStart.getHours() < 12 ? 'morning' : liveStart.getHours() < 18 ? 'afternoon' : 'evening';

  setDoc('meetings/mtg_live_now', {
    sourceType: 'ubnd_weekly',
    recordType: 'meeting',
    weekKey,
    date: toIsoDate(liveStart),
    session: liveSession,
    startTime: tsObj(liveStart.getTime()),
    endTime: tsObj(liveEnd.getTime()),
    startTimeLabel: liveStartLabel,
    endTimeLabel: liveEndLabel,
    title: 'Họp giao ban công tác tuần & triển khai chuyển đổi số (ĐANG MỞ ĐIỂM DANH)',
    content: 'Đánh giá kết quả thực hiện nhiệm vụ phát triển kinh tế - xã hội, trật tự đô thị và cải cách TTHC.',
    subItems: [
      { timeLabel: liveStartLabel, content: 'Báo cáo tình hình trật tự đô thị & hạ tầng', presenter: 'Phòng KTHTĐT' },
      { timeLabel: `${pad2(liveStart.getHours())}g${pad2((liveStart.getMinutes() + 30) % 60)}`, content: 'Báo cáo kết quả giải quyết hồ sơ TTHC', presenter: 'TTPVHCC' },
    ],
    meetingFormat: 'in_person',
    locationId: 'room_1',
    locationName: 'Phòng họp 1',
    locationType: 'internal_room',
    locationAddress: 'số 270 Bình Thới, phường Bình Thới, Thành phố Hồ Chí Minh',
    onlineInfo: null,
    chairStaffId: 'staff_ct',
    chairName: 'Nguyễn Minh Quân',
    chairShortTitle: 'CT. UBND',
    chairFullTitle: 'Chủ tịch Ủy ban nhân dân phường Bình Thới',
    attendeeStaffIds: ['staff_pct1', 'staff_cvp', 'staff_vhxh', 'staff_kthtdt'],
    attendeeUnitIds: ['unit_vp', 'unit_vhxh', 'unit_kthtdt', 'unit_ttpvhcc'],
    attendeesText: 'Các PCT UBND, Chánh VP, lãnh đạo các phòng chuyên môn và TTPVHCC',
    invitees: [
      { recipientName: 'Đồng chí Lê Văn Cường', recipientTitle: 'Trưởng phòng', unitName: 'Phòng Văn hóa - Xã hội', salutation: 'Đồng chí' },
      { recipientName: 'Công an phường Bình Thới', recipientTitle: '', unitName: '', salutation: 'Quý cơ quan' },
    ],
    allowAllInternalDocs: false,
    isFixedTemplate: false,
    bookingStatus: 'approved',
    ownerUnitId: 'unit_vp',
    ownerUnitName: 'Văn phòng HĐND và UBND',
    paperless: {
      status: 'open',
      attendanceLocked: false,
      driveFolderId: 'local_folder_live',
      pinHash: sha256Hex('123456'),
    },
    note: 'Mã PIN khách mời: 123456 — Thử nghiệm quét QR 30s hoặc Điểm danh trực tuyến!',
    createdBy: 'u_admin',
    createdAt: tsObj(),
    updatedAt: tsObj(),
  });
  setDoc('meeting_secrets/mtg_live_now', { pinCode: '123456', ownerUnitId: 'unit_vp', sourceType: 'ubnd_weekly' });
  setDoc('meeting_runtime_secrets/mtg_live_now', { qrKeyHex: crypto.randomBytes(32).toString('hex') });

  // 2 Tài liệu PDF mẫu (1 Tài liệu thường + 1 Tài liệu nội bộ)
  localFiles.set('local_doc_public_1', {
    buffer: buildSamplePdfBuffer('TAI LIEU THUONG - BAO CAO TONG HOP TUAN (KHACH MOI XEM QUA PIN)'),
    mimeType: 'application/pdf',
    fileName: 'BaoCao_CongTacTuan.pdf',
  });
  localFiles.set('local_doc_internal_1', {
    buffer: buildSamplePdfBuffer('TAI LIEU NOI BO (HAN CHE) - PHU LUC TAI CHINH & NHAN SU'),
    mimeType: 'application/pdf',
    fileName: 'PhuLuc_NoiBo_HanChe.pdf',
  });

  setDoc('meetings/mtg_live_now/documents/doc_pub_1', {
    title: 'Báo cáo tổng hợp công tác tuần (Tài liệu thường)',
    fileName: 'BaoCao_CongTacTuan.pdf',
    mimeType: 'application/pdf',
    sizeBytes: localFiles.get('local_doc_public_1').buffer.length,
    securityLevel: 'public_meeting',
    driveFileId: 'local_doc_public_1',
    anyonePermissionId: 'anyoneWithLink',
    driveShareStatus: 'anyone_view',
    uploadedBy: 'u_admin',
    uploadedByName: 'Nguyễn Văn An',
    uploadedAt: tsObj(),
  });

  setDoc('meetings/mtg_live_now/documents/doc_int_1', {
    title: 'Phụ lục kinh phí & phân công nội bộ (Tài liệu nội bộ)',
    fileName: 'PhuLuc_NoiBo_HanChe.pdf',
    mimeType: 'application/pdf',
    sizeBytes: localFiles.get('local_doc_internal_1').buffer.length,
    securityLevel: 'internal_only',
    driveFileId: 'local_doc_internal_1',
    anyonePermissionId: null,
    driveShareStatus: 'restricted',
    uploadedBy: 'u_admin',
    uploadedByName: 'Nguyễn Văn An',
    uploadedAt: tsObj(),
  });

  // Lịch cố định Thứ Hai (Chào cờ), Thứ Năm (Tiếp công dân), Thứ Bảy (TTHC + Trực cuối tuần)
  const monStart = new Date(mon);
  monStart.setHours(7, 30, 0, 0);
  const monEnd = new Date(mon);
  monEnd.setHours(8, 30, 0, 0);
  setDoc('meetings/mtg_mon_flag', {
    sourceType: 'ubnd_weekly',
    recordType: 'meeting',
    weekKey,
    date: toIsoDate(mon),
    session: 'morning',
    startTime: tsObj(monStart.getTime()),
    endTime: tsObj(monEnd.getTime()),
    startTimeLabel: '07g30',
    endTimeLabel: '08g30',
    title: 'Chào cờ đầu tuần và sinh hoạt tư tưởng dưới cờ',
    content: 'Chào cờ đầu tuần',
    subItems: [],
    meetingFormat: 'in_person',
    locationId: 'room_1',
    locationName: 'Phòng họp 1',
    locationType: 'internal_room',
    locationAddress: 'số 270 Bình Thới, phường Bình Thới, Thành phố Hồ Chí Minh',
    chairStaffId: 'staff_ct',
    chairName: 'Nguyễn Minh Quân',
    chairShortTitle: 'CT. UBND',
    chairFullTitle: 'Chủ tịch Ủy ban nhân dân phường Bình Thới',
    attendeeStaffIds: ['staff_pct1', 'staff_cvp'],
    attendeeUnitIds: ['unit_vp', 'unit_vhxh', 'unit_kthtdt', 'unit_ttpvhcc'],
    attendeesText: 'Toàn thể CBCC, người lao động cơ quan',
    allowAllInternalDocs: true,
    isFixedTemplate: true,
    bookingStatus: 'approved',
    ownerUnitId: 'unit_vp',
    ownerUnitName: 'Văn phòng HĐND và UBND',
    paperless: { status: 'open', attendanceLocked: false, pinHash: sha256Hex('222222') },
    note: 'Lịch cố định',
    createdAt: tsObj(),
    updatedAt: tsObj(),
  });
  setDoc('meeting_secrets/mtg_mon_flag', { pinCode: '222222', ownerUnitId: 'unit_vp', sourceType: 'ubnd_weekly' });
  setDoc('meeting_runtime_secrets/mtg_mon_flag', { qrKeyHex: crypto.randomBytes(32).toString('hex') });

  const thuStart = new Date(thu);
  thuStart.setHours(8, 0, 0, 0);
  const thuEnd = new Date(thu);
  thuEnd.setHours(11, 30, 0, 0);
  setDoc('meetings/mtg_thu_citizen', {
    sourceType: 'ubnd_weekly',
    recordType: 'meeting',
    weekKey,
    date: toIsoDate(thu),
    session: 'morning',
    startTime: tsObj(thuStart.getTime()),
    endTime: tsObj(thuEnd.getTime()),
    startTimeLabel: '08g00',
    endTimeLabel: '11g30',
    title: 'Tiếp công dân định kỳ của Chủ tịch UBND phường',
    content: 'Tiếp công dân định kỳ theo quy định',
    subItems: [],
    meetingFormat: 'in_person',
    locationId: 'room_tiepdan',
    locationName: 'Phòng Tiếp công dân',
    locationType: 'internal_room',
    locationAddress: 'số 270 Bình Thới, phường Bình Thới, Thành phố Hồ Chí Minh',
    chairStaffId: 'staff_ct',
    chairName: 'Nguyễn Minh Quân',
    chairShortTitle: 'CT. UBND',
    chairFullTitle: 'Chủ tịch Ủy ban nhân dân phường Bình Thới',
    attendeeStaffIds: ['staff_cvp'],
    attendeeUnitIds: ['unit_vp'],
    attendeesText: 'VP.HĐND&UBND, công chức Tư pháp - Hộ tịch, Địa chính',
    isFixedTemplate: true,
    bookingStatus: 'approved',
    ownerUnitId: 'unit_vp',
    ownerUnitName: 'Văn phòng HĐND và UBND',
    paperless: { status: 'open', attendanceLocked: false, pinHash: sha256Hex('333333') },
    note: 'Lịch cố định',
    createdAt: tsObj(),
    updatedAt: tsObj(),
  });

  const satStart = new Date(sat);
  satStart.setHours(7, 30, 0, 0);
  const satEnd = new Date(sat);
  satEnd.setHours(11, 30, 0, 0);
  setDoc('meetings/mtg_sat_tthc', {
    sourceType: 'ubnd_weekly',
    recordType: 'saturday_tthc',
    weekKey,
    date: toIsoDate(sat),
    session: 'morning',
    startTime: tsObj(satStart.getTime()),
    endTime: tsObj(satEnd.getTime()),
    startTimeLabel: '07g30',
    endTimeLabel: '11g30',
    title: 'Làm việc sáng Thứ Bảy giải quyết thủ tục hành chính',
    content: '',
    subItems: [],
    meetingFormat: 'in_person',
    locationName: 'TTPVHCC phường',
    chairStaffId: 'staff_gd_tthc',
    chairName: 'Đặng Thị Mai Lan',
    chairShortTitle: 'GĐ. TTPVHCC',
    attendeesText: 'Chuyên viên Văn phòng & TTPVHCC',
    saturdayTthc: {
      signingLeaderId: 'staff_gd_tthc',
      signingLeaderName: 'Đặng Thị Mai Lan',
      signingLeaderTitle: 'GĐ. TTPVHCC',
      signingLeaderUnit: 'TTPVHCC',
      receivingStaffList: [
        { staffId: 'staff_tthc1', name: 'Nguyễn Thị Hoa', unitName: 'TTPVHCC' },
        { staffId: 'staff_vp1', name: 'Trần Thị Bình', unitName: 'Văn phòng HĐND&UBND' },
      ],
    },
    isFixedTemplate: true,
    bookingStatus: 'approved',
    ownerUnitId: 'unit_vp',
    ownerUnitName: 'Văn phòng HĐND và UBND',
    note: '',
    createdAt: tsObj(),
    updatedAt: tsObj(),
  });

  const sunStart = new Date(sun);
  sunStart.setHours(8, 0, 0, 0);
  const sunEnd = new Date(sun);
  sunEnd.setHours(17, 0, 0, 0);
  setDoc('meetings/mtg_sun_duty', {
    sourceType: 'ubnd_weekly',
    recordType: 'weekend_duty',
    weekKey,
    date: toIsoDate(sun),
    session: 'morning',
    startTime: tsObj(sunStart.getTime()),
    endTime: tsObj(sunEnd.getTime()),
    startTimeLabel: 'Trực cả ngày',
    endTimeLabel: '17g00',
    title: 'Lịch trực lãnh đạo và tổ NCTH cuối tuần',
    content: '',
    subItems: [],
    meetingFormat: 'in_person',
    locationName: 'Trụ sở UBND phường',
    chairName: 'CT. UBND Nguyễn Minh Quân',
    weekendDuty: {
      ubndLeaderId: 'staff_ct',
      ubndLeaderName: 'Nguyễn Minh Quân',
      ubndLeaderTitle: 'CT. UBND',
      vpLeaderId: 'staff_cvp',
      vpLeaderName: 'Nguyễn Văn An',
      vpLeaderTitle: 'Chánh VP',
      ncthDisplayList: [{ staffId: 'staff_vp1', name: 'Trần Thị Bình', title: 'CV. VP' }],
    },
    isFixedTemplate: true,
    bookingStatus: 'approved',
    ownerUnitId: 'unit_vp',
    ownerUnitName: 'Văn phòng HĐND và UBND',
    note: 'Xuất Word nội bộ sẽ tự hiển thị đủ SĐT 10 số',
    createdAt: tsObj(),
    updatedAt: tsObj(),
  });

  // 9. Đơn mượn phòng họp riêng của Đơn vị trực thuộc (Phòng VHXH - chờ duyệt)
  const bkStart = new Date(Date.now() + 24 * 60 * 60 * 1000);
  bkStart.setHours(9, 0, 0, 0);
  const bkEnd = new Date(bkStart.getTime() + 90 * 60 * 1000);
  setDoc('meetings/booking_vhxh_1', {
    sourceType: 'unit_booking',
    recordType: 'meeting',
    weekKey: getIsoWeekKey(bkStart),
    date: toIsoDate(bkStart),
    session: 'morning',
    startTime: tsObj(bkStart.getTime()),
    endTime: tsObj(bkEnd.getTime()),
    startTimeLabel: '09g00',
    endTimeLabel: '10g30',
    title: 'Họp chuyên môn triển khai phong trào văn hóa - thể thao khu phố',
    content: 'Cuộc họp riêng Phòng VHXH (không có Lãnh đạo UBND dự)',
    subItems: [],
    meetingFormat: 'in_person',
    locationId: 'room_2',
    locationName: 'Phòng họp 2',
    locationType: 'internal_room',
    locationAddress: 'số 270 Bình Thới, phường Bình Thới, Thành phố Hồ Chí Minh',
    chairName: 'Lê Văn Cường',
    attendeesText: 'Chuyên viên Phòng VHXH, đại diện các khu phố',
    bookingStatus: 'pending',
    ownerUnitId: 'unit_vhxh',
    ownerUnitName: 'Phòng Văn hóa - Xã hội',
    paperless: { status: 'open', attendanceLocked: false, pinHash: sha256Hex('654321') },
    note: 'Không in chung vào Word Lịch tuần UBND',
    createdBy: 'u_unit',
    createdAt: tsObj(),
    updatedAt: tsObj(),
  });
  setDoc('meeting_secrets/booking_vhxh_1', { pinCode: '654321', ownerUnitId: 'unit_vhxh', sourceType: 'unit_booking' });
  setDoc('meeting_runtime_secrets/booking_vhxh_1', { qrKeyHex: crypto.randomBytes(32).toString('hex') });

  addAudit({ uid: 'u_admin', fullName: 'Nguyễn Văn An', role: 'admin' }, 'SETTINGS_UPDATED', 'system_settings', 'default', 'Khởi tạo dữ liệu mẫu UBND phường Bình Thới (Chế độ Local Sandbox)');
}

seedDemoData();

// ===== TIỆN ÍCH HTTP & AUTH LOCAL =====
function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error('Dữ liệu JSON không hợp lệ.'));
      }
    });
    req.on('error', reject);
  });
}

function readRawBuffer(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseBearerUser(req) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return null;
  try {
    const payload = JSON.parse(Buffer.from(h.slice(7).trim(), 'base64url').toString('utf8'));
    const user = getDoc(`users/${payload.uid}`);
    if (!user || !user.isActive) return null;
    return { decoded: payload, user };
  } catch {
    return null;
  }
}

function canManage(user, m) {
  if (!user || !m) return false;
  if (user.role === 'admin' || user.role === 'office_leader') return true;
  if (user.role === 'office_staff' && m.sourceType === 'ubnd_weekly') return true;
  if (user.role === 'unit_user' && m.sourceType === 'unit_booking' && m.ownerUnitId === user.unitId && ['approved', 'relocated'].includes(m.bookingStatus)) {
    return true;
  }
  return false;
}

function getCurrentTotp(base32) {
  const totp = new OTPAuth.TOTP({
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(base32),
  });
  return totp.generate();
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    });
    return res.end();
  }

  const url = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = url.pathname;

  try {
    // ===== LOCAL AUTH =====
    if (pathname === '/_local_auth/login' && req.method === 'POST') {
      const { email, password } = await readJsonBody(req);
      const entry = authPasswords.get(String(email || '').trim().toLowerCase());
      if (!entry || entry.password !== password) {
        return sendJson(res, 401, { error: 'Email hoặc mật khẩu không chính xác.' });
      }
      const authTime = Math.floor(Date.now() / 1000);
      const token = Buffer.from(JSON.stringify({ uid: entry.uid, email, auth_time: authTime })).toString('base64url');
      return sendJson(res, 200, { uid: entry.uid, email, authTime, token });
    }

    if (pathname === '/_local_auth/otp-hint' && req.method === 'GET') {
      const ctx = parseBearerUser(req);
      if (!ctx) return sendJson(res, 401, { error: 'Chưa đăng nhập.' });
      const sec = getDoc(`user_2fa_secrets/${ctx.user.uid}`);
      const b32 = sec?.tempBase32Secret || sec?.base32Secret;
      if (!b32) return sendJson(res, 200, { code: null });
      return sendJson(res, 200, { code: getCurrentTotp(b32) });
    }

    // ===== LOCAL FIRESTORE ADAPTER =====
    if (pathname === '/_local_db/doc') {
      const docPath = url.searchParams.get('path');
      if (req.method === 'GET') {
        const d = getDoc(docPath);
        return sendJson(res, 200, { exists: Boolean(d), data: d });
      }
      if (req.method === 'PUT') {
        const { data, merge } = await readJsonBody(req);
        setDoc(docPath, data, Boolean(merge));
        return sendJson(res, 200, { success: true });
      }
      if (req.method === 'DELETE') {
        deleteDoc(docPath);
        return sendJson(res, 200, { success: true });
      }
    }

    if (pathname === '/_local_db/query' && req.method === 'POST') {
      const { colPath, filters = [], orderByList = [], limitCount = null } = await readJsonBody(req);
      let rows = listCollection(colPath);

      for (const f of filters) {
        rows = rows.filter(({ data }) => {
          const val = data[f.field];
          if (f.op === '==') return val === f.value;
          if (f.op === 'in') return Array.isArray(f.value) && f.value.includes(val);
          return true;
        });
      }

      if (orderByList.length > 0) {
        rows.sort((a, b) => {
          for (const ob of orderByList) {
            const av = a.data[ob.field];
            const bv = b.data[ob.field];
            const am = av?.__tsMs !== undefined ? av.__tsMs : av ?? '';
            const bm = bv?.__tsMs !== undefined ? bv.__tsMs : bv ?? '';
            const cmp = am < bm ? -1 : am > bm ? 1 : 0;
            if (cmp !== 0) return ob.dir === 'desc' ? -cmp : cmp;
          }
          return 0;
        });
      }

      if (limitCount) rows = rows.slice(0, limitCount);
      return sendJson(res, 200, { docs: rows });
    }

    if (pathname === '/_local_db/add' && req.method === 'POST') {
      const { colPath, data } = await readJsonBody(req);
      const id = `doc_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      setDoc(`${colPath}/${id}`, data);
      return sendJson(res, 200, { id });
    }

    // ===== LOCAL DRIVE MOCK UPLOAD & PREVIEW =====
    if (pathname.startsWith('/_local_drive/upload/') && req.method === 'PUT') {
      const fileId = pathname.split('/').pop();
      const buf = await readRawBuffer(req);
      const mimeType = req.headers['content-type'] || 'application/pdf';
      localFiles.set(fileId, { buffer: buf, mimeType, fileName: `${fileId}.bin` });
      return sendJson(res, 200, { id: fileId, size: buf.length });
    }

    if (pathname.startsWith('/_local_drive/preview/') && req.method === 'GET') {
      const fileId = pathname.split('/').pop();
      const file = localFiles.get(fileId);
      if (!file) return sendJson(res, 404, { error: 'Tệp không tồn tại.' });
      res.writeHead(200, {
        'Content-Type': file.mimeType,
        'Content-Disposition': `inline; filename="${file.fileName}"`,
      });
      return res.end(file.buffer);
    }

    // ===== API 2FA =====
    if (pathname === '/api/auth/2fa-setup' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx) return sendJson(res, 401, { error: 'Chưa đăng nhập.' });
      const secret = new OTPAuth.Secret({ size: 20 });
      const totp = new OTPAuth.TOTP({
        issuer: 'UBND Phuong Binh Thoi (Local)',
        label: ctx.user.email,
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        secret,
      });
      setDoc(`user_2fa_secrets/${ctx.user.uid}`, { tempBase32Secret: secret.base32, verified: false }, true);
      return sendJson(res, 200, { otpauthUrl: totp.toString(), manualKey: secret.base32 });
    }

    if (pathname === '/api/auth/2fa-confirm' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx) return sendJson(res, 401, { error: 'Chưa đăng nhập.' });
      const { code } = await readJsonBody(req);
      const sec = getDoc(`user_2fa_secrets/${ctx.user.uid}`);
      if (!sec?.tempBase32Secret) return sendJson(res, 400, { error: 'Chưa khởi tạo 2FA.' });
      const totp = new OTPAuth.TOTP({ algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(sec.tempBase32Secret) });
      if (totp.validate({ token: String(code || '').trim(), window: 1 }) === null) {
        return sendJson(res, 400, { error: 'Mã 6 số không chính xác.' });
      }
      setDoc(`user_2fa_secrets/${ctx.user.uid}`, { base32Secret: sec.tempBase32Secret, tempBase32Secret: null, verified: true, lastUsedStep: Math.floor(Date.now() / 30000) });
      setDoc(`users/${ctx.user.uid}`, { twoFactorEnabled: true, updatedAt: tsObj() }, true);
      const exp = Date.now() + 15 * 60 * 1000;
      const maxExp = Date.now() + 12 * 3600 * 1000;
      setDoc(`user_2fa_sessions/${ctx.user.uid}`, { authTime: ctx.decoded.auth_time, verifiedAt: tsObj(), expiresAt: tsObj(exp), maxExpiresAt: tsObj(maxExp) });
      addAudit(ctx.user, 'USER_2FA_ENABLED', 'users', ctx.user.uid, `${ctx.user.fullName} đã kích hoạt 2FA`);
      return sendJson(res, 200, { success: true, expiresAtMs: exp });
    }

    if (pathname === '/api/auth/2fa-verify' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx) return sendJson(res, 401, { error: 'Chưa đăng nhập.' });
      const { code } = await readJsonBody(req);
      const sec = getDoc(`user_2fa_secrets/${ctx.user.uid}`);
      if (!sec?.base32Secret) return sendJson(res, 400, { error: 'Chưa cấu hình 2FA.' });
      const totp = new OTPAuth.TOTP({ algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(sec.base32Secret) });
      if (totp.validate({ token: String(code || '').trim(), window: 1 }) === null) {
        return sendJson(res, 401, { error: 'Mã xác thực 6 số không đúng hoặc đã hết hạn.' });
      }
      const exp = Date.now() + 15 * 60 * 1000;
      const maxExp = Date.now() + 12 * 3600 * 1000;
      setDoc(`user_2fa_sessions/${ctx.user.uid}`, { authTime: ctx.decoded.auth_time, verifiedAt: tsObj(), expiresAt: tsObj(exp), maxExpiresAt: tsObj(maxExp) });
      return sendJson(res, 200, { success: true, expiresAtMs: exp });
    }

    if (pathname === '/api/auth/session-ping' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx) return sendJson(res, 401, { error: 'Chưa đăng nhập.' });
      const sess = getDoc(`user_2fa_sessions/${ctx.user.uid}`);
      if (!sess) return sendJson(res, 401, { error: 'Phiên 2FA đã hết hạn.' });
      const nowMs = Date.now();
      const maxExp = getMs(sess.maxExpiresAt) || nowMs + 15 * 60 * 1000;
      if (nowMs >= maxExp) {
        deleteDoc(`user_2fa_sessions/${ctx.user.uid}`);
        return sendJson(res, 401, { error: 'Đã hết thời lượng phiên tối đa trong ngày.' });
      }
      const nextExp = Math.min(nowMs + 15 * 60 * 1000, maxExp);
      setDoc(`user_2fa_sessions/${ctx.user.uid}`, { expiresAt: tsObj(nextExp), lastActiveAt: tsObj(nowMs) }, true);
      return sendJson(res, 200, { success: true, expiresAtMs: nextExp });
    }

    if (pathname === '/api/auth/session-logout' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (ctx) deleteDoc(`user_2fa_sessions/${ctx.user.uid}`);
      return sendJson(res, 200, { success: true });
    }

    // ===== API ADMIN MASTER DATA & SETTINGS =====
    if (pathname === '/api/admin/master-data' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      const body = await readJsonBody(req);
      const {
        action,
        targetCollection,
        id,
        payload = {},
        orderedIds = [],
        items = [],
        updateExisting = false,
        defaultStaffCategory = '',
      } = body;
      if (action === 'list_neighborhoods') {
        if (!ctx) return sendJson(res, 401, { error: 'Chưa đăng nhập.' });
        const neighborhoods = listCollection('master_neighborhoods')
          .map(({ id: nid, data }) => ({ id: nid, ...data }))
          .sort((a, b) => (Number(a.order) || 999) - (Number(b.order) || 999));
        const officials = listCollection('master_neighborhood_officials')
          .map(({ id: oid, data }) => ({ id: oid, ...data }))
          .sort((a, b) => (Number(a.order) || 999) - (Number(b.order) || 999));
        return sendJson(res, 200, { neighborhoods, officials });
      }
      if (!ctx || ctx.user.role !== 'admin') return sendJson(res, 403, { error: 'Chỉ Admin có quyền.' });
      if (action === 'save_settings') {
        setDoc('system_settings/default', { ...payload, updatedAt: tsObj(), updatedBy: ctx.user.uid }, true);
        addAudit(ctx.user, 'SETTINGS_UPDATED', 'system_settings', 'default', `Cập nhật Cài đặt Hệ thống (${payload.orgName})`);
        return sendJson(res, 200, { success: true });
      }
      if (action === 'delete') {
        const old = getDoc(`${targetCollection}/${id}`);
        deleteDoc(`${targetCollection}/${id}`);
        if (targetCollection === 'master_staff') deleteDoc(`master_staff_private/${id}`);
        addAudit(ctx.user, 'MASTER_DATA_CHANGED', targetCollection, id, `Xóa "${old?.fullName || old?.name || old?.label || id}" khỏi ${targetCollection}`);
        return sendJson(res, 200, { success: true });
      }
      if (action === 'reorder') {
        if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
          return sendJson(res, 400, { error: 'Danh sách sắp xếp thứ tự không hợp lệ.' });
        }
        orderedIds.forEach((docId, idx) => {
          setDoc(`${targetCollection}/${docId}`, { order: idx + 1, updatedAt: tsObj() }, true);
        });
        addAudit(ctx.user, 'MASTER_DATA_CHANGED', targetCollection, 'reorder', `Sắp xếp lại thứ tự ${targetCollection} (${orderedIds.length} mục)`);
        return sendJson(res, 200, { success: true });
      }
      if (action === 'bulk_import_staff' && targetCollection === 'master_staff') {
        const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
        let created = 0;
        let updated = 0;
        let skipped = 0;
        const allStaff = listCollection('master_staff');
        const allPriv = listCollection('master_staff_private');
        const phoneMap = new Map(allPriv.map((x) => [String(x.data.phone || '').replace(/\D/g, ''), x.id]));
        const nameMap = new Map(allStaff.map((x) => [`${norm(x.data.fullName)}|${norm(x.data.shortTitle)}`, x.id]));

        for (const item of items) {
          const fullName = String(item?.fullName || '').trim();
          const shortTitle = String(item?.shortTitle || '').trim();
          const fullTitle = String(item?.fullTitle || '').trim();
          const phone = String(item?.phone || '').replace(/\D/g, '');
          if (!fullName || !shortTitle || !fullTitle || (phone && !isValidVnPhone10(phone))) {
            skipped += 1;
            continue;
          }
          const ntKey = `${norm(fullName)}|${norm(shortTitle)}`;
          const matchedId = (phone && phoneMap.get(phone)) || nameMap.get(ntKey) || null;
          if (matchedId && !updateExisting) {
            skipped += 1;
            continue;
          }
          const docId = matchedId || `master_staff_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          const prev = matchedId ? getDoc(`master_staff/${docId}`) : null;
          setDoc(`master_staff/${docId}`, {
            fullName,
            shortTitle,
            fullTitle,
            unitId: item?.unitId || null,
            unitName: item?.unitName || '',
            staffGroup: item?.staffGroup || 'other_unit',
            phoneMasked: phone ? maskPhone(phone) : prev?.phoneMasked || '',
            isLeader: Boolean(item?.isLeader),
            order: Number(item?.order) || prev?.order || 10,
            isActive: true,
          }, true);
          if (phone) {
            setDoc(`master_staff_private/${docId}`, { staffId: docId, phone, updatedAt: tsObj() }, true);
            phoneMap.set(phone, docId);
          }
          nameMap.set(ntKey, docId);
          if (matchedId) updated += 1;
          else created += 1;
        }
        // Tự động sắp xếp lại toàn bộ danh mục Cán bộ sau khi Import
        const sortedAll = sortStaffAutoAfterImport(listCollection('master_staff'));
        sortedAll.forEach((entry, idx) => {
          setDoc(`master_staff/${entry.id}`, { order: idx + 1 }, true);
        });
        addAudit(ctx.user, 'MASTER_DATA_CHANGED', 'master_staff', 'bulk_import', `Import Excel cán bộ & tự động sắp xếp: thêm ${created}, cập nhật ${updated}, bỏ qua ${skipped}`);
        return sendJson(res, 200, { success: true, created, updated, skipped, errors: [] });
      }
      if (action === 'seed_15_neighborhoods') {
        let created = 0;
        for (let i = 1; i <= 15; i++) {
          if (!getDoc(`master_neighborhoods/kp_${i}`)) {
            setDoc(`master_neighborhoods/kp_${i}`, { code: `KP${i}`, name: `Khu phố ${i}`, address: '', order: i, isActive: true });
            created += 1;
          }
        }
        addAudit(ctx.user, 'MASTER_DATA_CHANGED', 'master_neighborhoods', 'seed_15', `Khởi tạo ${created} Khu phố`);
        return sendJson(res, 200, { success: true, created });
      }
      if (action === 'save_neighborhood_bundle') {
        const nbId = id || `kp_${Date.now()}`;
        const nbCode = String(payload.code || '').trim().toUpperCase();
        const nbName = String(payload.name || '').trim();
        const nbOrder = Number(payload.order) || listCollection('master_neighborhoods').length + 1;
        setDoc(`master_neighborhoods/${nbId}`, { code: nbCode, name: nbName, address: String(payload.address || '').trim(), order: nbOrder, isActive: true }, true);
        const roles = [
          { roleType: 'bi_thu', label: 'Bí thư Chi bộ', rank: 1, fullName: String(payload.biThuName || '').trim(), phone: String(payload.biThuPhone || '').replace(/\D/g, '') },
          { roleType: 'truong_kp', label: 'Trưởng Khu phố', rank: 2, fullName: String(payload.truongKpName || '').trim(), phone: String(payload.truongKpPhone || '').replace(/\D/g, '') },
          { roleType: 'truong_ban_ctmt', label: 'Trưởng Ban công tác MTTQ', rank: 3, fullName: String(payload.ctmtName || '').trim(), phone: String(payload.ctmtPhone || '').replace(/\D/g, '') },
        ];
        const allOff = listCollection('master_neighborhood_officials');
        for (const r of roles) {
          const ex = allOff.find((x) => x.data.neighborhoodId === nbId && x.data.roleType === r.roleType);
          if (r.fullName) {
            const oid = ex ? ex.id : `nb_off_${nbId}_${r.roleType}`;
            setDoc(`master_neighborhood_officials/${oid}`, {
              neighborhoodId: nbId,
              neighborhoodName: nbName,
              roleType: r.roleType,
              roleLabel: r.label,
              fullName: r.fullName,
              phone: r.phone,
              phoneMasked: r.phone ? maskPhone(r.phone) : '',
              order: nbOrder * 10 + r.rank,
              isActive: true,
            }, true);
          } else if (ex) {
            deleteDoc(`master_neighborhood_officials/${ex.id}`);
          }
        }
        return sendJson(res, 200, { success: true, id: nbId });
      }
      if (action === 'bulk_import_neighborhood_officials') {
        let created = 0;
        let updated = 0;
        let skipped = 0;
        const ROLE_LBL = { bi_thu: 'Bí thư Chi bộ', truong_kp: 'Trưởng Khu phố', truong_ban_ctmt: 'Trưởng Ban công tác Mặt trận' };
        for (const item of items) {
          if (!item?.fullName || !item?.neighborhoodId || !ROLE_LBL[item?.roleType]) {
            skipped += 1;
            continue;
          }
          const oid = `nb_off_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          const phone = String(item.phone || '').replace(/\D/g, '');
          setDoc(`master_neighborhood_officials/${oid}`, {
            neighborhoodId: item.neighborhoodId,
            neighborhoodName: item.neighborhoodName || '',
            roleType: item.roleType,
            roleLabel: ROLE_LBL[item.roleType],
            fullName: item.fullName,
            phone,
            phoneMasked: phone ? maskPhone(phone) : '',
            order: 10,
            isActive: true,
          });
          created += 1;
        }
        return sendJson(res, 200, { success: true, created, updated, skipped });
      }
      if (action === 'upsert') {
        const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
        const docId = id || `${targetCollection}_${Date.now()}`;
        const isEdit = Boolean(id);
        const existingAll = listCollection(targetCollection).filter((x) => x.id !== docId);

        if (targetCollection === 'master_units') {
          const dupCode = existingAll.find((x) => norm(x.data.code) === norm(payload.code));
          if (dupCode) return sendJson(res, 409, { error: `Mã đơn vị "${String(payload.code).toUpperCase()}" đã tồn tại (${dupCode.data.name}).` });
          const dupName = existingAll.find((x) => norm(x.data.name) === norm(payload.name));
          if (dupName) return sendJson(res, 409, { error: `Tên đơn vị "${payload.name}" đã tồn tại.` });
        } else if (targetCollection === 'master_locations') {
          const dupLoc = existingAll.find((x) => norm(x.data.name) === norm(payload.name));
          if (dupLoc) return sendJson(res, 409, { error: `Phòng họp / địa điểm "${payload.name}" đã tồn tại.` });
        } else if (targetCollection === 'master_signers') {
          const dupSg = existingAll.find((x) => norm(x.data.label) === norm(payload.label));
          if (dupSg) return sendJson(res, 409, { error: `Thẩm quyền ký "${payload.label}" đã tồn tại.` });
        }

        if (targetCollection === 'master_staff') {
          const phone = String(payload.phone || '').replace(/\D/g, '');
          if (phone && !isValidVnPhone10(phone)) return sendJson(res, 400, { error: 'SĐT phải đúng 10 chữ số.' });
          if (phone) {
            const dupP = listCollection('master_staff_private').find((x) => x.id !== docId && x.data.phone === phone);
            if (dupP) return sendJson(res, 409, { error: `Số điện thoại "${phone}" đã được gắn cho một cán bộ khác.` });
          }
          const prev = isEdit ? getDoc(`master_staff/${docId}`) : null;
          setDoc(`master_staff/${docId}`, {
            fullName: payload.fullName,
            shortTitle: payload.shortTitle,
            fullTitle: payload.fullTitle,
            unitId: payload.unitId || null,
            unitName: payload.unitName || '',
            staffGroup: payload.staffGroup || 'other_unit',
            phoneMasked: phone ? maskPhone(phone) : payload.keepExistingPhone ? prev?.phoneMasked || '' : '',
            isLeader: Boolean(payload.isLeader),
            order: Number(payload.order) || 10,
            isActive: true,
          }, true);
          if (phone) setDoc(`master_staff_private/${docId}`, { staffId: docId, phone, updatedAt: tsObj() });
          addAudit(ctx.user, 'MASTER_DATA_CHANGED', targetCollection, docId, `${isEdit ? 'Sửa' : 'Thêm'} cán bộ "${payload.fullName}"`);
        } else {
          setDoc(`${targetCollection}/${docId}`, { ...payload, isActive: true, updatedAt: tsObj() }, true);
          addAudit(ctx.user, 'MASTER_DATA_CHANGED', targetCollection, docId, `${isEdit ? 'Sửa' : 'Thêm'} "${payload.name || payload.label}" trong ${targetCollection}`);
        }
        return sendJson(res, 200, { success: true, id: docId });
      }
    }

    // ===== API ADMIN USERS =====
    if (pathname === '/api/admin/users' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx || ctx.user.role !== 'admin') return sendJson(res, 403, { error: 'Chỉ Admin có quyền.' });
      const body = await readJsonBody(req);
      if (body.action === 'create') {
        const uid = `u_${Date.now()}`;
        const email = body.email.trim().toLowerCase();
        authPasswords.set(email, { uid, password: body.password });
        setDoc(`users/${uid}`, {
          uid,
          email,
          role: body.role,
          staffId: body.staffId || null,
          unitId: body.unitId || null,
          unitName: body.unitName || '',
          fullName: body.fullName,
          shortTitle: body.shortTitle || '',
          fullTitle: body.fullTitle || '',
          phone: body.phone || '',
          phoneMasked: maskPhone(body.phone),
          isActive: true,
          twoFactorEnabled: false,
          createdAt: tsObj(),
        });
        addAudit(ctx.user, 'USER_ROLE_CHANGED', 'users', uid, `Tạo tài khoản ${body.fullName} (${body.role})`);
        return sendJson(res, 200, { success: true, uid });
      }
      if (body.action === 'update') {
        setDoc(`users/${body.uid}`, { role: body.role, updatedAt: tsObj() }, true);
        addAudit(ctx.user, 'USER_ROLE_CHANGED', 'users', body.uid, `Đổi vai trò tài khoản ${body.uid} -> ${body.role}`);
        return sendJson(res, 200, { success: true });
      }
      if (body.action === 'reset_2fa') {
        deleteDoc(`user_2fa_secrets/${body.uid}`);
        deleteDoc(`user_2fa_sessions/${body.uid}`);
        setDoc(`users/${body.uid}`, { twoFactorEnabled: false }, true);
        addAudit(ctx.user, 'USER_2FA_RESET', 'users', body.uid, `Đặt lại 2FA cho ${body.uid}`, body.reason);
        return sendJson(res, 200, { success: true });
      }
      if (body.action === 'reset_password') {
        const targetUser = getDoc(`users/${body.uid}`);
        if (targetUser?.email) {
          authPasswords.set(targetUser.email.toLowerCase(), { uid: body.uid, password: body.newPassword });
        }
        deleteDoc(`user_2fa_sessions/${body.uid}`);
        addAudit(ctx.user, 'USER_PASSWORD_RESET', 'users', body.uid, `Quản trị viên cấp lại mật khẩu cho ${targetUser?.fullName || body.uid}`, body.reason);
        return sendJson(res, 200, { success: true });
      }
      if (body.action === 'toggle_active') {
        setDoc(`users/${body.uid}`, { isActive: body.isActive }, true);
        addAudit(ctx.user, 'USER_ROLE_CHANGED', 'users', body.uid, `${body.isActive ? 'Mở khóa' : 'Khóa'} tài khoản ${body.uid}`, body.reason);
        return sendJson(res, 200, { success: true });
      }
    }

    // ===== API SCHEDULES PUBLISH / LOCK / NOTE =====
    if (pathname === '/api/schedules/publish' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx) return sendJson(res, 401, { error: 'Chưa đăng nhập.' });
      const { action = 'toggle_lock', weekKey, year, weekNumber, startDate, endDate, lockNext, footerNote, reason = '' } =
        await readJsonBody(req);
      if (action === 'save_note') {
        if (!['admin', 'office_leader', 'office_staff'].includes(ctx.user.role)) return sendJson(res, 403, { error: 'Không có quyền.' });
        setDoc(`weekly_schedules/${weekKey}`, { weekKey, year, weekNumber, footerNote: String(footerNote || '').trim(), updatedAt: tsObj() }, true);
        return sendJson(res, 200, { success: true });
      }
      if (!['admin', 'office_leader'].includes(ctx.user.role)) return sendJson(res, 403, { error: 'Chỉ Lãnh đạo Văn phòng / Quản trị viên được duyệt & khóa lịch.' });
      const isLocking = Boolean(lockNext);
      setDoc(
        `weekly_schedules/${weekKey}`,
        { weekKey, year, weekNumber, startDate, endDate, status: isLocking ? 'published' : 'draft', isLocked: isLocking, updatedAt: tsObj() },
        true
      );
      addAudit(
        ctx.user,
        isLocking ? 'WEEKLY_SCHEDULE_PUBLISHED' : 'WEEKLY_SCHEDULE_UNLOCKED',
        'weekly_schedules',
        weekKey,
        isLocking ? `Duyệt & Khóa Lịch tuần ${weekKey}` : `Mở khóa Lịch tuần ${weekKey}`,
        reason
      );
      return sendJson(res, 200, { success: true, isLocked: isLocking });
    }

    // ===== API SCHEDULES SAVE & CLONE =====
    if (pathname === '/api/schedules/save' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx || !['admin', 'office_leader', 'office_staff'].includes(ctx.user.role)) return sendJson(res, 403, { error: 'Không có quyền.' });
      const { action = 'upsert', meetingId, payload } = await readJsonBody(req);
      if (action === 'delete') {
        const old = getDoc(`meetings/${meetingId}`);
        deleteDoc(`meetings/${meetingId}`);
        addAudit(ctx.user, 'WEEKLY_SCHEDULE_DELETED', 'meetings', meetingId, `Xóa lịch tuần: ${old?.title}`);
        return sendJson(res, 200, { success: true });
      }

      const startMs = Date.parse(payload.startIso);
      const endMs = Date.parse(payload.endIso);
      const sameDay = listCollection('meetings').filter(
        ({ id, data }) => id !== meetingId && data.date === payload.date && ['approved', 'relocated'].includes(data.bookingStatus)
      );

      const roomConflicts = [];
      const leaderConflicts = [];
      const needRoom = payload.recordType === 'meeting' && ['in_person', 'hybrid'].includes(payload.meetingFormat) && payload.locationType === 'internal_room' && payload.locationId;
      const targetLeaders = new Set([...(payload.chairStaffId ? [payload.chairStaffId] : []), ...(payload.attendeeStaffIds || [])]);

      for (const { id, data: m } of sameDay) {
        const overlaps = startMs < getMs(m.endTime) && endMs > getMs(m.startTime);
        if (!overlaps) continue;
        if (needRoom && m.recordType === 'meeting' && ['in_person', 'hybrid'].includes(m.meetingFormat) && m.locationType === 'internal_room' && m.locationId === payload.locationId) {
          roomConflicts.push({ id, title: m.title, sourceType: m.sourceType, ownerUnitName: m.ownerUnitName, timeRange: `${m.startTimeLabel} - ${m.endTimeLabel}`, locationName: m.locationName });
        }
        if (payload.recordType === 'meeting' && m.recordType === 'meeting' && targetLeaders.size > 0) {
          const exL = new Set([...(m.chairStaffId ? [m.chairStaffId] : []), ...(m.attendeeStaffIds || [])]);
          const shared = [...targetLeaders].filter((x) => exL.has(x));
          if (shared.length > 0) {
            leaderConflicts.push({ id, title: m.title, chairName: m.chairName, timeRange: `${m.startTimeLabel} - ${m.endTimeLabel}` });
          }
        }
      }

      if (roomConflicts.length > 0) {
        return sendJson(res, 409, { code: 'ROOM_CONFLICT', error: 'CHẶN CỨNG: Phòng họp nội bộ đã có lịch sử dụng trong khung giờ này.', conflicts: roomConflicts });
      }
      if (leaderConflicts.length > 0 && !payload.leaderConflictOverride?.confirmed) {
        return sendJson(res, 409, { code: 'LEADER_CONFLICT_WARNING', error: 'CẢNH BÁO MỀM: Trùng lịch Lãnh đạo chủ trì/tham dự.', conflicts: leaderConflicts });
      }

      const id = meetingId || `mtg_${Date.now()}`;
      const existing = meetingId ? getDoc(`meetings/${id}`) : null;
      const pinCode = String(crypto.randomInt(100000, 999999));

      setDoc(`meetings/${id}`, {
        ...payload,
        sourceType: 'ubnd_weekly',
        startTime: tsObj(startMs),
        endTime: tsObj(endMs),
        bookingStatus: 'approved',
        ownerUnitId: ctx.user.unitId || 'unit_vp',
        ownerUnitName: ctx.user.unitName || 'Văn phòng HĐND và UBND',
        paperless: existing?.paperless || { status: 'open', attendanceLocked: false, pinHash: sha256Hex(pinCode) },
        updatedAt: tsObj(),
        createdAt: existing?.createdAt || tsObj(),
      });

      if (!meetingId) {
        setDoc(`meeting_secrets/${id}`, { pinCode, ownerUnitId: 'unit_vp', sourceType: 'ubnd_weekly' });
        setDoc(`meeting_runtime_secrets/${id}`, { qrKeyHex: crypto.randomBytes(32).toString('hex') });
      }
      addAudit(ctx.user, meetingId ? 'WEEKLY_SCHEDULE_UPDATED' : 'WEEKLY_SCHEDULE_CREATED', 'meetings', id, `${meetingId ? 'Cập nhật' : 'Tạo'} lịch tuần: ${payload.title}`);
      return sendJson(res, 200, { success: true, id, pinCode });
    }

    if (pathname === '/api/schedules/clone-fixed' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx || !['admin', 'office_leader', 'office_staff'].includes(ctx.user.role)) return sendJson(res, 403, { error: 'Không có quyền.' });
      const { sourceWeekKey, targetWeekKey } = await readJsonBody(req);
      const src = listCollection('meetings').filter(
        ({ data }) => data.weekKey === sourceWeekKey && data.sourceType === 'ubnd_weekly' && (data.isFixedTemplate || data.recordType === 'weekend_duty' || data.recordType === 'saturday_tthc')
      );
      let count = 0;
      for (const { data: item } of src) {
        const oldDate = new Date(`${item.date}T00:00:00Z`);
        oldDate.setUTCDate(oldDate.getUTCDate() + 7);
        const newDate = oldDate.toISOString().slice(0, 10);
        const newId = `mtg_clone_${Date.now()}_${count}`;
        const pin = String(crypto.randomInt(100000, 999999));
        setDoc(`meetings/${newId}`, {
          ...item,
          weekKey: targetWeekKey,
          date: newDate,
          startTime: tsObj(getMs(item.startTime) + 7 * 86400000),
          endTime: tsObj(getMs(item.endTime) + 7 * 86400000),
          paperless: { status: 'open', attendanceLocked: false, pinHash: sha256Hex(pin) },
          createdAt: tsObj(),
          updatedAt: tsObj(),
        });
        setDoc(`meeting_secrets/${newId}`, { pinCode: pin, ownerUnitId: 'unit_vp', sourceType: 'ubnd_weekly' });
        setDoc(`meeting_runtime_secrets/${newId}`, { qrKeyHex: crypto.randomBytes(32).toString('hex') });
        count++;
      }
      addAudit(ctx.user, 'WEEKLY_SCHEDULE_CLONED', 'weekly_schedules', targetWeekKey, `Nhân bản ${count} lịch cố định sang tuần ${targetWeekKey}`);
      return sendJson(res, 200, { success: true, clonedCount: count });
    }

    // ===== API BOOKINGS =====
    if (pathname === '/api/bookings/create' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx) return sendJson(res, 401, { error: 'Chưa đăng nhập.' });
      const body = await readJsonBody(req);
      const startMs = Date.parse(body.startIso);
      const endMs = Date.parse(body.endIso);
      const conflict = listCollection('meetings').find(
        ({ data: m }) =>
          m.locationId === body.locationId &&
          m.date === body.date &&
          ['approved', 'relocated', 'pending'].includes(m.bookingStatus) &&
          startMs < getMs(m.endTime) &&
          endMs > getMs(m.startTime)
      );
      if (conflict) {
        return sendJson(res, 409, { error: `CHẶN CỨNG: Phòng đã có lịch "${conflict.data.title}" (${conflict.data.startTimeLabel}-${conflict.data.endTimeLabel}).` });
      }
      const id = `bk_${Date.now()}`;
      const pin = String(crypto.randomInt(100000, 999999));
      setDoc(`meetings/${id}`, {
        ...body,
        sourceType: 'unit_booking',
        recordType: 'meeting',
        startTime: tsObj(startMs),
        endTime: tsObj(endMs),
        locationType: 'internal_room',
        bookingStatus: 'pending',
        ownerUnitId: ctx.user.unitId || ctx.user.uid,
        ownerUnitName: ctx.user.unitName || ctx.user.fullName,
        paperless: { status: 'open', attendanceLocked: false, pinHash: sha256Hex(pin) },
        createdAt: tsObj(),
        updatedAt: tsObj(),
      });
      setDoc(`meeting_secrets/${id}`, { pinCode: pin, ownerUnitId: ctx.user.unitId || ctx.user.uid, sourceType: 'unit_booking' });
      setDoc(`meeting_runtime_secrets/${id}`, { qrKeyHex: crypto.randomBytes(32).toString('hex') });
      addAudit(ctx.user, 'BOOKING_CREATED', 'meetings', id, `Gửi đơn mượn ${body.locationName}: ${body.title}`);
      return sendJson(res, 200, { success: true, id });
    }

    if (pathname === '/api/bookings/action' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx) return sendJson(res, 401, { error: 'Chưa đăng nhập.' });
      const { bookingId, action, reason = '', newLocationId } = await readJsonBody(req);
      if (action !== 'cancel' && !['admin', 'office_leader'].includes(ctx.user.role)) {
        return sendJson(res, 403, { error: 'Chỉ Lãnh đạo Văn phòng / Quản trị viên có quyền phê duyệt hoặc thu hồi phòng.' });
      }
      const m = getDoc(`meetings/${bookingId}`);
      if (!m) return sendJson(res, 404, { error: 'Không tìm thấy đơn đặt phòng.' });

      if (action === 'approve') {
        setDoc(`meetings/${bookingId}`, { bookingStatus: 'approved', updatedAt: tsObj() }, true);
        addAudit(ctx.user, 'BOOKING_APPROVED', 'meetings', bookingId, `Duyệt mượn ${m.locationName} cho ${m.ownerUnitName}`);
      } else if (action === 'reject') {
        setDoc(`meetings/${bookingId}`, { bookingStatus: 'rejected', preemptionInfo: { action: 'rejected', reason } }, true);
        addAudit(ctx.user, 'BOOKING_REJECTED', 'meetings', bookingId, `Từ chối đơn mượn phòng ${m.ownerUnitName}`, reason);
      } else if (action === 'preempt') {
        setDoc(`meetings/${bookingId}`, { bookingStatus: 'preempted', preemptionInfo: { action: 'preempted', reason, previousLocationName: m.locationName } }, true);
        addAudit(ctx.user, 'BOOKING_PREEMPTED', 'meetings', bookingId, `Thu hồi ưu tiên ${m.locationName} từ ${m.ownerUnitName}`, reason);
      } else if (action === 'relocate') {
        const newLoc = getDoc(`master_locations/${newLocationId}`);
        setDoc(
          `meetings/${bookingId}`,
          {
            bookingStatus: 'relocated',
            locationId: newLocationId,
            locationName: newLoc?.name || 'Phòng mới',
            preemptionInfo: { action: 'relocated', reason, previousLocationName: m.locationName, newLocationName: newLoc?.name },
          },
          true
        );
        addAudit(ctx.user, 'BOOKING_RELOCATED', 'meetings', bookingId, `Điều chuyển ${m.ownerUnitName} từ ${m.locationName} -> ${newLoc?.name}`, reason);
      } else if (action === 'cancel') {
        const wasApproved = m.bookingStatus === 'approved' || m.bookingStatus === 'relocated';
        if (ctx.user.role === 'unit_user' && m.ownerUnitId !== ctx.user.unitId) {
          return sendJson(res, 403, { error: 'Bạn chỉ được hủy lịch của đơn vị mình.' });
        }
        if (wasApproved && !reason.trim()) {
          return sendJson(res, 400, { error: 'Bắt buộc nhập lý do khi hủy trả phòng đã duyệt.' });
        }
        setDoc(
          `meetings/${bookingId}`,
          {
            bookingStatus: 'cancelled',
            preemptionInfo: reason.trim() ? { action: 'cancelled', reason: reason.trim() } : m.preemptionInfo || null,
            updatedAt: tsObj(),
          },
          true
        );
        addAudit(
          ctx.user,
          'BOOKING_CANCELLED',
          'meetings',
          bookingId,
          `${wasApproved ? 'Hủy trả phòng đã duyệt' : 'Hủy đơn mượn phòng'} "${m.title}" (${m.locationName})`,
          reason
        );
      }
      return sendJson(res, 200, { success: true });
    }

    // ===== API DRIVE MOCK & CLOSE MEETING =====
    if (pathname === '/api/drive/init-upload' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx) return sendJson(res, 401, { error: 'Chưa đăng nhập.' });
      const fileId = `local_file_${Date.now()}`;
      return sendJson(res, 200, { uploadUrl: `/_local_drive/upload/${fileId}`, folderId: 'local_folder' });
    }

    if (pathname === '/api/drive/finalize-upload' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx) return sendJson(res, 401, { error: 'Chưa đăng nhập.' });
      const body = await readJsonBody(req);
      if (body.action === 'delete') {
        deleteDoc(`meetings/${body.meetingId}/documents/${body.docId}`);
        addAudit(ctx.user, 'DOCUMENT_DELETED', `meetings/${body.meetingId}/documents`, body.docId, `Xóa tài liệu ${body.docId}`);
        return sendJson(res, 200, { success: true });
      }
      const docId = `doc_${Date.now()}`;
      const shareStatus = body.securityLevel === 'public_meeting' ? 'anyone_view' : 'restricted';
      setDoc(`meetings/${body.meetingId}/documents/${docId}`, {
        title: body.title,
        fileName: body.fileName,
        mimeType: body.mimeType,
        sizeBytes: body.sizeBytes,
        securityLevel: body.securityLevel,
        driveFileId: body.driveFileId,
        driveShareStatus: shareStatus,
        uploadedBy: ctx.user.uid,
        uploadedByName: ctx.user.fullName,
        uploadedAt: tsObj(),
      });
      addAudit(ctx.user, 'DOCUMENT_UPLOADED', `meetings/${body.meetingId}/documents`, docId, `Tải tài liệu "${body.title}" (${body.securityLevel})`);
      return sendJson(res, 200, { success: true, docId, driveShareStatus: shareStatus });
    }

    if (pathname === '/api/drive/view-internal' && req.method === 'GET') {
      const ctx = parseBearerUser(req);
      if (!ctx) return sendJson(res, 401, { error: 'Cần đăng nhập tài khoản nội bộ + 2FA.' });
      const meetingId = url.searchParams.get('meetingId');
      const docId = url.searchParams.get('docId');
      const d = getDoc(`meetings/${meetingId}/documents/${docId}`);
      if (!d) return sendJson(res, 404, { error: 'Không tìm thấy tài liệu.' });
      const file = localFiles.get(d.driveFileId);
      if (!file) return sendJson(res, 404, { error: 'Không tìm thấy nội dung tệp.' });
      res.writeHead(200, { 'Content-Type': file.mimeType, 'Cache-Control': 'private, no-store' });
      return res.end(file.buffer);
    }

    if (pathname === '/api/meetings/close' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx || !['admin', 'office_leader'].includes(ctx.user.role)) return sendJson(res, 403, { error: 'Chỉ Lãnh đạo Văn phòng / Quản trị viên được Đóng cuộc họp.' });
      const { meetingId, reason } = await readJsonBody(req);
      const m = getDoc(`meetings/${meetingId}`);
      if (!m) return sendJson(res, 404, { error: 'Không tìm thấy cuộc họp.' });
      const docs = listCollection(`meetings/${meetingId}/documents`).filter(({ data }) => data.securityLevel === 'public_meeting' && data.driveShareStatus !== 'revoked');
      docs.forEach(({ id }) => {
        setDoc(`meetings/${meetingId}/documents/${id}`, { driveShareStatus: 'revoked', revokedAt: tsObj(), revokedBy: ctx.user.uid }, true);
      });
      setDoc(`meetings/${meetingId}`, { paperless: { ...m.paperless, status: 'closed', attendanceLocked: true, closedAt: tsObj(), closedBy: ctx.user.uid } }, true);
      addAudit(ctx.user, 'MEETING_CLOSED_DRIVE_REVOKED', 'meetings', meetingId, `Đóng cuộc họp "${m.title}" & Thu hồi ${docs.length} liên kết Drive`, reason);
      return sendJson(res, 200, { success: true, revokedCount: docs.length, failedFileIds: [] });
    }

    if (pathname === '/api/meetings/votes' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx) return sendJson(res, 401, { error: 'Chưa đăng nhập.' });
      const { action = 'list', meetingId, voteId, title, description = '', options = [], isSecret = false, optionId, nextStatus = 'closed' } = await readJsonBody(req);
      const m = getDoc(`meetings/${meetingId}`);
      if (!m) return sendJson(res, 404, { error: 'Không tìm thấy cuộc họp.' });
      if (!m.enableVoting) return sendJson(res, 403, { error: 'Cuộc họp chưa bật Biểu quyết.' });
      const isMgr = canManage(ctx.user, m);

      if (action === 'list') {
        const list = listCollection(`meetings/${meetingId}/votes`).map(({ id, data }) => {
          const myB = getDoc(`meetings/${meetingId}/votes/${id}/ballots/uid_${ctx.user.uid}`);
          return {
            id,
            ...data,
            createdAtMs: getMs(data.createdAt),
            myVote: myB ? { optionId: myB.optionId, optionLabel: myB.optionLabel, votedAtMs: getMs(myB.votedAt) } : null,
          };
        });
        return sendJson(res, 200, { votes: list });
      }
      if (action === 'create') {
        if (!isMgr) return sendJson(res, 403, { error: 'Không có quyền tạo biểu quyết.' });
        const cleanOpts = (options.length >= 2 ? options : ['Tán thành', 'Không tán thành', 'Không ý kiến'])
          .map((o, idx) => ({ id: `opt_${idx}`, label: String(typeof o === 'string' ? o : o?.label || '').trim() }))
          .filter((o) => o.label);
        const counts = {};
        cleanOpts.forEach((o) => (counts[o.id] = 0));
        const vid = `vote_${Date.now()}`;
        setDoc(`meetings/${meetingId}/votes/${vid}`, {
          title: String(title || '').trim(),
          description: String(description || '').trim(),
          options: cleanOpts,
          isSecret: Boolean(isSecret),
          status: 'open',
          counts,
          totalBallots: 0,
          createdBy: ctx.user.uid,
          createdByName: ctx.user.fullName,
          createdAt: tsObj(),
        });
        addAudit(ctx.user, 'VOTE_CREATED', 'meetings', meetingId, `Tạo biểu quyết: ${title}`);
        return sendJson(res, 200, { success: true, voteId: vid });
      }
      if (action === 'cast') {
        const v = getDoc(`meetings/${meetingId}/votes/${voteId}`);
        if (!v || v.status !== 'open') return sendJson(res, 403, { error: 'Biểu quyết đã chốt hoặc không tồn tại.' });
        const bKey = `meetings/${meetingId}/votes/${voteId}/ballots/uid_${ctx.user.uid}`;
        if (getDoc(bKey)) return sendJson(res, 409, { error: 'Bạn đã bỏ phiếu cho nội dung này rồi.' });
        const opt = (v.options || []).find((o) => o.id === optionId);
        if (!opt) return sendJson(res, 400, { error: 'Phương án không hợp lệ.' });
        setDoc(bKey, { userId: ctx.user.uid, fullName: ctx.user.fullName, title: ctx.user.shortTitle || '', unitName: ctx.user.unitName || '', optionId: opt.id, optionLabel: opt.label, votedAt: tsObj() });
        const nextCounts = { ...(v.counts || {}), [opt.id]: (Number(v.counts?.[opt.id]) || 0) + 1 };
        setDoc(`meetings/${meetingId}/votes/${voteId}`, { counts: nextCounts, totalBallots: (Number(v.totalBallots) || 0) + 1 }, true);
        return sendJson(res, 200, { success: true, message: `Đã ghi nhận phiếu: "${opt.label}".` });
      }
      if (action === 'toggle_status') {
        if (!isMgr) return sendJson(res, 403, { error: 'Không có quyền.' });
        setDoc(`meetings/${meetingId}/votes/${voteId}`, { status: nextStatus === 'open' ? 'open' : 'closed' }, true);
        addAudit(ctx.user, 'VOTE_STATUS_CHANGED', 'meetings', meetingId, `${nextStatus === 'closed' ? 'Chốt' : 'Mở lại'} biểu quyết ${voteId}`);
        return sendJson(res, 200, { success: true });
      }
      if (action === 'delete') {
        if (!isMgr) return sendJson(res, 403, { error: 'Không có quyền.' });
        deleteDoc(`meetings/${meetingId}/votes/${voteId}`);
        addAudit(ctx.user, 'VOTE_DELETED', 'meetings', meetingId, `Xóa biểu quyết ${voteId}`);
        return sendJson(res, 200, { success: true });
      }
      if (action === 'list_ballots') {
        const v = getDoc(`meetings/${meetingId}/votes/${voteId}`);
        if (!v) return sendJson(res, 404, { error: 'Không tìm thấy.' });
        if (v.isSecret) return sendJson(res, 403, { error: 'Biểu quyết kín không hiển thị danh tính.' });
        const ballots = listCollection(`meetings/${meetingId}/votes/${voteId}/ballots`).map(({ id, data }) => ({ id, ...data, votedAtMs: getMs(data.votedAt) }));
        return sendJson(res, 200, { ballots });
      }
      return sendJson(res, 400, { error: 'Hành động không hợp lệ.' });
    }

    // ===== PORTAL PIN & QR 30s & ATTENDANCE =====
    if (pathname === '/api/portal/verify-pin' && req.method === 'POST') {
      const { meetingId, pinCode } = await readJsonBody(req);
      const m = getDoc(`meetings/${meetingId}`);
      if (!m) return sendJson(res, 404, { error: 'Không tìm thấy cuộc họp.' });
      if (m.paperless?.status === 'closed') return sendJson(res, 403, { error: 'Cuộc họp đã đóng. Toàn bộ liên kết tài liệu đã bị thu hồi.' });
      if (sha256Hex(String(pinCode || '').trim()) !== m.paperless?.pinHash) return sendJson(res, 401, { error: 'Mã PIN không chính xác.' });

      const docs = listCollection(`meetings/${meetingId}/documents`)
        .filter(({ data }) => data.securityLevel === 'public_meeting' && data.driveShareStatus === 'anyone_view')
        .map(({ id, data }) => ({ id, ...data }));

      const nowMs = Date.now();
      const startMs = getMs(m.startTime);
      let st = 'open';
      if (m.paperless?.attendanceLocked) st = 'locked';
      else if (nowMs < startMs - 30 * 60000) st = 'too_early';
      else if (nowMs > startMs + 20 * 60000) st = 'too_late';

      const { delegateDocUrl: _hiddenInternal, delegateDocLinks: _hiddenLinks, ...safeMeeting } = m;
      return sendJson(res, 200, {
        orgName: getDoc('system_settings/default')?.orgName || 'UBND PHƯỜNG BÌNH THỚI',
        meeting: { id: meetingId, ...safeMeeting, guestDocUrl: m.guestDocUrl || '', attendanceWindowStatus: st },
        documents: docs,
      });
    }

    if (pathname === '/api/attendance/qr-token' && req.method === 'GET') {
      const ctx = parseBearerUser(req);
      if (!ctx) return sendJson(res, 401, { error: 'Chưa đăng nhập.' });
      const meetingId = url.searchParams.get('meetingId');
      const m = getDoc(`meetings/${meetingId}`);
      if (!m || !canManage(ctx.user, m)) return sendJson(res, 403, { error: 'Không có quyền trình chiếu QR.' });
      const rt = getDoc(`meeting_runtime_secrets/${meetingId}`);
      const nowMs = Date.now();
      const step = Math.floor(nowMs / STEP_MS);
      const remainingMs = STEP_MS - (nowMs % STEP_MS);
      const sig = hmacSha256Hex(rt.qrKeyHex, `${meetingId}:${step}`);
      const startMs = getMs(m.startTime);
      let windowStatus = 'open';
      if (m.paperless?.status === 'closed') windowStatus = 'closed';
      else if (m.paperless?.attendanceLocked) windowStatus = 'locked';
      else if (nowMs < startMs - 30 * 60000) windowStatus = 'too_early';
      else if (nowMs > startMs + 20 * 60000) windowStatus = 'too_late';
      return sendJson(res, 200, { qrPayload: `${meetingId}.${step}.${sig}`, step, remainingMs, serverTimeMs: nowMs, windowStatus });
    }

    if (pathname === '/api/attendance/check-in' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const { meetingId, mode, pinCode, qrPayload, checkInChannel, participationMode, proxyForName, phone, fullName, unitName, deviceFingerprintHash } = body;
      const m = getDoc(`meetings/${meetingId}`);
      if (!m) return sendJson(res, 404, { error: 'Không tìm thấy cuộc họp.' });
      if (m.paperless?.status === 'closed' || m.paperless?.attendanceLocked) {
        return sendJson(res, 403, { error: 'Sổ điểm danh đã khóa hoặc cuộc họp đã đóng.' });
      }
      const nowMs = Date.now();
      const startMs = getMs(m.startTime);
      if (nowMs < startMs - 30 * 60000) return sendJson(res, 403, { error: 'Chưa đến giờ điểm danh (mở trước 30 phút).' });
      if (nowMs > startMs + 20 * 60000) return sendJson(res, 403, { error: 'Đã quá giờ điểm danh (+20 phút sau giờ khai mạc).' });

      if (m.meetingFormat === 'in_person' && checkInChannel !== 'in_person_qr') {
        return sendJson(res, 403, { error: 'Cuộc họp Trực tiếp bắt buộc quét Mã QR động 30 giây.' });
      }
      if (checkInChannel === 'in_person_qr') {
        const parts = String(qrPayload || '').split('.');
        const currentStep = Math.floor(nowMs / STEP_MS);
        const rt = getDoc(`meeting_runtime_secrets/${meetingId}`);
        if (parts.length !== 3 || parts[0] !== meetingId) return sendJson(res, 400, { error: 'Mã QR không hợp lệ.' });
        const step = Number(parts[1]);
        if (step > currentStep || step < currentStep - 1) return sendJson(res, 403, { error: 'Mã QR động 30 giây đã hết hạn.' });
        if (hmacSha256Hex(rt.qrKeyHex, `${meetingId}:${step}`) !== parts[2]) return sendJson(res, 403, { error: 'Chữ ký QR không hợp lệ.' });
      }

      if (mode === 'internal') {
        const ctx = parseBearerUser(req);
        if (!ctx) return sendJson(res, 401, { error: 'Cần đăng nhập nội bộ.' });
        const u = ctx.user;
        const recId = `uid_${u.uid}`;
        if (getDoc(`meetings/${meetingId}/attendance/${recId}`) || getDoc(`meetings/${meetingId}/attendance_locks/uid_${u.uid}`)) {
          return sendJson(res, 409, { error: 'Tài khoản của bạn đã điểm danh cuộc họp này rồi (khóa 1 lần).' });
        }
        if (u.phone && getDoc(`meetings/${meetingId}/attendance_locks/phone_${u.phone}`)) {
          return sendJson(res, 409, { error: `Số điện thoại (${maskPhone(u.phone)}) của bạn đã được dùng để điểm danh trước đó (chống trùng chéo).` });
        }
        setDoc(`meetings/${meetingId}/attendance/${recId}`, {
          recordId: recId,
          attendeeType: 'internal',
          userId: u.uid,
          phone: u.phone || '',
          phoneMasked: maskPhone(u.phone),
          fullName: u.fullName,
          title: u.fullTitle || u.shortTitle,
          unitName: u.unitName,
          participationMode,
          proxyForName: participationMode === 'proxy' ? proxyForName : '',
          checkInChannel,
          checkedInAt: tsObj(),
        });
        setDoc(`meetings/${meetingId}/attendance_locks/uid_${u.uid}`, { recordId: recId });
        if (u.phone) setDoc(`meetings/${meetingId}/attendance_locks/phone_${u.phone}`, { recordId: recId });
        return sendJson(res, 200, { success: true, recordId: recId, message: 'Điểm danh thành công!' });
      } else {
        if (sha256Hex(String(pinCode || '').trim()) !== m.paperless?.pinHash) return sendJson(res, 401, { error: 'Mã PIN không hợp lệ.' });
        const cleanPhone = String(phone || '').replace(/\D/g, '');
        if (!isValidVnPhone10(cleanPhone)) return sendJson(res, 400, { error: 'SĐT phải đúng 10 chữ số hợp lệ tại Việt Nam.' });
        const recId = `phone_${cleanPhone}`;
        const devKey = `device_${sha256Hex(deviceFingerprintHash).slice(0, 32)}`;
        if (getDoc(`meetings/${meetingId}/attendance/${recId}`) || getDoc(`meetings/${meetingId}/attendance_locks/phone_${cleanPhone}`)) {
          return sendJson(res, 409, { error: 'Số điện thoại này đã điểm danh cuộc họp này rồi.' });
        }
        if (getDoc(`meetings/${meetingId}/attendance_locks/${devKey}`)) {
          return sendJson(res, 409, { error: 'Thiết bị/trình duyệt này đã điểm danh cho cuộc họp này (khóa 1 lần/thiết bị).' });
        }
        setDoc(`meetings/${meetingId}/attendance/${recId}`, {
          recordId: recId,
          attendeeType: 'guest',
          userId: null,
          phone: cleanPhone,
          phoneMasked: maskPhone(cleanPhone),
          fullName: fullName.trim(),
          title: 'Khách mời',
          unitName: unitName.trim(),
          participationMode,
          proxyForName: participationMode === 'proxy' ? proxyForName : '',
          checkInChannel,
          deviceHash: devKey,
          checkedInAt: tsObj(),
        });
        setDoc(`meetings/${meetingId}/attendance_locks/phone_${cleanPhone}`, { recordId: recId });
        setDoc(`meetings/${meetingId}/attendance_locks/${devKey}`, { recordId: recId });
        return sendJson(res, 200, { success: true, recordId: recId, message: 'Điểm danh thành công!' });
      }
    }

    if (pathname === '/api/attendance/manage' && req.method === 'POST') {
      const ctx = parseBearerUser(req);
      if (!ctx) return sendJson(res, 401, { error: 'Chưa đăng nhập.' });
      const { action, meetingId, recordId, updates, reason } = await readJsonBody(req);
      const m = getDoc(`meetings/${meetingId}`);
      if (!m || !canManage(ctx.user, m)) return sendJson(res, 403, { error: 'Không có quyền.' });
      if (action === 'lock') {
        setDoc(`meetings/${meetingId}`, { paperless: { ...m.paperless, attendanceLocked: true } }, true);
        addAudit(ctx.user, 'ATTENDANCE_LOCKED', 'meetings', meetingId, `Chốt sổ điểm danh "${m.title}"`, reason);
        return sendJson(res, 200, { success: true });
      }
      const old = getDoc(`meetings/${meetingId}/attendance/${recordId}`);
      if (!old) return sendJson(res, 404, { error: 'Không tìm thấy bản ghi.' });
      if (action === 'edit') {
        setDoc(`meetings/${meetingId}/attendance/${recordId}`, { ...updates, editedBy: ctx.user.uid, editedByName: ctx.user.fullName, editReason: reason }, true);
        addAudit(ctx.user, 'ATTENDANCE_EDITED', `meetings/${meetingId}/attendance`, recordId, `Hiệu chỉnh điểm danh "${old.fullName}"`, reason);
      } else if (action === 'delete') {
        deleteDoc(`meetings/${meetingId}/attendance/${recordId}`);
        if (old.userId) deleteDoc(`meetings/${meetingId}/attendance_locks/uid_${old.userId}`);
        if (old.phone) deleteDoc(`meetings/${meetingId}/attendance_locks/phone_${old.phone}`);
        if (old.deviceHash) deleteDoc(`meetings/${meetingId}/attendance_locks/${old.deviceHash}`);
        addAudit(ctx.user, 'ATTENDANCE_DELETED', `meetings/${meetingId}/attendance`, recordId, `Xóa lượt điểm danh nhầm "${old.fullName}"`, reason);
      }
      return sendJson(res, 200, { success: true });
    }

    return sendJson(res, 404, { error: `Không tìm thấy API ${pathname}` });
  } catch (err) {
    console.error('[local-dev-server]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi máy chủ Local Sandbox.' });
  }
});

server.listen(PORT, () => {
  console.log(`\n=============================================================`);
  console.log(`LOCAL SANDBOX SERVER đang chạy tại: http://localhost:${PORT}`);
  console.log(`Tài khoản thử nghiệm (Mật khẩu chung: 12345678):`);
  console.log(`  1. Admin / LĐ VP:     admin@binhthoi.gov.vn`);
  console.log(`  2. Chuyên viên VP:    vanphong@binhthoi.gov.vn (Test setup 2FA lần đầu)`);
  console.log(`  3. Đơn vị (P. VHXH):  vhxh@binhthoi.gov.vn`);
  console.log(`  4. Đại biểu nội bộ:   daibieu@binhthoi.gov.vn`);
  console.log(`  5. Cổng Khách mời:    /portal/mtg_live_now (Mã PIN: 123456)`);
  console.log(`=============================================================\n`);
});
