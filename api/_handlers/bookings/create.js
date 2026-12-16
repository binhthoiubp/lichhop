import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { encryptText, generatePin6, generateRandomHex, sha256Hex } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

/**
 * POST /api/bookings/create
 * ÄÆ¡n vá»‹ trá»±c thuá»™c Ä‘Äƒng kÃ½ mÆ°á»£n PhÃ²ng há»p ná»™i bá»™ cho cuá»™c há»p riÃªng (khÃ´ng cÃ³ LÃ£nh Ä‘áº¡o UBND dá»±).
 * LÆ°u tráº¡ng thÃ¡i 'pending' chá» VÄƒn phÃ²ng/Admin duyá»‡t; kiá»ƒm tra cháº·n cá»©ng trÃ¹ng phÃ²ng ná»™i bá»™ ngay khi táº¡o.
 * Lá»‹ch nÃ y mang sourceType = 'unit_booking' -> KHÃ”NG in vÃ o Word Lá»‹ch tuáº§n ThÆ°á»ng trá»±c UBND.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'PhÆ°Æ¡ng thá»©c khÃ´ng Ä‘Æ°á»£c há»— trá»£.' });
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
      return sendJson(res, 400, { error: 'Vui lÃ²ng Ä‘iá»n Ä‘áº§y Ä‘á»§ PhÃ²ng há»p ná»™i bá»™, NgÃ y, Khung giá» vÃ  Ná»™i dung cuá»™c há»p.' });
    }

    const startMs = Date.parse(startIso);
    const endMs = Date.parse(endIso);
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      return sendJson(res, 400, { error: 'Giá» káº¿t thÃºc pháº£i sau giá» báº¯t Ä‘áº§u.' });
    }

    if (meetingFormat === 'hybrid' && !onlineInfo?.meetingUrl?.trim()) {
      return sendJson(res, 400, { error: 'Há»p Káº¿t há»£p báº¯t buá»™c pháº£i nháº­p ÄÆ°á»ng dáº«n (Link) há»p trá»±c tuyáº¿n.' });
    }

    const { db, FieldValue, Timestamp } = getFirebaseAdmin();

    // Äáº£m báº£o Ä‘á»‹a Ä‘iá»ƒm chá»n lÃ  PhÃ²ng há»p ná»™i bá»™
    const locSnap = await db.collection('master_locations').doc(locationId).get();
    if (!locSnap.exists || locSnap.data().type !== 'internal_room') {
      return sendJson(res, 400, { error: 'Chá»‰ Ä‘Æ°á»£c Ä‘Äƒng kÃ½ mÆ°á»£n cÃ¡c PhÃ²ng há»p ná»™i bá»™ cá»§a cÆ¡ quan.' });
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
        error: 'CHáº¶N Cá»¨NG: PhÃ²ng há»p nÃ y Ä‘Ã£ cÃ³ lá»‹ch Ä‘áº·t hoáº·c Ä‘ang chá» duyá»‡t trong khung giá» báº¡n chá»n.',
        conflicts: result.conflicts,
      });
    }

    await writeAuditLog(req, {
      action: 'BOOKING_CREATED',
      actor: user,
      targetCollection: 'meetings',
      targetId: result.id,
      summary: `ÄÆ¡n vá»‹ ${user.unitName || user.fullName} gá»­i yÃªu cáº§u mÆ°á»£n ${locSnap.data().name} (${date} ${startTimeLabel}-${endTimeLabel})`,
    });

    return sendJson(res, 200, { success: true, id: result.id });
  } catch (err) {
    console.error('[bookings/create]', err);
    return sendJson(res, 500, { error: err.message || 'Lá»—i gá»­i Ä‘Äƒng kÃ½ phÃ²ng há»p.' });
  }
}

