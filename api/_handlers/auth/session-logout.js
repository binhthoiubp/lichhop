import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';

/**
 * POST /api/auth/session-logout
 * Há»§y ngay phiÃªn 2FA trÃªn Firestore khi ngÆ°á»i dÃ¹ng Ä‘Äƒng xuáº¥t hoáº·c bá»‹ khÃ³a tá»± Ä‘á»™ng sau 15 phÃºt khÃ´ng tÆ°Æ¡ng tÃ¡c.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: false });
    if (!ctx) return;

    const { db } = getFirebaseAdmin();
    await db.collection('user_2fa_sessions').doc(ctx.user.uid).delete();
    return sendJson(res, 200, { success: true });
  } catch (err) {
    console.error('[auth/session-logout]', err);
    return sendJson(res, 500, { error: err.message || 'Lá»—i há»§y phiÃªn.' });
  }
}

