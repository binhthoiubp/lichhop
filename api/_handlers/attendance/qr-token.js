import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { decryptText, hmacSha256Hex } from '../../_lib/crypto.js';
import { requireAuth, canUserManageMeeting, sendJson } from '../../_lib/authMiddleware.js';

const STEP_MS = 30 * 1000; // Mã QR tự đổi sau mỗi 30 giây

/**
 * GET /api/attendance/qr-token?meetingId=...
 * Sinh Mã QR động tự đổi mỗi 30 giây (ký HMAC-SHA256 theo giờ chuẩn Server)
 * để trình chiếu trên màn hình phòng họp (Kiosk Mode).
 */
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true });
    if (!ctx) return;

    const { user } = ctx;
    const meetingId = String(req.query?.meetingId || '');
    if (!meetingId) return sendJson(res, 400, { error: 'Thiếu mã cuộc họp.' });

    const { db } = getFirebaseAdmin();
    const meetingSnap = await db.collection('meetings').doc(meetingId).get();
    if (!meetingSnap.exists) return sendJson(res, 404, { error: 'Không tìm thấy cuộc họp.' });

    const m = meetingSnap.data();
    if (!canUserManageMeeting(user, m)) {
      return sendJson(res, 403, { error: 'Bạn không có quyền trình chiếu mã QR cho cuộc họp này.' });
    }

    const runtimeSnap = await db.collection('meeting_runtime_secrets').doc(meetingId).get();
    if (!runtimeSnap.exists) {
      return sendJson(res, 500, { error: 'Không tìm thấy khóa tạo QR động cho cuộc họp.' });
    }

    const rt = runtimeSnap.data();
    const qrKey = decryptText({
      ciphertext: rt.qrHmacKeyEncrypted,
      iv: rt.iv,
      authTag: rt.authTag,
    });

    const settingsSnap = await db.collection('system_settings').doc('default').get();
    const beforeMin = settingsSnap.exists ? (settingsSnap.data().attendanceWindowBeforeMin ?? 30) : 30;
    const afterMin = settingsSnap.exists ? (settingsSnap.data().attendanceWindowAfterMin ?? 20) : 20;

    const nowMs = Date.now();
    const step = Math.floor(nowMs / STEP_MS);
    const remainingMs = STEP_MS - (nowMs % STEP_MS);
    const sig = hmacSha256Hex(qrKey, `${meetingId}:${step}`);
    const qrPayload = `${meetingId}.${step}.${sig}`;

    const startMs = m.startTime.toMillis();
    const openMs = startMs - beforeMin * 60 * 1000;
    const closeMs = startMs + afterMin * 60 * 1000;

    let windowStatus = 'open';
    if (m.paperless?.status === 'closed') windowStatus = 'closed';
    else if (m.paperless?.attendanceLocked) windowStatus = 'locked';
    else if (nowMs < openMs) windowStatus = 'too_early';
    else if (nowMs > closeMs) windowStatus = 'too_late';

    return sendJson(res, 200, {
      qrPayload,
      step,
      remainingMs,
      serverTimeMs: nowMs,
      windowStatus,
      windowOpenMs: openMs,
      windowCloseMs: closeMs,
    });
  } catch (err) {
    console.error('[attendance/qr-token]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi tạo mã QR động.' });
  }
}
