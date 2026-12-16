import * as OTPAuth from 'otpauth';
import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { decryptText } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

/**
 * POST /api/auth/2fa-confirm
 * Xác nhận mã 6 số lần đầu từ Google Authenticator -> kích hoạt chính thức 2FA và mở phiên 12 giờ.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: false });
    if (!ctx) return;

    const { decoded, user } = ctx;
    const code = String(req.body?.code || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) {
      return sendJson(res, 400, { error: 'Mã xác thực 2FA phải gồm đúng 6 chữ số.' });
    }

    const { db, FieldValue, Timestamp } = getFirebaseAdmin();
    const secretRef = db.collection('user_2fa_secrets').doc(user.uid);
    const secretSnap = await secretRef.get();

    if (!secretSnap.exists || !secretSnap.data().tempEncryptedSecret) {
      return sendJson(res, 400, { error: 'Chưa có phiên thiết lập 2FA tạm. Vui lòng tạo lại mã QR.' });
    }

    const data = secretSnap.data();
    const base32Secret = decryptText({
      ciphertext: data.tempEncryptedSecret,
      iv: data.tempIv,
      authTag: data.tempAuthTag,
    });

    const totp = new OTPAuth.TOTP({
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(base32Secret),
    });

    const delta = totp.validate({ token: code, window: 1 });
    if (delta === null) {
      return sendJson(res, 400, { error: 'Mã 6 số không chính xác hoặc đã hết hạn. Vui lòng kiểm tra giờ điện thoại và thử lại.' });
    }

    const usedStep = Math.floor(Date.now() / 1000 / 30) + delta;
    const nowMs = Date.now();
    const expiresAt = Timestamp.fromMillis(nowMs + 15 * 60 * 1000); // Hết hạn trượt 15 phút không hoạt động
    const maxExpiresAt = Timestamp.fromMillis(nowMs + 12 * 60 * 60 * 1000); // Trần tối đa 12 giờ

    const batch = db.batch();
    batch.set(secretRef, {
      encryptedSecret: data.tempEncryptedSecret,
      iv: data.tempIv,
      authTag: data.tempAuthTag,
      tempEncryptedSecret: null,
      tempIv: null,
      tempAuthTag: null,
      verified: true,
      lastUsedStep: usedStep,
      updatedAt: FieldValue.serverTimestamp(),
    });
    batch.update(db.collection('users').doc(user.uid), {
      twoFactorEnabled: true,
      twoFactorSetupAt: FieldValue.serverTimestamp(),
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

    await writeAuditLog(req, {
      action: 'USER_2FA_ENABLED',
      actor: user,
      targetCollection: 'users',
      targetId: user.uid,
      summary: `Tài khoản ${user.fullName || user.email} đã kích hoạt xác thực 2 lớp (2FA)`,
    });

    return sendJson(res, 200, { success: true, expiresAtMs: expiresAt.toMillis() });
  } catch (err) {
    console.error('[2fa-confirm]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi xác nhận kích hoạt 2FA.' });
  }
}
