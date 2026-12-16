import * as OTPAuth from 'otpauth';
import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { encryptText } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';

/**
 * POST /api/auth/2fa-setup
 * Sinh mÃ£ bÃ­ máº­t TOTP táº¡m thá»i (mÃ£ hÃ³a AES-256-GCM lÆ°u trÃªn server) vÃ  tráº£ otpauth URI Ä‘á»ƒ quÃ©t báº±ng Google Authenticator.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: false });
    if (!ctx) return;

    const { user } = ctx;
    if (user.twoFactorEnabled) {
      return sendJson(res, 400, {
        error: 'TÃ i khoáº£n Ä‘Ã£ kÃ­ch hoáº¡t 2FA. Náº¿u máº¥t thiáº¿t bá»‹, vui lÃ²ng liÃªn há»‡ Admin Ä‘á»ƒ Ä‘áº·t láº¡i 2FA.',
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
    return sendJson(res, 500, { error: err.message || 'Lá»—i khá»Ÿi táº¡o xÃ¡c thá»±c 2 lá»›p (2FA).' });
  }
}

