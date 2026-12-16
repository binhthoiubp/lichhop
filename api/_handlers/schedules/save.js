import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { encryptText, generatePin6, generateRandomHex, sha256Hex } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

/**
 * POST /api/schedules/save
 * Táº¡o, sá»­a hoáº·c xÃ³a báº£n ghi Lá»‹ch cÃ´ng tÃ¡c tuáº§n ThÆ°á»ng trá»±c UBND (sourceType = 'ubnd_weekly').
 * Thá»±c thi:
 *  - Kiá»ƒm tra khÃ³a lá»‹ch tuáº§n (isLocked)
 *  - Cháº·n cá»©ng trÃ¹ng PhÃ²ng há»p ná»™i bá»™ (Trá»±c tiáº¿p / Káº¿t há»£p) báº±ng Firestore Transaction
 *  - Cáº£nh bÃ¡o má»m trÃ¹ng LÃ£nh Ä‘áº¡o chá»§ trÃ¬/tham dá»± (yÃªu cáº§u xÃ¡c nháº­n ngoáº¡i lá»‡)
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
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

    // ===== XÃ“A Báº¢N GHI =====
    if (action === 'delete') {
      if (!meetingId) return sendJson(res, 400, { error: 'Thiáº¿u mÃ£ báº£n ghi cáº§n xÃ³a.' });
      const ref = db.collection('meetings').doc(meetingId);
      const snap = await ref.get();
      if (!snap.exists) return sendJson(res, 404, { error: 'KhÃ´ng tÃ¬m tháº¥y báº£n ghi lá»‹ch tuáº§n.' });
      const oldData = snap.data();

      const weekSnap = await db.collection('weekly_schedules').doc(oldData.weekKey).get();
      if (weekSnap.exists && weekSnap.data().isLocked && !['admin', 'office_leader'].includes(user.role)) {
        return sendJson(res, 403, { error: 'Lá»‹ch tuáº§n Ä‘Ã£ Ä‘Æ°á»£c LÃ£nh Ä‘áº¡o VÄƒn phÃ²ng khÃ³a. Chá»‰ LÃ£nh Ä‘áº¡o VP / Admin má»›i Ä‘Æ°á»£c phÃ©p chá»‰nh sá»­a/xÃ³a.' });
      }

      await ref.delete();
      await writeAuditLog(req, {
        action: 'WEEKLY_SCHEDULE_DELETED',
        actor: user,
        targetCollection: 'meetings',
        targetId: meetingId,
        summary: `XÃ³a báº£n ghi lá»‹ch tuáº§n: ${oldData.title} (${oldData.date})`,
        beforeData: { title: oldData.title, date: oldData.date, startTimeLabel: oldData.startTimeLabel },
      });
      return sendJson(res, 200, { success: true });
    }

    // ===== Táº O HOáº¶C Cáº¬P NHáº¬T Báº¢N GHI =====
    if (!payload) return sendJson(res, 400, { error: 'Thiáº¿u dá»¯ liá»‡u báº£n ghi lá»‹ch tuáº§n.' });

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
      return sendJson(res, 400, { error: 'Vui lÃ²ng nháº­p Ä‘áº§y Ä‘á»§ tuáº§n, ngÃ y, buá»•i, khung giá» vÃ  ná»™i dung.' });
    }

    const startMs = Date.parse(startIso);
    const endMs = Date.parse(endIso);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      return sendJson(res, 400, { error: 'Giá» káº¿t thÃºc pháº£i lá»›n hÆ¡n giá» báº¯t Ä‘áº§u.' });
    }

    // RÃ ng buá»™c theo 2 hÃ¬nh thá»©c há»p (Trá»±c tiáº¿p | Trá»±c tuyáº¿n)
    if (recordType === 'meeting') {
      if (meetingFormat === 'in_person' && !locationId && !String(locationName || '').trim()) {
        return sendJson(res, 400, { error: 'Há»p Trá»±c tiáº¿p báº¯t buá»™c chá»n phÃ²ng há»p hoáº·c nháº­p Ä‘á»‹a Ä‘iá»ƒm khÃ¡c.' });
      }
      if (meetingFormat === 'online' && !onlineInfo?.meetingUrl?.trim()) {
        return sendJson(res, 400, { error: 'Há»p Trá»±c tuyáº¿n báº¯t buá»™c pháº£i nháº­p ÄÆ°á»ng dáº«n (Link) há»p.' });
      }
    }

    // Kiá»ƒm tra khÃ³a tuáº§n
    const weekRef = db.collection('weekly_schedules').doc(weekKey);
    const weekSnap = await weekRef.get();
    if (weekSnap.exists && weekSnap.data().isLocked && !['admin', 'office_leader'].includes(user.role)) {
      return sendJson(res, 403, { error: 'Lá»‹ch tuáº§n nÃ y Ä‘Ã£ bá»‹ khÃ³a. Vui lÃ²ng liÃªn há»‡ LÃ£nh Ä‘áº¡o VÄƒn phÃ²ng má»Ÿ khÃ³a trÆ°á»›c khi sá»­a.' });
    }

    // Cháº¡y Transaction kiá»ƒm tra Cháº·n cá»©ng PhÃ²ng há»p ná»™i bá»™ & Cáº£nh bÃ¡o má»m LÃ£nh Ä‘áº¡o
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

        // 1. Kiá»ƒm tra CHáº¶N Cá»¨NG trÃ¹ng PhÃ²ng há»p ná»™i bá»™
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

        // 2. Kiá»ƒm tra Cáº¢NH BÃO Má»€M trÃ¹ng lá»‹ch LÃ£nh Ä‘áº¡o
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

      // Táº¡o PIN & KhÃ³a HMAC QR 30s cho cuá»™c há»p má»›i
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
        locationName: meetingFormat === 'online' ? 'Há»p trá»±c tuyáº¿n' : locationName,
        locationType: meetingFormat === 'online' ? 'online' : locationType,
        locationAddress: meetingFormat === 'online' ? '' : locationAddress,
        onlineInfo: meetingFormat === 'in_person' ? null : onlineInfo,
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
        ownerUnitName: existingData?.ownerUnitName || user.unitName || 'VÄƒn phÃ²ng HÄND vÃ  UBND',
        leaderConflictOverride:
          leaderConflicts.length > 0
            ? {
                hasConflict: true,
                conflictedMeetingIds: leaderConflicts.map((c) => c.id),
                reason: leaderConflictOverride?.reason || 'VÄƒn phÃ²ng xÃ¡c nháº­n ngoáº¡i lá»‡',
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

      // Äáº£m báº£o cÃ³ header weekly_schedules/{weekKey}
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
        error: 'CHáº¶N Cá»¨NG: PhÃ²ng há»p ná»™i bá»™ Ä‘Ã£ cÃ³ lá»‹ch sá»­ dá»¥ng trong khung giá» nÃ y. Vui lÃ²ng Ä‘á»•i phÃ²ng/giá» hoáº·c thu há»“i lá»‹ch Ä‘Æ¡n vá»‹ trÆ°á»›c.',
        conflicts: result.conflicts,
      });
    }

    if (result.errorStatus === 409 && result.code === 'LEADER_CONFLICT_WARNING') {
      return sendJson(res, 409, {
        code: 'LEADER_CONFLICT_WARNING',
        error: 'Cáº¢NH BÃO Má»€M: PhÃ¡t hiá»‡n trÃ¹ng lá»‹ch LÃ£nh Ä‘áº¡o chá»§ trÃ¬/tham dá»±. Vui lÃ²ng xÃ¡c nháº­n ngoáº¡i lá»‡ náº¿u váº«n muá»‘n lÆ°u.',
        conflicts: result.conflicts,
      });
    }

    if (result.errorStatus === 404) {
      return sendJson(res, 404, { error: 'KhÃ´ng tÃ¬m tháº¥y báº£n ghi cáº§n cáº­p nháº­t.' });
    }

    await writeAuditLog(req, {
      action: result.isCreate ? 'WEEKLY_SCHEDULE_CREATED' : 'WEEKLY_SCHEDULE_UPDATED',
      actor: user,
      targetCollection: 'meetings',
      targetId: result.id,
      summary: `${result.isCreate ? 'Táº¡o má»›i' : 'Cáº­p nháº­t'} lá»‹ch tuáº§n ${weekKey}: ${title} (${date} ${startTimeLabel})`,
      afterData: { weekKey, date, startTimeLabel, locationName, meetingFormat },
    });

    return sendJson(res, 200, { success: true, id: result.id, pinCode: result.pinCode });
  } catch (err) {
    console.error('[schedules/save]', err);
    return sendJson(res, 500, { error: err.message || 'Lá»—i lÆ°u báº£n ghi Lá»‹ch tuáº§n.' });
  }
}

