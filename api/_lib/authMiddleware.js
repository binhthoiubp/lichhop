import { getFirebaseAdmin } from './firebaseAdmin.js';

/**
 * Gửi phản hồi JSON chuẩn UTF-8.
 */
export function sendJson(res, status, payload) {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(JSON.stringify(payload));
}

/**
 * Trích xuất IP khách hàng (chỉ dùng ghi Audit Log, KHÔNG dùng chặn điểm danh Wifi cơ quan).
 */
export function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

/**
 * Xác thực Firebase ID Token, tải hồ sơ người dùng và kiểm tra phiên 2FA (nếu require2FA = true).
 */
export async function requireAuth(req, res, { require2FA = true, allowedRoles = null } = {}) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    sendJson(res, 401, { error: 'Thiếu mã xác thực đăng nhập (Bearer Token).' });
    return null;
  }

  const token = header.slice(7).trim();
  const { auth, db } = getFirebaseAdmin();

  let decoded;
  try {
    decoded = await auth.verifyIdToken(token);
  } catch {
    sendJson(res, 401, { error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.' });
    return null;
  }

  const userSnap = await db.collection('users').doc(decoded.uid).get();
  if (!userSnap.exists) {
    sendJson(res, 403, { error: 'Tài khoản chưa được cấp hồ sơ phân quyền trong hệ thống.' });
    return null;
  }

  const user = { uid: decoded.uid, ...userSnap.data() };
  if (!user.isActive) {
    sendJson(res, 403, { error: 'Tài khoản đã bị tạm khóa. Vui lòng liên hệ Lãnh đạo Văn phòng.' });
    return null;
  }

  if (require2FA) {
    if (!user.twoFactorEnabled) {
      sendJson(res, 403, { error: 'Tài khoản bắt buộc kích hoạt xác thực 2 lớp (2FA) trước khi sử dụng.', code: 'REQUIRE_2FA_SETUP' });
      return null;
    }

    const sessSnap = await db.collection('user_2fa_sessions').doc(decoded.uid).get();
    const sess = sessSnap.exists ? sessSnap.data() : null;
    const nowMs = Date.now();
    const expiresMs = sess?.expiresAt?.toMillis ? sess.expiresAt.toMillis() : 0;

    if (!sess || sess.authTime !== decoded.auth_time || expiresMs <= nowMs) {
      sendJson(res, 403, { error: 'Phiên xác thực 2 lớp (2FA) đã hết hạn hoặc chưa hoàn tất.', code: 'REQUIRE_2FA_VERIFY' });
      return null;
    }
  }

  if (Array.isArray(allowedRoles) && !allowedRoles.includes(user.role)) {
    sendJson(res, 403, { error: 'Bạn không có quyền thực hiện thao tác này.' });
    return null;
  }

  return { decoded, user };
}

/**
 * Kiểm tra quyền quản trị cuộc họp (chỉnh sửa/chốt điểm danh, upload tài liệu, chiếu QR 30s).
 */
export function canUserManageMeeting(user, meeting) {
  if (!user || !meeting) return false;
  if (user.role === 'admin' || user.role === 'office_leader') return true;
  if (user.role === 'office_staff' && meeting.sourceType === 'ubnd_weekly') return true;
  if (
    user.role === 'unit_user' &&
    meeting.sourceType === 'unit_booking' &&
    meeting.ownerUnitId === user.unitId &&
    (meeting.bookingStatus === 'approved' || meeting.bookingStatus === 'relocated')
  ) {
    return true;
  }
  return false;
}

/**
 * Kiểm tra quyền đọc Tài liệu nội bộ (chặt chẽ theo Lựa chọn 1).
 */
export function canUserReadInternalDocs(user, meeting) {
  if (!user || !meeting) return false;
  if (user.role === 'admin' || user.role === 'office_leader' || user.role === 'office_staff') return true;
  if (user.role === 'unit_user' && meeting.ownerUnitId === user.unitId) return true;
  if (meeting.allowAllInternalDocs === true) return true;
  if (user.staffId && meeting.chairStaffId === user.staffId) return true;
  if (user.staffId && Array.isArray(meeting.attendeeStaffIds) && meeting.attendeeStaffIds.includes(user.staffId)) {
    return true;
  }
  if (user.unitId && Array.isArray(meeting.attendeeUnitIds) && meeting.attendeeUnitIds.includes(user.unitId)) {
    return true;
  }
  return false;
}
