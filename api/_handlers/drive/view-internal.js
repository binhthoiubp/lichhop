import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { getDriveClient } from '../../_lib/driveClient.js';
import { requireAuth, canUserReadInternalDocs, sendJson } from '../../_lib/authMiddleware.js';

/**
 * GET /api/drive/view-internal?meetingId=...&docId=...
 * Stream TÃ i liá»‡u ná»™i bá»™ (Restricted trÃªn Drive) vá» trÃ¬nh xem PDF.js / Image Viewer ná»™i bá»™
 * sau khi xÃ¡c thá»±c Firebase ID Token + 2FA + phÃ¢n quyá»n cuá»™c há»p.
 * Giáº£i quyáº¿t triá»‡t Ä‘á»ƒ lá»—i cháº·n third-party cookie trÃªn Safari iOS/Mobile vÃ  khÃ´ng lá»™ link Drive gá»‘c.
 */
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true });
    if (!ctx) return;

    const { user } = ctx;
    const { meetingId, docId } = req.query || {};
    if (!meetingId || !docId) {
      return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ cuá»™c há»p hoáº·c mÃ£ tÃ i liá»‡u.' });
    }

    const { db } = getFirebaseAdmin();
    const meetingSnap = await db.collection('meetings').doc(String(meetingId)).get();
    if (!meetingSnap.exists) return sendJson(res, 404, { error: 'KhÃ´ng tÃ¬m tháº¥y cuá»™c há»p.' });

    const meeting = meetingSnap.data();
    const docSnap = await db
      .collection('meetings')
      .doc(String(meetingId))
      .collection('documents')
      .doc(String(docId))
      .get();
    if (!docSnap.exists) return sendJson(res, 404, { error: 'KhÃ´ng tÃ¬m tháº¥y tÃ i liá»‡u.' });

    const docData = docSnap.data();
    if (docData.securityLevel === 'internal_only' && !canUserReadInternalDocs(user, meeting)) {
      return sendJson(res, 403, { error: 'Báº¡n khÃ´ng thuá»™c danh sÃ¡ch Ä‘Æ°á»£c phÃ¢n quyá»n xem TÃ i liá»‡u ná»™i bá»™ nÃ y.' });
    }

    // Cáº£nh bÃ¡o dung lÆ°á»£ng response Vercel Hobby (~4.5MB)
    if (docData.sizeBytes && docData.sizeBytes > 4.2 * 1024 * 1024) {
      return sendJson(res, 413, {
        error: 'TÃ i liá»‡u ná»™i bá»™ vÆ°á»£t quÃ¡ 4MB khÃ´ng thá»ƒ truyá»n trá»±c tiáº¿p qua proxy miá»…n phÃ­. Vui lÃ²ng nÃ©n PDF â‰¤ 4MB trÆ°á»›c khi táº£i lÃªn.',
      });
    }

    const { drive } = getDriveClient();
    const fileRes = await drive.files.get(
      { fileId: docData.driveFileId, alt: 'media' },
      { responseType: 'arraybuffer' }
    );

    const buf = Buffer.from(fileRes.data);
    res.status(200);
    res.setHeader('Content-Type', docData.mimeType || 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(docData.fileName || 'tai-lieu.pdf')}`);
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    return res.end(buf);
  } catch (err) {
    console.error('[drive/view-internal]', err);
    return sendJson(res, 500, { error: err.message || 'KhÃ´ng thá»ƒ táº£i ná»™i dung tÃ i liá»‡u ná»™i bá»™.' });
  }
}

