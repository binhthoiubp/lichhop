import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { maskPhone, isValidVnPhone10 } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

const ALLOWED_ROLES = ['admin', 'office_leader', 'office_staff', 'unit_user', 'internal_delegate'];

/**
 * POST /api/admin/users
 * Quản trị tài khoản nội bộ (chỉ Admin đã qua 2FA):
 * action: 'create' | 'update' | 'reset_2fa' | 'toggle_active'
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true, allowedRoles: ['admin'] });
    if (!ctx) return;

    const { user: actor } = ctx;
    const { action } = req.body || {};
    const { auth, db, FieldValue } = getFirebaseAdmin();

    if (action === 'create') {
      const {
        email,
        password,
        fullName,
        role,
        unitId = '',
        unitName = '',
        staffId = '',
        shortTitle = '',
        fullTitle = '',
        phone = '',
      } = req.body;

      if (!email || !password || password.length < 8 || !fullName) {
        return sendJson(res, 400, { error: 'Vui lòng nhập đầy đủ Email, Họ tên và Mật khẩu (tối thiểu 8 ký tự).' });
      }
      if (!ALLOWED_ROLES.includes(role)) {
        return sendJson(res, 400, { error: 'Vai trò phân quyền không hợp lệ.' });
      }
      if (phone && !isValidVnPhone10(phone)) {
        return sendJson(res, 400, { error: 'Số điện thoại di động phải đúng định dạng 10 chữ số Việt Nam (VD: 0901234567).' });
      }

      const createdAuth = await auth.createUser({
        email: email.trim().toLowerCase(),
        password,
        displayName: fullName.trim(),
      });

      const userDoc = {
        uid: createdAuth.uid,
        email: createdAuth.email,
        role,
        staffId: staffId || null,
        unitId: unitId || null,
        unitName: unitName || '',
        fullName: fullName.trim(),
        shortTitle: shortTitle.trim(),
        fullTitle: fullTitle.trim(),
        phone: phone ? phone.trim() : '',
        phoneMasked: phone ? maskPhone(phone.trim()) : '',
        isActive: true,
        twoFactorEnabled: false,
        twoFactorSetupAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      await db.collection('users').doc(createdAuth.uid).set(userDoc);

      await writeAuditLog(req, {
        action: 'USER_ROLE_CHANGED',
        actor,
        targetCollection: 'users',
        targetId: createdAuth.uid,
        summary: `Tạo tài khoản mới ${userDoc.fullName} (${userDoc.email}) với vai trò ${role}`,
        afterData: { email: userDoc.email, role, unitName: userDoc.unitName },
      });

      return sendJson(res, 200, { success: true, uid: createdAuth.uid });
    }

    if (action === 'update') {
      const { uid, fullName, role, unitId, unitName, staffId, shortTitle, fullTitle, phone } = req.body;
      if (!uid) return sendJson(res, 400, { error: 'Thiếu mã tài khoản (uid).' });
      if (role && !ALLOWED_ROLES.includes(role)) {
        return sendJson(res, 400, { error: 'Vai trò phân quyền không hợp lệ.' });
      }
      if (phone && !isValidVnPhone10(phone)) {
        return sendJson(res, 400, { error: 'Số điện thoại phải đúng 10 chữ số Việt Nam.' });
      }

      const ref = db.collection('users').doc(uid);
      const snap = await ref.get();
      if (!snap.exists) return sendJson(res, 404, { error: 'Không tìm thấy tài khoản.' });
      const before = snap.data();

      const updates = {
        fullName: fullName !== undefined ? fullName.trim() : before.fullName,
        role: role || before.role,
        unitId: unitId !== undefined ? unitId || null : before.unitId,
        unitName: unitName !== undefined ? unitName : before.unitName,
        staffId: staffId !== undefined ? staffId || null : before.staffId,
        shortTitle: shortTitle !== undefined ? shortTitle.trim() : before.shortTitle,
        fullTitle: fullTitle !== undefined ? fullTitle.trim() : before.fullTitle,
        phone: phone !== undefined ? phone.trim() : before.phone,
        phoneMasked: phone !== undefined ? (phone ? maskPhone(phone.trim()) : '') : before.phoneMasked,
        updatedAt: FieldValue.serverTimestamp(),
      };

      await ref.update(updates);

      await writeAuditLog(req, {
        action: 'USER_ROLE_CHANGED',
        actor,
        targetCollection: 'users',
        targetId: uid,
        summary: `Cập nhật hồ sơ/phân quyền tài khoản ${updates.fullName} (Vai trò: ${updates.role})`,
        beforeData: { role: before.role, unitName: before.unitName },
        afterData: { role: updates.role, unitName: updates.unitName },
      });

      return sendJson(res, 200, { success: true });
    }

    if (action === 'reset_2fa') {
      const { uid, reason = 'Người dùng thay đổi/mất thiết bị xác thực' } = req.body;
      if (!uid) return sendJson(res, 400, { error: 'Thiếu mã tài khoản.' });

      const batch = db.batch();
      batch.delete(db.collection('user_2fa_secrets').doc(uid));
      batch.delete(db.collection('user_2fa_sessions').doc(uid));
      batch.update(db.collection('users').doc(uid), {
        twoFactorEnabled: false,
        twoFactorSetupAt: null,
        updatedAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();

      await writeAuditLog(req, {
        action: 'USER_2FA_RESET',
        actor,
        targetCollection: 'users',
        targetId: uid,
        summary: `Đặt lại xác thực 2 lớp (2FA) cho tài khoản ${uid}`,
        reason,
      });

      return sendJson(res, 200, { success: true });
    }

    if (action === 'reset_password') {
      const { uid, newPassword, reason = 'Người dùng liên hệ quản trị viên cấp lại mật khẩu' } = req.body;
      if (!uid || !newPassword || String(newPassword).length < 8) {
        return sendJson(res, 400, { error: 'Mật khẩu mới phải có tối thiểu 8 ký tự.' });
      }

      await auth.updateUser(uid, { password: String(newPassword) });
      await auth.revokeRefreshTokens(uid);
      await db.collection('user_2fa_sessions').doc(uid).delete();

      await writeAuditLog(req, {
        action: 'USER_PASSWORD_RESET',
        actor,
        targetCollection: 'users',
        targetId: uid,
        summary: `Quản trị viên cấp lại mật khẩu cho tài khoản ${uid} (đã thu hồi phiên cũ)`,
        reason,
      });

      return sendJson(res, 200, { success: true });
    }

    if (action === 'toggle_active') {
      const { uid, isActive, reason = '' } = req.body;
      if (!uid || typeof isActive !== 'boolean') {
        return sendJson(res, 400, { error: 'Thiếu thông tin khóa/mở khóa tài khoản.' });
      }
      if (uid === actor.uid && !isActive) {
        return sendJson(res, 400, { error: 'Không thể tự khóa tài khoản Admin đang sử dụng.' });
      }

      await auth.updateUser(uid, { disabled: !isActive });
      await db.collection('users').doc(uid).update({
        isActive,
        updatedAt: FieldValue.serverTimestamp(),
      });
      if (!isActive) {
        await db.collection('user_2fa_sessions').doc(uid).delete();
      }

      await writeAuditLog(req, {
        action: 'USER_ROLE_CHANGED',
        actor,
        targetCollection: 'users',
        targetId: uid,
        summary: `${isActive ? 'Mở khóa' : 'Khóa'} tài khoản ${uid}`,
        reason,
      });

      return sendJson(res, 200, { success: true });
    }

    return sendJson(res, 400, { error: 'Hành động không hợp lệ.' });
  } catch (err) {
    console.error('[admin/users]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi quản trị tài khoản.' });
  }
}
