import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';

const IDLE_TTL_MS = 15 * 60 * 1000; // Háº¿t háº¡n sau 15 phÃºt khÃ´ng hoáº¡t Ä‘á»™ng

/**
 * POST /api/auth/session-ping
 * Gia háº¡n phiÃªn 2FA theo cÆ¡ cháº¿ trÆ°á»£t (Sliding 15 phÃºt) khi ngÆ°á»i dÃ¹ng váº«n Ä‘ang tÆ°Æ¡ng tÃ¡c,
 * nhÆ°ng khÃ´ng vÆ°á»£t quÃ¡ tráº§n phiÃªn tá»‘i Ä‘a 12 giá» (maxExpiresAt).
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true });
    if (!ctx) return;

    const { user } = ctx;
    const { db, FieldValue, Timestamp } = getFirebaseAdmin();
    const sessRef = db.collection('user_2fa_sessions').doc(user.uid);
    const sessSnap = await sessRef.get();
    if (!sessSnap.exists) {
      return sendJson(res, 401, { error: 'PhiÃªn xÃ¡c thá»±c Ä‘Ã£ háº¿t háº¡n.' });
    }

    const sess = sessSnap.data();
    const nowMs = Date.now();
    const maxExpMs = sess.maxExpiresAt?.toMillis ? sess.maxExpiresAt.toMillis() : nowMs + IDLE_TTL_MS;

    if (nowMs >= maxExpMs) {
      await sessRef.delete();
      return sendJson(res, 401, { error: 'ÄÃ£ háº¿t thá»i lÆ°á»£ng phiÃªn lÃ m viá»‡c tá»‘i Ä‘a trong ngÃ y. Vui lÃ²ng Ä‘Äƒng nháº­p láº¡i.' });
    }

    const nextExpMs = Math.min(nowMs + IDLE_TTL_MS, maxExpMs);
    await sessRef.update({
      expiresAt: Timestamp.fromMillis(nextExpMs),
      lastActiveAt: FieldValue.serverTimestamp(),
    });

    return sendJson(res, 200, { success: true, expiresAtMs: nextExpMs });
  } catch (err) {
    console.error('[auth/session-ping]', err);
    return sendJson(res, 500, { error: err.message || 'Lá»—i gia háº¡n phiÃªn.' });
  }
}

