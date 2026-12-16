import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { maskPhone, isValidVnPhone10 } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

const ALLOWED_ROLES = ['admin', 'office_leader', 'office_staff', 'unit_user', 'internal_delegate'];

/**
 * POST /api/admin/users
 * Quáº£n trá»‹ tÃ i khoáº£n ná»™i bá»™ (chá»‰ Admin Ä‘Ã£ qua 2FA):
 * action: 'create' | 'update' | 'reset_2fa' | 'toggle_active'
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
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
        return sendJson(res, 400, { error: 'Vui lÃ²ng nháº­p Ä‘áº§y Ä‘á»§ Email, Há» tÃªn vÃ  Máº­t kháº©u (tá»‘i thiá»ƒu 8 kÃ½ tá»±).' });
      }
      if (!ALLOWED_ROLES.includes(role)) {
        return sendJson(res, 400, { error: 'Vai trÃ² phÃ¢n quyá»n khÃ´ng há»£p lá»‡.' });
      }
      if (phone && !isValidVnPhone10(phone)) {
        return sendJson(res, 400, { error: 'Sá»‘ Ä‘iá»‡n thoáº¡i di Ä‘á»™ng pháº£i Ä‘Ãºng Ä‘á»‹nh dáº¡ng 10 chá»¯ sá»‘ Viá»‡t Nam (VD: 0901234567).' });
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
        summary: `Táº¡o tÃ i khoáº£n má»›i ${userDoc.fullName} (${userDoc.email}) vá»›i vai trÃ² ${role}`,
        afterData: { email: userDoc.email, role, unitName: userDoc.unitName },
      });

      return sendJson(res, 200, { success: true, uid: createdAuth.uid });
    }

    if (action === 'update') {
      const { uid, fullName, role, unitId, unitName, staffId, shortTitle, fullTitle, phone } = req.body;
      if (!uid) return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ tÃ i khoáº£n (uid).' });
      if (role && !ALLOWED_ROLES.includes(role)) {
        return sendJson(res, 400, { error: 'Vai trÃ² phÃ¢n quyá»n khÃ´ng há»£p lá»‡.' });
      }
      if (phone && !isValidVnPhone10(phone)) {
        return sendJson(res, 400, { error: 'Sá»‘ Ä‘iá»‡n thoáº¡i pháº£i Ä‘Ãºng 10 chá»¯ sá»‘ Viá»‡t Nam.' });
      }

      const ref = db.collection('users').doc(uid);
      const snap = await ref.get();
      if (!snap.exists) return sendJson(res, 404, { error: 'KhÃ´ng tÃ¬m tháº¥y tÃ i khoáº£n.' });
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
        summary: `Cáº­p nháº­t há»“ sÆ¡/phÃ¢n quyá»n tÃ i khoáº£n ${updates.fullName} (Vai trÃ²: ${updates.role})`,
        beforeData: { role: before.role, unitName: before.unitName },
        afterData: { role: updates.role, unitName: updates.unitName },
      });

      return sendJson(res, 200, { success: true });
    }

    if (action === 'reset_2fa') {
      const { uid, reason = 'NgÆ°á»i dÃ¹ng thay Ä‘á»•i/máº¥t thiáº¿t bá»‹ xÃ¡c thá»±c' } = req.body;
      if (!uid) return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ tÃ i khoáº£n.' });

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
        summary: `Äáº·t láº¡i xÃ¡c thá»±c 2 lá»›p (2FA) cho tÃ i khoáº£n ${uid}`,
        reason,
      });

      return sendJson(res, 200, { success: true });
    }

    if (action === 'reset_password') {
      const { uid, newPassword, reason = 'NgÆ°á»i dÃ¹ng liÃªn há»‡ quáº£n trá»‹ viÃªn cáº¥p láº¡i máº­t kháº©u' } = req.body;
      if (!uid || !newPassword || String(newPassword).length < 8) {
        return sendJson(res, 400, { error: 'Máº­t kháº©u má»›i pháº£i cÃ³ tá»‘i thiá»ƒu 8 kÃ½ tá»±.' });
      }

      await auth.updateUser(uid, { password: String(newPassword) });
      await auth.revokeRefreshTokens(uid);
      await db.collection('user_2fa_sessions').doc(uid).delete();

      await writeAuditLog(req, {
        action: 'USER_PASSWORD_RESET',
        actor,
        targetCollection: 'users',
        targetId: uid,
        summary: `Quáº£n trá»‹ viÃªn cáº¥p láº¡i máº­t kháº©u cho tÃ i khoáº£n ${uid} (Ä‘Ã£ thu há»“i phiÃªn cÅ©)`,
        reason,
      });

      return sendJson(res, 200, { success: true });
    }

    if (action === 'toggle_active') {
      const { uid, isActive, reason = '' } = req.body;
      if (!uid || typeof isActive !== 'boolean') {
        return sendJson(res, 400, { error: 'Thiáº¿u thÃ´ng tin khÃ³a/má»Ÿ khÃ³a tÃ i khoáº£n.' });
      }
      if (uid === actor.uid && !isActive) {
        return sendJson(res, 400, { error: 'KhÃ´ng thá»ƒ tá»± khÃ³a tÃ i khoáº£n Admin Ä‘ang sá»­ dá»¥ng.' });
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
        summary: `${isActive ? 'Má»Ÿ khÃ³a' : 'KhÃ³a'} tÃ i khoáº£n ${uid}`,
        reason,
      });

      return sendJson(res, 200, { success: true });
    }

    return sendJson(res, 400, { error: 'HÃ nh Ä‘á»™ng khÃ´ng há»£p lá»‡.' });
  } catch (err) {
    console.error('[admin/users]', err);
    return sendJson(res, 500, { error: err.message || 'Lá»—i quáº£n trá»‹ tÃ i khoáº£n.' });
  }
}

