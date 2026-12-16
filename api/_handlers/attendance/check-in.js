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
 * Äiá»ƒm danh cháº·t cháº½ 1 láº§n/cuá»™c há»p (2 luá»“ng: Äáº¡i biá»ƒu ná»™i bá»™ vs KhÃ¡ch má»i ngoÃ i):
 *  - Kiá»ƒm tra khung giá» theo Ä‘á»“ng há»“ chuáº©n Server (-30p trÆ°á»›c giá» há»p Ä‘áº¿n +20p sau giá» há»p)
 *  - Há»p Trá»±c tiáº¿p (hoáº·c dá»± táº¡i phÃ²ng cá»§a Hybrid): Báº¯t buá»™c QR Ä‘á»™ng 30s (cháº¥p nháº­n step hiá»‡n táº¡i hoáº·c step-1)
 *  - Há»p Trá»±c tuyáº¿n (hoáº·c dá»± tá»« xa cá»§a Hybrid): Cho phÃ©p báº¥m nÃºt "Äiá»ƒm danh trá»±c tuyáº¿n"
 *  - KhÃ³a cá»©ng 1 láº§n báº±ng Deterministic Doc ID (uid_{uid} / phone_{sdt10so}) + attendance_locks chá»‘ng trÃ¹ng chÃ©o
 *    giá»¯a userId & SÄT vÃ  khÃ³a 1 trÃ¬nh duyá»‡t/thiáº¿t bá»‹ cho khÃ¡ch má»i ngoÃ i.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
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
      return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ cuá»™c há»p.' });
    }
    if (!['official', 'proxy'].includes(participationMode)) {
      return sendJson(res, 400, { error: 'Tráº¡ng thÃ¡i tham dá»± khÃ´ng há»£p lá»‡.' });
    }
    if (participationMode === 'proxy' && !proxyForName.trim()) {
      return sendJson(res, 400, { error: 'Vui lÃ²ng nháº­p há» tÃªn Ä‘á»“ng chÃ­ mÃ  báº¡n dá»± thay.' });
    }

    const { db, FieldValue } = getFirebaseAdmin();
    const meetingRef = db.collection('meetings').doc(String(meetingId));
    const meetingSnap = await meetingRef.get();
    if (!meetingSnap.exists) {
      return sendJson(res, 404, { error: 'KhÃ´ng tÃ¬m tháº¥y cuá»™c há»p.' });
    }

    const m = meetingSnap.data();
    if (m.bookingStatus !== 'approved' && m.bookingStatus !== 'relocated') {
      return sendJson(res, 403, { error: 'Cuá»™c há»p chÆ°a Ä‘Æ°á»£c phÃª duyá»‡t hoáº·c Ä‘Ã£ bá»‹ thu há»“i.' });
    }
    if (m.paperless?.status === 'closed') {
      return sendJson(res, 403, { error: 'Cuá»™c há»p Ä‘Ã£ Ä‘Ã³ng, khÃ´ng thá»ƒ Ä‘iá»ƒm danh.' });
    }
    if (m.paperless?.attendanceLocked) {
      return sendJson(res, 403, { error: 'ThÆ° kÃ½/VÄƒn phÃ²ng Ä‘Ã£ chá»‘t sá»• Ä‘iá»ƒm danh cuá»™c há»p nÃ y.' });
    }

    // 1. KIá»‚M TRA KHUNG GIá»œ Tá»° Äá»˜NG (-30 PHÃšT Äáº¾N +20 PHÃšT) THEO GIá»œ SERVER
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
        error: `ChÆ°a Ä‘áº¿n khung giá» Ä‘iá»ƒm danh. Há»‡ thá»‘ng chá»‰ má»Ÿ trÆ°á»›c giá» há»p ${beforeMin} phÃºt.`,
      });
    }
    if (nowMs > closeMs) {
      return sendJson(res, 403, {
        code: 'WINDOW_TOO_LATE',
        error: `ÄÃ£ háº¿t thá»i gian Ä‘iá»ƒm danh (quÃ¡ ${afterMin} phÃºt sau giá» báº¯t Ä‘áº§u há»p). Há»‡ thá»‘ng Ä‘Ã£ tá»± Ä‘á»™ng khÃ³a.`,
      });
    }

    // 2. KIá»‚M TRA RÃ€NG BUá»˜C HÃŒNH THá»¨C Há»ŒP & MÃƒ QR Äá»˜NG 30 GIÃ‚Y
    if (m.meetingFormat === 'in_person' && checkInChannel !== 'in_person_qr') {
      return sendJson(res, 403, {
        error: 'Cuá»™c há»p Trá»±c tiáº¿p báº¯t buá»™c quÃ©t MÃ£ QR Ä‘á»™ng 30 giÃ¢y hiá»ƒn thá»‹ trÃªn mÃ n hÃ¬nh phÃ²ng há»p.',
      });
    }
    if (m.meetingFormat === 'online' && checkInChannel !== 'online_direct') {
      return sendJson(res, 400, { error: 'Cuá»™c há»p Trá»±c tuyáº¿n sá»­ dá»¥ng nÃºt "Äiá»ƒm danh trá»±c tuyáº¿n".' });
    }

    if (checkInChannel === 'in_person_qr') {
      const parts = String(qrPayload || '').trim().split('.');
      if (parts.length !== 3 || parts[0] !== meetingId) {
        return sendJson(res, 400, { error: 'MÃ£ QR Ä‘iá»ƒm danh khÃ´ng há»£p lá»‡ hoáº·c khÃ´ng Ä‘Ãºng cuá»™c há»p nÃ y.' });
      }
      const qrStep = Number(parts[1]);
      const qrSig = parts[2];
      const currentStep = Math.floor(nowMs / STEP_MS);

      // Cho phÃ©p dung sai tá»‘i Ä‘a 1 bÆ°á»›c trÆ°á»£t (step hiá»‡n táº¡i hoáº·c vá»«a háº¿t háº¡n dÆ°á»›i 30s do trá»… máº¡ng)
      if (!Number.isInteger(qrStep) || qrStep > currentStep || qrStep < currentStep - 1) {
        return sendJson(res, 403, {
          code: 'QR_EXPIRED',
          error: 'MÃ£ QR Ä‘á»™ng 30 giÃ¢y Ä‘Ã£ háº¿t háº¡n. Vui lÃ²ng quÃ©t láº¡i mÃ£ QR má»›i nháº¥t trÃªn mÃ n hÃ¬nh phÃ²ng há»p.',
        });
      }

      const rtSnap = await db.collection('meeting_runtime_secrets').doc(meetingId).get();
      if (!rtSnap.exists) {
        return sendJson(res, 500, { error: 'Lá»—i cáº¥u hÃ¬nh mÃ£ QR cuá»™c há»p.' });
      }
      const rt = rtSnap.data();
      const qrKey = decryptText({ ciphertext: rt.qrHmacKeyEncrypted, iv: rt.iv, authTag: rt.authTag });
      const expectedSig = hmacSha256Hex(qrKey, `${meetingId}:${qrStep}`);
      if (!safeEqualHex(expectedSig, qrSig)) {
        return sendJson(res, 403, { error: 'Chá»¯ kÃ½ mÃ£ QR Ä‘á»™ng khÃ´ng há»£p lá»‡.' });
      }
    }

    // 3. XÃC THá»°C Äá»I TÆ¯á»¢NG & GHI KHÃ“A Cá»¨NG 1 Láº¦N / CHá»NG TRÃ™NG CHÃ‰O (TRANSACTION)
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
          return { duplicate: true, message: 'TÃ i khoáº£n cá»§a báº¡n Ä‘Ã£ Ä‘iá»ƒm danh cho cuá»™c há»p nÃ y rá»“i (má»—i ngÆ°á»i chá»‰ Ä‘Æ°á»£c Ä‘iá»ƒm danh 1 láº§n).' };
        }
        if (phoneLockSnap && phoneLockSnap.exists) {
          return {
            duplicate: true,
            message: `Sá»‘ Ä‘iá»‡n thoáº¡i (${maskPhone(userPhone)}) gáº¯n vá»›i há»“ sÆ¡ cá»§a báº¡n Ä‘Ã£ Ä‘Æ°á»£c dÃ¹ng Ä‘á»ƒ Ä‘iá»ƒm danh cuá»™c há»p nÃ y trÆ°á»›c Ä‘Ã³.`,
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
        message: 'Äiá»ƒm danh thÃ nh cÃ´ng!',
      });
    }

    // ===== LUá»’NG KHÃCH Má»œI NGOÃ€I (KHÃ”NG TÃ€I KHOáº¢N) =====
    const providedPinHash = sha256Hex(String(pinCode || '').trim());
    if (!m.paperless?.pinHash || !safeEqualHex(providedPinHash, m.paperless.pinHash)) {
      return sendJson(res, 401, { error: 'MÃ£ PIN cuá»™c há»p khÃ´ng há»£p lá»‡.' });
    }

    const cleanPhone = String(phone || '').replace(/\D/g, '');
    if (!isValidVnPhone10(cleanPhone)) {
      return sendJson(res, 400, {
        error: 'Sá»‘ Ä‘iá»‡n thoáº¡i di Ä‘á»™ng báº¯t buá»™c Ä‘Ãºng 10 chá»¯ sá»‘ há»£p lá»‡ táº¡i Viá»‡t Nam (VD: 0901234567).',
      });
    }
    if (!fullName.trim() || !unitName.trim()) {
      return sendJson(res, 400, { error: 'Vui lÃ²ng nháº­p Ä‘áº§y Ä‘á»§ Há» vÃ  tÃªn cÃ¹ng ÄÆ¡n vá»‹ cÃ´ng tÃ¡c.' });
    }
    const cleanDeviceHash = String(deviceFingerprintHash || '').trim();
    if (!cleanDeviceHash || cleanDeviceHash.length < 16) {
      return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ Ä‘á»‹nh danh trÃ¬nh duyá»‡t há»£p lá»‡.' });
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
          message: 'Sá»‘ Ä‘iá»‡n thoáº¡i nÃ y Ä‘Ã£ thá»±c hiá»‡n Ä‘iá»ƒm danh cho cuá»™c há»p nÃ y rá»“i (khÃ´ng thá»ƒ Ä‘iá»ƒm danh láº§n thá»© 2).',
        };
      }
      if (deviceLockSnap.exists) {
        return {
          duplicate: true,
          message: 'Thiáº¿t bá»‹/trÃ¬nh duyá»‡t nÃ y Ä‘Ã£ gá»­i Ä‘iá»ƒm danh cho cuá»™c há»p nÃ y. Má»—i thiáº¿t bá»‹ chá»‰ Ä‘Æ°á»£c Ä‘iá»ƒm danh khÃ¡ch má»i 1 láº§n Ä‘á»ƒ chá»‘ng Ä‘iá»ƒm danh há»™.',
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
        title: 'KhÃ¡ch má»i',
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
      message: 'Äiá»ƒm danh thÃ nh cÃ´ng! TrÃ¢n trá»ng cáº£m Æ¡n quÃ½ Ä‘áº¡i biá»ƒu.',
    });
  } catch (err) {
    console.error('[attendance/check-in]', err);
    return sendJson(res, 500, { error: err.message || 'Lá»—i xá»­ lÃ½ Ä‘iá»ƒm danh.' });
  }
}

