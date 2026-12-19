import { getFirebaseAdmin } from '../../_lib/firebaseAdmin.js';
import { requireAuth, sendJson } from '../../_lib/authMiddleware.js';
import { writeAuditLog } from '../../_lib/audit.js';

function canManageMeeting(user, meeting) {
  if (!user || !meeting) return false;
  if (['admin', 'office_leader'].includes(user.role)) return true;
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
 * POST /api/meetings/votes
 * Quản lý & thực hiện Biểu quyết trực tuyến dành cho Đại biểu nội bộ (đã đăng nhập + 2FA):
 *  - action: 'list'          -> Lấy danh sách nội dung biểu quyết + kết quả tổng hợp + phiếu của chính người gọi
 *  - action: 'create'        -> Tạo nội dung biểu quyết mới (nhiều phương án, Công khai / Bỏ phiếu kín)
 *  - action: 'cast'          -> Đại biểu nội bộ bỏ phiếu (khóa cứng Transaction 1 tài khoản = 1 phiếu / nội dung)
 *  - action: 'toggle_status' -> Mở lại hoặc Chốt kết quả biểu quyết
 *  - action: 'delete'        -> Xóa nội dung biểu quyết
 *  - action: 'list_ballots'  -> Xem chi tiết danh sách người biểu quyết (chỉ với biểu quyết Công khai)
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  }

  try {
    const ctx = await requireAuth(req, res, { require2FA: true });
    if (!ctx) return;

    const { user } = ctx;
    const {
      action = 'list',
      meetingId,
      voteId = null,
      title = '',
      description = '',
      options = [],
      isSecret = false,
      optionId = '',
      nextStatus = 'closed',
    } = req.body || {};

    if (!meetingId) {
      return sendJson(res, 400, { error: 'Thiếu mã cuộc họp.' });
    }

    const { db, FieldValue } = getFirebaseAdmin();
    const meetingRef = db.collection('meetings').doc(String(meetingId));
    const meetingSnap = await meetingRef.get();
    if (!meetingSnap.exists) {
      return sendJson(res, 404, { error: 'Không tìm thấy cuộc họp.' });
    }
    const meeting = meetingSnap.data();

    if (!meeting.enableVoting) {
      return sendJson(res, 403, { error: 'Cuộc họp này chưa bật chức năng Biểu quyết.' });
    }

    const votesCol = meetingRef.collection('votes');
    const isManager = canManageMeeting(user, meeting);

    // ===== 1. LẤY DANH SÁCH NỘI DUNG BIỂU QUYẾT + PHIẾU CỦA CHÍNH NGƯỜI DÙNG =====
    if (action === 'list') {
      const snap = await votesCol.orderBy('createdAt', 'asc').get();
      const myBallotKey = `uid_${user.uid}`;

      const items = await Promise.all(
        snap.docs.map(async (d) => {
          const data = d.data();
          const myBallotSnap = await d.ref.collection('ballots').doc(myBallotKey).get();
          const myBallot = myBallotSnap.exists ? myBallotSnap.data() : null;
          return {
            id: d.id,
            title: data.title || '',
            description: data.description || '',
            options: Array.isArray(data.options) ? data.options : [],
            isSecret: Boolean(data.isSecret),
            status: data.status || 'open',
            counts: data.counts || {},
            totalBallots: Number(data.totalBallots) || 0,
            createdByName: data.createdByName || '',
            createdAtMs: data.createdAt?.toMillis ? data.createdAt.toMillis() : null,
            closedAtMs: data.closedAt?.toMillis ? data.closedAt.toMillis() : null,
            myVote: myBallot
              ? {
                  optionId: myBallot.optionId,
                  optionLabel: myBallot.optionLabel,
                  votedAtMs: myBallot.votedAt?.toMillis ? myBallot.votedAt.toMillis() : null,
                }
              : null,
          };
        })
      );

      return sendJson(res, 200, { votes: items });
    }

    // ===== 2. TẠO NỘI DUNG BIỂU QUYẾT MỚI =====
    if (action === 'create') {
      if (!isManager) {
        return sendJson(res, 403, { error: 'Chỉ Văn phòng / Admin / đơn vị chủ trì mới được tạo nội dung biểu quyết.' });
      }
      if (meeting.paperless?.status === 'closed') {
        return sendJson(res, 403, { error: 'Cuộc họp đã đóng, không thể tạo biểu quyết mới.' });
      }
      const cleanTitle = String(title || '').trim();
      if (!cleanTitle) {
        return sendJson(res, 400, { error: 'Vui lòng nhập tiêu đề / nội dung biểu quyết.' });
      }

      const rawOpts = Array.isArray(options) && options.length >= 2
        ? options
        : ['Tán thành', 'Không tán thành', 'Không ý kiến'];

      const cleanOptions = rawOpts
        .map((o, idx) => ({
          id: `opt_${idx}`,
          label: String(typeof o === 'string' ? o : o?.label || '').trim(),
        }))
        .filter((o) => o.label);

      if (cleanOptions.length < 2) {
        return sendJson(res, 400, { error: 'Cần ít nhất 2 phương án lựa chọn.' });
      }

      const initialCounts = {};
      cleanOptions.forEach((o) => {
        initialCounts[o.id] = 0;
      });

      const voteRef = votesCol.doc();
      await voteRef.set({
        title: cleanTitle,
        description: String(description || '').trim(),
        options: cleanOptions,
        isSecret: Boolean(isSecret),
        status: 'open',
        counts: initialCounts,
        totalBallots: 0,
        createdBy: user.uid,
        createdByName: user.fullName || user.email,
        createdAt: FieldValue.serverTimestamp(),
        closedAt: null,
        closedBy: null,
        updatedAt: FieldValue.serverTimestamp(),
      });

      await writeAuditLog(req, {
        action: 'VOTE_CREATED',
        actor: user,
        targetCollection: 'meetings',
        targetId: meetingId,
        summary: `Tạo biểu quyết (${isSecret ? 'Bỏ phiếu kín' : 'Công khai'}): "${cleanTitle}"`,
        afterData: { voteId: voteRef.id, title: cleanTitle, isSecret: Boolean(isSecret), options: cleanOptions },
      });

      return sendJson(res, 200, { success: true, voteId: voteRef.id });
    }

    // ===== 3. ĐẠI BIỂU NỘI BỘ BỎ PHIẾU (KHÓA CỨNG 1 LẦN / TÀI KHOẢN) =====
    if (action === 'cast') {
      if (!voteId || !optionId) {
        return sendJson(res, 400, { error: 'Thiếu mã nội dung biểu quyết hoặc phương án chọn.' });
      }
      if (meeting.paperless?.status === 'closed') {
        return sendJson(res, 403, { error: 'Cuộc họp đã đóng, không thể bỏ phiếu.' });
      }

      const voteRef = votesCol.doc(String(voteId));
      const ballotRef = voteRef.collection('ballots').doc(`uid_${user.uid}`);

      const txResult = await db.runTransaction(async (tx) => {
        const [vSnap, bSnap] = await Promise.all([tx.get(voteRef), tx.get(ballotRef)]);
        if (!vSnap.exists) return { status: 404, error: 'Không tìm thấy nội dung biểu quyết.' };
        const vData = vSnap.data();
        if (vData.status !== 'open') {
          return { status: 403, error: 'Nội dung biểu quyết này đã chốt kết quả, không thể bỏ phiếu thêm.' };
        }
        if (bSnap.exists) {
          return {
            status: 409,
            code: 'ALREADY_VOTED',
            error: 'Tài khoản của bạn đã bỏ phiếu cho nội dung này rồi (mỗi đại biểu chỉ được bỏ 1 phiếu).',
          };
        }

        const chosenOpt = (vData.options || []).find((o) => o.id === optionId);
        if (!chosenOpt) {
          return { status: 400, error: 'Phương án biểu quyết không hợp lệ.' };
        }

        const nextCounts = { ...(vData.counts || {}) };
        nextCounts[chosenOpt.id] = (Number(nextCounts[chosenOpt.id]) || 0) + 1;

        tx.set(ballotRef, {
          userId: user.uid,
          fullName: user.fullName || user.email,
          title: user.shortTitle || user.fullTitle || '',
          unitName: user.unitName || '',
          optionId: chosenOpt.id,
          optionLabel: chosenOpt.label,
          votedAt: FieldValue.serverTimestamp(),
        });

        tx.update(voteRef, {
          counts: nextCounts,
          totalBallots: (Number(vData.totalBallots) || 0) + 1,
          updatedAt: FieldValue.serverTimestamp(),
        });

        return { status: 200, chosenLabel: chosenOpt.label };
      });

      if (txResult.status !== 200) {
        return sendJson(res, txResult.status, { code: txResult.code, error: txResult.error });
      }

      return sendJson(res, 200, {
        success: true,
        message: `Đã ghi nhận phiếu biểu quyết: "${txResult.chosenLabel}".`,
      });
    }

    // ===== 4. CHỐT KẾT QUẢ / MỞ LẠI BIỂU QUYẾT =====
    if (action === 'toggle_status') {
      if (!isManager) {
        return sendJson(res, 403, { error: 'Chỉ Văn phòng / Admin / đơn vị chủ trì mới được mở hoặc chốt biểu quyết.' });
      }
      if (!voteId) return sendJson(res, 400, { error: 'Thiếu mã nội dung biểu quyết.' });
      const statusVal = nextStatus === 'open' ? 'open' : 'closed';

      const voteRef = votesCol.doc(String(voteId));
      const vSnap = await voteRef.get();
      if (!vSnap.exists) return sendJson(res, 404, { error: 'Không tìm thấy nội dung biểu quyết.' });
      const vData = vSnap.data();

      await voteRef.update({
        status: statusVal,
        closedAt: statusVal === 'closed' ? FieldValue.serverTimestamp() : null,
        closedBy: statusVal === 'closed' ? user.uid : null,
        updatedAt: FieldValue.serverTimestamp(),
      });

      await writeAuditLog(req, {
        action: 'VOTE_STATUS_CHANGED',
        actor: user,
        targetCollection: 'meetings',
        targetId: meetingId,
        summary: `${statusVal === 'closed' ? 'Chốt kết quả' : 'Mở lại'} biểu quyết: "${vData.title}" (${vData.totalBallots || 0} phiếu)`,
        afterData: { voteId, status: statusVal, totalBallots: vData.totalBallots || 0, counts: vData.counts || {} },
      });

      return sendJson(res, 200, { success: true, status: statusVal });
    }

    // ===== 5. XÓA NỘI DUNG BIỂU QUYẾT =====
    if (action === 'delete') {
      if (!isManager) {
        return sendJson(res, 403, { error: 'Chỉ Văn phòng / Admin / đơn vị chủ trì mới được xóa nội dung biểu quyết.' });
      }
      if (!voteId) return sendJson(res, 400, { error: 'Thiếu mã nội dung biểu quyết.' });
      const voteRef = votesCol.doc(String(voteId));
      const vSnap = await voteRef.get();
      if (!vSnap.exists) return sendJson(res, 404, { error: 'Không tìm thấy nội dung biểu quyết.' });
      const vData = vSnap.data();

      // Xóa subcollection ballots trước rồi xóa document vote
      const bSnap = await voteRef.collection('ballots').get();
      const batch = db.batch();
      bSnap.docs.forEach((d) => batch.delete(d.ref));
      batch.delete(voteRef);
      await batch.commit();

      await writeAuditLog(req, {
        action: 'VOTE_DELETED',
        actor: user,
        targetCollection: 'meetings',
        targetId: meetingId,
        summary: `Xóa nội dung biểu quyết: "${vData.title}"`,
        beforeData: { voteId, title: vData.title, totalBallots: vData.totalBallots || 0 },
      });

      return sendJson(res, 200, { success: true });
    }

    // ===== 6. XEM CHI TIẾT NGƯỜI BIỂU QUYẾT (CHỈ BIỂU QUYẾT CÔNG KHAI) =====
    if (action === 'list_ballots') {
      if (!voteId) return sendJson(res, 400, { error: 'Thiếu mã nội dung biểu quyết.' });
      const voteRef = votesCol.doc(String(voteId));
      const vSnap = await voteRef.get();
      if (!vSnap.exists) return sendJson(res, 404, { error: 'Không tìm thấy nội dung biểu quyết.' });
      const vData = vSnap.data();
      if (vData.isSecret) {
        return sendJson(res, 403, {
          error: 'Đây là biểu quyết Bỏ phiếu kín — hệ thống không hiển thị danh tính người bỏ phiếu.',
        });
      }

      const bSnap = await voteRef.collection('ballots').orderBy('votedAt', 'asc').get();
      const ballots = bSnap.docs.map((d) => {
        const b = d.data();
        return {
          id: d.id,
          fullName: b.fullName || '',
          title: b.title || '',
          unitName: b.unitName || '',
          optionId: b.optionId || '',
          optionLabel: b.optionLabel || '',
          votedAtMs: b.votedAt?.toMillis ? b.votedAt.toMillis() : null,
        };
      });

      return sendJson(res, 200, { ballots });
    }

    return sendJson(res, 400, { error: 'Hành động biểu quyết không hợp lệ.' });
  } catch (err) {
    console.error('[meetings/votes]', err);
    return sendJson(res, 500, { error: err.message || 'Lỗi xử lý biểu quyết.' });
  }
}
