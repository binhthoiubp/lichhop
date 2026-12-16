import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { requireAuth, canUserManageMeeting, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

/**
 * POST /api/attendance/manage
 * Chá»‰ ThÆ° kÃ½ cuá»™c há»p / ChuyÃªn viÃªn VÄƒn phÃ²ng (há»p UBND) / ÄÆ¡n vá»‹ chá»§ trÃ¬ (há»p riÃªng) / Admin:
 *  - action = 'edit': Hiá»‡u chá»‰nh sai sÃ³t thÃ´ng tin lÆ°á»£t Ä‘iá»ƒm danh (báº¯t buá»™c ghi lÃ½ do & Audit Log)
 *  - action = 'delete': XÃ³a lÆ°á»£t Ä‘iá»ƒm danh nháº§m vÃ  giáº£i phÃ³ng toÃ n bá»™ khÃ³a attendance_locks tÆ°Æ¡ng á»©ng (ghi Audit Log)
 *  - action = 'lock': Chá»‘t sá»• Ä‘iá»ƒm danh (khÃ³a cá»©ng khÃ´ng cho Ä‘iá»ƒm danh thÃªm, ghi Audit Log)
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true });
    if (!ctx) return;

    const { user } = ctx;
    const { action, meetingId, recordId, updates = {}, reason = '' } = req.body || {};
    if (!action || !meetingId) {
      return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ cuá»™c há»p hoáº·c thao tÃ¡c quáº£n lÃ½ Ä‘iá»ƒm danh.' });
    }

    const { db, FieldValue } = getFirebaseAdmin();
    const meetingRef = db.collection('meetings').doc(meetingId);
    const meetingSnap = await meetingRef.get();
    if (!meetingSnap.exists) return sendJson(res, 404, { error: 'KhÃ´ng tÃ¬m tháº¥y cuá»™c há»p.' });

    const meeting = meetingSnap.data();
    if (!canUserManageMeeting(user, meeting)) {
      return sendJson(res, 403, { error: 'Báº¡n khÃ´ng cÃ³ quyá»n hiá»‡u chá»‰nh hoáº·c chá»‘t sá»• Ä‘iá»ƒm danh cuá»™c há»p nÃ y.' });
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
        summary: `Chá»‘t sá»• Ä‘iá»ƒm danh cuá»™c há»p "${meeting.title}"`,
        reason: reason || 'ThÆ° kÃ½/VÄƒn phÃ²ng chá»‘t sá»• Ä‘iá»ƒm danh',
      });

      return sendJson(res, 200, { success: true });
    }

    if (!recordId) return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ báº£n ghi Ä‘iá»ƒm danh.' });
    if (!reason.trim()) {
      return sendJson(res, 400, { error: 'Báº¯t buá»™c nháº­p lÃ½ do khi hiá»‡u chá»‰nh hoáº·c xÃ³a lÆ°á»£t Ä‘iá»ƒm danh nháº§m.' });
    }

    const attRef = meetingRef.collection('attendance').doc(recordId);
    const attSnap = await attRef.get();
    if (!attSnap.exists) return sendJson(res, 404, { error: 'KhÃ´ng tÃ¬m tháº¥y báº£n ghi Ä‘iá»ƒm danh.' });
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
        summary: `Hiá»‡u chá»‰nh lÆ°á»£t Ä‘iá»ƒm danh cá»§a "${oldRecord.fullName}" trong cuá»™c há»p "${meeting.title}"`,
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
        summary: `XÃ³a lÆ°á»£t Ä‘iá»ƒm danh nháº§m cá»§a "${oldRecord.fullName}" (${oldRecord.phoneMasked || oldRecord.userId}) trong cuá»™c há»p "${meeting.title}"`,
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

    return sendJson(res, 400, { error: 'HÃ nh Ä‘á»™ng khÃ´ng há»£p lá»‡.' });
  } catch (err) {
    console.error('[attendance/manage]', err);
    return sendJson(res, 500, { error: err.message || 'Lá»—i quáº£n lÃ½ sá»• Ä‘iá»ƒm danh.' });
  }
}

