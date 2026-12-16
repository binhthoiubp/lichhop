import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { encryptText, generatePin6, generateRandomHex, sha256Hex } from '../../_lib/crypto.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

function addDaysIso(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * POST /api/schedules/clone-fixed
 * NhÃ¢n báº£n cÃ¡c lá»‹ch cá»‘ Ä‘á»‹nh (ChÃ o cá» sÃ¡ng Thá»© Hai, Tiáº¿p cÃ´ng dÃ¢n sÃ¡ng Thá»© NÄƒm, khung trá»±c cuá»‘i tuáº§n)
 * tá»« tuáº§n nguá»“n (sourceWeekKey) sang tuáº§n Ä‘Ã­ch (targetWeekKey).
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
    const { sourceWeekKey, targetWeekKey } = req.body || {};
    if (!sourceWeekKey || !targetWeekKey || sourceWeekKey === targetWeekKey) {
      return sendJson(res, 400, { error: 'Vui lÃ²ng chá»n tuáº§n nguá»“n vÃ  tuáº§n Ä‘Ã­ch há»£p lá»‡.' });
    }

    const { db, FieldValue, Timestamp } = getFirebaseAdmin();
    const targetWeekRef = db.collection('weekly_schedules').doc(targetWeekKey);
    const targetWeekSnap = await targetWeekRef.get();
    if (targetWeekSnap.exists && targetWeekSnap.data().isLocked && !['admin', 'office_leader'].includes(user.role)) {
      return sendJson(res, 403, { error: 'Tuáº§n Ä‘Ã­ch Ä‘Ã£ bá»‹ khÃ³a, khÃ´ng thá»ƒ nhÃ¢n báº£n thÃªm lá»‹ch.' });
    }

    const sourceSnap = await db
      .collection('meetings')
      .where('weekKey', '==', sourceWeekKey)
      .where('sourceType', '==', 'ubnd_weekly')
      .get();

    const fixedItems = [];
    sourceSnap.forEach((docSnap) => {
      const m = docSnap.data();
      if (m.isFixedTemplate || m.recordType === 'weekend_duty' || m.recordType === 'saturday_tthc') {
        fixedItems.push(m);
      }
    });

    if (fixedItems.length === 0) {
      return sendJson(res, 400, {
        error: 'Tuáº§n nguá»“n chÆ°a cÃ³ báº£n ghi nÃ o Ä‘Æ°á»£c Ä‘Ã¡nh dáº¥u "Lá»‹ch cá»‘ Ä‘á»‹nh", "Lá»‹ch trá»±c cuá»‘i tuáº§n" hoáº·c "TTHC sÃ¡ng Thá»© Báº£y".',
      });
    }

    // Kiá»ƒm tra cÃ¡c má»¥c Ä‘Ã£ cÃ³ á»Ÿ tuáº§n Ä‘Ã­ch Ä‘á»ƒ trÃ¡nh nhÃ¢n báº£n trÃ¹ng
    const targetExistingSnap = await db
      .collection('meetings')
      .where('weekKey', '==', targetWeekKey)
      .where('sourceType', '==', 'ubnd_weekly')
      .get();

    const existingSignatures = new Set();
    targetExistingSnap.forEach((d) => {
      const m = d.data();
      existingSignatures.add(`${m.date}|${m.startTimeLabel}|${m.title}`);
    });

    const batch = db.batch();
    let clonedCount = 0;

    for (const item of fixedItems) {
      const newDate = addDaysIso(item.date, 7);
      const sig = `${newDate}|${item.startTimeLabel}|${item.title}`;
      if (existingSignatures.has(sig)) continue;

      const oldStartMs = item.startTime.toMillis();
      const oldEndMs = item.endTime.toMillis();
      const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

      const newRef = db.collection('meetings').doc();
      const pinCode = generatePin6();
      const encQr = encryptText(generateRandomHex(32));

      batch.set(newRef, {
        ...item,
        weekKey: targetWeekKey,
        date: newDate,
        startTime: Timestamp.fromMillis(oldStartMs + sevenDaysMs),
        endTime: Timestamp.fromMillis(oldEndMs + sevenDaysMs),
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
        createdBy: user.uid,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      batch.set(db.collection('meeting_secrets').doc(newRef.id), {
        pinCode,
        ownerUnitId: item.ownerUnitId || 'unit_vp',
        sourceType: 'ubnd_weekly',
        createdAt: FieldValue.serverTimestamp(),
      });

      batch.set(db.collection('meeting_runtime_secrets').doc(newRef.id), {
        qrHmacKeyEncrypted: encQr.ciphertext,
        iv: encQr.iv,
        authTag: encQr.authTag,
        createdAt: FieldValue.serverTimestamp(),
      });

      clonedCount += 1;
    }

    if (!targetWeekSnap.exists) {
      const [yStr, wStr] = targetWeekKey.split('-W');
      batch.set(targetWeekRef, {
        weekKey: targetWeekKey,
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

    await batch.commit();

    await writeAuditLog(req, {
      action: 'WEEKLY_SCHEDULE_CLONED',
      actor: user,
      targetCollection: 'weekly_schedules',
      targetId: targetWeekKey,
      summary: `NhÃ¢n báº£n ${clonedCount} lá»‹ch cá»‘ Ä‘á»‹nh tá»« tuáº§n ${sourceWeekKey} sang tuáº§n ${targetWeekKey}`,
    });

    return sendJson(res, 200, { success: true, clonedCount });
  } catch (err) {
    console.error('[schedules/clone-fixed]', err);
    return sendJson(res, 500, { error: err.message || 'Lá»—i nhÃ¢n báº£n lá»‹ch cá»‘ Ä‘á»‹nh.' });
  }
}

