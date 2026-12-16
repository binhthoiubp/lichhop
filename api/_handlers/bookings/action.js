import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

/**
 * POST /api/bookings/action
 * Xá»­ lÃ½ phÃª duyá»‡t, tá»« chá»‘i, há»§y, ÄIá»€U CHUYá»‚N phÃ²ng hoáº·c THU Há»’I phÃ²ng Æ°u tiÃªn cho lá»‹ch Ä‘á»™t xuáº¥t UBND.
 * action: 'approve' | 'reject' | 'relocate' | 'preempt' | 'cancel'
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const { action, bookingId, reason = '', newLocationId = null } = req.body || {};
    if (!bookingId || !action) {
      return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ Ä‘Æ¡n Ä‘áº·t phÃ²ng hoáº·c hÃ nh Ä‘á»™ng xá»­ lÃ½.' });
    }

    const allowedRoles = action === 'cancel' ? ['admin', 'office_leader', 'unit_user'] : ['admin', 'office_leader'];
    const ctx = await requireAuth(req, res, { require2FA: true, allowedRoles });
    if (!ctx) return;

    const { user } = ctx;
    const { db, FieldValue } = getFirebaseAdmin();
    const bookingRef = db.collection('meetings').doc(bookingId);

    const txResult = await db.runTransaction(async (tx) => {
      const snap = await tx.get(bookingRef);
      if (!snap.exists) return { errorStatus: 404, error: 'KhÃ´ng tÃ¬m tháº¥y Ä‘Æ¡n Ä‘Äƒng kÃ½ phÃ²ng há»p.' };

      const m = snap.data();
      if (m.sourceType !== 'unit_booking') {
        return { errorStatus: 400, error: 'Chá»‰ Ã¡p dá»¥ng thao tÃ¡c nÃ y cho lá»‹ch Ä‘Äƒng kÃ½ mÆ°á»£n phÃ²ng cá»§a ÄÆ¡n vá»‹.' };
      }

      if (action === 'cancel') {
        if (user.role === 'unit_user' && m.ownerUnitId !== user.unitId) {
          return { errorStatus: 403, error: 'Báº¡n chá»‰ Ä‘Æ°á»£c há»§y Ä‘Æ¡n Ä‘Äƒng kÃ½ cá»§a chÃ­nh Ä‘Æ¡n vá»‹ mÃ¬nh.' };
        }
        const wasApproved = m.bookingStatus === 'approved' || m.bookingStatus === 'relocated';
        if (wasApproved && !reason.trim()) {
          return { errorStatus: 400, error: 'Vui lÃ²ng nháº­p lÃ½ do há»§y tráº£ phÃ²ng (ghi Audit Log).' };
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
          summary: `${wasApproved ? 'Há»§y tráº£ phÃ²ng Ä‘Ã£ duyá»‡t' : 'Há»§y Ä‘Æ¡n mÆ°á»£n phÃ²ng'} "${m.title}" (${m.locationName})`,
        };
      }

      if (action === 'approve') {
        // Kiá»ƒm tra láº¡i khÃ´ng bá»‹ trÃ¹ng phÃ²ng cá»©ng vá»›i lá»‹ch Ä‘Ã£ duyá»‡t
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
          return { errorStatus: 409, error: 'KhÃ´ng thá»ƒ duyá»‡t vÃ¬ phÃ²ng Ä‘Ã£ cÃ³ lá»‹ch Ä‘Æ°á»£c xÃ¡c nháº­n trong khung giá» nÃ y.' };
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
          summary: `Duyá»‡t Ä‘Äƒng kÃ½ ${m.locationName} cho ${m.ownerUnitName} (${m.date} ${m.startTimeLabel})`,
        };
      }

      if (action === 'reject') {
        if (!reason.trim()) return { errorStatus: 400, error: 'Vui lÃ²ng nháº­p lÃ½ do tá»« chá»‘i.' };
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
          summary: `Tá»« chá»‘i Ä‘Äƒng kÃ½ ${m.locationName} cá»§a ${m.ownerUnitName}`,
        };
      }

      if (action === 'preempt') {
        if (!reason.trim()) {
          return { errorStatus: 400, error: 'Báº¯t buá»™c nháº­p lÃ½ do thu há»“i phÃ²ng (VD: Æ¯u tiÃªn lá»‹ch Ä‘á»™t xuáº¥t ThÆ°á»ng trá»±c UBND).' };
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
          summary: `Thu há»“i Æ°u tiÃªn ${m.locationName} tá»« ${m.ownerUnitName} (${m.date} ${m.startTimeLabel})`,
        };
      }

      if (action === 'relocate') {
        if (!newLocationId || !reason.trim()) {
          return { errorStatus: 400, error: 'Vui lÃ²ng chá»n phÃ²ng há»p má»›i vÃ  nháº­p lÃ½ do Ä‘iá»u chuyá»ƒn.' };
        }
        const newLocSnap = await tx.get(db.collection('master_locations').doc(newLocationId));
        if (!newLocSnap.exists || newLocSnap.data().type !== 'internal_room') {
          return { errorStatus: 400, error: 'PhÃ²ng há»p má»›i khÃ´ng há»£p lá»‡.' };
        }

        // Kiá»ƒm tra phÃ²ng má»›i cÃ³ trá»‘ng khÃ´ng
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
          return { errorStatus: 409, error: `PhÃ²ng ${newLocSnap.data().name} Ä‘Ã£ báº­n trong khung giá» nÃ y.` };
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
          summary: `Äiá»u chuyá»ƒn lá»‹ch ${m.ownerUnitName} tá»« ${m.locationName} sang ${newLocSnap.data().name}`,
        };
      }

      return { errorStatus: 400, error: 'HÃ nh Ä‘á»™ng xá»­ lÃ½ khÃ´ng há»£p lá»‡.' };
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
    return sendJson(res, 500, { error: err.message || 'Lá»—i xá»­ lÃ½ Ä‘Æ¡n Ä‘Äƒng kÃ½ phÃ²ng há»p.' });
  }
}

