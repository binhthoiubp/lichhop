import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { getDriveClient, ensureMeetingDriveFolder } from '../../_lib/driveClient.js';
import { requireAuth, canUserManageMeeting, sendJson } from '../../_lib/authMiddleware.js';

/**
 * POST /api/drive/init-upload
 * Khởi tạo Google Drive Resumable Upload Session để trình duyệt tải tệp trực tiếp lên Drive
 * (vượt giới hạn 4.5MB của Vercel Hobby, hoàn toàn 0 đồng).
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true });
    if (!ctx) return;

    const { user } = ctx;
    const { meetingId, fileName, mimeType, sizeBytes } = req.body || {};
    if (!meetingId || !fileName || !mimeType) {
      return sendJson(res, 400, { error: 'Thiếu thông tin tệp cần tải lên.' });
    }

    const maxBytes = 50 * 1024 * 1024; // 50MB
    if (sizeBytes && Number(sizeBytes) > maxBytes) {
      return sendJson(res, 400, { error: 'Dung lượng tệp tối đa là 50MB.' });
    }

    const { db, FieldValue } = getFirebaseAdmin();
    const meetingRef = db.collection('meetings').doc(meetingId);
    const meetingSnap = await meetingRef.get();
    if (!meetingSnap.exists) {
      return sendJson(res, 404, { error: 'Không tìm thấy cuộc họp.' });
    }

    const meeting = meetingSnap.data();
    if (!canUserManageMeeting(user, meeting)) {
      return sendJson(res, 403, { error: 'Bạn không có quyền tải tài liệu cho cuộc họp này.' });
    }
    if (meeting.paperless?.status === 'closed') {
      return sendJson(res, 400, { error: 'Cuộc họp đã đóng, không thể tải thêm tài liệu.' });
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
      return sendJson(res, 500, { error: 'Không lấy được Access Token từ Google Drive OAuth2.' });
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
      return sendJson(res, 502, { error: 'Không thể khởi tạo phiên tải lên Google Drive.' });
    }

    const uploadUrl = driveInitRes.headers.get('location');
    if (!uploadUrl) {
      return sendJson(res, 502, { error: 'Google Drive không trả về URL tải lên (Location header).' });
    }

    return sendJson(res, 200, { uploadUrl, folderId });
  } catch (err) {
    console.error('[drive/init-upload]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi khởi tạo tải tài liệu lên Google Drive.' });
  }
}
