import admin from 'firebase-admin';

/**
 * Script khởi tạo dữ liệu gốc ban đầu (Seed Master Data & Cài đặt mặc định cho UBND Phường Bình Thới).
 * Chạy 1 lần sau khi cấu hình .env: node --env-file=.env scripts/seed-initial-data.mjs
 */

const projectId = process.env.FIREBASE_PROJECT_ID;
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');

if (!projectId || !clientEmail || !privateKey) {
  console.error('Thiếu cấu hình FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY trong .env');
  process.exit(1);
}

admin.initializeApp({
  credential: admin.credential.cert({ projectId, clientEmail, privateKey }),
});

const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;

async function main() {
  console.log('Đang khởi tạo Cài đặt Hệ thống & Danh mục chuẩn (UBND Phường Bình Thới)...');

  await db.collection('system_settings').doc('default').set(
    {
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
      driveRootFolderId: process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID || '',
      attendanceWindowBeforeMin: 30,
      attendanceWindowAfterMin: 20,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  const units = [
    { id: 'unit_vp', code: 'VP', name: 'Văn phòng HĐND và UBND', shortName: 'VP.HĐND&UBND', order: 1 },
    { id: 'unit_vhxh', code: 'VHXH', name: 'Phòng Văn hóa - Xã hội', shortName: 'Phòng VHXH', order: 2 },
    { id: 'unit_kthtdt', code: 'KTHTDT', name: 'Phòng Kinh tế, Hạ tầng và Đô thị', shortName: 'Phòng KTHTĐT', order: 3 },
    { id: 'unit_ttpvhcc', code: 'TTPVHCC', name: 'Trung tâm Phục vụ Hành chính công', shortName: 'TTPVHCC', order: 4 },
  ];
  for (const u of units) {
    await db.collection('master_units').doc(u.id).set({ ...u, isInternalUnit: true, isActive: true }, { merge: true });
  }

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
  ];
  for (const l of locations) {
    await db.collection('master_locations').doc(l.id).set({ ...l, isActive: true }, { merge: true });
  }

  const signers = [
    {
      id: 'signer_ct',
      label: 'Chủ tịch UBND phường',
      headingLines: ['CHỦ TỊCH'],
      signerFullName: '(Cập nhật tên Chủ tịch)',
      order: 1,
    },
    {
      id: 'signer_pct',
      label: 'Phó Chủ tịch UBND phường',
      headingLines: ['KT. CHỦ TỊCH', 'PHÓ CHỦ TỊCH'],
      signerFullName: '(Cập nhật tên Phó Chủ tịch)',
      order: 2,
    },
    {
      id: 'signer_cvp',
      label: 'TL. Chủ tịch - Chánh Văn phòng',
      headingLines: ['TL. CHỦ TỊCH', 'CHÁNH VĂN PHÒNG'],
      signerFullName: '(Cập nhật tên Chánh Văn phòng)',
      order: 3,
    },
    {
      id: 'signer_pcvp',
      label: 'TL. Chủ tịch - Phó Chánh Văn phòng',
      headingLines: ['TL. CHỦ TỊCH', 'KT. CHÁNH VĂN PHÒNG', 'PHÓ CHÁNH VĂN PHÒNG'],
      signerFullName: '(Cập nhật tên Phó Chánh VP)',
      order: 4,
    },
  ];
  for (const s of signers) {
    await db.collection('master_signers').doc(s.id).set({ ...s, isActive: true }, { merge: true });
  }

  console.log('Hoàn tất khởi tạo dữ liệu mẫu thành công!');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
