import admin from 'firebase-admin';

/**
 * Script tạo tài khoản Quản trị hệ thống (admin) đầu tiên trên Firebase Auth & Firestore.
 * Cách chạy: node --env-file=.env scripts/create-first-admin.mjs admin@binhthoi.gov.vn MatKhauManh123 "Quản trị hệ thống"
 */

const [emailArg, passwordArg, fullNameArg = 'Quản trị hệ thống'] = process.argv.slice(2);
if (!emailArg || !passwordArg || passwordArg.length < 8) {
  console.error('Cách dùng: node --env-file=.env scripts/create-first-admin.mjs <email> <matkhau>=8kytu "<Ho ten>"');
  process.exit(1);
}

const projectId = process.env.FIREBASE_PROJECT_ID;
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');

admin.initializeApp({
  credential: admin.credential.cert({ projectId, clientEmail, privateKey }),
});

const auth = admin.auth();
const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;

async function main() {
  const email = emailArg.trim().toLowerCase();
  let userRecord;
  try {
    userRecord = await auth.getUserByEmail(email);
    await auth.updateUser(userRecord.uid, { password: passwordArg, displayName: fullNameArg });
    console.log('Đã cập nhật mật khẩu tài khoản có sẵn:', email);
  } catch {
    userRecord = await auth.createUser({
      email,
      password: passwordArg,
      displayName: fullNameArg,
    });
    console.log('Đã tạo tài khoản Firebase Auth mới:', email);
  }

  await db.collection('users').doc(userRecord.uid).set(
    {
      uid: userRecord.uid,
      email,
      role: 'admin',
      staffId: null,
      unitId: 'unit_vp',
      unitName: 'Văn phòng HĐND và UBND',
      fullName: fullNameArg,
      shortTitle: 'Quản trị HT',
      fullTitle: 'Quản trị viên Hệ thống',
      phone: '',
      phoneMasked: '',
      isActive: true,
      twoFactorEnabled: false,
      twoFactorSetupAt: null,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  console.log(`HOÀN TẤT! Tài khoản Quản trị hệ thống (${email}) đã sẵn sàng. Đăng nhập lần đầu sẽ quét QR Google Authenticator để bật 2FA.`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
