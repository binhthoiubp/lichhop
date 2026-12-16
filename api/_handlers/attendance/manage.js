import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { requireAuth, canUserManageMeeting, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

/**
 * POST /api/attendance/manage
 * Chỉ Thư ký cuộc họp / Chuyên viên Văn phòng (họp UBND) / Đơn vị chủ trì (họp riêng) / Admin:
 *  - action = 'edit': Hiệu chỉnh sai sót thông tin lượt điểm danh (bắt buộc ghi lý do & Audit Log)
 *  - action = 'delete': Xóa lượt điểm danh nhầm và giải phóng toàn bộ khóa attendance_locks tương ứng (ghi Audit Log)
 *  - action = 'lock': Chốt sổ điểm danh (khóa cứng không cho điểm danh thêm, ghi Audit Log)
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true });
    if (!ctx) return;

    const { user } = ctx;
    const { action, meetingId, recordId, updates = {}, reason = '' } = req.body || {};
    if (!action || !meetingId) {
      return sendJson(res, 400, { error: 'Thiếu mã cuộc họp hoặc thao tác quản lý điểm danh.' });
    }

    const { db, FieldValue } = getFirebaseAdmin();
    const meetingRef = db.collection('meetings').doc(meetingId);
    const meetingSnap = await meetingRef.get();
    if (!meetingSnap.exists) return sendJson(res, 404, { error: 'Không tìm thấy cuộc họp.' });

    const meeting = meetingSnap.data();
    if (!canUserManageMeeting(user, meeting)) {
      return sendJson(res, 403, { error: 'Bạn không có quyền hiệu chỉnh hoặc chốt sổ điểm danh cuộc họp này.' });
    }

    if (action === 'lock') {
      await meetingRef.update({
        'paperless.attendanceLocked': true,
        'paperless.attendanceLockedAt': FieldValue.serverTimestamp(),
        'paperless.attendanceLockedBy': user.uid,
        updatedAt: FieldValue.serverTimestamp(),
      });

      await writeAuditLog(req, {
        action: 'ATTENDANCE_LOCKED',
        actor: user,
        targetCollection: 'meetings',
        targetId: meetingId,
        summary: `Chốt sổ điểm danh cuộc họp "${meeting.title}"`,
        reason: reason || 'Thư ký/Văn phòng chốt sổ điểm danh',
      });

      return sendJson(res, 200, { success: true });
    }

    if (!recordId) return sendJson(res, 400, { error: 'Thiếu mã bản ghi điểm danh.' });
    if (!reason.trim()) {
      return sendJson(res, 400, { error: 'Bắt buộc nhập lý do khi hiệu chỉnh hoặc xóa lượt điểm danh nhầm.' });
    }

    const attRef = meetingRef.collection('attendance').doc(recordId);
    const attSnap = await attRef.get();
    if (!attSnap.exists) return sendJson(res, 404, { error: 'Không tìm thấy bản ghi điểm danh.' });
    const oldRecord = attSnap.data();

    if (action === 'edit') {
      const safeUpdates = {
        fullName: updates.fullName !== undefined ? String(updates.fullName).trim() : oldRecord.fullName,
        title: updates.title !== undefined ? String(updates.title).trim() : oldRecord.title,
        unitName: updates.unitName !== undefined ? String(updates.unitName).trim() : oldRecord.unitName,
        participationMode: ['official', 'proxy'].includes(updates.participationMode)
          ? updates.participationMode
          : oldRecord.participationMode,
        proxyForName:
          updates.participationMode === 'proxy'
            ? String(updates.proxyForName || '').trim()
            : updates.participationMode === 'official'
              ? ''
              : oldRecord.proxyForName,
        editedBy: user.uid,
        editedByName: user.fullName || user.email,
        editedAt: FieldValue.serverTimestamp(),
        editReason: reason.trim(),
      };

      await attRef.update(safeUpdates);

      await writeAuditLog(req, {
        action: 'ATTENDANCE_EDITED',
        actor: user,
        targetCollection: `meetings/${meetingId}/attendance`,
        targetId: recordId,
        summary: `Hiệu chỉnh lượt điểm danh của "${oldRecord.fullName}" trong cuộc họp "${meeting.title}"`,
        beforeData: {
          fullName: oldRecord.fullName,
          unitName: oldRecord.unitName,
          participationMode: oldRecord.participationMode,
          proxyForName: oldRecord.proxyForName,
        },
        afterData: {
          fullName: safeUpdates.fullName,
          unitName: safeUpdates.unitName,
          participationMode: safeUpdates.participationMode,
          proxyForName: safeUpdates.proxyForName,
        },
        reason: reason.trim(),
      });

      return sendJson(res, 200, { success: true });
    }

    if (action === 'delete') {
      await db.runTransaction(async (tx) => {
        tx.delete(attRef);
        if (oldRecord.userId) {
          tx.delete(meetingRef.collection('attendance_locks').doc(`uid_${oldRecord.userId}`));
        }
        if (oldRecord.phone) {
          tx.delete(meetingRef.collection('attendance_locks').doc(`phone_${oldRecord.phone}`));
        }
        if (oldRecord.deviceHash) {
          tx.delete(meetingRef.collection('attendance_locks').doc(oldRecord.deviceHash));
        }
      });

      await writeAuditLog(req, {
        action: 'ATTENDANCE_DELETED',
        actor: user,
        targetCollection: `meetings/${meetingId}/attendance`,
        targetId: recordId,
        summary: `Xóa lượt điểm danh nhầm của "${oldRecord.fullName}" (${oldRecord.phoneMasked || oldRecord.userId}) trong cuộc họp "${meeting.title}"`,
        beforeData: {
          fullName: oldRecord.fullName,
          unitName: oldRecord.unitName,
          attendeeType: oldRecord.attendeeType,
          phoneMasked: oldRecord.phoneMasked,
        },
        reason: reason.trim(),
      });

      return sendJson(res, 200, { success: true });
    }

    return sendJson(res, 400, { error: 'Hành động không hợp lệ.' });
  } catch (err) {
    console.error('[attendance/manage]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi quản lý sổ điểm danh.' });
  }
}
