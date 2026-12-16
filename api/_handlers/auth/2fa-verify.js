import * as OTPAuth from 'otpauth';
import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { decryptText } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';

/**
 * POST /api/auth/2fa-verify
 * Xác thực mã TOTP 6 số cho phiên đăng nhập hiện tại (chống dùng lại mã trong cùng khung 30s).
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: false });
    if (!ctx) return;

    const { decoded, user } = ctx;
    if (!user.twoFactorEnabled) {
      return sendJson(res, 400, { error: 'Tài khoản chưa kích hoạt 2FA.', code: 'REQUIRE_2FA_SETUP' });
    }

    const code = String(req.body?.code || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) {
      return sendJson(res, 400, { error: 'Mã xác thực 2FA phải gồm đúng 6 chữ số.' });
    }

    const { db, FieldValue, Timestamp } = getFirebaseAdmin();
    const secretRef = db.collection('user_2fa_secrets').doc(user.uid);
    const secretSnap = await secretRef.get();

    if (!secretSnap.exists || !secretSnap.data().encryptedSecret) {
      return sendJson(res, 400, { error: 'Không tìm thấy khóa bảo mật 2FA. Liên hệ Admin đặt lại 2FA.' });
    }

    const data = secretSnap.data();
    const base32Secret = decryptText({
      ciphertext: data.encryptedSecret,
      iv: data.iv,
      authTag: data.authTag,
    });

    const totp = new OTPAuth.TOTP({
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(base32Secret),
    });

    const delta = totp.validate({ token: code, window: 1 });
    if (delta === null) {
      return sendJson(res, 401, { error: 'Mã 6 số không đúng hoặc đã hết hạn. Vui lòng thử mã mới.' });
    }

    const usedStep = Math.floor(Date.now() / 1000 / 30) + delta;
    if (typeof data.lastUsedStep === 'number' && usedStep <= data.lastUsedStep) {
      return sendJson(res, 401, { error: 'Mã OTP này đã được sử dụng. Vui lòng chờ mã 6 số tiếp theo (30 giây).' });
    }

    const nowMs = Date.now();
    const expiresAt = Timestamp.fromMillis(nowMs + 15 * 60 * 1000); // Hết hạn trượt 15 phút không hoạt động
    const maxExpiresAt = Timestamp.fromMillis(nowMs + 12 * 60 * 60 * 1000); // Trần tối đa 12 giờ
    const batch = db.batch();
    batch.update(secretRef, {
      lastUsedStep: usedStep,
      updatedAt: FieldValue.serverTimestamp(),
    });
    batch.set(db.collection('user_2fa_sessions').doc(user.uid), {
      authTime: decoded.auth_time,
      verifiedAt: FieldValue.serverTimestamp(),
      lastActiveAt: FieldValue.serverTimestamp(),
      expiresAt,
      maxExpiresAt,
    });
    await batch.commit();

    return sendJson(res, 200, { success: true, expiresAtMs: expiresAt.toMillis() });
  } catch (err) {
    console.error('[2fa-verify]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi xác thực mã 2FA.' });
  }
}
