import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import {
  decryptText,
  hmacSha256Hex,
  safeEqualHex,
  sha256Hex,
  isValidVnPhone10,
  maskPhone,
} from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';

const STEP_MS = 30 * 1000;

/**
 * POST /api/attendance/check-in
 * Điểm danh chặt chẽ 1 lần/cuộc họp (2 luồng: Đại biểu nội bộ vs Khách mời ngoài):
 *  - Kiểm tra khung giờ theo đồng hồ chuẩn Server (-30p trước giờ họp đến +20p sau giờ họp)
 *  - Họp Trực tiếp (hoặc dự tại phòng của Hybrid): Bắt buộc QR động 30s (chấp nhận step hiện tại hoặc step-1)
 *  - Họp Trực tuyến (hoặc dự từ xa của Hybrid): Cho phép bấm nút "Điểm danh trực tuyến"
 *  - Khóa cứng 1 lần bằng Deterministic Doc ID (uid_{uid} / phone_{sdt10so}) + attendance_locks chống trùng chéo
 *    giữa userId & SĐT và khóa 1 trình duyệt/thiết bị cho khách mời ngoài.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const {
      meetingId,
      mode = 'internal', // 'internal' | 'guest'
      pinCode = '',
      qrPayload = '',
      checkInChannel = 'in_person_qr', // 'in_person_qr' | 'online_direct'
      participationMode = 'official', // 'official' | 'proxy'
      proxyForName = '',
      phone = '',
      fullName = '',
      unitName = '',
      deviceFingerprintHash = '',
    } = req.body || {};

    if (!meetingId) {
      return sendJson(res, 400, { error: 'Thiếu mã cuộc họp.' });
    }
    if (!['official', 'proxy'].includes(participationMode)) {
      return sendJson(res, 400, { error: 'Trạng thái tham dự không hợp lệ.' });
    }
    if (participationMode === 'proxy' && !proxyForName.trim()) {
      return sendJson(res, 400, { error: 'Vui lòng nhập họ tên đồng chí mà bạn dự thay.' });
    }

    const { db, FieldValue } = getFirebaseAdmin();
    const meetingRef = db.collection('meetings').doc(String(meetingId));
    const meetingSnap = await meetingRef.get();
    if (!meetingSnap.exists) {
      return sendJson(res, 404, { error: 'Không tìm thấy cuộc họp.' });
    }

    const m = meetingSnap.data();
    if (m.bookingStatus !== 'approved' && m.bookingStatus !== 'relocated') {
      return sendJson(res, 403, { error: 'Cuộc họp chưa được phê duyệt hoặc đã bị thu hồi.' });
    }
    if (m.paperless?.status === 'closed') {
      return sendJson(res, 403, { error: 'Cuộc họp đã đóng, không thể điểm danh.' });
    }
    if (m.paperless?.attendanceLocked) {
      return sendJson(res, 403, { error: 'Thư ký/Văn phòng đã chốt sổ điểm danh cuộc họp này.' });
    }

    // 1. KIỂM TRA KHUNG GIỜ TỰ ĐỘNG (-30 PHÚT ĐẾN +20 PHÚT) THEO GIỜ SERVER
    const settingsSnap = await db.collection('system_settings').doc('default').get();
    const beforeMin = settingsSnap.exists ? (settingsSnap.data().attendanceWindowBeforeMin ?? 30) : 30;
    const afterMin = settingsSnap.exists ? (settingsSnap.data().attendanceWindowAfterMin ?? 20) : 20;

    const nowMs = Date.now();
    const startMs = m.startTime.toMillis();
    const openMs = startMs - beforeMin * 60 * 1000;
    const closeMs = startMs + afterMin * 60 * 1000;

    if (nowMs < openMs) {
      return sendJson(res, 403, {
        code: 'WINDOW_TOO_EARLY',
        error: `Chưa đến khung giờ điểm danh. Hệ thống chỉ mở trước giờ họp ${beforeMin} phút.`,
      });
    }
    if (nowMs > closeMs) {
      return sendJson(res, 403, {
        code: 'WINDOW_TOO_LATE',
        error: `Đã hết thời gian điểm danh (quá ${afterMin} phút sau giờ bắt đầu họp). Hệ thống đã tự động khóa.`,
      });
    }

    // 2. KIỂM TRA RÀNG BUỘC HÌNH THỨC HỌP & MÃ QR ĐỘNG 30 GIÂY
    if (m.meetingFormat === 'in_person' && checkInChannel !== 'in_person_qr') {
      return sendJson(res, 403, {
        error: 'Cuộc họp Trực tiếp bắt buộc quét Mã QR động 30 giây hiển thị trên màn hình phòng họp.',
      });
    }
    if (m.meetingFormat === 'online' && checkInChannel !== 'online_direct') {
      return sendJson(res, 400, { error: 'Cuộc họp Trực tuyến sử dụng nút "Điểm danh trực tuyến".' });
    }

    if (checkInChannel === 'in_person_qr') {
      const parts = String(qrPayload || '').trim().split('.');
      if (parts.length !== 3 || parts[0] !== meetingId) {
        return sendJson(res, 400, { error: 'Mã QR điểm danh không hợp lệ hoặc không đúng cuộc họp này.' });
      }
      const qrStep = Number(parts[1]);
      const qrSig = parts[2];
      const currentStep = Math.floor(nowMs / STEP_MS);

      // Cho phép dung sai tối đa 1 bước trượt (step hiện tại hoặc vừa hết hạn dưới 30s do trễ mạng)
      if (!Number.isInteger(qrStep) || qrStep > currentStep || qrStep < currentStep - 1) {
        return sendJson(res, 403, {
          code: 'QR_EXPIRED',
          error: 'Mã QR động 30 giây đã hết hạn. Vui lòng quét lại mã QR mới nhất trên màn hình phòng họp.',
        });
      }

      const rtSnap = await db.collection('meeting_runtime_secrets').doc(meetingId).get();
      if (!rtSnap.exists) {
        return sendJson(res, 500, { error: 'Lỗi cấu hình mã QR cuộc họp.' });
      }
      const rt = rtSnap.data();
      const qrKey = decryptText({ ciphertext: rt.qrHmacKeyEncrypted, iv: rt.iv, authTag: rt.authTag });
      const expectedSig = hmacSha256Hex(qrKey, `${meetingId}:${qrStep}`);
      if (!safeEqualHex(expectedSig, qrSig)) {
        return sendJson(res, 403, { error: 'Chữ ký mã QR động không hợp lệ.' });
      }
    }

    // 3. XÁC THỰC ĐỐI TƯỢNG & GHI KHÓA CỨNG 1 LẦN / CHỐNG TRÙNG CHÉO (TRANSACTION)
    if (mode === 'internal') {
      const ctx = await requireAuth(req, res, { require2FA: true });
      if (!ctx) return;

      const { user } = ctx;
      let userPhone = String(user.phone || '').replace(/\D/g, '');
      if (!userPhone && user.staffId) {
        const privSnap = await db.collection('master_staff_private').doc(user.staffId).get();
        if (privSnap.exists) {
          userPhone = String(privSnap.data().phone || '').replace(/\D/g, '');
        }
      }
      const hasValidPhone = isValidVnPhone10(userPhone);
      const recordId = `uid_${user.uid}`;

      const txResult = await db.runTransaction(async (tx) => {
        const attRef = meetingRef.collection('attendance').doc(recordId);
        const uidLockRef = meetingRef.collection('attendance_locks').doc(`uid_${user.uid}`);
        const phoneLockRef = hasValidPhone
          ? meetingRef.collection('attendance_locks').doc(`phone_${userPhone}`)
          : null;

        const [attSnap, uidLockSnap, phoneLockSnap] = await Promise.all([
          tx.get(attRef),
          tx.get(uidLockRef),
          phoneLockRef ? tx.get(phoneLockRef) : Promise.resolve(null),
        ]);

        if (attSnap.exists || uidLockSnap.exists) {
          return { duplicate: true, message: 'Tài khoản của bạn đã điểm danh cho cuộc họp này rồi (mỗi người chỉ được điểm danh 1 lần).' };
        }
        if (phoneLockSnap && phoneLockSnap.exists) {
          return {
            duplicate: true,
            message: `Số điện thoại (${maskPhone(userPhone)}) gắn với hồ sơ của bạn đã được dùng để điểm danh cuộc họp này trước đó.`,
          };
        }

        const record = {
          recordId,
          attendeeType: 'internal',
          userId: user.uid,
          staffId: user.staffId || null,
          phone: hasValidPhone ? userPhone : '',
          phoneMasked: hasValidPhone ? maskPhone(userPhone) : '',
          fullName: user.fullName || user.email,
          title: user.fullTitle || user.shortTitle || '',
          unitName: user.unitName || '',
          participationMode,
          proxyForName: participationMode === 'proxy' ? proxyForName.trim() : '',
          checkInChannel,
          deviceHash: null,
          checkedInAt: FieldValue.serverTimestamp(),
          editedBy: null,
          editedByName: null,
          editedAt: null,
          editReason: null,
        };

        tx.set(attRef, record);
        tx.set(uidLockRef, { recordId, type: 'uid', createdAt: FieldValue.serverTimestamp() });
        if (phoneLockRef) {
          tx.set(phoneLockRef, { recordId, type: 'phone', createdAt: FieldValue.serverTimestamp() });
        }

        return { duplicate: false, recordId };
      });

      if (txResult.duplicate) {
        return sendJson(res, 409, { code: 'ALREADY_CHECKED_IN', error: txResult.message });
      }

      return sendJson(res, 200, {
        success: true,
        recordId: txResult.recordId,
        message: 'Điểm danh thành công!',
      });
    }

    // ===== LUỒNG KHÁCH MỜI NGOÀI (KHÔNG TÀI KHOẢN) =====
    const providedPinHash = sha256Hex(String(pinCode || '').trim());
    if (!m.paperless?.pinHash || !safeEqualHex(providedPinHash, m.paperless.pinHash)) {
      return sendJson(res, 401, { error: 'Mã PIN cuộc họp không hợp lệ.' });
    }

    const cleanPhone = String(phone || '').replace(/\D/g, '');
    if (!isValidVnPhone10(cleanPhone)) {
      return sendJson(res, 400, {
        error: 'Số điện thoại di động bắt buộc đúng 10 chữ số hợp lệ tại Việt Nam (VD: 0901234567).',
      });
    }
    if (!fullName.trim() || !unitName.trim()) {
      return sendJson(res, 400, { error: 'Vui lòng nhập đầy đủ Họ và tên cùng Đơn vị công tác.' });
    }
    const cleanDeviceHash = String(deviceFingerprintHash || '').trim();
    if (!cleanDeviceHash || cleanDeviceHash.length < 16) {
      return sendJson(res, 400, { error: 'Thiếu mã định danh trình duyệt hợp lệ.' });
    }

    const recordId = `phone_${cleanPhone}`;
    const deviceKey = `device_${sha256Hex(cleanDeviceHash).slice(0, 32)}`;

    const guestTx = await db.runTransaction(async (tx) => {
      const attRef = meetingRef.collection('attendance').doc(recordId);
      const phoneLockRef = meetingRef.collection('attendance_locks').doc(`phone_${cleanPhone}`);
      const deviceLockRef = meetingRef.collection('attendance_locks').doc(deviceKey);

      const [attSnap, phoneLockSnap, deviceLockSnap] = await Promise.all([
        tx.get(attRef),
        tx.get(phoneLockRef),
        tx.get(deviceLockRef),
      ]);

      if (attSnap.exists || phoneLockSnap.exists) {
        return {
          duplicate: true,
          message: 'Số điện thoại này đã thực hiện điểm danh cho cuộc họp này rồi (không thể điểm danh lần thứ 2).',
        };
      }
      if (deviceLockSnap.exists) {
        return {
          duplicate: true,
          message: 'Thiết bị/trình duyệt này đã gửi điểm danh cho cuộc họp này. Mỗi thiết bị chỉ được điểm danh khách mời 1 lần để chống điểm danh hộ.',
        };
      }

      const record = {
        recordId,
        attendeeType: 'guest',
        userId: null,
        staffId: null,
        phone: cleanPhone,
        phoneMasked: maskPhone(cleanPhone),
        fullName: fullName.trim(),
        title: 'Khách mời',
        unitName: unitName.trim(),
        participationMode,
        proxyForName: participationMode === 'proxy' ? proxyForName.trim() : '',
        checkInChannel,
        deviceHash: deviceKey,
        checkedInAt: FieldValue.serverTimestamp(),
        editedBy: null,
        editedByName: null,
        editedAt: null,
        editReason: null,
      };

      tx.set(attRef, record);
      tx.set(phoneLockRef, { recordId, type: 'phone', createdAt: FieldValue.serverTimestamp() });
      tx.set(deviceLockRef, { recordId, type: 'device', createdAt: FieldValue.serverTimestamp() });

      return { duplicate: false, recordId };
    });

    if (guestTx.duplicate) {
      return sendJson(res, 409, { code: 'ALREADY_CHECKED_IN', error: guestTx.message });
    }

    return sendJson(res, 200, {
      success: true,
      recordId: guestTx.recordId,
      message: 'Điểm danh thành công! Trân trọng cảm ơn quý đại biểu.',
    });
  } catch (err) {
    console.error('[attendance/check-in]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi xử lý điểm danh.' });
  }
}
