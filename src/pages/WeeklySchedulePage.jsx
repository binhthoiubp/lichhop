import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
} from 'firebase/firestore';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Copy,
  Lock,
  Unlock,
  FileDown,
  Mail,
  FolderOpen,
  Search,
  Edit3,
  Trash2,
  Video,
  MapPin,
  LayoutList,
  Table2,
  User,
  X,
} from 'lucide-react';
import { db } from '../services/firebase';
import { apiRequest } from '../services/apiClient';
import { sortStaffList } from '../utils/staffSort';
import { hasPaperlessMeetingRoom } from '../utils/meetingHelpers';
import { exportWeeklyScheduleDocx } from '../services/docxExporter';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import {
  getIsoWeekKey,
  getWeekDaysFromKey,
  shiftWeekKey,
  SESSION_LABELS,
  SESSION_ORDER,
} from '../utils/dateUtils';
import InvitationExportModal from '../components/InvitationExportModal';

export default function WeeklySchedulePage() {
  const { profile, isLeaderOrAdmin, isOffice } = useAuth();
  const { settings } = useSettings();
  const [weekKey, setWeekKey] = useState(() => getIsoWeekKey(new Date()));
  const [viewMode, setViewMode] = useState('cards'); // 'cards' (trực quan) | 'table' (bảng 6 cột)
  const [weekHeader, setWeekHeader] = useState(null);
  const [meetings, setMeetings] = useState([]);
  const [staff, setStaff] = useState([]);
  const [locations, setLocations] = useState([]);
  const [signers, setSigners] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  const [filterLeader, setFilterLeader] = useState('');
  const [filterLocation, setFilterLocation] = useState('');
  const [keyword, setKeyword] = useState('');

  const [inviteModalMeeting, setInviteModalMeeting] = useState(null);
  const [inviteModalPin, setInviteModalPin] = useState('');

  // Modal Xuất Word Lịch công tác tuần (chọn người ký, số hiệu, ghi chú mở rộng)
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportScheduleNum, setExportScheduleNum] = useState('');
  const [exportSignerId, setExportSignerId] = useState('');
  const [exportFooterNote, setExportFooterNote] = useState('');
  const [exportingWeekly, setExportingWeekly] = useState(false);

  const weekDays = useMemo(() => getWeekDaysFromKey(weekKey), [weekKey]);
  const [yearNum, weekNum] = useMemo(() => {
    const [y, w] = weekKey.split('-W');
    return [Number(y), Number(w)];
  }, [weekKey]);

  const loadWeek = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [hdrSnap, mtgSnap, sSnap, lSnap, sgSnap] = await Promise.all([
        getDoc(doc(db, 'weekly_schedules', weekKey)),
        getDocs(
          query(
            collection(db, 'meetings'),
            where('weekKey', '==', weekKey),
            where('sourceType', '==', 'ubnd_weekly')
          )
        ),
        getDocs(query(collection(db, 'master_staff'), orderBy('order', 'asc'))),
        getDocs(query(collection(db, 'master_locations'), orderBy('order', 'asc'))),
        getDocs(query(collection(db, 'master_signers'), orderBy('order', 'asc'))),
      ]);

      setWeekHeader(hdrSnap.exists() ? hdrSnap.data() : { weekKey, status: 'draft', isLocked: false });
      const list = mtgSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => {
          if (a.date !== b.date) return a.date.localeCompare(b.date);
          const sd = (SESSION_ORDER[a.session] || 9) - (SESSION_ORDER[b.session] || 9);
          if (sd !== 0) return sd;
          return (a.startTimeLabel || '').localeCompare(b.startTimeLabel || '');
        });
      setMeetings(list);
      setStaff(sortStaffList(sSnap.docs.map((d) => ({ id: d.id, ...d.data() }))));
      setLocations(lSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setSigners(sgSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
    } catch (err) {
      setError(err.message || 'Không thể tải lịch tuần.');
    } finally {
      setLoading(false);
    }
  }, [weekKey]);

  useEffect(() => {
    loadWeek();
  }, [loadWeek]);

  const filteredMeetings = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return meetings.filter((m) => {
      if (filterLeader && m.chairStaffId !== filterLeader && !(m.attendeeStaffIds || []).includes(filterLeader)) {
        return false;
      }
      if (filterLocation && m.locationId !== filterLocation) return false;
      if (kw) {
        const hay = `${m.title} ${m.content} ${m.chairName} ${m.attendeesText} ${m.locationName}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [meetings, filterLeader, filterLocation, keyword]);

  const isLocked = Boolean(weekHeader?.isLocked);

  const handleTogglePublishLock = async (lockNext) => {
    setError('');
    setInfoMsg('');
    try {
      await apiRequest('/api/schedules/publish', {
        method: 'POST',
        body: {
          action: 'toggle_lock',
          weekKey,
          year: yearNum,
          weekNumber: weekNum,
          startDate: weekDays[0].iso,
          endDate: weekDays[6].iso,
          lockNext,
        },
      });
      setInfoMsg(lockNext ? 'Đã duyệt, khóa Lịch tuần & ghi Audit Log.' : 'Đã mở khóa Lịch tuần & ghi Audit Log.');
      await loadWeek();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCloneFixed = async () => {
    const nextWk = shiftWeekKey(weekKey, 1);
    if (!window.confirm(`Nhân bản lịch cố định từ tuần ${weekKey} sang tuần ${nextWk}?`)) return;
    setError('');
    setInfoMsg('');
    try {
      const res = await apiRequest('/api/schedules/clone-fixed', {
        method: 'POST',
        body: { sourceWeekKey: weekKey, targetWeekKey: nextWk },
      });
      setInfoMsg(`Đã nhân bản ${res.clonedCount} lịch cố định sang tuần ${nextWk}.`);
    } catch (err) {
      setError(err.message);
    }
  };

  const openExportWeeklyModal = () => {
    setExportScheduleNum(`${weekNum}/LCT-UBND`);
    setExportSignerId(signers[0]?.id || '');
    setExportFooterNote(weekHeader?.footerNote || '');
    setExportModalOpen(true);
  };

  const handleConfirmExportWeeklyWord = async (e) => {
    e.preventDefault();
    setExportingWeekly(true);
    setError('');
    try {
      // Lưu ghi chú mở rộng của tuần nếu có thay đổi và chưa khóa (hoặc là LĐ VP/Admin)
      if (exportFooterNote !== (weekHeader?.footerNote || '') && (!isLocked || isLeaderOrAdmin)) {
        await apiRequest('/api/schedules/publish', {
          method: 'POST',
          body: { action: 'save_note', weekKey, year: yearNum, weekNumber: weekNum, footerNote: exportFooterNote },
        }).catch(() => {});
      }

      const phonesMap = {};
      if (isOffice) {
        const privSnap = await getDocs(collection(db, 'master_staff_private'));
        privSnap.forEach((d) => {
          phonesMap[d.id] = d.data().phone || '';
        });
      }

      const selectedSigner = signers.find((s) => s.id === exportSignerId) || signers[0] || null;
      await exportWeeklyScheduleDocx({
        weekKey,
        weekHeader: { ...(weekHeader || {}), footerNote: exportFooterNote },
        meetings,
        settings,
        signer: selectedSigner,
        staffPhonesMap: phonesMap,
        scheduleNumber: exportScheduleNum.trim() || '.../LCT-UBND',
        actor: profile,
      });
      setExportModalOpen(false);
    } catch (err) {
      setError(err.message || 'Lỗi xuất file Word.');
    } finally {
      setExportingWeekly(false);
    }
  };

  const handleDeleteMeeting = async (m) => {
    if (!window.confirm(`Xóa "${m.title}"?`)) return;
    try {
      await apiRequest('/api/schedules/save', {
        method: 'POST',
        body: { action: 'delete', meetingId: m.id },
      });
      await loadWeek();
    } catch (err) {
      setError(err.message);
    }
  };

  const openInvitationModal = async (m) => {
    let pin = '';
    try {
      const secSnap = await getDoc(doc(db, 'meeting_secrets', m.id));
      if (secSnap.exists()) pin = secSnap.data().pinCode || '';
    } catch {
      // ignore
    }
    setInviteModalPin(pin);
    setInviteModalMeeting(m);
  };

  return (
    <div className="space-y-4">
      {/* Thanh điều hướng tuần & nút hành động gọn */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white shadow-sm">
            <button onClick={() => setWeekKey((k) => shiftWeekKey(k, -1))} className="p-2 text-slate-600 hover:bg-slate-50">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              onClick={() => setWeekKey(getIsoWeekKey(new Date()))}
              className="border-x border-slate-100 px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-50"
            >
              Tuần {weekNum}/{yearNum}
            </button>
            <button onClick={() => setWeekKey((k) => shiftWeekKey(k, 1))} className="p-2 text-slate-600 hover:bg-slate-50">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <span className="text-xs font-medium text-slate-500">
            {weekDays[0].vnDate} – {weekDays[6].vnDate}
          </span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
              isLocked ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
            }`}
          >
            {isLocked ? 'Đã khóa' : 'Dự thảo'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Chuyển đổi dạng Thẻ trực quan / Bảng 6 cột */}
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5">
            <button
              onClick={() => setViewMode('cards')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                viewMode === 'cards' ? 'bg-gov-700 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
              title="Xem dạng thẻ trực quan"
            >
              <LayoutList className="h-3.5 w-3.5" /> Thẻ
            </button>
            <button
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                viewMode === 'table' ? 'bg-gov-700 text-white' : 'text-slate-600 hover:bg-slate-50'
              }`}
              title="Xem dạng bảng 6 cột"
            >
              <Table2 className="h-3.5 w-3.5" /> Bảng
            </button>
          </div>

          {isOffice && (!isLocked || isLeaderOrAdmin) && (
            <Link to={`/weekly-schedule/new?weekKey=${weekKey}`} className="btn-primary py-2 text-xs">
              <Plus className="h-4 w-4" /> Thêm lịch
            </Link>
          )}
          {isOffice && (
            <button onClick={handleCloneFixed} className="btn-secondary py-2 text-xs" title="Nhân bản lịch cố định sang tuần sau">
              <Copy className="h-3.5 w-3.5" /> Nhân bản
            </button>
          )}
          {isOffice && (
            <button onClick={openExportWeeklyModal} className="btn-secondary py-2 text-xs text-gov-800">
              <FileDown className="h-3.5 w-3.5" /> Xuất Word
            </button>
          )}
          {isLeaderOrAdmin && (
            <button
              onClick={() => handleTogglePublishLock(!isLocked)}
              className={`py-2 text-xs ${isLocked ? 'btn-secondary' : 'btn-primary bg-emerald-700 hover:bg-emerald-800'}`}
            >
              {isLocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
              {isLocked ? 'Mở khóa' : 'Duyệt & Khóa'}
            </button>
          )}
        </div>
      </div>

      {error && <div className="rounded-xl bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700">{error}</div>}
      {infoMsg && <div className="rounded-xl bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">{infoMsg}</div>}

      {/* Bộ lọc gọn */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            className="input-field py-2 pl-9 text-xs"
            placeholder="Tìm nội dung, thành phần..."
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </div>
        <select className="input-field py-2 text-xs" value={filterLeader} onChange={(e) => setFilterLeader(e.target.value)}>
          <option value="">Tất cả Lãnh đạo</option>
          {staff.filter((s) => s.isLeader).map((s) => (
            <option key={s.id} value={s.id}>
              {s.shortTitle} {s.fullName}
            </option>
          ))}
        </select>
        <select className="input-field py-2 text-xs" value={filterLocation} onChange={(e) => setFilterLocation(e.target.value)}>
          <option value="">Tất cả Phòng họp</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </div>

      {/* CHẾ ĐỘ 1: THẺ TRỰC QUAN THEO NGÀY (MẶC ĐỊNH) */}
      {viewMode === 'cards' && (
        <div className="space-y-3">
          {loading && <div className="card p-8 text-center text-xs text-slate-400">Đang tải lịch tuần...</div>}
          {!loading &&
            weekDays.map((day) => {
              const dayItems = filteredMeetings.filter((m) => m.date === day.iso);
              return (
                <div key={day.iso} className="card overflow-hidden">
                  <div
                    className={`flex items-center justify-between border-b border-slate-100 px-4 py-2.5 ${
                      day.isWeekend ? 'bg-slate-100/70' : 'bg-slate-50/80'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-extrabold text-slate-900">{day.weekday}</span>
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-500 border border-slate-200">
                        {day.vnDate}
                      </span>
                    </div>
                    <span className="text-[11px] font-semibold text-slate-400">
                      {dayItems.length > 0 ? `${dayItems.length} lịch` : 'Trống'}
                    </span>
                  </div>

                  {dayItems.length === 0 ? (
                    <div className="px-4 py-3 text-xs text-slate-400">Không có lịch họp</div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {dayItems.map((m) => (
                        <div
                          key={m.id}
                          className="flex flex-col gap-3 p-4 transition hover:bg-slate-50/70 md:flex-row md:items-center md:justify-between"
                        >
                          <div className="flex items-start gap-3.5 min-w-0">
                            <div className="w-20 shrink-0 rounded-xl bg-gov-50 px-2 py-2 text-center">
                              <div className="text-[10px] font-bold uppercase text-gov-600">
                                {SESSION_LABELS[m.session]}
                              </div>
                              <div className="text-sm font-extrabold text-gov-900">{m.startTimeLabel}</div>
                            </div>

                            <div className="min-w-0 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {m.recordType === 'weekend_duty' && (
                                  <span className="rounded-full bg-purple-100 px-2 py-0.5 text-[11px] font-bold text-purple-800">
                                    Trực cuối tuần
                                  </span>
                                )}
                                {m.recordType === 'saturday_tthc' && (
                                  <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[11px] font-bold text-teal-800">
                                    Sáng T7 TTHC
                                  </span>
                                )}
                                {m.isFixedTemplate && (
                                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                                    Cố định
                                  </span>
                                )}
                              </div>

                              <div className="text-sm font-bold text-slate-900">{m.title}</div>

                              {Array.isArray(m.subItems) && m.subItems.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                  {m.subItems.map((si, idx) => (
                                    <span
                                      key={idx}
                                      className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] text-slate-700"
                                    >
                                      <strong>{si.timeLabel}</strong> {si.content}
                                    </span>
                                  ))}
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                                {m.chairName && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 font-medium">
                                    <User className="h-3 w-3 text-slate-500" />
                                    {m.chairShortTitle} {m.chairName}
                                  </span>
                                )}
                                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 font-medium">
                                  {m.meetingFormat === 'online' ? (
                                    <Video className="h-3 w-3 text-blue-600" />
                                  ) : (
                                    <MapPin className="h-3 w-3 text-gov-700" />
                                  )}
                                  {m.locationName || '—'}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {hasPaperlessMeetingRoom(m) && (
                              <Link to={`/meetings/${m.id}`} className="btn-primary py-1.5 px-3 text-xs">
                                <FolderOpen className="h-3.5 w-3.5" /> Vào họp
                              </Link>
                            )}
                            {isOffice && m.recordType === 'meeting' && (
                              <button
                                onClick={() => openInvitationModal(m)}
                                className="btn-secondary py-1.5 px-2.5 text-xs"
                                title="Xuất Giấy mời Kiểu A"
                              >
                                <Mail className="h-3.5 w-3.5" /> Giấy mời
                              </button>
                            )}
                            {isOffice && (!isLocked || isLeaderOrAdmin) && (
                              <>
                                <Link
                                  to={`/weekly-schedule/edit/${m.id}`}
                                  className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-100"
                                  title="Sửa"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </Link>
                                <button
                                  onClick={() => handleDeleteMeeting(m)}
                                  className="rounded-xl border border-red-200 p-2 text-red-600 hover:bg-red-50"
                                  title="Xóa"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      )}

      {/* CHẾ ĐỘ 2: BẢNG 6 CỘT (XEM TRƯỚC THỂ THỨC WORD) */}
      {viewMode === 'table' && (
        <div className="card overflow-x-auto">
          <table className="min-w-[920px] w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 font-bold text-slate-700">
              <tr>
                <th className="w-32 px-3 py-3">Ngày</th>
                <th className="px-3 py-3">NỘI DUNG</th>
                <th className="w-36 px-3 py-3">Chủ trì</th>
                <th className="w-48 px-3 py-3">Thành phần</th>
                <th className="w-40 px-3 py-3">Địa điểm</th>
                <th className="w-36 px-3 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {weekDays.map((day) => {
                const dayItems = filteredMeetings.filter((m) => m.date === day.iso);
                if (dayItems.length === 0) {
                  return (
                    <tr key={day.iso}>
                      <td className="px-3 py-3 font-bold text-slate-800">
                        {day.weekday} <div className="font-normal text-slate-400">{day.vnDate}</div>
                      </td>
                      <td colSpan={5} className="px-3 py-3 text-slate-400">—</td>
                    </tr>
                  );
                }
                return dayItems.map((m, idx) => (
                  <tr key={m.id} className="hover:bg-slate-50 align-top">
                    {idx === 0 && (
                      <td rowSpan={dayItems.length} className="border-r border-slate-100 bg-slate-50/50 px-3 py-3 font-bold">
                        {day.weekday}
                        <div className="font-normal text-slate-400">{day.vnDate}</div>
                      </td>
                    )}
                    <td className="px-3 py-3">
                      <span className="font-bold text-gov-800">{m.startTimeLabel}:</span> {m.title}
                    </td>
                    <td className="px-3 py-3">{m.chairName || '—'}</td>
                    <td className="px-3 py-3 text-slate-600">{m.attendeesText || '—'}</td>
                    <td className="px-3 py-3">{m.locationName || '—'}</td>
                    <td className="px-3 py-3 text-right space-x-1">
                      {hasPaperlessMeetingRoom(m) && (
                        <Link to={`/meetings/${m.id}`} className="font-bold text-gov-700 hover:underline">
                          Vào họp
                        </Link>
                      )}
                    </td>
                  </tr>
                ));
              })}
            </tbody>
          </table>
        </div>
      )}

      <InvitationExportModal
        open={Boolean(inviteModalMeeting)}
        onClose={() => setInviteModalMeeting(null)}
        meeting={inviteModalMeeting}
        meetingPin={inviteModalPin}
      />

      {/* Modal Xuất Word Lịch công tác tuần */}
      {exportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <form onSubmit={handleConfirmExportWeeklyWord} className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">Xuất Word Lịch tuần {weekNum}/{yearNum}</h3>
              <button type="button" onClick={() => setExportModalOpen(false)} className="rounded-xl p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-semibold text-slate-700">Số hiệu Lịch công tác tuần</label>
                <input
                  className="input-field"
                  placeholder="Để trống nếu Văn thư đóng số sau"
                  value={exportScheduleNum}
                  onChange={(e) => setExportScheduleNum(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700">Thẩm quyền ký Lịch tuần</label>
                <select
                  className="input-field"
                  value={exportSignerId}
                  onChange={(e) => setExportSignerId(e.target.value)}
                >
                  {signers.length === 0 && <option value="">Mặc định (TL. Chủ tịch - Chánh Văn phòng)</option>}
                  {signers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label} — {s.signerFullName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700">Ghi chú mở rộng cuối tuần (mỗi dòng 1 mục)</label>
                <textarea
                  rows={3}
                  className="input-field"
                  placeholder="In ngay dưới bảng 6 cột..."
                  value={exportFooterNote}
                  onChange={(e) => setExportFooterNote(e.target.value)}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setExportModalOpen(false)} className="btn-secondary py-2 text-xs">
                Hủy
              </button>
              <button type="submit" disabled={exportingWeekly} className="btn-primary py-2 text-xs">
                <FileDown className="h-4 w-4" /> {exportingWeekly ? 'Đang xuất...' : 'Tải file .docx'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
