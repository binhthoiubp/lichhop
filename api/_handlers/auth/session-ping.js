import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';

const IDLE_TTL_MS = 15 * 60 * 1000; // Hết hạn sau 15 phút không hoạt động

/**
 * POST /api/auth/session-ping
 * Gia hạn phiên 2FA theo cơ chế trượt (Sliding 15 phút) khi người dùng vẫn đang tương tác,
 * nhưng không vượt quá trần phiên tối đa 12 giờ (maxExpiresAt).
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true });
    if (!ctx) return;

    const { user } = ctx;
    const { db, FieldValue, Timestamp } = getFirebaseAdmin();
    const sessRef = db.collection('user_2fa_sessions').doc(user.uid);
    const sessSnap = await sessRef.get();
    if (!sessSnap.exists) {
      return sendJson(res, 401, { error: 'Phiên xác thực đã hết hạn.' });
    }

    const sess = sessSnap.data();
    const nowMs = Date.now();
    const maxExpMs = sess.maxExpiresAt?.toMillis ? sess.maxExpiresAt.toMillis() : nowMs + IDLE_TTL_MS;

    if (nowMs >= maxExpMs) {
      await sessRef.delete();
      return sendJson(res, 401, { error: 'Đã hết thời lượng phiên làm việc tối đa trong ngày. Vui lòng đăng nhập lại.' });
    }

    const nextExpMs = Math.min(nowMs + IDLE_TTL_MS, maxExpMs);
    await sessRef.update({
      expiresAt: Timestamp.fromMillis(nextExpMs),
      lastActiveAt: FieldValue.serverTimestamp(),
    });

    return sendJson(res, 200, { success: true, expiresAtMs: nextExpMs });
  } catch (err) {
    console.error('[auth/session-ping]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi gia hạn phiên.' });
  }
}
