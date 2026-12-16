import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { decryptText, hmacSha256Hex } from '../../_lib/crypto.js';
import { requireAuth, canUserManageMeeting, sendJson } from '../../_lib/authMiddleware.js';

const STEP_MS = 30 * 1000; // MÃ£ QR tá»± Ä‘á»•i sau má»—i 30 giÃ¢y

/**
 * GET /api/attendance/qr-token?meetingId=...
 * Sinh MÃ£ QR Ä‘á»™ng tá»± Ä‘á»•i má»—i 30 giÃ¢y (kÃ½ HMAC-SHA256 theo giá» chuáº©n Server)
 * Ä‘á»ƒ trÃ¬nh chiáº¿u trÃªn mÃ n hÃ¬nh phÃ²ng há»p (Kiosk Mode).
 */
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true });
    if (!ctx) return;

    const { user } = ctx;
    const meetingId = String(req.query?.meetingId || '');
    if (!meetingId) return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ cuá»™c há»p.' });

    const { db } = getFirebaseAdmin();
    const meetingSnap = await db.collection('meetings').doc(meetingId).get();
    if (!meetingSnap.exists) return sendJson(res, 404, { error: 'KhÃ´ng tÃ¬m tháº¥y cuá»™c há»p.' });

    const m = meetingSnap.data();
    if (!canUserManageMeeting(user, m)) {
      return sendJson(res, 403, { error: 'Báº¡n khÃ´ng cÃ³ quyá»n trÃ¬nh chiáº¿u mÃ£ QR cho cuá»™c há»p nÃ y.' });
    }

    const runtimeSnap = await db.collection('meeting_runtime_secrets').doc(meetingId).get();
    if (!runtimeSnap.exists) {
      return sendJson(res, 500, { error: 'KhÃ´ng tÃ¬m tháº¥y khÃ³a táº¡o QR Ä‘á»™ng cho cuá»™c há»p.' });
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
    return sendJson(res, 500, { error: err.message || 'Lá»—i táº¡o mÃ£ QR Ä‘á»™ng.' });
  }
}

