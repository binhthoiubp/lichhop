import React, { useEffect, useState } from 'react';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { FileClock, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { db } from '../services/firebase';
import { formatTimestampVn } from '../utils/dateUtils';

const ACTION_LABELS = {
  SETTINGS_UPDATED: 'Cập nhật Cài đặt Hệ thống',
  MASTER_DATA_CHANGED: 'Cập nhật Danh mục chuẩn',
  USER_2FA_ENABLED: 'Kích hoạt 2FA',
  USER_2FA_RESET: 'Đặt lại 2FA',
  USER_PASSWORD_RESET: 'Cấp lại mật khẩu',
  USER_ROLE_CHANGED: 'Tạo/Cập nhật tài khoản',
  WEEKLY_SCHEDULE_CREATED: 'Tạo Lịch tuần',
  WEEKLY_SCHEDULE_UPDATED: 'Sửa Lịch tuần',
  WEEKLY_SCHEDULE_DELETED: 'Xóa Lịch tuần',
  WEEKLY_SCHEDULE_PUBLISHED: 'Duyệt & Khóa Lịch tuần',
  WEEKLY_SCHEDULE_UNLOCKED: 'Mở khóa Lịch tuần',
  WEEKLY_SCHEDULE_CLONED: 'Nhân bản lịch cố định',
  BOOKING_CREATED: 'Đơn vị đăng ký phòng',
  BOOKING_APPROVED: 'Duyệt phòng họp',
  BOOKING_REJECTED: 'Từ chối phòng họp',
  BOOKING_PREEMPTED: 'Thu hồi ưu tiên phòng',
  BOOKING_RELOCATED: 'Điều chuyển phòng',
  BOOKING_CANCELLED: 'Hủy đăng ký phòng',
  DOCUMENT_UPLOADED: 'Tải tài liệu Drive',
  DOCUMENT_DELETED: 'Xóa tài liệu Drive',
  MEETING_CLOSED_DRIVE_REVOKED: 'Đóng họp & Thu hồi Drive',
  ATTENDANCE_EDITED: 'Hiệu chỉnh điểm danh',
  ATTENDANCE_DELETED: 'Xóa lượt điểm danh nhầm',
  ATTENDANCE_LOCKED: 'Chốt sổ điểm danh',
  DOCX_WEEKLY_EXPORTED: 'Xuất Word Lịch tuần',
  DOCX_INVITATION_EXPORTED: 'Xuất Giấy mời Kiểu A',
  ATTENDANCE_EXPORTED: 'Xuất sổ điểm danh',
  VOTE_CREATED: 'Tạo nội dung biểu quyết',
  VOTE_STATUS_CHANGED: 'Mở/Chốt kết quả biểu quyết',
  VOTE_DELETED: 'Xóa nội dung biểu quyết',
};

export default function AuditLogsPage() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionFilter, setActionFilter] = useState('');
  const [keyword, setKeyword] = useState('');

  const loadLogs = async () => {
    setLoading(true);
    try {
      const q = query(collection(db, 'audit_logs'), orderBy('createdAt', 'desc'), limit(200));
      const snap = await getDocs(q);
      setLogs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    } catch (err) {
      console.error('[AuditLogs]', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLogs();
  }, []);

  const filtered = logs.filter((l) => {
    if (actionFilter && l.action !== actionFilter) return false;
    if (keyword.trim()) {
      const kw = keyword.toLowerCase();
      const hay = `${l.actorName} ${l.summary} ${l.reason} ${l.targetId} ${l.action}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <FileClock className="h-5 w-5 text-gov-700" /> Nhật ký Hệ thống Bất biến (Audit Log)
          </h1>
          <p className="text-sm text-slate-500">
            Ghi nhận không thể chỉnh sửa/xóa mọi thao tác trọng yếu (phê duyệt, thu hồi phòng, đóng họp thu hồi Drive, hiệu chỉnh điểm danh, xuất văn bản).
          </p>
        </div>
        <button onClick={loadLogs} className="btn-secondary text-xs">
          <RefreshCw className="h-4 w-4" /> Làm mới (200 bản ghi gần nhất)
        </button>
      </div>

      <div className="card grid grid-cols-1 gap-3 p-3 sm:grid-cols-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            className="input-field pl-9 text-xs"
            placeholder="Tìm theo người thực hiện, nội dung, lý do..."
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </div>
        <select
          className="input-field text-xs"
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
        >
          <option value="">-- Tất cả nhóm hành động --</option>
          {Object.entries(ACTION_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v} ({k})
            </option>
          ))}
        </select>
      </div>

      <div className="card overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
          <thead className="bg-slate-50 font-semibold text-slate-600">
            <tr>
              <th className="px-4 py-3">Thời gian</th>
              <th className="px-4 py-3">Người thực hiện</th>
              <th className="px-4 py-3">Hành động</th>
              <th className="px-4 py-3">Nội dung &amp; Lý do</th>
              <th className="px-4 py-3">IP / Đối tượng</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                  Đang tải Nhật ký Audit Log...
                </td>
              </tr>
            )}
            {!loading && filtered.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                  Không có bản ghi nhật ký phù hợp.
                </td>
              </tr>
            )}
            {!loading &&
              filtered.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50 align-top">
                  <td className="px-4 py-2.5 whitespace-nowrap font-mono text-[11px] text-slate-600">
                    {formatTimestampVn(l.createdAt)}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-slate-900">{l.actorName}</div>
                    <div className="text-[11px] text-slate-500">{l.actorRole}</div>
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-800">
                      <ShieldCheck className="h-3 w-3 text-gov-700" />
                      {ACTION_LABELS[l.action] || l.action}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 space-y-1">
                    <div className="text-slate-900">{l.summary}</div>
                    {l.reason && <div className="text-[11px] italic text-amber-800">Lý do: {l.reason}</div>}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">
                    <div>{l.targetCollection}/{l.targetId?.slice(0, 10)}</div>
                    <div>{l.ipAddress || 'client'}</div>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
