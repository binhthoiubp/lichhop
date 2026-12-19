import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { encryptText, generatePin6, generateRandomHex, sha256Hex } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

function fmtDateVn(iso) {
  const [y, m, d] = String(iso || '').split('-');
  return y && m && d ? `${d}/${m}/${y}` : String(iso || '');
}

/**
 * POST /api/schedules/save
 * Tạo, sửa hoặc xóa bản ghi Lịch công tác tuần Thường trực UBND (sourceType = 'ubnd_weekly').
 * Thực thi:
 *  - Kiểm tra khóa lịch tuần (isLocked)
 *  - Chặn cứng trùng Phòng họp nội bộ (Trực tiếp / Kết hợp) bằng Firestore Transaction
 *  - Cảnh báo mềm trùng Lãnh đạo chủ trì/tham dự (yêu cầu xác nhận ngoại lệ)
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, {
      require2FA: true,
      allowedRoles: ['admin', 'office_leader', 'office_staff'],
    });
    if (!ctx) return;

    const { user } = ctx;
    const { action = 'upsert', meetingId, payload } = req.body || {};
    const { db, FieldValue, Timestamp } = getFirebaseAdmin();

    // ===== XÓA BẢN GHI =====
    if (action === 'delete') {
      if (!meetingId) return sendJson(res, 400, { error: 'Thiếu mã bản ghi cần xóa.' });
      const ref = db.collection('meetings').doc(meetingId);
      const snap = await ref.get();
      if (!snap.exists) return sendJson(res, 404, { error: 'Không tìm thấy bản ghi lịch tuần.' });
      const oldData = snap.data();

      const weekSnap = await db.collection('weekly_schedules').doc(oldData.weekKey).get();
      if (weekSnap.exists && weekSnap.data().isLocked && !['admin', 'office_leader'].includes(user.role)) {
        return sendJson(res, 403, { error: 'Lịch tuần đã được Lãnh đạo Văn phòng khóa. Chỉ Lãnh đạo VP / Admin mới được phép chỉnh sửa/xóa.' });
      }

      await ref.delete();
      await writeAuditLog(req, {
        action: 'WEEKLY_SCHEDULE_DELETED',
        actor: user,
        targetCollection: 'meetings',
        targetId: meetingId,
        summary: `Xóa bản ghi lịch tuần: ${oldData.title} (${fmtDateVn(oldData.date)})`,
        beforeData: { title: oldData.title, date: oldData.date, startTimeLabel: oldData.startTimeLabel },
      });
      return sendJson(res, 200, { success: true });
    }

    // ===== TẠO HOẶC CẬP NHẬT BẢN GHI =====
    if (!payload) return sendJson(res, 400, { error: 'Thiếu dữ liệu bản ghi lịch tuần.' });

    const {
      weekKey,
      date,
      session,
      recordType = 'meeting',
      startIso,
      endIso,
      startTimeLabel,
      endTimeLabel,
      title,
      content = '',
      subItems = [],
      meetingFormat = 'in_person',
      locationId = null,
      locationName = '',
      locationType = 'internal_room',
      locationAddress = '',
      onlineInfo = null,
      delegateDocLinks = [],
      delegateDocUrl = '',
      guestDocUrl = '',
      enableMeetingRoom = false,
      enableAttendance = false,
      enableVoting = false,
      chairStaffId = null,
      chairName = '',
      chairShortTitle = '',
      chairFullTitle = '',
      attendeeStaffIds = [],
      attendeeUnitIds = [],
      attendeesText = '',
      invitees = [],
      allowAllInternalDocs = false,
      weekendDuty = null,
      saturdayTthc = null,
      isFixedTemplate = false,
      fixedTemplateKey = null,
      note = '',
      leaderConflictOverride = null,
    } = payload;

    if (!weekKey || !date || !session || !title || !startIso || !endIso) {
      return sendJson(res, 400, { error: 'Vui lòng nhập đầy đủ tuần, ngày, buổi, khung giờ và nội dung.' });
    }

    const startMs = Date.parse(startIso);
    const endMs = Date.parse(endIso);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      return sendJson(res, 400, { error: 'Giờ kết thúc phải lớn hơn giờ bắt đầu.' });
    }

    // Ràng buộc theo 2 hình thức họp (Trực tiếp | Trực tuyến)
    if (recordType === 'meeting') {
      if (meetingFormat === 'in_person' && !locationId && !String(locationName || '').trim()) {
        return sendJson(res, 400, { error: 'Họp Trực tiếp bắt buộc chọn phòng họp hoặc nhập địa điểm khác.' });
      }
      if (meetingFormat === 'online' && !onlineInfo?.meetingUrl?.trim()) {
        return sendJson(res, 400, { error: 'Họp Trực tuyến bắt buộc phải nhập Đường dẫn (Link) họp.' });
      }
    }

    // Kiểm tra khóa tuần
    const weekRef = db.collection('weekly_schedules').doc(weekKey);
    const weekSnap = await weekRef.get();
    if (weekSnap.exists && weekSnap.data().isLocked && !['admin', 'office_leader'].includes(user.role)) {
      return sendJson(res, 403, { error: 'Lịch tuần này đã bị khóa. Vui lòng liên hệ Lãnh đạo Văn phòng mở khóa trước khi sửa.' });
    }

    // Chạy Transaction kiểm tra Chặn cứng Phòng họp nội bộ & Cảnh báo mềm Lãnh đạo
    const result = await db.runTransaction(async (tx) => {
      const sameDayQuery = db
        .collection('meetings')
        .where('date', '==', date)
        .where('bookingStatus', 'in', ['approved', 'relocated']);
      const sameDaySnap = await tx.get(sameDayQuery);

      const roomConflicts = [];
      const leaderConflicts = [];

      const needPhysicalRoom =
        recordType === 'meeting' &&
        (meetingFormat === 'in_person' || meetingFormat === 'hybrid') &&
        locationType === 'internal_room' &&
        Boolean(locationId);

      const targetLeaderSet = new Set([
        ...(chairStaffId ? [chairStaffId] : []),
        ...(Array.isArray(attendeeStaffIds) ? attendeeStaffIds : []),
      ]);

      sameDaySnap.forEach((docSnap) => {
        if (meetingId && docSnap.id === meetingId) return;
        const m = docSnap.data();
        const mStart = m.startTime?.toMillis ? m.startTime.toMillis() : 0;
        const mEnd = m.endTime?.toMillis ? m.endTime.toMillis() : 0;
        const overlaps = startMs < mEnd && endMs > mStart;
        if (!overlaps) return;

        // 1. Kiểm tra CHẶN CỨNG trùng Phòng họp nội bộ
        const existingLocksRoom =
          m.recordType === 'meeting' &&
          (m.meetingFormat === 'in_person' || m.meetingFormat === 'hybrid') &&
          m.locationType === 'internal_room' &&
          m.locationId === locationId;

        if (needPhysicalRoom && existingLocksRoom) {
          roomConflicts.push({
            id: docSnap.id,
            title: m.title,
            sourceType: m.sourceType,
            ownerUnitName: m.ownerUnitName,
            timeRange: `${m.startTimeLabel} - ${m.endTimeLabel}`,
            locationName: m.locationName,
          });
        }

        // 2. Kiểm tra CẢNH BÁO MỀM trùng lịch Lãnh đạo
        if (recordType === 'meeting' && m.recordType === 'meeting' && targetLeaderSet.size > 0) {
          const existingLeaders = new Set([
            ...(m.chairStaffId ? [m.chairStaffId] : []),
            ...(Array.isArray(m.attendeeStaffIds) ? m.attendeeStaffIds : []),
          ]);
          const shared = [...targetLeaderSet].filter((id) => existingLeaders.has(id));
          if (shared.length > 0) {
            leaderConflicts.push({
              id: docSnap.id,
              title: m.title,
              chairName: m.chairName,
              timeRange: `${m.startTimeLabel} - ${m.endTimeLabel}`,
              sharedStaffIds: shared,
            });
          }
        }
      });

      if (roomConflicts.length > 0) {
        return { errorStatus: 409, code: 'ROOM_CONFLICT', conflicts: roomConflicts };
      }

      if (leaderConflicts.length > 0 && !leaderConflictOverride?.confirmed) {
        return { errorStatus: 409, code: 'LEADER_CONFLICT_WARNING', conflicts: leaderConflicts };
      }

      const isCreate = !meetingId;
      const docRef = isCreate ? db.collection('meetings').doc() : db.collection('meetings').doc(meetingId);
      const existingSnap = isCreate ? null : await tx.get(docRef);
      if (!isCreate && !existingSnap.exists) {
        return { errorStatus: 404, code: 'NOT_FOUND' };
      }

      const existingData = existingSnap?.data() || null;

      // Tạo PIN & Khóa HMAC QR 30s cho cuộc họp mới
      let pinCode = null;
      let paperlessObj = existingData?.paperless || null;

      if (isCreate) {
        pinCode = generatePin6();
        const qrKeyHex = generateRandomHex(32);
        const encQrKey = encryptText(qrKeyHex);

        paperlessObj = {
          status: 'open',
          attendanceLocked: false,
          attendanceLockedAt: null,
          attendanceLockedBy: null,
          closedAt: null,
          closedBy: null,
          driveFolderId: null,
          pinHash: sha256Hex(pinCode),
        };

        tx.set(db.collection('meeting_secrets').doc(docRef.id), {
          pinCode,
          ownerUnitId: user.unitId || 'unit_vp',
          sourceType: 'ubnd_weekly',
          createdAt: FieldValue.serverTimestamp(),
        });

        tx.set(db.collection('meeting_runtime_secrets').doc(docRef.id), {
          qrHmacKeyEncrypted: encQrKey.ciphertext,
          iv: encQrKey.iv,
          authTag: encQrKey.authTag,
          createdAt: FieldValue.serverTimestamp(),
        });
      }

      const recordData = {
        sourceType: 'ubnd_weekly',
        recordType,
        weekKey,
        date,
        session,
        startTime: Timestamp.fromMillis(startMs),
        endTime: Timestamp.fromMillis(endMs),
        startTimeLabel,
        endTimeLabel,
        title: title.trim(),
        content: content.trim(),
        subItems: Array.isArray(subItems) ? subItems : [],
        meetingFormat: recordType === 'meeting' ? meetingFormat : 'in_person',
        locationId: meetingFormat === 'online' ? null : locationId,
        locationName: meetingFormat === 'online' ? 'Họp trực tuyến' : locationName,
        locationType: meetingFormat === 'online' ? 'online' : locationType,
        locationAddress: meetingFormat === 'online' ? '' : locationAddress,
        onlineInfo: meetingFormat === 'in_person' ? null : onlineInfo,
        delegateDocLinks:
          recordType === 'meeting' && Array.isArray(delegateDocLinks)
            ? delegateDocLinks
                .map((d, idx) => ({
                  title: String(d?.title || '').trim() || `Tài liệu ${idx + 1}`,
                  url: String(d?.url || '').trim(),
                }))
                .filter((d) => d.url)
            : [],
        delegateDocUrl:
          recordType === 'meeting'
            ? String(
                (Array.isArray(delegateDocLinks) && delegateDocLinks.find((d) => String(d?.url || '').trim())?.url) ||
                  delegateDocUrl ||
                  ''
              ).trim()
            : '',
        guestDocUrl: recordType === 'meeting' ? String(guestDocUrl || '').trim() : '',
        enableMeetingRoom: recordType === 'meeting' ? Boolean(enableMeetingRoom) : false,
        enableAttendance: recordType === 'meeting' && enableMeetingRoom ? Boolean(enableAttendance) : false,
        enableVoting: recordType === 'meeting' && enableMeetingRoom ? Boolean(enableVoting) : false,
        chairStaffId,
        chairName,
        chairShortTitle,
        chairFullTitle,
        attendeeStaffIds,
        attendeeUnitIds,
        attendeesText,
        invitees: Array.isArray(invitees) ? invitees : [],
        allowAllInternalDocs: Boolean(allowAllInternalDocs),
        weekendDuty: recordType === 'weekend_duty' ? weekendDuty : null,
        saturdayTthc: recordType === 'saturday_tthc' ? saturdayTthc : null,
        isFixedTemplate: Boolean(isFixedTemplate),
        fixedTemplateKey: fixedTemplateKey || null,
        bookingStatus: 'approved',
        ownerUnitId: existingData?.ownerUnitId || user.unitId || 'unit_vp',
        ownerUnitName: existingData?.ownerUnitName || user.unitName || 'Văn phòng HĐND và UBND',
        leaderConflictOverride:
          leaderConflicts.length > 0
            ? {
                hasConflict: true,
                conflictedMeetingIds: leaderConflicts.map((c) => c.id),
                reason: leaderConflictOverride?.reason || 'Văn phòng xác nhận ngoại lệ',
                confirmedBy: user.uid,
              }
            : { hasConflict: false, conflictedMeetingIds: [], reason: '', confirmedBy: null },
        paperless: paperlessObj,
        note: note.trim(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      if (isCreate) {
        recordData.createdBy = user.uid;
        recordData.createdAt = FieldValue.serverTimestamp();
        tx.set(docRef, recordData);
      } else {
        tx.update(docRef, recordData);
      }

      // Đảm bảo có header weekly_schedules/{weekKey}
      if (!weekSnap.exists) {
        const [yStr, wStr] = weekKey.split('-W');
        tx.set(weekRef, {
          weekKey,
          year: Number(yStr),
          weekNumber: Number(wStr),
          status: 'draft',
          isLocked: false,
          publishedAt: null,
          publishedBy: null,
          lockedAt: null,
          lockedBy: null,
          receiversOverride: null,
          footerNote: '',
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      return { id: docRef.id, isCreate, pinCode };
    });

    if (result.errorStatus === 409 && result.code === 'ROOM_CONFLICT') {
      return sendJson(res, 409, {
        code: 'ROOM_CONFLICT',
        error: 'CHẶN CỨNG: Phòng họp nội bộ đã có lịch sử dụng trong khung giờ này. Vui lòng đổi phòng/giờ hoặc thu hồi lịch đơn vị trước.',
        conflicts: result.conflicts,
      });
    }

    if (result.errorStatus === 409 && result.code === 'LEADER_CONFLICT_WARNING') {
      return sendJson(res, 409, {
        code: 'LEADER_CONFLICT_WARNING',
        error: 'CẢNH BÁO MỀM: Phát hiện trùng lịch Lãnh đạo chủ trì/tham dự. Vui lòng xác nhận ngoại lệ nếu vẫn muốn lưu.',
        conflicts: result.conflicts,
      });
    }

    if (result.errorStatus === 404) {
      return sendJson(res, 404, { error: 'Không tìm thấy bản ghi cần cập nhật.' });
    }

    await writeAuditLog(req, {
      action: result.isCreate ? 'WEEKLY_SCHEDULE_CREATED' : 'WEEKLY_SCHEDULE_UPDATED',
      actor: user,
      targetCollection: 'meetings',
      targetId: result.id,
      summary: `${result.isCreate ? 'Tạo mới' : 'Cập nhật'} lịch tuần ${weekKey}: ${title} (${fmtDateVn(date)} ${startTimeLabel})`,
      afterData: { weekKey, date, startTimeLabel, locationName, meetingFormat },
    });

    return sendJson(res, 200, { success: true, id: result.id, pinCode: result.pinCode });
  } catch (err) {
    console.error('[schedules/save]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi lưu bản ghi Lịch tuần.' });
  }
}
