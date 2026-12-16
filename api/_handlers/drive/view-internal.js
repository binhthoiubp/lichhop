import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { getDriveClient } from '../../_lib/driveClient.js';
import { requireAuth, canUserReadInternalDocs, sendJson } from '../../_lib/authMiddleware.js';

/**
 * GET /api/drive/view-internal?meetingId=...&docId=...
 * Stream Tài liệu nội bộ (Restricted trên Drive) về trình xem PDF.js / Image Viewer nội bộ
 * sau khi xác thực Firebase ID Token + 2FA + phân quyền cuộc họp.
 * Giải quyết triệt để lỗi chặn third-party cookie trên Safari iOS/Mobile và không lộ link Drive gốc.
 */
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true });
    if (!ctx) return;

    const { user } = ctx;
    const { meetingId, docId } = req.query || {};
    if (!meetingId || !docId) {
      return sendJson(res, 400, { error: 'Thiếu mã cuộc họp hoặc mã tài liệu.' });
    }

    const { db } = getFirebaseAdmin();
    const meetingSnap = await db.collection('meetings').doc(String(meetingId)).get();
    if (!meetingSnap.exists) return sendJson(res, 404, { error: 'Không tìm thấy cuộc họp.' });

    const meeting = meetingSnap.data();
    const docSnap = await db
      .collection('meetings')
      .doc(String(meetingId))
      .collection('documents')
      .doc(String(docId))
      .get();
    if (!docSnap.exists) return sendJson(res, 404, { error: 'Không tìm thấy tài liệu.' });

    const docData = docSnap.data();
    if (docData.securityLevel === 'internal_only' && !canUserReadInternalDocs(user, meeting)) {
      return sendJson(res, 403, { error: 'Bạn không thuộc danh sách được phân quyền xem Tài liệu nội bộ này.' });
    }

    // Cảnh báo dung lượng response Vercel Hobby (~4.5MB)
    if (docData.sizeBytes && docData.sizeBytes > 4.2 * 1024 * 1024) {
      return sendJson(res, 413, {
        error: 'Tài liệu nội bộ vượt quá 4MB không thể truyền trực tiếp qua proxy miễn phí. Vui lòng nén PDF ≤ 4MB trước khi tải lên.',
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
    return sendJson(res, 500, { error: err.message || 'Không thể tải nội dung tài liệu nội bộ.' });
  }
}
