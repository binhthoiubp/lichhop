import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { isValidVnPhone10, maskPhone } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

const ALLOWED_COLLECTIONS = ['master_staff', 'master_locations', 'master_units', 'master_signers'];

/**
 * POST /api/admin/master-data
 * Quáº£n trá»‹ CÃ i Ä‘áº·t Há»‡ thá»‘ng & 4 Danh má»¥c chuáº©n (ThÃªm, Sá»­a trá»±c tiáº¿p giá»¯ nguyÃªn ID, XÃ³a)
 * kÃ¨m báº¯t buá»™c ghi Audit Log báº¥t biáº¿n.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true, allowedRoles: ['admin'] });
    if (!ctx) return;

    const { user } = ctx;
    const { action, targetCollection, id = null, payload = {} } = req.body || {};
    const { db, FieldValue } = getFirebaseAdmin();

    // ===== 1. Cáº¬P NHáº¬T CÃ€I Äáº¶T Há»† THá»NG Äá»˜NG =====
    if (action === 'save_settings') {
      const ref = db.collection('system_settings').doc('default');
      const snap = await ref.get();
      const before = snap.exists ? snap.data() : null;

      const nextData = {
        parentOrgName: String(payload.parentOrgName || '').trim(),
        orgName: String(payload.orgName || '').trim(),
        localityName: String(payload.localityName || '').trim(),
        defaultAddress: String(payload.defaultAddress || '').trim(),
        invitationSymbol: String(payload.invitationSymbol || 'GM-UBND').trim(),
        driveRootFolderId: String(payload.driveRootFolderId || '').trim(),
        attendanceWindowBeforeMin: Number(payload.attendanceWindowBeforeMin) || 30,
        attendanceWindowAfterMin: Number(payload.attendanceWindowAfterMin) || 20,
        defaultWeeklyReceivers: Array.isArray(payload.defaultWeeklyReceivers)
          ? payload.defaultWeeklyReceivers.map((s) => String(s).trim()).filter(Boolean)
          : [],
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: user.uid,
      };

      await ref.set(nextData, { merge: true });

      await writeAuditLog(req, {
        action: 'SETTINGS_UPDATED',
        actor: user,
        targetCollection: 'system_settings',
        targetId: 'default',
        summary: `Cáº­p nháº­t CÃ i Ä‘áº·t Há»‡ thá»‘ng (${nextData.orgName}, kÃ½ hiá»‡u ${nextData.invitationSymbol})`,
        beforeData: before ? { orgName: before.orgName, invitationSymbol: before.invitationSymbol } : null,
        afterData: { orgName: nextData.orgName, invitationSymbol: nextData.invitationSymbol },
      });

      return sendJson(res, 200, { success: true });
    }

    // ===== 2. QUáº¢N LÃ 4 DANH Má»¤C MASTER DATA =====
    if (!ALLOWED_COLLECTIONS.includes(targetCollection)) {
      return sendJson(res, 400, { error: 'Danh má»¥c khÃ´ng há»£p lá»‡.' });
    }

    if (action === 'delete') {
      if (!id) return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ báº£n ghi cáº§n xÃ³a.' });
      const ref = db.collection(targetCollection).doc(id);
      const snap = await ref.get();
      const before = snap.exists ? snap.data() : null;
      await ref.delete();
      if (targetCollection === 'master_staff') {
        await db.collection('master_staff_private').doc(id).delete().catch(() => {});
      }

      await writeAuditLog(req, {
        action: 'MASTER_DATA_CHANGED',
        actor: user,
        targetCollection,
        targetId: id,
        summary: `XÃ³a má»¥c "${before?.fullName || before?.name || before?.label || id}" khá»i ${targetCollection}`,
        beforeData: before,
      });

      return sendJson(res, 200, { success: true });
    }

    if (action === 'upsert') {
      const isEdit = Boolean(id);
      const ref = isEdit ? db.collection(targetCollection).doc(id) : db.collection(targetCollection).doc();
      const beforeSnap = isEdit ? await ref.get() : null;
      const before = beforeSnap?.exists ? beforeSnap.data() : null;

      if (targetCollection === 'master_staff') {
        const phone = String(payload.phone || '').replace(/\D/g, '');
        if (phone && !isValidVnPhone10(phone)) {
          return sendJson(res, 400, { error: 'Sá»‘ Ä‘iá»‡n thoáº¡i cÃ¡n bá»™ pháº£i Ä‘Ãºng 10 chá»¯ sá»‘ chuáº©n Viá»‡t Nam.' });
        }

        const staffGroup = String(payload.staffGroup || 'other_unit');
        const isLeaderGroup = ['ubnd_leader', 'vp_leader', 'ttpvhcc_leader'].includes(staffGroup);

        const staffData = {
          fullName: String(payload.fullName || '').trim(),
          shortTitle: String(payload.shortTitle || '').trim(),
          fullTitle: String(payload.fullTitle || '').trim(),
          unitId: payload.unitId || null,
          unitName: String(payload.unitName || '').trim(),
          staffGroup,
          phoneMasked: phone ? maskPhone(phone) : payload.keepExistingPhone ? before?.phoneMasked || '' : '',
          isLeader: payload.isLeader !== undefined ? Boolean(payload.isLeader) : isLeaderGroup,
          order: Number(payload.order) || 10,
          isActive: true,
          updatedAt: FieldValue.serverTimestamp(),
        };
        await ref.set(staffData, { merge: true });

        if (phone) {
          await db.collection('master_staff_private').doc(ref.id).set(
            { staffId: ref.id, phone, updatedAt: FieldValue.serverTimestamp() },
            { merge: true }
          );
        } else if (!payload.keepExistingPhone) {
          await db.collection('master_staff_private').doc(ref.id).delete().catch(() => {});
        }

        await writeAuditLog(req, {
          action: 'MASTER_DATA_CHANGED',
          actor: user,
          targetCollection,
          targetId: ref.id,
          summary: `${isEdit ? 'Cáº­p nháº­t' : 'ThÃªm má»›i'} cÃ¡n bá»™ "${staffData.fullName}" (${staffData.shortTitle})`,
          beforeData: before ? { fullName: before.fullName, shortTitle: before.shortTitle } : null,
          afterData: { fullName: staffData.fullName, shortTitle: staffData.shortTitle },
        });
        return sendJson(res, 200, { success: true, id: ref.id });
      }

      if (targetCollection === 'master_locations') {
        const locData = {
          name: String(payload.name || '').trim(),
          type: payload.type === 'external_location' ? 'external_location' : 'internal_room',
          address: String(payload.address || '').trim(),
          capacity: Number(payload.capacity) || 30,
          order: Number(payload.order) || 10,
          isActive: true,
          updatedAt: FieldValue.serverTimestamp(),
        };
        await ref.set(locData, { merge: true });
        await writeAuditLog(req, {
          action: 'MASTER_DATA_CHANGED',
          actor: user,
          targetCollection,
          targetId: ref.id,
          summary: `${isEdit ? 'Cáº­p nháº­t' : 'ThÃªm má»›i'} Ä‘á»‹a Ä‘iá»ƒm "${locData.name}" (${locData.type})`,
          beforeData: before ? { name: before.name, type: before.type } : null,
          afterData: { name: locData.name, type: locData.type },
        });
        return sendJson(res, 200, { success: true, id: ref.id });
      }

      if (targetCollection === 'master_units') {
        const unitData = {
          code: String(payload.code || '').trim().toUpperCase(),
          name: String(payload.name || '').trim(),
          shortName: String(payload.shortName || '').trim(),
          isInternalUnit: true,
          order: Number(payload.order) || 10,
          isActive: true,
          updatedAt: FieldValue.serverTimestamp(),
        };
        await ref.set(unitData, { merge: true });
        await writeAuditLog(req, {
          action: 'MASTER_DATA_CHANGED',
          actor: user,
          targetCollection,
          targetId: ref.id,
          summary: `${isEdit ? 'Cáº­p nháº­t' : 'ThÃªm má»›i'} Ä‘Æ¡n vá»‹ "${unitData.name}" (${unitData.code})`,
          beforeData: before ? { code: before.code, name: before.name } : null,
          afterData: { code: unitData.code, name: unitData.name },
        });
        return sendJson(res, 200, { success: true, id: ref.id });
      }

      if (targetCollection === 'master_signers') {
        const signerData = {
          label: String(payload.label || '').trim(),
          headingLines: Array.isArray(payload.headingLines)
            ? payload.headingLines.map((s) => String(s).trim()).filter(Boolean)
            : [],
          signerFullName: String(payload.signerFullName || '').trim(),
          order: Number(payload.order) || 10,
          isActive: true,
          updatedAt: FieldValue.serverTimestamp(),
        };
        await ref.set(signerData, { merge: true });
        await writeAuditLog(req, {
          action: 'MASTER_DATA_CHANGED',
          actor: user,
          targetCollection,
          targetId: ref.id,
          summary: `${isEdit ? 'Cáº­p nháº­t' : 'ThÃªm má»›i'} tháº©m quyá»n kÃ½ "${signerData.label}" â€” ${signerData.signerFullName}`,
          beforeData: before ? { label: before.label, signerFullName: before.signerFullName } : null,
          afterData: { label: signerData.label, signerFullName: signerData.signerFullName },
        });
        return sendJson(res, 200, { success: true, id: ref.id });
      }
    }

    return sendJson(res, 400, { error: 'HÃ nh Ä‘á»™ng khÃ´ng há»£p lá»‡.' });
  } catch (err) {
    console.error('[admin/master-data]', err);
    return sendJson(res, 500, { error: err.message || 'Lá»—i lÆ°u dá»¯ liá»‡u Danh má»¥c chuáº©n.' });
  }
}

