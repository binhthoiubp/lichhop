import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { isValidVnPhone10, maskPhone } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

const ALLOWED_COLLECTIONS = ['master_staff', 'master_locations', 'master_units', 'master_signers'];

function normalizeKey(str) {
  return String(str || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * POST /api/admin/master-data
 * Quản trị Cài đặt Hệ thống & 4 Danh mục chuẩn (Thêm, Sửa trực tiếp giữ nguyên ID, Xóa)
 * kèm kiểm tra chống trùng dữ liệu & bắt buộc ghi Audit Log bất biến.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true, allowedRoles: ['admin'] });
    if (!ctx) return;

    const { user } = ctx;
    const { action, targetCollection, id = null, payload = {}, orderedIds = [] } = req.body || {};
    const { db, FieldValue } = getFirebaseAdmin();

    // ===== 1. CẬP NHẬT CÀI ĐẶT HỆ THỐNG ĐỘNG =====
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
        summary: `Cập nhật Cài đặt Hệ thống (${nextData.orgName}, ký hiệu ${nextData.invitationSymbol})`,
        beforeData: before ? { orgName: before.orgName, invitationSymbol: before.invitationSymbol } : null,
        afterData: { orgName: nextData.orgName, invitationSymbol: nextData.invitationSymbol },
      });

      return sendJson(res, 200, { success: true });
    }

    // ===== 2. QUẢN LÝ 4 DANH MỤC MASTER DATA =====
    if (!ALLOWED_COLLECTIONS.includes(targetCollection)) {
      return sendJson(res, 400, { error: 'Danh mục không hợp lệ.' });
    }

    if (action === 'delete') {
      if (!id) return sendJson(res, 400, { error: 'Thiếu mã bản ghi cần xóa.' });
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
        summary: `Xóa mục "${before?.fullName || before?.name || before?.label || id}" khỏi ${targetCollection}`,
        beforeData: before,
      });

      return sendJson(res, 200, { success: true });
    }

    if (action === 'reorder') {
      if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
        return sendJson(res, 400, { error: 'Danh sách sắp xếp thứ tự không hợp lệ.' });
      }
      const batch = db.batch();
      orderedIds.forEach((docId, idx) => {
        const ref = db.collection(targetCollection).doc(String(docId));
        batch.set(ref, { order: idx + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      });
      await batch.commit();

      await writeAuditLog(req, {
        action: 'MASTER_DATA_CHANGED',
        actor: user,
        targetCollection,
        targetId: 'reorder',
        summary: `Sắp xếp lại thứ tự hiển thị danh mục ${targetCollection} (${orderedIds.length} mục)`,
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
          return sendJson(res, 400, { error: 'Số điện thoại cán bộ phải đúng 10 chữ số chuẩn Việt Nam.' });
        }

        // Chặn trùng SĐT di động giữa các cán bộ khác nhau
        if (phone) {
          const dupPhoneSnap = await db.collection('master_staff_private').where('phone', '==', phone).get();
          const conflictPhone = dupPhoneSnap.docs.find((d) => d.id !== ref.id);
          if (conflictPhone) {
            return sendJson(res, 409, {
              error: `Số điện thoại "${phone}" đã được gắn cho một cán bộ khác trong danh mục.`,
            });
          }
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
          summary: `${isEdit ? 'Cập nhật' : 'Thêm mới'} cán bộ "${staffData.fullName}" (${staffData.shortTitle})`,
          beforeData: before ? { fullName: before.fullName, shortTitle: before.shortTitle } : null,
          afterData: { fullName: staffData.fullName, shortTitle: staffData.shortTitle },
        });
        return sendJson(res, 200, { success: true, id: ref.id });
      }

      if (targetCollection === 'master_locations') {
        const locName = String(payload.name || '').trim();
        if (!locName) return sendJson(res, 400, { error: 'Vui lòng nhập tên phòng họp / địa điểm.' });

        const allLocs = await db.collection('master_locations').get();
        const dupLoc = allLocs.docs.find(
          (d) => d.id !== ref.id && normalizeKey(d.data().name) === normalizeKey(locName)
        );
        if (dupLoc) {
          return sendJson(res, 409, { error: `Phòng họp / địa điểm "${locName}" đã tồn tại trong danh mục.` });
        }

        const locData = {
          name: locName,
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
          summary: `${isEdit ? 'Cập nhật' : 'Thêm mới'} địa điểm "${locData.name}" (${locData.type})`,
          beforeData: before ? { name: before.name, type: before.type } : null,
          afterData: { name: locData.name, type: locData.type },
        });
        return sendJson(res, 200, { success: true, id: ref.id });
      }

      if (targetCollection === 'master_units') {
        const unitCode = String(payload.code || '').trim().toUpperCase();
        const unitName = String(payload.name || '').trim();
        if (!unitCode || !unitName) {
          return sendJson(res, 400, { error: 'Vui lòng nhập đầy đủ Mã đơn vị và Tên đơn vị.' });
        }

        const allUnits = await db.collection('master_units').get();
        const dupCode = allUnits.docs.find(
          (d) => d.id !== ref.id && normalizeKey(d.data().code) === normalizeKey(unitCode)
        );
        if (dupCode) {
          return sendJson(res, 409, {
            error: `Mã đơn vị "${unitCode}" đã tồn tại trong danh mục (${dupCode.data().name}).`,
          });
        }
        const dupName = allUnits.docs.find(
          (d) => d.id !== ref.id && normalizeKey(d.data().name) === normalizeKey(unitName)
        );
        if (dupName) {
          return sendJson(res, 409, {
            error: `Tên đơn vị "${unitName}" đã tồn tại trong danh mục (Mã: ${dupName.data().code}).`,
          });
        }

        const unitData = {
          code: unitCode,
          name: unitName,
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
          summary: `${isEdit ? 'Cập nhật' : 'Thêm mới'} đơn vị "${unitData.name}" (${unitData.code})`,
          beforeData: before ? { code: before.code, name: before.name } : null,
          afterData: { code: unitData.code, name: unitData.name },
        });
        return sendJson(res, 200, { success: true, id: ref.id });
      }

      if (targetCollection === 'master_signers') {
        const signerLabel = String(payload.label || '').trim();
        if (!signerLabel) return sendJson(res, 400, { error: 'Vui lòng nhập nhãn thẩm quyền ký.' });

        const allSigners = await db.collection('master_signers').get();
        const dupSigner = allSigners.docs.find(
          (d) => d.id !== ref.id && normalizeKey(d.data().label) === normalizeKey(signerLabel)
        );
        if (dupSigner) {
          return sendJson(res, 409, { error: `Thẩm quyền ký "${signerLabel}" đã tồn tại trong danh mục.` });
        }

        const signerData = {
          label: signerLabel,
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
          summary: `${isEdit ? 'Cập nhật' : 'Thêm mới'} thẩm quyền ký "${signerData.label}" — ${signerData.signerFullName}`,
          beforeData: before ? { label: before.label, signerFullName: before.signerFullName } : null,
          afterData: { label: signerData.label, signerFullName: signerData.signerFullName },
        });
        return sendJson(res, 200, { success: true, id: ref.id });
      }
    }

    return sendJson(res, 400, { error: 'Hành động không hợp lệ.' });
  } catch (err) {
    console.error('[admin/master-data]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi lưu dữ liệu Danh mục chuẩn.' });
  }
}
