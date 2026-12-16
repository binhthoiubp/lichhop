import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { revokeAnyonePermission } from '../../_lib/driveClient.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

/**
 * POST /api/meetings/close
 * Admin / Lãnh đạo Văn phòng bấm ĐÓNG CUỘC HỌP:
 *  - Tự động thu hồi toàn bộ quyền chia sẻ link ("Anyone with link") trên Google Drive của Tài liệu thường
 *  - Khóa cứng điểm danh & đóng cổng Mã PIN khách mời ngoài
 *  - Ghi Audit Log bất biến danh sách tệp đã thu hồi
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, {
      require2FA: true,
      allowedRoles: ['admin', 'office_leader'],
    });
    if (!ctx) return;

    const { user } = ctx;
    const { meetingId, reason = 'Kết thúc cuộc họp và thu hồi liên kết tài liệu' } = req.body || {};
    if (!meetingId) return sendJson(res, 400, { error: 'Thiếu mã cuộc họp.' });

    const { db, FieldValue } = getFirebaseAdmin();
    const meetingRef = db.collection('meetings').doc(meetingId);
    const meetingSnap = await meetingRef.get();
    if (!meetingSnap.exists) return sendJson(res, 404, { error: 'Không tìm thấy cuộc họp.' });

    const meeting = meetingSnap.data();
    const docsSnap = await meetingRef
      .collection('documents')
      .where('securityLevel', '==', 'public_meeting')
      .get();

    const revokedFileIds = [];
    const failedFileIds = [];
    const batch = db.batch();

    for (const docSnap of docsSnap.docs) {
      const d = docSnap.data();
      if (d.driveShareStatus === 'revoked') continue;

      try {
        await revokeAnyonePermission(d.driveFileId);
        revokedFileIds.push(d.driveFileId);
        batch.update(docSnap.ref, {
          driveShareStatus: 'revoked',
          anyonePermissionId: null,
          revokedAt: FieldValue.serverTimestamp(),
          revokedBy: user.uid,
        });
      } catch (e) {
        console.error(`[meetings/close] Thu hồi Drive thất bại cho file ${d.driveFileId}:`, e.message);
        failedFileIds.push({ fileId: d.driveFileId, title: d.title, error: e.message });
      }
    }

    batch.update(meetingRef, {
      'paperless.status': 'closed',
      'paperless.attendanceLocked': true,
      'paperless.closedAt': FieldValue.serverTimestamp(),
      'paperless.closedBy': user.uid,
      updatedAt: FieldValue.serverTimestamp(),
    });

    await batch.commit();

    await writeAuditLog(req, {
      action: 'MEETING_CLOSED_DRIVE_REVOKED',
      actor: user,
      targetCollection: 'meetings',
      targetId: meetingId,
      summary: `Đóng cuộc họp "${meeting.title}" — Đã thu hồi ${revokedFileIds.length} liên kết Google Drive${failedFileIds.length ? ` (Lỗi: ${failedFileIds.length})` : ''}`,
      beforeData: { status: meeting.paperless?.status || 'open' },
      afterData: { status: 'closed', revokedFileIds, failedFileIds },
      reason,
    });

    return sendJson(res, 200, {
      success: true,
      revokedCount: revokedFileIds.length,
      failedFileIds,
    });
  } catch (err) {
    console.error('[meetings/close]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi đóng cuộc họp và thu hồi tài liệu Drive.' });
  }
}
