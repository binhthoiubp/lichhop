import * as OTPAuth from 'otpauth';
import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { encryptText } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';

/**
 * POST /api/auth/2fa-setup
 * Sinh mã bí mật TOTP tạm thời (mã hóa AES-256-GCM lưu trên server) và trả otpauth URI để quét bằng Google Authenticator.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: false });
    if (!ctx) return;

    const { user } = ctx;
    if (user.twoFactorEnabled) {
      return sendJson(res, 400, {
        error: 'Tài khoản đã kích hoạt 2FA. Nếu mất thiết bị, vui lòng liên hệ Admin để đặt lại 2FA.',
      });
    }

    const secret = new OTPAuth.Secret({ size: 20 });
    const issuer = process.env.TOTP_ISSUER || 'UBND Phuong Binh Thoi';
    const totp = new OTPAuth.TOTP({
      issuer,
      label: user.email || user.uid,
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret,
    });

    const encrypted = encryptText(secret.base32);
    const { db, FieldValue } = getFirebaseAdmin();

    await db.collection('user_2fa_secrets').doc(user.uid).set(
      {
        tempEncryptedSecret: encrypted.ciphertext,
        tempIv: encrypted.iv,
        tempAuthTag: encrypted.authTag,
        verified: false,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return sendJson(res, 200, {
      otpauthUrl: totp.toString(),
      manualKey: secret.base32,
      issuer,
    });
  } catch (err) {
    console.error('[2fa-setup]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi khởi tạo xác thực 2 lớp (2FA).' });
  }
}
