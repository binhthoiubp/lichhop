import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { getDriveClient } from '../../_lib/driveClient.js';
import { requireAuth, canUserManageMeeting, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

/**
 * POST /api/drive/finalize-upload
 * Hoàn tất lưu metadata tài liệu (áp dụng cơ chế Bảo vệ kép: Thường -> Anyone View; Nội bộ -> Restricted)
 * hoặc xóa tài liệu khỏi Drive & Firestore (action = 'delete').
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true });
    if (!ctx) return;

    const { user } = ctx;
    const { action = 'finalize', meetingId, docId } = req.body || {};
    if (!meetingId) return sendJson(res, 400, { error: 'Thiếu mã cuộc họp.' });

    const { db, FieldValue } = getFirebaseAdmin();
    const meetingRef = db.collection('meetings').doc(meetingId);
    const meetingSnap = await meetingRef.get();
    if (!meetingSnap.exists) return sendJson(res, 404, { error: 'Không tìm thấy cuộc họp.' });

    const meeting = meetingSnap.data();
    if (!canUserManageMeeting(user, meeting)) {
      return sendJson(res, 403, { error: 'Bạn không có quyền quản lý tài liệu của cuộc họp này.' });
    }

    const { drive } = getDriveClient();

    // ===== XÓA TÀI LIỆU =====
    if (action === 'delete') {
      if (!docId) return sendJson(res, 400, { error: 'Thiếu mã tài liệu cần xóa.' });
      const docRef = meetingRef.collection('documents').doc(docId);
      const docSnap = await docRef.get();
      if (!docSnap.exists) return sendJson(res, 404, { error: 'Không tìm thấy tài liệu.' });
      const docData = docSnap.data();

      try {
        await drive.files.delete({ fileId: docData.driveFileId });
      } catch (e) {
        console.warn('[drive/delete] Bỏ qua lỗi xóa file Drive:', e.message);
      }

      await docRef.delete();
      await writeAuditLog(req, {
        action: 'DOCUMENT_DELETED',
        actor: user,
        targetCollection: `meetings/${meetingId}/documents`,
        targetId: docId,
        summary: `Xóa tài liệu "${docData.title}" khỏi cuộc họp "${meeting.title}"`,
        beforeData: { title: docData.title, securityLevel: docData.securityLevel, driveFileId: docData.driveFileId },
      });

      return sendJson(res, 200, { success: true });
    }

    // ===== HOÀN TẤT UPLOAD & PHÂN LOẠI BẢO VỆ KÉP =====
    const { driveFileId, title, fileName, mimeType, sizeBytes = 0, securityLevel = 'public_meeting' } = req.body || {};
    if (!driveFileId || !title || !fileName) {
      return sendJson(res, 400, { error: 'Thiếu mã tệp Drive hoặc tiêu đề tài liệu.' });
    }
    if (!['public_meeting', 'internal_only'].includes(securityLevel)) {
      return sendJson(res, 400, { error: 'Mức độ bảo mật tài liệu không hợp lệ.' });
    }

    let anyonePermissionId = null;
    let driveShareStatus = 'restricted';

    if (securityLevel === 'public_meeting') {
      // Tài liệu thường: chia sẻ "Chỉ xem theo link" để khách mời ngoài xem trực tiếp trên trình nhúng
      const permRes = await drive.permissions.create({
        fileId: driveFileId,
        requestBody: {
          role: 'reader',
          type: 'anyone',
        },
        fields: 'id',
      });
      anyonePermissionId = permRes.data.id || 'anyoneWithLink';
      driveShareStatus = 'anyone_view';
    }

    const newDocRef = meetingRef.collection('documents').doc();
    await newDocRef.set({
      title: title.trim(),
      fileName,
      mimeType: mimeType || 'application/octet-stream',
      sizeBytes: Number(sizeBytes) || 0,
      securityLevel,
      driveFileId,
      anyonePermissionId,
      driveShareStatus,
      uploadedBy: user.uid,
      uploadedByName: user.fullName || user.email,
      uploadedAt: FieldValue.serverTimestamp(),
      revokedAt: null,
      revokedBy: null,
    });

    await writeAuditLog(req, {
      action: 'DOCUMENT_UPLOADED',
      actor: user,
      targetCollection: `meetings/${meetingId}/documents`,
      targetId: newDocRef.id,
      summary: `Tải lên tài liệu "${title.trim()}" (${securityLevel === 'internal_only' ? 'Nội bộ' : 'Thường'}) cho cuộc họp "${meeting.title}"`,
      afterData: { driveFileId, securityLevel, driveShareStatus },
    });

    return sendJson(res, 200, { success: true, docId: newDocRef.id, driveShareStatus });
  } catch (err) {
    console.error('[drive/finalize-upload]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi lưu thông tin tài liệu.' });
  }
}
