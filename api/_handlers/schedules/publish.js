import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

/**
 * POST /api/schedules/publish
 * Lãnh đạo Văn phòng (office_leader) hoặc Quản trị hệ thống (admin)
 * Duyệt & Khóa hoặc Mở khóa Lịch công tác tuần (hoặc cập nhật ghi chú mở rộng của tuần)
 * và tự động ghi Nhật ký Hệ thống bất biến (Audit Log).
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const { action = 'toggle_lock', weekKey, year, weekNumber, startDate, endDate, lockNext, footerNote, reason = '' } =
      req.body || {};

    if (!weekKey) {
      return sendJson(res, 400, { error: 'Thiếu mã tuần (weekKey).' });
    }

    const allowedRoles = action === 'save_note' ? ['admin', 'office_leader', 'office_staff'] : ['admin', 'office_leader'];
    const ctx = await requireAuth(req, res, { require2FA: true, allowedRoles });
    if (!ctx) return;

    const { user } = ctx;
    const { db, FieldValue } = getFirebaseAdmin();
    const weekRef = db.collection('weekly_schedules').doc(weekKey);
    const snap = await weekRef.get();
    const before = snap.exists ? snap.data() : null;

    if (action === 'save_note') {
      if (before?.isLocked && !['admin', 'office_leader'].includes(user.role)) {
        return sendJson(res, 403, { error: 'Lịch tuần đã bị khóa, không thể sửa ghi chú mở rộng.' });
      }
      await weekRef.set(
        {
          weekKey,
          year: Number(year || before?.year || weekKey.split('-W')[0]),
          weekNumber: Number(weekNumber || before?.weekNumber || weekKey.split('-W')[1]),
          footerNote: String(footerNote || '').trim(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      return sendJson(res, 200, { success: true });
    }

    const isLocking = Boolean(lockNext);
    const nextData = {
      weekKey,
      year: Number(year || before?.year || weekKey.split('-W')[0]),
      weekNumber: Number(weekNumber || before?.weekNumber || weekKey.split('-W')[1]),
      startDate: startDate || before?.startDate || '',
      endDate: endDate || before?.endDate || '',
      status: isLocking ? 'published' : 'draft',
      isLocked: isLocking,
      publishedAt: isLocking ? FieldValue.serverTimestamp() : before?.publishedAt || null,
      publishedBy: isLocking ? user.uid : before?.publishedBy || null,
      lockedAt: isLocking ? FieldValue.serverTimestamp() : null,
      lockedBy: isLocking ? user.uid : null,
      updatedAt: FieldValue.serverTimestamp(),
    };

    await weekRef.set(nextData, { merge: true });

    await writeAuditLog(req, {
      action: isLocking ? 'WEEKLY_SCHEDULE_PUBLISHED' : 'WEEKLY_SCHEDULE_UNLOCKED',
      actor: user,
      targetCollection: 'weekly_schedules',
      targetId: weekKey,
      summary: isLocking
        ? `Duyệt & Khóa Lịch công tác tuần ${weekKey}`
        : `Mở khóa Lịch công tác tuần ${weekKey} để cập nhật`,
      beforeData: before ? { status: before.status, isLocked: before.isLocked } : null,
      afterData: { status: nextData.status, isLocked: nextData.isLocked },
      reason,
    });

    return sendJson(res, 200, { success: true, isLocked: isLocking });
  } catch (err) {
    console.error('[schedules/publish]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi duyệt/khóa Lịch công tác tuần.' });
  }
}
