import { getFirebaseAdmin } from './firebaseAdmin.js';
import { getClientIp } from './authMiddleware.js';

/**
 * Ghi Nhật ký Hệ thống bất biến (Audit Log) từ phía Server.
 */
export async function writeAuditLog(req, {
  action,
  actor,
  targetCollection,
  targetId,
  summary,
  beforeData = null,
  afterData = null,
  reason = '',
}) {
  const { db, FieldValue } = getFirebaseAdmin();
  await db.collection('audit_logs').add({
    action,
    actorUid: actor?.uid || 'system',
    actorName: actor?.fullName || actor?.email || 'Hệ thống',
    actorRole: actor?.role || 'system',
    targetCollection: targetCollection || '',
    targetId: targetId || '',
    summary: summary || '',
    beforeData,
    afterData,
    reason: reason || '',
    ipAddress: req ? getClientIp(req) : 'server',
    userAgent: req?.headers?.['user-agent'] || '',
    createdAt: FieldValue.serverTimestamp(),
  });
}
