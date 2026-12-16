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
 * Nhân bản các lịch cố định (Chào cờ sáng Thứ Hai, Tiếp công dân sáng Thứ Năm, khung trực cuối tuần)
 * từ tuần nguồn (sourceWeekKey) sang tuần đích (targetWeekKey).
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
    const { sourceWeekKey, targetWeekKey } = req.body || {};
    if (!sourceWeekKey || !targetWeekKey || sourceWeekKey === targetWeekKey) {
      return sendJson(res, 400, { error: 'Vui lòng chọn tuần nguồn và tuần đích hợp lệ.' });
    }

    const { db, FieldValue, Timestamp } = getFirebaseAdmin();
    const targetWeekRef = db.collection('weekly_schedules').doc(targetWeekKey);
    const targetWeekSnap = await targetWeekRef.get();
    if (targetWeekSnap.exists && targetWeekSnap.data().isLocked && !['admin', 'office_leader'].includes(user.role)) {
      return sendJson(res, 403, { error: 'Tuần đích đã bị khóa, không thể nhân bản thêm lịch.' });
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
        error: 'Tuần nguồn chưa có bản ghi nào được đánh dấu "Lịch cố định", "Lịch trực cuối tuần" hoặc "TTHC sáng Thứ Bảy".',
      });
    }

    // Kiểm tra các mục đã có ở tuần đích để tránh nhân bản trùng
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
      summary: `Nhân bản ${clonedCount} lịch cố định từ tuần ${sourceWeekKey} sang tuần ${targetWeekKey}`,
    });

    return sendJson(res, 200, { success: true, clonedCount });
  } catch (err) {
    console.error('[schedules/clone-fixed]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi nhân bản lịch cố định.' });
  }
}
