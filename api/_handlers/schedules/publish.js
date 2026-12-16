import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

/**
 * POST /api/schedules/publish
 * LÃ£nh Ä‘áº¡o VÄƒn phÃ²ng (office_leader) hoáº·c Quáº£n trá»‹ há»‡ thá»‘ng (admin)
 * Duyá»‡t & KhÃ³a hoáº·c Má»Ÿ khÃ³a Lá»‹ch cÃ´ng tÃ¡c tuáº§n (hoáº·c cáº­p nháº­t ghi chÃº má»Ÿ rá»™ng cá»§a tuáº§n)
 * vÃ  tá»± Ä‘á»™ng ghi Nháº­t kÃ½ Há»‡ thá»‘ng báº¥t biáº¿n (Audit Log).
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const { action = 'toggle_lock', weekKey, year, weekNumber, startDate, endDate, lockNext, footerNote, reason = '' } =
      req.body || {};

    if (!weekKey) {
      return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ tuáº§n (weekKey).' });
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
        return sendJson(res, 403, { error: 'Lá»‹ch tuáº§n Ä‘Ã£ bá»‹ khÃ³a, khÃ´ng thá»ƒ sá»­a ghi chÃº má»Ÿ rá»™ng.' });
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
        ? `Duyá»‡t & KhÃ³a Lá»‹ch cÃ´ng tÃ¡c tuáº§n ${weekKey}`
        : `Má»Ÿ khÃ³a Lá»‹ch cÃ´ng tÃ¡c tuáº§n ${weekKey} Ä‘á»ƒ cáº­p nháº­t`,
      beforeData: before ? { status: before.status, isLocked: before.isLocked } : null,
      afterData: { status: nextData.status, isLocked: nextData.isLocked },
      reason,
    });

    return sendJson(res, 200, { success: true, isLocked: isLocking });
  } catch (err) {
    console.error('[schedules/publish]', err);
    return sendJson(res, 500, { error: err.message || 'Lá»—i duyá»‡t/khÃ³a Lá»‹ch cÃ´ng tÃ¡c tuáº§n.' });
  }
}

