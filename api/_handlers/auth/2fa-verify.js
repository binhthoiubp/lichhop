import * as OTPAuth from 'otpauth';
import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { decryptText } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';

/**
 * POST /api/auth/2fa-verify
 * XÃ¡c thá»±c mÃ£ TOTP 6 sá»‘ cho phiÃªn Ä‘Äƒng nháº­p hiá»‡n táº¡i (chá»‘ng dÃ¹ng láº¡i mÃ£ trong cÃ¹ng khung 30s).
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: false });
    if (!ctx) return;

    const { decoded, user } = ctx;
    if (!user.twoFactorEnabled) {
      return sendJson(res, 400, { error: 'TÃ i khoáº£n chÆ°a kÃ­ch hoáº¡t 2FA.', code: 'REQUIRE_2FA_SETUP' });
    }

    const code = String(req.body?.code || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) {
      return sendJson(res, 400, { error: 'MÃ£ xÃ¡c thá»±c 2FA pháº£i gá»“m Ä‘Ãºng 6 chá»¯ sá»‘.' });
    }

    const { db, FieldValue, Timestamp } = getFirebaseAdmin();
    const secretRef = db.collection('user_2fa_secrets').doc(user.uid);
    const secretSnap = await secretRef.get();

    if (!secretSnap.exists || !secretSnap.data().encryptedSecret) {
      return sendJson(res, 400, { error: 'KhÃ´ng tÃ¬m tháº¥y khÃ³a báº£o máº­t 2FA. LiÃªn há»‡ Admin Ä‘áº·t láº¡i 2FA.' });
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
      return sendJson(res, 401, { error: 'MÃ£ 6 sá»‘ khÃ´ng Ä‘Ãºng hoáº·c Ä‘Ã£ háº¿t háº¡n. Vui lÃ²ng thá»­ mÃ£ má»›i.' });
    }

    const usedStep = Math.floor(Date.now() / 1000 / 30) + delta;
    if (typeof data.lastUsedStep === 'number' && usedStep <= data.lastUsedStep) {
      return sendJson(res, 401, { error: 'MÃ£ OTP nÃ y Ä‘Ã£ Ä‘Æ°á»£c sá»­ dá»¥ng. Vui lÃ²ng chá» mÃ£ 6 sá»‘ tiáº¿p theo (30 giÃ¢y).' });
    }

    const nowMs = Date.now();
    const expiresAt = Timestamp.fromMillis(nowMs + 15 * 60 * 1000); // Háº¿t háº¡n trÆ°á»£t 15 phÃºt khÃ´ng hoáº¡t Ä‘á»™ng
    const maxExpiresAt = Timestamp.fromMillis(nowMs + 12 * 60 * 60 * 1000); // Tráº§n tá»‘i Ä‘a 12 giá»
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
    return sendJson(res, 500, { error: err.message || 'Lá»—i xÃ¡c thá»±c mÃ£ 2FA.' });
  }
}

