import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { collection, getDocs, orderBy, query, where } from 'firebase/firestore';
import {
  DoorOpen,
  Plus,
  CheckCircle2,
  XCircle,
  ArrowRightLeft,
  ShieldAlert,
  FolderOpen,
  Calendar,
  X,
  Users,
  Clock,
  Ban,
} from 'lucide-react';
import { db } from '../services/firebase';
import { apiRequest } from '../services/apiClient';
import { useAuth } from '../contexts/AuthContext';
import {
  buildVnIsoDateTime,
  formatDateVn,
  formatTimeHHgmm,
  getIsoWeekKey,
  getTodayIsoVn,
  inferSessionFromTime,
} from '../utils/dateUtils';
import VnDateInput from '../components/VnDateInput';
import VnTimeInput from '../components/VnTimeInput';

const STATUS_BADGES = {
  pending: { label: 'Chờ duyệt', cls: 'bg-amber-100 text-amber-800' },
  approved: { label: 'Đã duyệt', cls: 'bg-emerald-100 text-emerald-800' },
  relocated: { label: 'Đã điều chuyển', cls: 'bg-blue-100 text-blue-800' },
  preempted: { label: 'Đã thu hồi (UBND)', cls: 'bg-red-100 text-red-800' },
  rejected: { label: 'Từ chối', cls: 'bg-slate-200 text-slate-700' },
  cancelled: { label: 'Đã hủy trả phòng', cls: 'bg-slate-100 text-slate-500' },
};

export default function RoomBookingsPage() {
  const { profile, isLeaderOrAdmin, isUnitUser } = useAuth();
  const [rooms, setRooms] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [allRoomSlots, setAllRoomSlots] = useState([]); // Toàn bộ lịch chiếm phòng (cả UBND lẫn Đơn vị) để né giờ bận
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  // Bộ lọc nhanh theo Trạng thái & Phòng họp
  const [filterStatus, setFilterStatus] = useState('');
  const [filterRoomId, setFilterRoomId] = useState('');

  const [form, setForm] = useState({
    date: getTodayIsoVn(),
    startTimeHHmm: '08:30',
    endTimeHHmm: '10:30',
    locationId: '',
    title: '',
    chairName: '',
    attendeesText: '',
  });
  const [submitting, setSubmitting] = useState(false);

  const [relocateTarget, setRelocateTarget] = useState(null);
  const [relocateRoomId, setRelocateRoomId] = useState('');
  const [relocateReason, setRelocateReason] = useState('Ưu tiên phòng cho lịch đột xuất Thường trực UBND');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [lSnap, allMtgSnap] = await Promise.all([
        getDocs(query(collection(db, 'master_locations'), orderBy('order', 'asc'))),
        getDocs(collection(db, 'meetings')),
      ]);

      const internalRooms = lSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter((r) => r.type === 'internal_room');
      setRooms(internalRooms);
      if (internalRooms.length > 0 && !form.locationId) {
        setForm((prev) => ({ ...prev, locationId: internalRooms[0].id }));
      }

      const allMeetings = allMtgSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

      // Các khung giờ đang chiếm phòng nội bộ (cả UBND lẫn Đơn vị)
      setAllRoomSlots(
        allMeetings.filter(
          (m) =>
            m.locationType === 'internal_room' &&
            ['approved', 'relocated', 'pending'].includes(m.bookingStatus)
        )
      );

      setBookings(
        allMeetings
          .filter((m) => m.sourceType === 'unit_booking')
          .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Khung giờ đã kín của đúng Phòng + Ngày đang chọn trong Modal
  const busySlotsForSelectedRoomDate = useMemo(() => {
    if (!form.locationId || !form.date) return [];
    return allRoomSlots
      .filter((m) => m.locationId === form.locationId && m.date === form.date)
      .sort((a, b) => (a.startTimeLabel || '').localeCompare(b.startTimeLabel || ''));
  }, [allRoomSlots, form.locationId, form.date]);

  const handleCreateBooking = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    setSuccess('');
    try {
      const roomObj = rooms.find((r) => r.id === form.locationId);
      const weekKey = getIsoWeekKey(new Date(`${form.date}T08:00:00+07:00`));
      await apiRequest('/api/bookings/create', {
        method: 'POST',
        body: {
          weekKey,
          date: form.date,
          session: inferSessionFromTime(form.startTimeHHmm),
          startIso: buildVnIsoDateTime(form.date, form.startTimeHHmm),
          endIso: buildVnIsoDateTime(form.date, form.endTimeHHmm),
          startTimeLabel: formatTimeHHgmm(form.startTimeHHmm),
          endTimeLabel: formatTimeHHgmm(form.endTimeHHmm),
          title: form.title,
          meetingFormat: 'in_person',
          locationId: form.locationId,
          locationName: roomObj?.name || '',
          locationAddress: roomObj?.address || '',
          onlineInfo: null,
          chairName: form.chairName || profile?.fullName,
          attendeesText: form.attendeesText,
        },
      });
      setSuccess('Đã gửi yêu cầu mượn phòng (chờ Lãnh đạo Văn phòng duyệt).');
      setForm((prev) => ({ ...prev, title: '', attendeesText: '' }));
      setCreateOpen(false);
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminAction = async (bookingId, action, extra = {}) => {
    setError('');
    setSuccess('');
    try {
      await apiRequest('/api/bookings/action', {
        method: 'POST',
        body: { bookingId, action, ...extra },
      });
      setSuccess('Đã cập nhật trạng thái phòng & ghi Audit Log.');
      setRelocateTarget(null);
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const visibleBookings = useMemo(() => {
    return bookings.filter((b) => {
      if (isUnitUser && b.ownerUnitId !== profile?.unitId) return false;
      if (filterStatus && b.bookingStatus !== filterStatus) return false;
      if (filterRoomId && b.locationId !== filterRoomId) return false;
      return true;
    });
  }, [bookings, isUnitUser, profile, filterStatus, filterRoomId]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900">Phòng họp nội bộ</h1>
          <p className="text-xs text-slate-500">Lịch đặt riêng của đơn vị — tách biệt khỏi file Word Lịch tuần UBND</p>
        </div>
        <button onClick={() => setCreateOpen(true)} className="btn-primary text-xs">
          <Plus className="h-4 w-4" /> Đăng ký mượn phòng
        </button>
      </div>

      {/* Dải thẻ Phòng họp nội bộ */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {rooms.map((r) => {
          const activeCount = bookings.filter(
            (b) => b.locationId === r.id && ['pending', 'approved', 'relocated'].includes(b.bookingStatus)
          ).length;
          const isSelected = filterRoomId === r.id;
          return (
            <button
              key={r.id}
              type="button"
              onClick={() => setFilterRoomId(isSelected ? '' : r.id)}
              className={`card flex items-center justify-between p-4 text-left transition ${
                isSelected ? 'border-gov-600 bg-gov-50/70 ring-1 ring-gov-500' : 'hover:border-slate-300'
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gov-50 text-gov-700">
                  <DoorOpen className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900">{r.name}</div>
                  <div className="inline-flex items-center gap-1 text-xs text-slate-500">
                    <Users className="h-3 w-3" /> {r.capacity || 30} chỗ
                  </div>
                </div>
              </div>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700">
                {activeCount} lịch
              </span>
            </button>
          );
        })}
      </div>

      {/* Thanh lọc nhanh theo Trạng thái & Phòng họp */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: '', label: 'Tất cả' },
          { id: 'pending', label: 'Chờ duyệt' },
          { id: 'approved', label: 'Đã duyệt' },
          { id: 'relocated', label: 'Đã điều chuyển' },
          { id: 'preempted', label: 'Đã thu hồi' },
          { id: 'cancelled', label: 'Đã hủy trả phòng' },
        ].map((st) => (
          <button
            key={st.id}
            onClick={() => setFilterStatus(st.id)}
            className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
              filterStatus === st.id
                ? 'bg-gov-700 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            {st.label}
          </button>
        ))}
        {filterRoomId && (
          <button
            onClick={() => setFilterRoomId('')}
            className="ml-auto text-xs font-semibold text-gov-700 hover:underline"
          >
            Bỏ lọc phòng
          </button>
        )}
      </div>

      {error && <div className="rounded-xl bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">{error}</div>}
      {success && <div className="rounded-xl bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">{success}</div>}

      {/* Danh sách đơn dạng Thẻ trực quan */}
      <div className="space-y-3">
        {loading && <div className="card p-8 text-center text-xs text-slate-400">Đang tải...</div>}
        {!loading && visibleBookings.length === 0 && (
          <div className="card p-10 text-center text-xs text-slate-400">Không có đơn đăng ký phòng phù hợp.</div>
        )}
        {!loading &&
          visibleBookings.map((b) => {
            const badge = STATUS_BADGES[b.bookingStatus] || { label: b.bookingStatus, cls: 'bg-slate-100 text-slate-700' };
            const canOpenRoom = b.bookingStatus === 'approved' || b.bookingStatus === 'relocated';
            const canUnitCancel =
              (b.ownerUnitId === profile?.unitId || isLeaderOrAdmin) &&
              ['pending', 'approved', 'relocated'].includes(b.bookingStatus);

            return (
              <div key={b.id} className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className={`rounded-full px-2.5 py-0.5 font-bold ${badge.cls}`}>{badge.label}</span>
                    <span className="font-bold text-gov-800">{b.ownerUnitName}</span>
                  </div>
                  <div className="text-sm font-bold text-slate-900">{b.title}</div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold">
                      <DoorOpen className="h-3 w-3 text-gov-700" /> {b.locationName}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 font-medium">
                      <Calendar className="h-3 w-3" /> {formatDateVn(b.date)} • {b.startTimeLabel}–{b.endTimeLabel}
                    </span>
                  </div>
                  {b.preemptionInfo?.reason && (
                    <div className="inline-block rounded-lg bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700">
                      Lý do: {b.preemptionInfo.reason}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {canOpenRoom && (
                    <Link to={`/meetings/${b.id}`} className="btn-primary py-1.5 px-3 text-xs">
                      <FolderOpen className="h-3.5 w-3.5" /> Vào họp
                    </Link>
                  )}
                  {isLeaderOrAdmin && b.bookingStatus === 'pending' && (
                    <>
                      <button
                        onClick={() => handleAdminAction(b.id, 'approve')}
                        className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Duyệt
                      </button>
                      <button
                        onClick={() => {
                          const r = window.prompt('Lý do từ chối:');
                          if (r) handleAdminAction(b.id, 'reject', { reason: r });
                        }}
                        className="btn-secondary py-1.5 px-3 text-xs"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Từ chối
                      </button>
                    </>
                  )}
                  {isLeaderOrAdmin && canOpenRoom && (
                    <>
                      <button
                        onClick={() => {
                          setRelocateTarget(b);
                          setRelocateRoomId(rooms.find((r) => r.id !== b.locationId)?.id || '');
                        }}
                        className="btn-secondary py-1.5 px-2.5 text-xs text-blue-700"
                      >
                        <ArrowRightLeft className="h-3.5 w-3.5" /> Đổi phòng
                      </button>
                      <button
                        onClick={() => {
                          const r = window.prompt('Lý do thu hồi ưu tiên:', 'Ưu tiên lịch đột xuất Thường trực UBND');
                          if (r) handleAdminAction(b.id, 'preempt', { reason: r });
                        }}
                        className="btn-secondary py-1.5 px-2.5 text-xs text-red-700 border-red-200 hover:bg-red-50"
                      >
                        <ShieldAlert className="h-3.5 w-3.5" /> Thu hồi
                      </button>
                    </>
                  )}
                  {canUnitCancel && (
                    <button
                      onClick={() => {
                        const isApproved = b.bookingStatus === 'approved' || b.bookingStatus === 'relocated';
                        const r = isApproved
                          ? window.prompt('Nhập lý do hủy trả phòng đã duyệt (ghi Audit Log):', 'Đơn vị hoãn cuộc họp')
                          : window.confirm('Xác nhận hủy đơn đăng ký phòng này?')
                            ? 'Đơn vị tự hủy trước khi duyệt'
                            : null;
                        if (r) handleAdminAction(b.id, 'cancel', { reason: r });
                      }}
                      className="btn-secondary py-1.5 px-2.5 text-xs text-slate-600 hover:bg-slate-100"
                    >
                      <Ban className="h-3.5 w-3.5" /> {canOpenRoom ? 'Hủy trả phòng' : 'Hủy đơn'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
      </div>

      {/* Modal Đăng ký mượn phòng (Kèm hiển thị Khung giờ đã kín của Phòng + Ngày đang chọn) */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <form onSubmit={handleCreateBooking} className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">Đăng ký mượn Phòng họp</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <input
                  required
                  className="input-field"
                  placeholder="Tên cuộc họp *"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                />
              </div>
              <select
                required
                className="input-field"
                value={form.locationId}
                onChange={(e) => setForm({ ...form, locationId: e.target.value })}
              >
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <VnDateInput
                required
                value={form.date}
                onChange={(iso) => setForm({ ...form, date: iso })}
              />

              {/* Khung giờ đã kín ngay khi chọn Phòng + Ngày */}
              <div className="col-span-2 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold text-slate-700">
                  <Clock className="h-3.5 w-3.5 text-gov-700" />
                  Khung giờ đã có lịch ({formatDateVn(form.date)}):
                </div>
                {busySlotsForSelectedRoomDate.length === 0 ? (
                  <div className="text-emerald-700 font-semibold">Phòng hiện đang trống cả ngày.</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {busySlotsForSelectedRoomDate.map((slot) => (
                      <span
                        key={slot.id}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-50 border border-red-200 px-2 py-1 text-[11px] font-semibold text-red-800"
                      >
                        {slot.startTimeLabel}–{slot.endTimeLabel} ({slot.sourceType === 'ubnd_weekly' ? 'UBND' : slot.ownerUnitName})
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-500">Từ giờ (24g) *</label>
                <VnTimeInput
                  required
                  value={form.startTimeHHmm}
                  onChange={(hhmm) => setForm({ ...form, startTimeHHmm: hhmm })}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-500">Đến giờ (24g) *</label>
                <VnTimeInput
                  required
                  value={form.endTimeHHmm}
                  onChange={(hhmm) => setForm({ ...form, endTimeHHmm: hhmm })}
                />
              </div>
              <input
                className="input-field col-span-2"
                placeholder="Người chủ trì đơn vị"
                value={form.chairName}
                onChange={(e) => setForm({ ...form, chairName: e.target.value })}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCreateOpen(false)} className="btn-secondary text-xs">
                Hủy
              </button>
              <button type="submit" disabled={submitting} className="btn-primary text-xs">
                {submitting ? 'Đang gửi...' : 'Gửi yêu cầu'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Điều chuyển phòng */}
      {relocateTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-extrabold text-slate-900">Điều chuyển phòng họp</h3>
            <select className="input-field" value={relocateRoomId} onChange={(e) => setRelocateRoomId(e.target.value)}>
              <option value="">Chọn phòng mới</option>
              {rooms
                .filter((r) => r.id !== relocateTarget.locationId)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
            </select>
            <input
              className="input-field"
              placeholder="Lý do điều chuyển *"
              value={relocateReason}
              onChange={(e) => setRelocateReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setRelocateTarget(null)} className="btn-secondary text-xs">
                Hủy
              </button>
              <button
                disabled={!relocateRoomId || !relocateReason.trim()}
                onClick={() =>
                  handleAdminAction(relocateTarget.id, 'relocate', {
                    newLocationId: relocateRoomId,
                    reason: relocateReason,
                  })
                }
                className="btn-primary text-xs"
              >
                Xác nhận
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
