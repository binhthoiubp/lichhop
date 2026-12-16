import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { sha256Hex, safeEqualHex } from '../../_lib/crypto.js';
import { sendJson } from '../../_lib/authMiddleware.js';

/**
 * POST /api/portal/verify-pin
 * Cá»•ng dÃ nh cho KhÃ¡ch má»i ngoÃ i (khÃ´ng cáº§n tÃ i khoáº£n):
 * XÃ¡c thá»±c MÃ£ PIN riÃªng cá»§a cuá»™c há»p -> chá»‰ tráº£ vá» thÃ´ng tin cÆ¡ báº£n vÃ  danh sÃ¡ch TÃ€I LIá»†U THÆ¯á»œNG
 * (tuyá»‡t Ä‘á»‘i khÃ´ng tráº£ TÃ i liá»‡u ná»™i bá»™).
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const { meetingId, pinCode } = req.body || {};
    if (!meetingId || !pinCode) {
      return sendJson(res, 400, { error: 'Vui lÃ²ng nháº­p Ä‘áº§y Ä‘á»§ mÃ£ cuá»™c há»p vÃ  MÃ£ PIN.' });
    }

    const { db } = getFirebaseAdmin();
    const meetingRef = db.collection('meetings').doc(String(meetingId));
    const meetingSnap = await meetingRef.get();
    if (!meetingSnap.exists) {
      return sendJson(res, 404, { error: 'KhÃ´ng tÃ¬m tháº¥y cuá»™c há»p.' });
    }

    const m = meetingSnap.data();
    if (m.bookingStatus !== 'approved' && m.bookingStatus !== 'relocated') {
      return sendJson(res, 403, { error: 'Cuá»™c há»p nÃ y chÆ°a Ä‘Æ°á»£c phÃª duyá»‡t hoáº·c Ä‘Ã£ bá»‹ thu há»“i.' });
    }

    if (m.paperless?.status === 'closed') {
      return sendJson(res, 403, {
        error: 'Cuá»™c há»p Ä‘Ã£ Ä‘Ã³ng. ToÃ n bá»™ liÃªn káº¿t tÃ i liá»‡u vÃ  cá»•ng Ä‘iá»ƒm danh Ä‘Ã£ Ä‘Æ°á»£c thu há»“i.',
        closed: true,
      });
    }

    const providedHash = sha256Hex(String(pinCode).trim());
    if (!m.paperless?.pinHash || !safeEqualHex(providedHash, m.paperless.pinHash)) {
      return sendJson(res, 401, { error: 'MÃ£ PIN khÃ´ng chÃ­nh xÃ¡c. Vui lÃ²ng kiá»ƒm tra láº¡i Giáº¥y má»i hoáº·c liÃªn há»‡ VÄƒn phÃ²ng.' });
    }

    // CHá»ˆ láº¥y TÃ i liá»‡u thÆ°á»ng Ä‘ang má»Ÿ chia sáº»
    const docsSnap = await meetingRef
      .collection('documents')
      .where('securityLevel', '==', 'public_meeting')
      .where('driveShareStatus', '==', 'anyone_view')
      .get();

    const documents = docsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: data.title,
        fileName: data.fileName,
        mimeType: data.mimeType,
        sizeBytes: data.sizeBytes,
        driveFileId: data.driveFileId,
        securityLevel: data.securityLevel,
      };
    });

    const settingsSnap = await db.collection('system_settings').doc('default').get();
    const orgName = settingsSnap.exists ? settingsSnap.data().orgName : 'á»¦Y BAN NHÃ‚N DÃ‚N PHÆ¯á»œNG BÃŒNH THá»šI';
    const beforeMin = settingsSnap.exists ? (settingsSnap.data().attendanceWindowBeforeMin ?? 30) : 30;
    const afterMin = settingsSnap.exists ? (settingsSnap.data().attendanceWindowAfterMin ?? 20) : 20;

    const nowMs = Date.now();
    const startMs = m.startTime.toMillis();
    const openMs = startMs - beforeMin * 60 * 1000;
    const closeMs = startMs + afterMin * 60 * 1000;

    let attendanceWindowStatus = 'open';
    if (m.paperless?.attendanceLocked) attendanceWindowStatus = 'locked';
    else if (nowMs < openMs) attendanceWindowStatus = 'too_early';
    else if (nowMs > closeMs) attendanceWindowStatus = 'too_late';

    return sendJson(res, 200, {
      orgName,
      meeting: {
        id: meetingSnap.id,
        title: m.title,
        content: m.content,
        date: m.date,
        startTimeLabel: m.startTimeLabel,
        endTimeLabel: m.endTimeLabel,
        startTimeMs: startMs,
        meetingFormat: m.meetingFormat,
        locationName: m.locationName,
        locationAddress: m.locationAddress,
        chairName: m.chairName,
        chairFullTitle: m.chairFullTitle,
        onlineInfo: m.onlineInfo || null,
        attendanceLocked: Boolean(m.paperless?.attendanceLocked),
        attendanceWindowStatus,
        serverTimeMs: nowMs,
        windowOpenMs: openMs,
        windowCloseMs: closeMs,
      },
      documents,
    });
  } catch (err) {
    console.error('[portal/verify-pin]', err);
    return sendJson(res, 500, { error: err.message || 'Lá»—i xÃ¡c thá»±c MÃ£ PIN cuá»™c há»p.' });
  }
}

