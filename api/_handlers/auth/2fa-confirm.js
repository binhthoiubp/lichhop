import * as OTPAuth from 'otpauth';
import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { decryptText } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

/**
 * POST /api/auth/2fa-confirm
 * XÃ¡c nháº­n mÃ£ 6 sá»‘ láº§n Ä‘áº§u tá»« Google Authenticator -> kÃ­ch hoáº¡t chÃ­nh thá»©c 2FA vÃ  má»Ÿ phiÃªn 12 giá».
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: false });
    if (!ctx) return;

    const { decoded, user } = ctx;
    const code = String(req.body?.code || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) {
      return sendJson(res, 400, { error: 'MÃ£ xÃ¡c thá»±c 2FA pháº£i gá»“m Ä‘Ãºng 6 chá»¯ sá»‘.' });
    }

    const { db, FieldValue, Timestamp } = getFirebaseAdmin();
    const secretRef = db.collection('user_2fa_secrets').doc(user.uid);
    const secretSnap = await secretRef.get();

    if (!secretSnap.exists || !secretSnap.data().tempEncryptedSecret) {
      return sendJson(res, 400, { error: 'ChÆ°a cÃ³ phiÃªn thiáº¿t láº­p 2FA táº¡m. Vui lÃ²ng táº¡o láº¡i mÃ£ QR.' });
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
      return sendJson(res, 400, { error: 'MÃ£ 6 sá»‘ khÃ´ng chÃ­nh xÃ¡c hoáº·c Ä‘Ã£ háº¿t háº¡n. Vui lÃ²ng kiá»ƒm tra giá» Ä‘iá»‡n thoáº¡i vÃ  thá»­ láº¡i.' });
    }

    const usedStep = Math.floor(Date.now() / 1000 / 30) + delta;
    const nowMs = Date.now();
    const expiresAt = Timestamp.fromMillis(nowMs + 15 * 60 * 1000); // Háº¿t háº¡n trÆ°á»£t 15 phÃºt khÃ´ng hoáº¡t Ä‘á»™ng
    const maxExpiresAt = Timestamp.fromMillis(nowMs + 12 * 60 * 60 * 1000); // Tráº§n tá»‘i Ä‘a 12 giá»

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
      summary: `TÃ i khoáº£n ${user.fullName || user.email} Ä‘Ã£ kÃ­ch hoáº¡t xÃ¡c thá»±c 2 lá»›p (2FA)`,
    });

    return sendJson(res, 200, { success: true, expiresAtMs: expiresAt.toMillis() });
  } catch (err) {
    console.error('[2fa-confirm]', err);
    return sendJson(res, 500, { error: err.message || 'Lá»—i xÃ¡c nháº­n kÃ­ch hoáº¡t 2FA.' });
  }
}

