import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

function fmtDateVn(iso) {
  const [y, m, d] = String(iso || '').split('-');
  return y && m && d ? `${d}/${m}/${y}` : String(iso || '');
}

/**
 * POST /api/bookings/action
 * Xử lý phê duyệt, từ chối, hủy, ĐIỀU CHUYỂN phòng hoặc THU HỒI phòng ưu tiên cho lịch đột xuất UBND.
 * action: 'approve' | 'reject' | 'relocate' | 'preempt' | 'cancel'
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const { action, bookingId, reason = '', newLocationId = null } = req.body || {};
    if (!bookingId || !action) {
      return sendJson(res, 400, { error: 'Thiếu mã đơn đặt phòng hoặc hành động xử lý.' });
    }

    const allowedRoles = action === 'cancel' ? ['admin', 'office_leader', 'unit_user'] : ['admin', 'office_leader'];
    const ctx = await requireAuth(req, res, { require2FA: true, allowedRoles });
    if (!ctx) return;

    const { user } = ctx;
    const { db, FieldValue } = getFirebaseAdmin();
    const bookingRef = db.collection('meetings').doc(bookingId);

    const txResult = await db.runTransaction(async (tx) => {
      const snap = await tx.get(bookingRef);
      if (!snap.exists) return { errorStatus: 404, error: 'Không tìm thấy đơn đăng ký phòng họp.' };

      const m = snap.data();
      if (m.sourceType !== 'unit_booking') {
        return { errorStatus: 400, error: 'Chỉ áp dụng thao tác này cho lịch đăng ký mượn phòng của Đơn vị.' };
      }

      if (action === 'cancel') {
        if (user.role === 'unit_user' && m.ownerUnitId !== user.unitId) {
          return { errorStatus: 403, error: 'Bạn chỉ được hủy đơn đăng ký của chính đơn vị mình.' };
        }
        const wasApproved = m.bookingStatus === 'approved' || m.bookingStatus === 'relocated';
        if (wasApproved && !reason.trim()) {
          return { errorStatus: 400, error: 'Vui lòng nhập lý do hủy trả phòng (ghi Audit Log).' };
        }
        tx.update(bookingRef, {
          bookingStatus: 'cancelled',
          preemptionInfo: reason.trim()
            ? {
                action: 'cancelled',
                reason: reason.trim(),
                actedBy: user.uid,
                actedByName: user.fullName,
                actedAt: FieldValue.serverTimestamp(),
              }
            : m.preemptionInfo || null,
          updatedAt: FieldValue.serverTimestamp(),
        });
        return {
          auditAction: 'BOOKING_CANCELLED',
          before: m,
          summary: `${wasApproved ? 'Hủy trả phòng đã duyệt' : 'Hủy đơn mượn phòng'} "${m.title}" (${m.locationName})`,
        };
      }

      if (action === 'approve') {
        // Kiểm tra lại không bị trùng phòng cứng với lịch đã duyệt
        const checkSnap = await tx.get(
          db
            .collection('meetings')
            .where('locationId', '==', m.locationId)
            .where('date', '==', m.date)
            .where('bookingStatus', 'in', ['approved', 'relocated'])
        );
        const startMs = m.startTime.toMillis();
        const endMs = m.endTime.toMillis();
        let hasConflict = false;
        checkSnap.forEach((docSnap) => {
          if (docSnap.id === bookingId) return;
          const o = docSnap.data();
          if (startMs < o.endTime.toMillis() && endMs > o.startTime.toMillis()) {
            hasConflict = true;
          }
        });
        if (hasConflict) {
          return { errorStatus: 409, error: 'Không thể duyệt vì phòng đã có lịch được xác nhận trong khung giờ này.' };
        }

        tx.update(bookingRef, {
          bookingStatus: 'approved',
          approvedBy: user.uid,
          approvedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        return {
          auditAction: 'BOOKING_APPROVED',
          before: m,
          summary: `Duyệt đăng ký ${m.locationName} cho ${m.ownerUnitName} (${fmtDateVn(m.date)} ${m.startTimeLabel})`,
        };
      }

      if (action === 'reject') {
        if (!reason.trim()) return { errorStatus: 400, error: 'Vui lòng nhập lý do từ chối.' };
        tx.update(bookingRef, {
          bookingStatus: 'rejected',
          preemptionInfo: {
            action: 'rejected',
            reason: reason.trim(),
            actedBy: user.uid,
            actedByName: user.fullName,
            actedAt: FieldValue.serverTimestamp(),
          },
          updatedAt: FieldValue.serverTimestamp(),
        });
        return {
          auditAction: 'BOOKING_REJECTED',
          before: m,
          summary: `Từ chối đăng ký ${m.locationName} của ${m.ownerUnitName}`,
        };
      }

      if (action === 'preempt') {
        if (!reason.trim()) {
          return { errorStatus: 400, error: 'Bắt buộc nhập lý do thu hồi phòng (VD: Ưu tiên lịch đột xuất Thường trực UBND).' };
        }
        tx.update(bookingRef, {
          bookingStatus: 'preempted',
          preemptionInfo: {
            action: 'preempted',
            reason: reason.trim(),
            previousLocationId: m.locationId,
            previousLocationName: m.locationName,
            newLocationId: null,
            newLocationName: null,
            actedBy: user.uid,
            actedByName: user.fullName,
            actedAt: FieldValue.serverTimestamp(),
          },
          updatedAt: FieldValue.serverTimestamp(),
        });
        return {
          auditAction: 'BOOKING_PREEMPTED',
          before: m,
          summary: `Thu hồi ưu tiên ${m.locationName} từ ${m.ownerUnitName} (${fmtDateVn(m.date)} ${m.startTimeLabel})`,
        };
      }

      if (action === 'relocate') {
        if (!newLocationId || !reason.trim()) {
          return { errorStatus: 400, error: 'Vui lòng chọn phòng họp mới và nhập lý do điều chuyển.' };
        }
        const newLocSnap = await tx.get(db.collection('master_locations').doc(newLocationId));
        if (!newLocSnap.exists || newLocSnap.data().type !== 'internal_room') {
          return { errorStatus: 400, error: 'Phòng họp mới không hợp lệ.' };
        }

        // Kiểm tra phòng mới có trống không
        const checkNewSnap = await tx.get(
          db
            .collection('meetings')
            .where('locationId', '==', newLocationId)
            .where('date', '==', m.date)
            .where('bookingStatus', 'in', ['approved', 'relocated'])
        );
        const startMs = m.startTime.toMillis();
        const endMs = m.endTime.toMillis();
        let conflictNew = false;
        checkNewSnap.forEach((docSnap) => {
          if (docSnap.id === bookingId) return;
          const o = docSnap.data();
          if (startMs < o.endTime.toMillis() && endMs > o.startTime.toMillis()) {
            conflictNew = true;
          }
        });
        if (conflictNew) {
          return { errorStatus: 409, error: `Phòng ${newLocSnap.data().name} đã bận trong khung giờ này.` };
        }

        tx.update(bookingRef, {
          bookingStatus: 'relocated',
          locationId: newLocationId,
          locationName: newLocSnap.data().name,
          locationAddress: newLocSnap.data().address || m.locationAddress,
          preemptionInfo: {
            action: 'relocated',
            reason: reason.trim(),
            previousLocationId: m.locationId,
            previousLocationName: m.locationName,
            newLocationId,
            newLocationName: newLocSnap.data().name,
            actedBy: user.uid,
            actedByName: user.fullName,
            actedAt: FieldValue.serverTimestamp(),
          },
          updatedAt: FieldValue.serverTimestamp(),
        });

        return {
          auditAction: 'BOOKING_RELOCATED',
          before: m,
          summary: `Điều chuyển lịch ${m.ownerUnitName} từ ${m.locationName} sang ${newLocSnap.data().name}`,
        };
      }

      return { errorStatus: 400, error: 'Hành động xử lý không hợp lệ.' };
    });

    if (txResult.errorStatus) {
      return sendJson(res, txResult.errorStatus, { error: txResult.error });
    }

    await writeAuditLog(req, {
      action: txResult.auditAction,
      actor: user,
      targetCollection: 'meetings',
      targetId: bookingId,
      summary: txResult.summary,
      beforeData: {
        bookingStatus: txResult.before.bookingStatus,
        locationName: txResult.before.locationName,
      },
      afterData: { action, newLocationId },
      reason,
    });

    return sendJson(res, 200, { success: true });
  } catch (err) {
    console.error('[bookings/action]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi xử lý đơn đăng ký phòng họp.' });
  }
}
