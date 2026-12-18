import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { encryptText, generatePin6, generateRandomHex, sha256Hex } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

function fmtDateVn(iso) {
  const [y, m, d] = String(iso || '').split('-');
  return y && m && d ? `${d}/${m}/${y}` : String(iso || '');
}

/**
 * POST /api/bookings/create
 * Đơn vị trực thuộc đăng ký mượn Phòng họp nội bộ cho cuộc họp riêng (không có Lãnh đạo UBND dự).
 * Lưu trạng thái 'pending' chờ Văn phòng/Admin duyệt; kiểm tra chặn cứng trùng phòng nội bộ ngay khi tạo.
 * Lịch này mang sourceType = 'unit_booking' -> KHÔNG in vào Word Lịch tuần Thường trực UBND.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, {
      require2FA: true,
      allowedRoles: ['unit_user', 'admin', 'office_leader', 'office_staff'],
    });
    if (!ctx) return;

    const { user } = ctx;
    const {
      weekKey,
      date,
      session,
      startIso,
      endIso,
      startTimeLabel,
      endTimeLabel,
      title,
      content = '',
      meetingFormat = 'in_person',
      locationId,
      locationName,
      locationAddress = '',
      onlineInfo = null,
      chairName = '',
      attendeesText = '',
      note = '',
    } = req.body || {};

    if (!weekKey || !date || !session || !startIso || !endIso || !title || !locationId) {
      return sendJson(res, 400, { error: 'Vui lòng điền đầy đủ Phòng họp nội bộ, Ngày, Khung giờ và Nội dung cuộc họp.' });
    }

    const startMs = Date.parse(startIso);
    const endMs = Date.parse(endIso);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      return sendJson(res, 400, { error: 'Giờ kết thúc phải sau giờ bắt đầu.' });
    }

    if (meetingFormat === 'hybrid' && !onlineInfo?.meetingUrl?.trim()) {
      return sendJson(res, 400, { error: 'Họp Kết hợp bắt buộc phải nhập Đường dẫn (Link) họp trực tuyến.' });
    }

    const { db, FieldValue, Timestamp } = getFirebaseAdmin();

    // Đảm bảo địa điểm chọn là Phòng họp nội bộ
    const locSnap = await db.collection('master_locations').doc(locationId).get();
    if (!locSnap.exists || locSnap.data().type !== 'internal_room') {
      return sendJson(res, 400, { error: 'Chỉ được đăng ký mượn các Phòng họp nội bộ của cơ quan.' });
    }

    const result = await db.runTransaction(async (tx) => {
      const sameRoomQuery = db
        .collection('meetings')
        .where('locationId', '==', locationId)
        .where('date', '==', date)
        .where('bookingStatus', 'in', ['approved', 'relocated', 'pending']);
      const snap = await tx.get(sameRoomQuery);

      const conflicts = [];
      snap.forEach((docSnap) => {
        const m = docSnap.data();
        const mStart = m.startTime?.toMillis ? m.startTime.toMillis() : 0;
        const mEnd = m.endTime?.toMillis ? m.endTime.toMillis() : 0;
        if (startMs < mEnd && endMs > mStart) {
          conflicts.push({
            id: docSnap.id,
            title: m.title,
            bookingStatus: m.bookingStatus,
            timeRange: `${m.startTimeLabel} - ${m.endTimeLabel}`,
            ownerUnitName: m.ownerUnitName,
          });
        }
      });

      if (conflicts.length > 0) {
        return { conflict: true, conflicts };
      }

      const newRef = db.collection('meetings').doc();
      const pinCode = generatePin6();
      const encQr = encryptText(generateRandomHex(32));

      tx.set(newRef, {
        sourceType: 'unit_booking',
        recordType: 'meeting',
        weekKey,
        date,
        session,
        startTime: Timestamp.fromMillis(startMs),
        endTime: Timestamp.fromMillis(endMs),
        startTimeLabel,
        endTimeLabel,
        title: title.trim(),
        content: content.trim(),
        subItems: [],
        meetingFormat: meetingFormat === 'hybrid' ? 'hybrid' : 'in_person',
        locationId,
        locationName: locationName || locSnap.data().name,
        locationType: 'internal_room',
        locationAddress: locationAddress || locSnap.data().address || '',
        onlineInfo: meetingFormat === 'hybrid' ? onlineInfo : null,
        chairStaffId: null,
        chairName: chairName.trim() || user.fullName,
        chairShortTitle: user.shortTitle || '',
        chairFullTitle: user.fullTitle || '',
        attendeeStaffIds: [],
        attendeeUnitIds: user.unitId ? [user.unitId] : [],
        attendeesText: attendeesText.trim(),
        invitees: [],
        allowAllInternalDocs: false,
        bookingStatus: 'pending',
        ownerUnitId: user.unitId || user.uid,
        ownerUnitName: user.unitName || user.fullName,
        preemptionInfo: null,
        paperless: {
          status: 'open',
          attendanceLocked: false,
          attendanceLockedAt: null,
          attendanceLockedBy: null,
          closedAt: null,
          closedBy: null,
          driveFolderId: null,
          pinHash: sha256Hex(pinCode),
        },
        note: note.trim(),
        createdBy: user.uid,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      tx.set(db.collection('meeting_secrets').doc(newRef.id), {
        pinCode,
        ownerUnitId: user.unitId || user.uid,
        sourceType: 'unit_booking',
        createdAt: FieldValue.serverTimestamp(),
      });

      tx.set(db.collection('meeting_runtime_secrets').doc(newRef.id), {
        qrHmacKeyEncrypted: encQr.ciphertext,
        iv: encQr.iv,
        authTag: encQr.authTag,
        createdAt: FieldValue.serverTimestamp(),
      });

      return { id: newRef.id };
    });

    if (result.conflict) {
      return sendJson(res, 409, {
        code: 'ROOM_CONFLICT',
        error: 'CHẶN CỨNG: Phòng họp này đã có lịch đặt hoặc đang chờ duyệt trong khung giờ bạn chọn.',
        conflicts: result.conflicts,
      });
    }

    await writeAuditLog(req, {
      action: 'BOOKING_CREATED',
      actor: user,
      targetCollection: 'meetings',
      targetId: result.id,
      summary: `Đơn vị ${user.unitName || user.fullName} gửi yêu cầu mượn ${locSnap.data().name} (${fmtDateVn(date)} ${startTimeLabel}-${endTimeLabel})`,
    });

    return sendJson(res, 200, { success: true, id: result.id });
  } catch (err) {
    console.error('[bookings/create]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi gửi đăng ký phòng họp.' });
  }
}
