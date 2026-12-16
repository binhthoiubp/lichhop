import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';

/**
 * POST /api/auth/session-logout
 * Hủy ngay phiên 2FA trên Firestore khi người dùng đăng xuất hoặc bị khóa tự động sau 15 phút không tương tác.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: false });
    if (!ctx) return;

    const { db } = getFirebaseAdmin();
    await db.collection('user_2fa_sessions').doc(ctx.user.uid).delete();
    return sendJson(res, 200, { success: true });
  } catch (err) {
    console.error('[auth/session-logout]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi hủy phiên.' });
  }
}
