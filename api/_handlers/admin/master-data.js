import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { isValidVnPhone10, maskPhone } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';
import { sortStaffAutoAfterImport } from '../../_lib/staffSort.js';

const ALLOWED_COLLECTIONS = [
  'master_staff',
  'master_locations',
  'master_units',
  'master_signers',
  'master_neighborhoods',
  'master_neighborhood_officials',
];

const NEIGHBORHOOD_ROLES = {
  bi_thu: { label: 'Bí thư Chi bộ', rank: 1 },
  truong_kp: { label: 'Trưởng Khu phố', rank: 2 },
  truong_ban_ctmt: { label: 'Trưởng Ban công tác MTTQ', rank: 3 },
};

const SPECIALIST_GROUPS = new Set(['ncth_vp_staff', 'ttpvhcc_staff', 'specialist_other']);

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
    const {
      action,
      targetCollection,
      id = null,
      payload = {},
      orderedIds = [],
      items = [],
      updateExisting = false,
      defaultStaffCategory = '',
    } = req.body || {};
    const { db, FieldValue } = getFirebaseAdmin();

    // ===== 0. ĐỌC DANH MỤC 15 KHU PHỐ & CÁN BỘ KHU PHỐ (CHO TẤT CẢ TÀI KHOẢN NỘI BỘ) =====
    if (action === 'list_neighborhoods') {
      const readCtx = await requireAuth(req, res, { require2FA: true });
      if (!readCtx) return;
      const canSeePhone = ['admin', 'office_leader', 'office_staff'].includes(readCtx.user.role);

      const [nbSnap, offSnap] = await Promise.all([
        db.collection('master_neighborhoods').get(),
        db.collection('master_neighborhood_officials').get(),
      ]);

      const neighborhoods = nbSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (Number(a.order) || 999) - (Number(b.order) || 999) || String(a.name || '').localeCompare(String(b.name || ''), 'vi'));

      const nbOrderMap = new Map(neighborhoods.map((n, i) => [n.id, Number(n.order) || i + 1]));

      const officials = offSnap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            neighborhoodId: data.neighborhoodId || null,
            neighborhoodName: data.neighborhoodName || '',
            roleType: data.roleType || 'truong_kp',
            roleLabel: data.roleLabel || NEIGHBORHOOD_ROLES[data.roleType]?.label || '',
            fullName: data.fullName || '',
            phoneMasked: data.phoneMasked || '',
            phone: canSeePhone ? data.phone || '' : '',
            order: Number(data.order) || 10,
            isActive: data.isActive !== false,
          };
        })
        .sort((a, b) => {
          const nDiff = (nbOrderMap.get(a.neighborhoodId) ?? 999) - (nbOrderMap.get(b.neighborhoodId) ?? 999);
          if (nDiff !== 0) return nDiff;
          const rDiff = (NEIGHBORHOOD_ROLES[a.roleType]?.rank ?? 9) - (NEIGHBORHOOD_ROLES[b.roleType]?.rank ?? 9);
          if (rDiff !== 0) return rDiff;
          return String(a.fullName || '').localeCompare(String(b.fullName || ''), 'vi');
        });

      return sendJson(res, 200, { neighborhoods, officials });
    }

    const ctx = await requireAuth(req, res, { require2FA: true, allowedRoles: ['admin'] });
    if (!ctx) return;

    const { user } = ctx;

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
      if (targetCollection === 'master_neighborhoods') {
        const linkedOff = await db.collection('master_neighborhood_officials').where('neighborhoodId', '==', id).get();
        if (!linkedOff.empty) {
          const b = db.batch();
          linkedOff.docs.forEach((d) => b.delete(d.ref));
          await b.commit();
        }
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

    if (action === 'bulk_import_staff' && targetCollection === 'master_staff') {
      if (!Array.isArray(items) || items.length === 0) {
        return sendJson(res, 400, { error: 'Danh sách cán bộ cần import đang trống.' });
      }
      if (items.length > 500) {
        return sendJson(res, 400, { error: 'Mỗi lần import tối đa 500 cán bộ.' });
      }

      const VALID_GROUPS = new Set([
        'ubnd_leader',
        'vp_leader',
        'ttpvhcc_leader',
        'ncth_vp_staff',
        'ttpvhcc_staff',
        'specialist_other',
        'other_unit',
      ]);

      const [staffSnap, privSnap, unitsSnap] = await Promise.all([
        db.collection('master_staff').get(),
        db.collection('master_staff_private').get(),
        db.collection('master_units').get(),
      ]);

      const existingStaffById = new Map();
      const existingByNameTitle = new Map();
      let existingMaxOrder = 0;
      let allSameDefault = true;

      staffSnap.docs.forEach((d) => {
        const data = d.data();
        existingStaffById.set(d.id, data);
        const ntKey = `${normalizeKey(data.fullName)}|${normalizeKey(data.shortTitle)}`;
        existingByNameTitle.set(ntKey, d.id);
        const ord = Number(data.order) || 10;
        if (ord !== 10) allSameDefault = false;
        if (ord > existingMaxOrder) existingMaxOrder = ord;
      });

      const phoneOwner = new Map();
      privSnap.docs.forEach((d) => {
        const p = String(d.data().phone || '').replace(/\D/g, '');
        if (p) phoneOwner.set(p, d.id);
      });

      const unitLookup = [];
      unitsSnap.docs.forEach((d) => {
        const u = d.data();
        unitLookup.push({
          id: d.id,
          name: u.name || '',
          keys: [normalizeKey(u.code), normalizeKey(u.name), normalizeKey(u.shortName)].filter(Boolean),
        });
      });

      const ops = [];
      let created = 0;
      let updated = 0;
      let skipped = 0;
      const errors = [];
      let nextAutoOrder = allSameDefault ? 10 : existingMaxOrder + 1;

      items.forEach((raw, idx) => {
        const fullName = String(raw?.fullName || '').trim();
        const shortTitle = String(raw?.shortTitle || '').trim();
        const fullTitle = String(raw?.fullTitle || '').trim();
        if (!fullName || !shortTitle || !fullTitle) {
          skipped += 1;
          errors.push(`Mục #${idx + 1}: Thiếu Họ tên / Chức danh viết tắt / Chức danh đầy đủ.`);
          return;
        }

        const phone = String(raw?.phone || '').replace(/\D/g, '');
        if (phone && !isValidVnPhone10(phone)) {
          skipped += 1;
          errors.push(`Mục #${idx + 1} (${fullName}): Số điện thoại "${phone}" không hợp lệ.`);
          return;
        }

        const staffGroup = VALID_GROUPS.has(raw?.staffGroup)
          ? raw.staffGroup
          : defaultStaffCategory === 'specialist'
          ? 'specialist_other'
          : 'other_unit';
        const isLeaderGroup = ['ubnd_leader', 'vp_leader', 'ttpvhcc_leader'].includes(staffGroup);
        const resolvedCategory =
          raw?.staffCategory === 'specialist' || raw?.staffCategory === 'leader'
            ? raw.staffCategory
            : defaultStaffCategory === 'specialist' || SPECIALIST_GROUPS.has(staffGroup)
            ? 'specialist'
            : 'leader';

        let unitId = raw?.unitId || null;
        let unitName = String(raw?.unitName || '').trim();
        if (!unitId && unitName) {
          const uKey = normalizeKey(unitName);
          const matchedU = unitLookup.find((u) => u.keys.includes(uKey));
          if (matchedU) {
            unitId = matchedU.id;
            unitName = matchedU.name;
          }
        }

        const ntKey = `${normalizeKey(fullName)}|${normalizeKey(shortTitle)}`;
        const phoneExistingId = phone ? phoneOwner.get(phone) : null;
        const nameExistingId = existingByNameTitle.get(ntKey) || null;
        const matchedId = phoneExistingId || nameExistingId;

        // Tránh trường hợp SĐT thuộc về 1 người khác với người trùng họ tên
        if (phoneExistingId && nameExistingId && phoneExistingId !== nameExistingId) {
          skipped += 1;
          errors.push(`Mục #${idx + 1} (${fullName}): SĐT ${phone} đã thuộc cán bộ khác trong hệ thống.`);
          return;
        }

        if (matchedId && !updateExisting) {
          skipped += 1;
          return;
        }

        const ref = matchedId ? db.collection('master_staff').doc(matchedId) : db.collection('master_staff').doc();
        const before = matchedId ? existingStaffById.get(matchedId) : null;

        let orderVal = Number(raw?.order);
        if (!Number.isFinite(orderVal) || orderVal <= 0) {
          orderVal = matchedId ? Number(before?.order) || 10 : nextAutoOrder;
          if (!matchedId && !allSameDefault) nextAutoOrder += 1;
        }

        const staffData = {
          fullName,
          shortTitle,
          fullTitle,
          unitId: unitId || null,
          unitName,
          staffGroup,
          staffCategory: resolvedCategory,
          phoneMasked: phone ? maskPhone(phone) : before?.phoneMasked || '',
          isLeader: raw?.isLeader !== undefined ? Boolean(raw.isLeader) : isLeaderGroup,
          order: orderVal,
          isActive: true,
          updatedAt: FieldValue.serverTimestamp(),
        };

        ops.push({ ref, staffData, phone, staffId: ref.id });

        if (matchedId) {
          updated += 1;
        } else {
          created += 1;
        }
        existingStaffById.set(ref.id, staffData);
        existingByNameTitle.set(ntKey, ref.id);
        if (phone) phoneOwner.set(phone, ref.id);
      });

      // Tự động sắp xếp lại toàn bộ danh mục Cán bộ theo cấp bậc (CT -> PCT -> Chánh VP -> ...) và đánh lại STT 1..N
      const allSorted = sortStaffAutoAfterImport(
        Array.from(existingStaffById.entries()).map(([sid, data]) => ({ id: sid, data }))
      );
      const orderById = new Map();
      allSorted.forEach((entry, idx) => {
        orderById.set(entry.id, idx + 1);
      });

      const importedIdSet = new Set(ops.map((o) => o.staffId));
      const writeJobs = [];

      ops.forEach(({ ref, staffData, phone, staffId }) => {
        writeJobs.push({
          ref,
          data: { ...staffData, order: orderById.get(staffId) || staffData.order },
          phone,
          staffId,
        });
      });

      // Cập nhật lại STT cho các cán bộ đã có trước đó nếu thứ tự thay đổi sau khi ghép danh sách mới
      allSorted.forEach(({ id: sid, data }) => {
        if (importedIdSet.has(sid)) return;
        const nextOrd = orderById.get(sid);
        if (Number(data?.order) !== nextOrd) {
          writeJobs.push({
            ref: db.collection('master_staff').doc(sid),
            data: { order: nextOrd, updatedAt: FieldValue.serverTimestamp() },
            phone: '',
            staffId: sid,
          });
        }
      });

      // Commit theo từng đợt tối đa 200 bản ghi (= tối đa 400 ghi / batch, an toàn dưới giới hạn 500 của Firestore)
      const CHUNK_SIZE = 200;
      for (let i = 0; i < writeJobs.length; i += CHUNK_SIZE) {
        const chunk = writeJobs.slice(i, i + CHUNK_SIZE);
        const batch = db.batch();
        chunk.forEach(({ ref, data, phone, staffId }) => {
          batch.set(ref, data, { merge: true });
          if (phone) {
            batch.set(
              db.collection('master_staff_private').doc(staffId),
              { staffId, phone, updatedAt: FieldValue.serverTimestamp() },
              { merge: true }
            );
          }
        });
        await batch.commit();
      }

      await writeAuditLog(req, {
        action: 'MASTER_DATA_CHANGED',
        actor: user,
        targetCollection: 'master_staff',
        targetId: 'bulk_import',
        summary: `Import Excel danh mục Cán bộ & tự động sắp xếp (${allSorted.length} cán bộ): thêm mới ${created}, cập nhật ${updated}, bỏ qua ${skipped}`,
        afterData: { created, updated, skipped, totalSorted: allSorted.length },
      });

      return sendJson(res, 200, { success: true, created, updated, skipped, errors });
    }

    // ===== KHỞI TẠO NHANH 15 KHU PHỐ (KP1 -> KP15) =====
    if (action === 'seed_15_neighborhoods') {
      const existingSnap = await db.collection('master_neighborhoods').get();
      const existingCodes = new Set(existingSnap.docs.map((d) => normalizeKey(d.data().code)));
      const existingNames = new Set(existingSnap.docs.map((d) => normalizeKey(d.data().name)));

      const batch = db.batch();
      let created = 0;
      for (let i = 1; i <= 15; i++) {
        const code = `KP${i}`;
        const name = `Khu phố ${i}`;
        if (existingCodes.has(normalizeKey(code)) || existingNames.has(normalizeKey(name))) continue;
        const ref = db.collection('master_neighborhoods').doc(`kp_${i}`);
        batch.set(ref, {
          code,
          name,
          address: '',
          order: i,
          isActive: true,
          updatedAt: FieldValue.serverTimestamp(),
        });
        created += 1;
      }
      if (created > 0) await batch.commit();

      await writeAuditLog(req, {
        action: 'MASTER_DATA_CHANGED',
        actor: user,
        targetCollection: 'master_neighborhoods',
        targetId: 'seed_15',
        summary: `Khởi tạo danh mục 15 Khu phố (thêm mới ${created} Khu phố)`,
      });

      return sendJson(res, 200, { success: true, created });
    }

    // ===== LƯU TRỌN BỘ 1 KHU PHỐ + 3 CHỨC DANH (BÍ THƯ, TRƯỞNG KP, TRƯỞNG BAN CT MTTQ) =====
    if (action === 'save_neighborhood_bundle') {
      const nbCode = String(payload.code || '').trim().toUpperCase();
      const nbName = String(payload.name || '').trim();
      if (!nbCode || !nbName) {
        return sendJson(res, 400, { error: 'Vui lòng nhập đầy đủ Mã Khu phố và Tên Khu phố.' });
      }

      const isEdit = Boolean(id);
      const nbRef = isEdit ? db.collection('master_neighborhoods').doc(id) : db.collection('master_neighborhoods').doc();
      const [allNb, allOff] = await Promise.all([
        db.collection('master_neighborhoods').get(),
        db.collection('master_neighborhood_officials').get(),
      ]);

      const dupCode = allNb.docs.find((d) => d.id !== nbRef.id && normalizeKey(d.data().code) === normalizeKey(nbCode));
      if (dupCode) {
        return sendJson(res, 409, { error: `Mã Khu phố "${nbCode}" đã tồn tại (${dupCode.data().name}).` });
      }
      const dupName = allNb.docs.find((d) => d.id !== nbRef.id && normalizeKey(d.data().name) === normalizeKey(nbName));
      if (dupName) {
        return sendJson(res, 409, { error: `Tên "${nbName}" đã tồn tại trong danh mục Khu phố.` });
      }

      const roleInputs = [
        { roleType: 'bi_thu', fullName: String(payload.biThuName || '').trim(), phone: String(payload.biThuPhone || '').replace(/\D/g, '') },
        { roleType: 'truong_kp', fullName: String(payload.truongKpName || '').trim(), phone: String(payload.truongKpPhone || '').replace(/\D/g, '') },
        { roleType: 'truong_ban_ctmt', fullName: String(payload.ctmtName || '').trim(), phone: String(payload.ctmtPhone || '').replace(/\D/g, '') },
      ];

      // Kiểm tra SĐT 10 số & chống trùng SĐT trong cùng form và với các Khu phố khác
      const seenFormPhones = new Set();
      for (const r of roleInputs) {
        if (!r.phone) continue;
        if (!isValidVnPhone10(r.phone)) {
          return sendJson(res, 400, {
            error: `Số điện thoại của ${NEIGHBORHOOD_ROLES[r.roleType].label} phải đúng 10 chữ số Việt Nam.`,
          });
        }
        if (seenFormPhones.has(r.phone)) {
          return sendJson(res, 409, { error: `Số điện thoại "${r.phone}" đang bị nhập trùng giữa 2 chức danh trong ${nbName}.` });
        }
        seenFormPhones.add(r.phone);

        const dupOther = allOff.docs.find((d) => {
          const data = d.data();
          const isSameSlot = data.neighborhoodId === nbRef.id && data.roleType === r.roleType;
          return !isSameSlot && String(data.phone || '').replace(/\D/g, '') === r.phone;
        });
        if (dupOther) {
          return sendJson(res, 409, {
            error: `Số điện thoại "${r.phone}" đã gắn cho "${dupOther.data().fullName}" (${dupOther.data().neighborhoodName}).`,
          });
        }
      }

      const nbOrder = Number(payload.order) || (isEdit ? Number(allNb.docs.find((d) => d.id === nbRef.id)?.data()?.order) || 99 : allNb.size + 1);
      const batch = db.batch();
      batch.set(
        nbRef,
        {
          code: nbCode,
          name: nbName,
          address: String(payload.address || '').trim(),
          order: nbOrder,
          isActive: true,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      for (const r of roleInputs) {
        const existingDoc = allOff.docs.find(
          (d) => d.data().neighborhoodId === nbRef.id && d.data().roleType === r.roleType
        );
        if (r.fullName) {
          const offRef = existingDoc ? existingDoc.ref : db.collection('master_neighborhood_officials').doc();
          const finalPhone = r.phone || (payload.keepExistingPhones && existingDoc ? existingDoc.data().phone || '' : '');
          batch.set(
            offRef,
            {
              neighborhoodId: nbRef.id,
              neighborhoodName: nbName,
              roleType: r.roleType,
              roleLabel: NEIGHBORHOOD_ROLES[r.roleType].label,
              fullName: r.fullName,
              phone: finalPhone,
              phoneMasked: finalPhone ? maskPhone(finalPhone) : '',
              order: nbOrder * 10 + NEIGHBORHOOD_ROLES[r.roleType].rank,
              isActive: true,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        } else if (existingDoc) {
          batch.delete(existingDoc.ref);
        }
      }

      await batch.commit();
      await writeAuditLog(req, {
        action: 'MASTER_DATA_CHANGED',
        actor: user,
        targetCollection: 'master_neighborhoods',
        targetId: nbRef.id,
        summary: `${isEdit ? 'Cập nhật' : 'Thêm mới'} ${nbName} (${nbCode}) & bộ máy Khu phố`,
      });

      return sendJson(res, 200, { success: true, id: nbRef.id });
    }

    // ===== IMPORT EXCEL HÀNG LOẠT CÁN BỘ KHU PHỐ =====
    if (action === 'bulk_import_neighborhood_officials') {
      if (!Array.isArray(items) || items.length === 0) {
        return sendJson(res, 400, { error: 'Danh sách cán bộ Khu phố cần import đang trống.' });
      }
      const [nbSnap, offSnap] = await Promise.all([
        db.collection('master_neighborhoods').get(),
        db.collection('master_neighborhood_officials').get(),
      ]);

      const nbLookup = nbSnap.docs.map((d) => ({
        id: d.id,
        name: d.data().name || '',
        order: Number(d.data().order) || 99,
        keys: [normalizeKey(d.data().code), normalizeKey(d.data().name), String(d.data().order || '')].filter(Boolean),
      }));

      const existingByPhone = new Map();
      const existingByNbRole = new Map();
      offSnap.docs.forEach((d) => {
        const data = d.data();
        const p = String(data.phone || '').replace(/\D/g, '');
        if (p) existingByPhone.set(p, d.id);
        if (data.neighborhoodId && data.roleType) {
          existingByNbRole.set(`${data.neighborhoodId}|${data.roleType}`, d.id);
        }
      });

      let created = 0;
      let updated = 0;
      let skipped = 0;
      const batch = db.batch();

      items.forEach((raw) => {
        const fullName = String(raw?.fullName || '').trim();
        const roleType = NEIGHBORHOOD_ROLES[raw?.roleType] ? raw.roleType : null;
        if (!fullName || !roleType) {
          skipped += 1;
          return;
        }
        const phone = String(raw?.phone || '').replace(/\D/g, '');
        if (phone && !isValidVnPhone10(phone)) {
          skipped += 1;
          return;
        }
        let nbObj = raw?.neighborhoodId ? nbLookup.find((n) => n.id === raw.neighborhoodId) : null;
        if (!nbObj && raw?.neighborhoodName) {
          const nk = normalizeKey(raw.neighborhoodName);
          nbObj = nbLookup.find((n) => n.keys.includes(nk));
        }
        if (!nbObj) {
          skipped += 1;
          return;
        }

        const nbRoleKey = `${nbObj.id}|${roleType}`;
        const matchedId = (phone && existingByPhone.get(phone)) || existingByNbRole.get(nbRoleKey) || null;
        if (matchedId && !updateExisting) {
          skipped += 1;
          return;
        }

        const ref = matchedId
          ? db.collection('master_neighborhood_officials').doc(matchedId)
          : db.collection('master_neighborhood_officials').doc();
        batch.set(
          ref,
          {
            neighborhoodId: nbObj.id,
            neighborhoodName: nbObj.name,
            roleType,
            roleLabel: NEIGHBORHOOD_ROLES[roleType].label,
            fullName,
            phone,
            phoneMasked: phone ? maskPhone(phone) : '',
            order: nbObj.order * 10 + NEIGHBORHOOD_ROLES[roleType].rank,
            isActive: true,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        if (phone) existingByPhone.set(phone, ref.id);
        existingByNbRole.set(nbRoleKey, ref.id);
        if (matchedId) updated += 1;
        else created += 1;
      });

      if (created + updated > 0) await batch.commit();

      await writeAuditLog(req, {
        action: 'MASTER_DATA_CHANGED',
        actor: user,
        targetCollection: 'master_neighborhood_officials',
        targetId: 'bulk_import',
        summary: `Import Excel Cán bộ Khu phố: thêm mới ${created}, cập nhật ${updated}, bỏ qua ${skipped}`,
      });

      return sendJson(res, 200, { success: true, created, updated, skipped });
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
        const staffCategory =
          payload.staffCategory === 'specialist' || payload.staffCategory === 'leader'
            ? payload.staffCategory
            : SPECIALIST_GROUPS.has(staffGroup)
            ? 'specialist'
            : 'leader';

        const staffData = {
          fullName: String(payload.fullName || '').trim(),
          shortTitle: String(payload.shortTitle || '').trim(),
          fullTitle: String(payload.fullTitle || '').trim(),
          unitId: payload.unitId || null,
          unitName: String(payload.unitName || '').trim(),
          staffGroup,
          staffCategory,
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

      if (targetCollection === 'master_neighborhoods') {
        const nbCode = String(payload.code || '').trim().toUpperCase();
        const nbName = String(payload.name || '').trim();
        if (!nbCode || !nbName) {
          return sendJson(res, 400, { error: 'Vui lòng nhập đầy đủ Mã Khu phố và Tên Khu phố.' });
        }
        const allNb = await db.collection('master_neighborhoods').get();
        const dupCode = allNb.docs.find((d) => d.id !== ref.id && normalizeKey(d.data().code) === normalizeKey(nbCode));
        if (dupCode) {
          return sendJson(res, 409, { error: `Mã Khu phố "${nbCode}" đã tồn tại (${dupCode.data().name}).` });
        }
        const dupName = allNb.docs.find((d) => d.id !== ref.id && normalizeKey(d.data().name) === normalizeKey(nbName));
        if (dupName) {
          return sendJson(res, 409, { error: `Tên "${nbName}" đã tồn tại trong danh mục Khu phố.` });
        }

        const nbData = {
          code: nbCode,
          name: nbName,
          address: String(payload.address || '').trim(),
          order: Number(payload.order) || allNb.size + 1,
          isActive: true,
          updatedAt: FieldValue.serverTimestamp(),
        };
        await ref.set(nbData, { merge: true });
        await writeAuditLog(req, {
          action: 'MASTER_DATA_CHANGED',
          actor: user,
          targetCollection,
          targetId: ref.id,
          summary: `${isEdit ? 'Cập nhật' : 'Thêm mới'} Khu phố "${nbData.name}" (${nbData.code})`,
          beforeData: before ? { code: before.code, name: before.name } : null,
          afterData: { code: nbData.code, name: nbData.name },
        });
        return sendJson(res, 200, { success: true, id: ref.id });
      }

      if (targetCollection === 'master_neighborhood_officials') {
        const fullName = String(payload.fullName || '').trim();
        const neighborhoodId = String(payload.neighborhoodId || '').trim();
        const roleType = String(payload.roleType || '').trim();
        if (!fullName || !neighborhoodId || !NEIGHBORHOOD_ROLES[roleType]) {
          return sendJson(res, 400, { error: 'Vui lòng nhập đầy đủ Khu phố, Chức danh và Họ và tên.' });
        }

        const phone = String(payload.phone || '').replace(/\D/g, '');
        if (phone && !isValidVnPhone10(phone)) {
          return sendJson(res, 400, { error: 'Số điện thoại phải đúng 10 chữ số Việt Nam.' });
        }

        const nbSnap = await db.collection('master_neighborhoods').doc(neighborhoodId).get();
        if (!nbSnap.exists) {
          return sendJson(res, 400, { error: 'Khu phố đã chọn không tồn tại trong danh mục.' });
        }
        const nbInfo = nbSnap.data();

        const allOff = await db.collection('master_neighborhood_officials').get();
        if (phone) {
          const dupPhone = allOff.docs.find(
            (d) => d.id !== ref.id && String(d.data().phone || '').replace(/\D/g, '') === phone
          );
          if (dupPhone) {
            return sendJson(res, 409, {
              error: `Số điện thoại "${phone}" đã được gắn cho "${dupPhone.data().fullName}" (${dupPhone.data().neighborhoodName}).`,
            });
          }
        }
        const dupRole = allOff.docs.find(
          (d) => d.id !== ref.id && d.data().neighborhoodId === neighborhoodId && d.data().roleType === roleType
        );
        if (dupRole) {
          return sendJson(res, 409, {
            error: `${nbInfo.name} đã có ${NEIGHBORHOOD_ROLES[roleType].label}: "${dupRole.data().fullName}". Vui lòng sửa trực tiếp bản ghi cũ thay vì tạo trùng.`,
          });
        }

        const finalPhone = phone || (payload.keepExistingPhone ? before?.phone || '' : '');
        const offData = {
          neighborhoodId,
          neighborhoodName: nbInfo.name,
          roleType,
          roleLabel: NEIGHBORHOOD_ROLES[roleType].label,
          fullName,
          phone: finalPhone,
          phoneMasked: finalPhone ? maskPhone(finalPhone) : '',
          order: (Number(nbInfo.order) || 99) * 10 + NEIGHBORHOOD_ROLES[roleType].rank,
          isActive: true,
          updatedAt: FieldValue.serverTimestamp(),
        };
        await ref.set(offData, { merge: true });
        await writeAuditLog(req, {
          action: 'MASTER_DATA_CHANGED',
          actor: user,
          targetCollection,
          targetId: ref.id,
          summary: `${isEdit ? 'Cập nhật' : 'Thêm mới'} ${offData.roleLabel} ${offData.neighborhoodName}: "${offData.fullName}"`,
          beforeData: before ? { fullName: before.fullName, roleLabel: before.roleLabel, neighborhoodName: before.neighborhoodName } : null,
          afterData: { fullName: offData.fullName, roleLabel: offData.roleLabel, neighborhoodName: offData.neighborhoodName },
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
