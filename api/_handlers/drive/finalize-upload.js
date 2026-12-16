import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { getDriveClient } from '../../_lib/driveClient.js';
import { requireAuth, canUserManageMeeting, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

/**
 * POST /api/drive/finalize-upload
 * HoÃ n táº¥t lÆ°u metadata tÃ i liá»‡u (Ã¡p dá»¥ng cÆ¡ cháº¿ Báº£o vá»‡ kÃ©p: ThÆ°á»ng -> Anyone View; Ná»™i bá»™ -> Restricted)
 * hoáº·c xÃ³a tÃ i liá»‡u khá»i Drive & Firestore (action = 'delete').
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true });
    if (!ctx) return;

    const { user } = ctx;
    const { action = 'finalize', meetingId, docId } = req.body || {};
    if (!meetingId) return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ cuá»™c há»p.' });

    const { db, FieldValue } = getFirebaseAdmin();
    const meetingRef = db.collection('meetings').doc(meetingId);
    const meetingSnap = await meetingRef.get();
    if (!meetingSnap.exists) return sendJson(res, 404, { error: 'KhÃ´ng tÃ¬m tháº¥y cuá»™c há»p.' });

    const meeting = meetingSnap.data();
    if (!canUserManageMeeting(user, meeting)) {
      return sendJson(res, 403, { error: 'Báº¡n khÃ´ng cÃ³ quyá»n quáº£n lÃ½ tÃ i liá»‡u cá»§a cuá»™c há»p nÃ y.' });
    }

    const { drive } = getDriveClient();

    // ===== XÃ“A TÃ€I LIá»†U =====
    if (action === 'delete') {
      if (!docId) return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ tÃ i liá»‡u cáº§n xÃ³a.' });
      const docRef = meetingRef.collection('documents').doc(docId);
      const docSnap = await docRef.get();
      if (!docSnap.exists) return sendJson(res, 404, { error: 'KhÃ´ng tÃ¬m tháº¥y tÃ i liá»‡u.' });
      const docData = docSnap.data();

      try {
        await drive.files.delete({ fileId: docData.driveFileId });
      } catch (e) {
        console.warn('[drive/delete] Bá» qua lá»—i xÃ³a file Drive:', e.message);
      }

      await docRef.delete();
      await writeAuditLog(req, {
        action: 'DOCUMENT_DELETED',
        actor: user,
        targetCollection: `meetings/${meetingId}/documents`,
        targetId: docId,
        summary: `XÃ³a tÃ i liá»‡u "${docData.title}" khá»i cuá»™c há»p "${meeting.title}"`,
        beforeData: { title: docData.title, securityLevel: docData.securityLevel, driveFileId: docData.driveFileId },
      });

      return sendJson(res, 200, { success: true });
    }

    // ===== HOÃ€N Táº¤T UPLOAD & PHÃ‚N LOáº I Báº¢O Vá»† KÃ‰P =====
    const { driveFileId, title, fileName, mimeType, sizeBytes = 0, securityLevel = 'public_meeting' } = req.body || {};
    if (!driveFileId || !title || !fileName) {
      return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ tá»‡p Drive hoáº·c tiÃªu Ä‘á» tÃ i liá»‡u.' });
    }
    if (!['public_meeting', 'internal_only'].includes(securityLevel)) {
      return sendJson(res, 400, { error: 'Má»©c Ä‘á»™ báº£o máº­t tÃ i liá»‡u khÃ´ng há»£p lá»‡.' });
    }

    let anyonePermissionId = null;
    let driveShareStatus = 'restricted';

    if (securityLevel === 'public_meeting') {
      // TÃ i liá»‡u thÆ°á»ng: chia sáº» "Chá»‰ xem theo link" Ä‘á»ƒ khÃ¡ch má»i ngoÃ i xem trá»±c tiáº¿p trÃªn trÃ¬nh nhÃºng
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
      summary: `Táº£i lÃªn tÃ i liá»‡u "${title.trim()}" (${securityLevel === 'internal_only' ? 'Ná»™i bá»™' : 'ThÆ°á»ng'}) cho cuá»™c há»p "${meeting.title}"`,
      afterData: { driveFileId, securityLevel, driveShareStatus },
    });

    return sendJson(res, 200, { success: true, docId: newDocRef.id, driveShareStatus });
  } catch (err) {
    console.error('[drive/finalize-upload]', err);
    return sendJson(res, 500, { error: err.message || 'Lá»—i lÆ°u thÃ´ng tin tÃ i liá»‡u.' });
  }
}

