import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { revokeAnyonePermission } from '../../_lib/driveClient.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

/**
 * POST /api/meetings/close
 * Admin / LÃ£nh Ä‘áº¡o VÄƒn phÃ²ng báº¥m ÄÃ“NG CUá»˜C Há»ŒP:
 *  - Tá»± Ä‘á»™ng thu há»“i toÃ n bá»™ quyá»n chia sáº» link ("Anyone with link") trÃªn Google Drive cá»§a TÃ i liá»‡u thÆ°á»ng
 *  - KhÃ³a cá»©ng Ä‘iá»ƒm danh & Ä‘Ã³ng cá»•ng MÃ£ PIN khÃ¡ch má»i ngoÃ i
 *  - Ghi Audit Log báº¥t biáº¿n danh sÃ¡ch tá»‡p Ä‘Ã£ thu há»“i
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const ctx = await requireAuth(req, res, {
      require2FA: true,
      allowedRoles: ['admin', 'office_leader'],
    });
    if (!ctx) return;

    const { user } = ctx;
    const { meetingId, reason = 'Káº¿t thÃºc cuá»™c há»p vÃ  thu há»“i liÃªn káº¿t tÃ i liá»‡u' } = req.body || {};
    if (!meetingId) return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ cuá»™c há»p.' });

    const { db, FieldValue } = getFirebaseAdmin();
    const meetingRef = db.collection('meetings').doc(meetingId);
    const meetingSnap = await meetingRef.get();
    if (!meetingSnap.exists) return sendJson(res, 404, { error: 'KhÃ´ng tÃ¬m tháº¥y cuá»™c há»p.' });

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
        console.error(`[meetings/close] Thu há»“i Drive tháº¥t báº¡i cho file ${d.driveFileId}:`, e.message);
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
      summary: `ÄÃ³ng cuá»™c há»p "${meeting.title}" â€” ÄÃ£ thu há»“i ${revokedFileIds.length} liÃªn káº¿t Google Drive${failedFileIds.length ? ` (Lá»—i: ${failedFileIds.length})` : ''}`,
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
    return sendJson(res, 500, { error: err.message || 'Lá»—i Ä‘Ã³ng cuá»™c há»p vÃ  thu há»“i tÃ i liá»‡u Drive.' });
  }
}

