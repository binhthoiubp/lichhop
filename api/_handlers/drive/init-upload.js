import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { getDriveClient, ensureMeetingDriveFolder } from '../../_lib/driveClient.js';
import { requireAuth, canUserManageMeeting, sendJson } from '../../_lib/authMiddleware.js';

/**
 * POST /api/drive/init-upload
 * Khá»Ÿi táº¡o Google Drive Resumable Upload Session Ä‘á»ƒ trÃ¬nh duyá»‡t táº£i tá»‡p trá»±c tiáº¿p lÃªn Drive
 * (vÆ°á»£t giá»›i háº¡n 4.5MB cá»§a Vercel Hobby, hoÃ n toÃ n 0 Ä‘á»“ng).
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true });
    if (!ctx) return;

    const { user } = ctx;
    const { meetingId, fileName, mimeType, sizeBytes } = req.body || {};
    if (!meetingId || !fileName || !mimeType) {
      return sendJson(res, 400, { error: 'Thiáº¿u thÃ´ng tin tá»‡p cáº§n táº£i lÃªn.' });
    }

    const maxBytes = 50 * 1024 * 1024; // 50MB
    if (sizeBytes && Number(sizeBytes) > maxBytes) {
      return sendJson(res, 400, { error: 'Dung lÆ°á»£ng tá»‡p tá»‘i Ä‘a lÃ  50MB.' });
    }

    const { db, FieldValue } = getFirebaseAdmin();
    const meetingRef = db.collection('meetings').doc(meetingId);
    const meetingSnap = await meetingRef.get();
    if (!meetingSnap.exists) {
      return sendJson(res, 404, { error: 'KhÃ´ng tÃ¬m tháº¥y cuá»™c há»p.' });
    }

    const meeting = meetingSnap.data();
    if (!canUserManageMeeting(user, meeting)) {
      return sendJson(res, 403, { error: 'Báº¡n khÃ´ng cÃ³ quyá»n táº£i tÃ i liá»‡u cho cuá»™c há»p nÃ y.' });
    }
    if (meeting.paperless?.status === 'closed') {
      return sendJson(res, 400, { error: 'Cuá»™c há»p Ä‘Ã£ Ä‘Ã³ng, khÃ´ng thá»ƒ táº£i thÃªm tÃ i liá»‡u.' });
    }

    const settingsSnap = await db.collection('system_settings').doc('default').get();
    const rootFolderId = settingsSnap.exists ? settingsSnap.data().driveRootFolderId : '';

    let folderId = meeting.paperless?.driveFolderId;
    if (!folderId) {
      folderId = await ensureMeetingDriveFolder(meetingId, meeting.title, meeting.date, rootFolderId);
      await meetingRef.update({
        'paperless.driveFolderId': folderId,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    const { oauth2Client } = getDriveClient();
    const tokenRes = await oauth2Client.getAccessToken();
    const accessToken = tokenRes?.token;
    if (!accessToken) {
      return sendJson(res, 500, { error: 'KhÃ´ng láº¥y Ä‘Æ°á»£c Access Token tá»« Google Drive OAuth2.' });
    }

    const origin = req.headers.origin || '';
    const initHeaders = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': mimeType,
    };
    if (sizeBytes) initHeaders['X-Upload-Content-Length'] = String(sizeBytes);
    if (origin) initHeaders['Origin'] = origin;

    const driveInitRes = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size',
      {
        method: 'POST',
        headers: initHeaders,
        body: JSON.stringify({
          name: fileName,
          parents: [folderId],
        }),
      }
    );

    if (!driveInitRes.ok) {
      const errText = await driveInitRes.text();
      console.error('[drive/init-upload] Google error:', errText);
      return sendJson(res, 502, { error: 'KhÃ´ng thá»ƒ khá»Ÿi táº¡o phiÃªn táº£i lÃªn Google Drive.' });
    }

    const uploadUrl = driveInitRes.headers.get('location');
    if (!uploadUrl) {
      return sendJson(res, 502, { error: 'Google Drive khÃ´ng tráº£ vá» URL táº£i lÃªn (Location header).' });
    }

    return sendJson(res, 200, { uploadUrl, folderId });
  } catch (err) {
    console.error('[drive/init-upload]', err);
    return sendJson(res, 500, { error: err.message || 'Lá»—i khá»Ÿi táº¡o táº£i tÃ i liá»‡u lÃªn Google Drive.' });
  }
}

