import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { sha256Hex, safeEqualHex } from '../../_lib/crypto.js';
import { sendJson } from '../../_lib/authMiddleware.js';

/**
 * POST /api/portal/verify-pin
 * Cổng dành cho Khách mời ngoài (không cần tài khoản):
 * Xác thực Mã PIN riêng của cuộc họp -> chỉ trả về thông tin cơ bản và danh sách TÀI LIỆU THƯỜNG
 * (tuyệt đối không trả Tài liệu nội bộ).
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const { meetingId, pinCode } = req.body || {};
    if (!meetingId || !pinCode) {
      return sendJson(res, 400, { error: 'Vui lòng nhập đầy đủ mã cuộc họp và Mã PIN.' });
    }

    const { db } = getFirebaseAdmin();
    const meetingRef = db.collection('meetings').doc(String(meetingId));
    const meetingSnap = await meetingRef.get();
    if (!meetingSnap.exists) {
      return sendJson(res, 404, { error: 'Không tìm thấy cuộc họp.' });
    }

    const m = meetingSnap.data();
    if (m.bookingStatus !== 'approved' && m.bookingStatus !== 'relocated') {
      return sendJson(res, 403, { error: 'Cuộc họp này chưa được phê duyệt hoặc đã bị thu hồi.' });
    }

    if (m.paperless?.status === 'closed') {
      return sendJson(res, 403, {
        error: 'Cuộc họp đã đóng. Toàn bộ liên kết tài liệu và cổng điểm danh đã được thu hồi.',
        closed: true,
      });
    }

    const providedHash = sha256Hex(String(pinCode).trim());
    if (!m.paperless?.pinHash || !safeEqualHex(providedHash, m.paperless.pinHash)) {
      return sendJson(res, 401, { error: 'Mã PIN không chính xác. Vui lòng kiểm tra lại Giấy mời hoặc liên hệ Văn phòng.' });
    }

    // CHỈ lấy Tài liệu thường đang mở chia sẻ
    const docsSnap = await meetingRef
      .collection('documents')
      .where('securityLevel', '==', 'public_meeting')
      .where('driveShareStatus', '==', 'anyone_view')
      .get();

    const documents = docsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: data.title,
        fileName: data.fileName,
        mimeType: data.mimeType,
        sizeBytes: data.sizeBytes,
        driveFileId: data.driveFileId,
        securityLevel: data.securityLevel,
      };
    });

    const settingsSnap = await db.collection('system_settings').doc('default').get();
    const orgName = settingsSnap.exists ? settingsSnap.data().orgName : 'ỦY BAN NHÂN DÂN PHƯỜNG BÌNH THỚI';
    const beforeMin = settingsSnap.exists ? (settingsSnap.data().attendanceWindowBeforeMin ?? 30) : 30;
    const afterMin = settingsSnap.exists ? (settingsSnap.data().attendanceWindowAfterMin ?? 20) : 20;

    const nowMs = Date.now();
    const startMs = m.startTime.toMillis();
    const openMs = startMs - beforeMin * 60 * 1000;
    const closeMs = startMs + afterMin * 60 * 1000;

    let attendanceWindowStatus = 'open';
    if (m.paperless?.attendanceLocked) attendanceWindowStatus = 'locked';
    else if (nowMs < openMs) attendanceWindowStatus = 'too_early';
    else if (nowMs > closeMs) attendanceWindowStatus = 'too_late';

    return sendJson(res, 200, {
      orgName,
      meeting: {
        id: meetingSnap.id,
        title: m.title,
        content: m.content,
        date: m.date,
        startTimeLabel: m.startTimeLabel,
        endTimeLabel: m.endTimeLabel,
        startTimeMs: startMs,
        meetingFormat: m.meetingFormat,
        locationName: m.locationName,
        locationAddress: m.locationAddress,
        chairName: m.chairName,
        chairFullTitle: m.chairFullTitle,
        onlineInfo: m.onlineInfo || null,
        guestDocUrl: m.guestDocUrl || '',
        enableAttendance: typeof m.enableAttendance === 'boolean' ? m.enableAttendance : true,
        attendanceLocked: Boolean(m.paperless?.attendanceLocked),
        attendanceWindowStatus,
        serverTimeMs: nowMs,
        windowOpenMs: openMs,
        windowCloseMs: closeMs,
      },
      documents,
    });
  } catch (err) {
    console.error('[portal/verify-pin]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi xác thực Mã PIN cuộc họp.' });
  }
}
