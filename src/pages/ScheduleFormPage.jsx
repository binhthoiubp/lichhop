import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { collection, doc, getDoc, getDocs, orderBy, query } from 'firebase/firestore';
import {
  ArrowLeft,
  Plus,
  Trash2,
  Save,
  AlertTriangle,
  ShieldAlert,
  MapPin,
  Video,
  CalendarDays,
  ShieldCheck,
  Briefcase,
} from 'lucide-react';
import { db } from '../services/firebase';
import { apiRequest } from '../services/apiClient';
import { sortStaffList } from '../utils/staffSort';
import { useSettings } from '../contexts/SettingsContext';
import VnDateInput from '../components/VnDateInput';
import VnTimeInput from '../components/VnTimeInput';
import {
  buildVnIsoDateTime,
  formatTimeHHgmm,
  getIsoWeekKey,
  getWeekDaysFromKey,
  inferSessionFromTime,
  parseHHgmmToHHmm,
} from '../utils/dateUtils';

const OTHER_LOCATION_VALUE = '__OTHER__';

export default function ScheduleFormPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { settings } = useSettings();

  const initialWeekKey = searchParams.get('weekKey') || getIsoWeekKey(new Date());
  const defaultMonday = getWeekDaysFromKey(initialWeekKey)[0].iso;

  const [staff, setStaff] = useState([]);
  const [locations, setLocations] = useState([]);
  const [units, setUnits] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [roomConflicts, setRoomConflicts] = useState([]);
  const [leaderWarning, setLeaderWarning] = useState(null);
  const [overrideReason, setOverrideReason] = useState('');

  const [form, setForm] = useState({
    recordType: 'meeting',
    date: defaultMonday,
    startTimeHHmm: '08:00',
    endTimeHHmm: '11:00',
    session: 'morning',
    title: '',
    content: '',
    subItems: [],
    meetingFormat: 'in_person', // Chỉ 2 hình thức: 'in_person' | 'online'
    locationId: '',
    customLocationName: '',
    customLocationAddress: '',
    onlinePlatform: 'Google Meet',
    onlineUrl: '',
    onlineMeetingId: '',
    onlinePasscode: '',
    delegateDocLinks: [{ title: '', url: '' }],
    guestDocUrl: '',
    enableMeetingRoom: false,
    enableAttendance: false,
    enableVoting: false,
    chairStaffId: '',
    attendeeStaffIds: [],
    attendeeUnitIds: [],
    attendeesText: '',
    allowAllInternalDocs: false,
    isFixedTemplate: false,
    note: '',
    // Lịch trực cuối tuần (đã lọc chặt theo nhóm chức vụ)
    wdUbndLeaderId: '',
    wdVpLeaderId: '',
    wdNcthIds: [],
    wdNcthCustomText: '',
    // Sáng T7 TTHC (chỉ Lãnh đạo & Chuyên viên Văn phòng hoặc TTPVHCC)
    tthcSigningLeaderId: '',
    tthcReceivingStaffIds: [],
    tthcVpCustomText: '',
    tthcTtpvhccCustomText: '',
  });

  useEffect(() => {
    (async () => {
      try {
        const [sSnap, lSnap, uSnap] = await Promise.all([
          getDocs(query(collection(db, 'master_staff'), orderBy('order', 'asc'))),
          getDocs(query(collection(db, 'master_locations'), orderBy('order', 'asc'))),
          getDocs(query(collection(db, 'master_units'), orderBy('order', 'asc'))),
        ]);
        const sList = sortStaffList(sSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
        const lList = lSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const uList = uSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setStaff(sList);
        setLocations(lList);
        setUnits(uList);

        if (id) {
          const mSnap = await getDoc(doc(db, 'meetings', id));
          if (mSnap.exists()) {
            const m = mSnap.data();
            const isCustomLocation = m.meetingFormat !== 'online' && !m.locationId && Boolean(m.locationName);
            setForm((prev) => ({
              ...prev,
              recordType: m.recordType || 'meeting',
              date: m.date,
              startTimeHHmm: parseHHgmmToHHmm(m.startTimeLabel),
              endTimeHHmm: parseHHgmmToHHmm(m.endTimeLabel),
              session: m.session || 'morning',
              title: m.title || '',
              content: m.content || '',
              subItems: m.subItems || [],
              meetingFormat: m.meetingFormat === 'online' ? 'online' : 'in_person',
              locationId: isCustomLocation ? OTHER_LOCATION_VALUE : m.locationId || '',
              customLocationName: isCustomLocation ? m.locationName || '' : '',
              customLocationAddress: isCustomLocation ? m.locationAddress || '' : '',
              onlinePlatform: m.onlineInfo?.platform || 'Google Meet',
              onlineUrl: m.onlineInfo?.meetingUrl || '',
              onlineMeetingId: m.onlineInfo?.meetingId || '',
              onlinePasscode: m.onlineInfo?.passcode || '',
              delegateDocLinks:
                Array.isArray(m.delegateDocLinks) && m.delegateDocLinks.length > 0
                  ? m.delegateDocLinks.map((d) => ({ title: d.title || '', url: d.url || '' }))
                  : m.delegateDocUrl
                  ? [{ title: 'Tài liệu cuộc họp', url: m.delegateDocUrl }]
                  : [{ title: '', url: '' }],
              guestDocUrl: m.guestDocUrl || '',
              enableMeetingRoom:
                typeof m.enableMeetingRoom === 'boolean'
                  ? m.enableMeetingRoom
                  : m.meetingFormat === 'online' || m.locationType === 'internal_room',
              enableAttendance: typeof m.enableAttendance === 'boolean' ? m.enableAttendance : true,
              enableVoting: Boolean(m.enableVoting),
              chairStaffId: m.chairStaffId || '',
              attendeeStaffIds: m.attendeeStaffIds || [],
              attendeeUnitIds: m.attendeeUnitIds || [],
              attendeesText: m.attendeesText || '',
              allowAllInternalDocs: Boolean(m.allowAllInternalDocs),
              isFixedTemplate: Boolean(m.isFixedTemplate),
              note: m.note || '',
              wdUbndLeaderId: m.weekendDuty?.ubndLeaderId || '',
              wdVpLeaderId: m.weekendDuty?.vpLeaderId || '',
              wdNcthIds: (m.weekendDuty?.ncthDisplayList || []).map((x) => x.staffId).filter(Boolean),
              wdNcthCustomText:
                m.weekendDuty?.ncthCustomText ||
                (m.weekendDuty?.ncthDisplayList || [])
                  .filter((x) => !x.staffId && x.name)
                  .map((x) => x.name)
                  .join(', '),
              tthcSigningLeaderId: m.saturdayTthc?.signingLeaderId || '',
              tthcReceivingStaffIds: (m.saturdayTthc?.receivingStaffList || []).map((x) => x.staffId).filter(Boolean),
              tthcVpCustomText:
                m.saturdayTthc?.vpCustomText ||
                (m.saturdayTthc?.receivingStaffList || [])
                  .filter((x) => !x.staffId && x.name && (x.unitName || '').includes('Văn phòng'))
                  .map((x) => x.name)
                  .join(', '),
              tthcTtpvhccCustomText:
                m.saturdayTthc?.ttpvhccCustomText ||
                (m.saturdayTthc?.receivingStaffList || [])
                  .filter((x) => !x.staffId && x.name && (x.unitName || '').includes('TTPVHCC'))
                  .map((x) => x.name)
                  .join(', '),
            }));
          }
        }
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  // Lọc chặt danh sách cán bộ theo nhóm chức vụ (hỗ trợ cả cán bộ đã gắn đúng đơn vị VP / TTPVHCC)
  const unitCodeById = useMemo(() => {
    const map = {};
    units.forEach((u) => {
      map[u.id] = String(u.code || '').trim().toUpperCase();
    });
    return map;
  }, [units]);

  const ubndLeaders = useMemo(() => staff.filter((s) => s.staffGroup === 'ubnd_leader'), [staff]);
  const vpLeaders = useMemo(() => staff.filter((s) => s.staffGroup === 'vp_leader'), [staff]);
  const ttpvhccLeaders = useMemo(() => staff.filter((s) => s.staffGroup === 'ttpvhcc_leader'), [staff]);
  const vpStaffList = useMemo(
    () =>
      staff.filter((s) => {
        if (s.staffGroup === 'ncth_vp_staff') return true;
        if (['ubnd_leader', 'vp_leader', 'ttpvhcc_leader'].includes(s.staffGroup)) return false;
        const uCode = unitCodeById[s.unitId] || '';
        const uName = String(s.unitName || '').toLowerCase();
        return uCode === 'VP' || uName.includes('văn phòng');
      }),
    [staff, unitCodeById]
  );
  const ttpvhccStaffList = useMemo(
    () =>
      staff.filter((s) => {
        if (s.staffGroup === 'ttpvhcc_staff') return true;
        if (['ubnd_leader', 'vp_leader', 'ttpvhcc_leader'].includes(s.staffGroup)) return false;
        const uCode = unitCodeById[s.unitId] || '';
        const uName = String(s.unitName || '').toLowerCase();
        return uCode === 'TTPVHCC' || uName.includes('hành chính công') || uName.includes('ttpvhcc');
      }),
    [staff, unitCodeById]
  );

  const addSubItem = () =>
    setForm((f) => ({
      ...f,
      subItems: [...f.subItems, { timeLabel: formatTimeHHgmm(f.startTimeHHmm), content: '', presenter: '' }],
    }));

  const updateSubItem = (idx, field, val) =>
    setForm((f) => ({
      ...f,
      subItems: f.subItems.map((si, i) => (i === idx ? { ...si, [field]: val } : si)),
    }));

  const removeSubItem = (idx) =>
    setForm((f) => ({ ...f, subItems: f.subItems.filter((_, i) => i !== idx) }));

  const addDelegateDoc = () =>
    setForm((f) => ({ ...f, delegateDocLinks: [...f.delegateDocLinks, { title: '', url: '' }] }));

  const updateDelegateDoc = (idx, field, val) =>
    setForm((f) => ({
      ...f,
      delegateDocLinks: f.delegateDocLinks.map((item, i) => (i === idx ? { ...item, [field]: val } : item)),
    }));

  const removeDelegateDoc = (idx) =>
    setForm((f) => {
      const next = f.delegateDocLinks.filter((_, i) => i !== idx);
      return { ...f, delegateDocLinks: next.length > 0 ? next : [{ title: '', url: '' }] };
    });

  const toggleMulti = (field, itemId) => {
    setForm((f) => {
      const list = f[field] || [];
      return {
        ...f,
        [field]: list.includes(itemId) ? list.filter((x) => x !== itemId) : [...list, itemId],
      };
    });
  };

  const submitForm = async (confirmLeaderOverride = false) => {
    setSaving(true);
    setError('');
    setRoomConflicts([]);
    if (!confirmLeaderOverride) setLeaderWarning(null);

    try {
      const dateObj = new Date(`${form.date}T08:00:00+07:00`);
      const weekKey = getIsoWeekKey(dateObj);
      const isOtherLocation = form.locationId === OTHER_LOCATION_VALUE;
      const loc = isOtherLocation ? null : locations.find((l) => l.id === form.locationId);
      const chair = staff.find((s) => s.id === form.chairStaffId);

      if (form.recordType === 'meeting' && form.meetingFormat === 'in_person') {
        if (!isOtherLocation && !loc) {
          setError('Vui lòng chọn phòng họp/địa điểm hoặc chọn "Khác" để tự nhập.');
          setSaving(false);
          return;
        }
        if (isOtherLocation && !form.customLocationName.trim()) {
          setError('Vui lòng nhập tên địa điểm khác.');
          setSaving(false);
          return;
        }
      }

      // Lịch trực cuối tuần
      const splitCustomNames = (raw) =>
        String(raw || '')
          .split(/[,;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean);

      let weekendDuty = null;
      if (form.recordType === 'weekend_duty') {
        const ubndL = staff.find((s) => s.id === form.wdUbndLeaderId);
        const vpL = staff.find((s) => s.id === form.wdVpLeaderId);
        const ncthFromMaster = form.wdNcthIds
          .map((sid) => staff.find((x) => x.id === sid))
          .filter(Boolean)
          .map((s) => ({ staffId: s.id, name: s.fullName, title: s.shortTitle }));
        const ncthCustom = splitCustomNames(form.wdNcthCustomText).map((name) => ({
          staffId: null,
          name,
          title: 'CV. VP',
        }));
        weekendDuty = {
          ubndLeaderId: ubndL?.id || null,
          ubndLeaderName: ubndL?.fullName || '',
          ubndLeaderTitle: ubndL?.shortTitle || '',
          vpLeaderId: vpL?.id || null,
          vpLeaderName: vpL?.fullName || '',
          vpLeaderTitle: vpL?.shortTitle || '',
          ncthDisplayList: [...ncthFromMaster, ...ncthCustom],
          ncthCustomText: form.wdNcthCustomText.trim(),
        };
      }

      // Sáng Thứ Bảy giải quyết TTHC (chỉ VP hoặc TTPVHCC — hỗ trợ chọn danh mục + nhập tay trực tiếp)
      let saturdayTthc = null;
      if (form.recordType === 'saturday_tthc') {
        const signL = staff.find((s) => s.id === form.tthcSigningLeaderId);
        const receivingFromMaster = form.tthcReceivingStaffIds
          .map((sid) => staff.find((x) => x.id === sid))
          .filter(Boolean)
          .map((s) => ({
            staffId: s.id,
            name: s.fullName,
            unitName:
              s.staffGroup === 'ttpvhcc_staff' || unitCodeById[s.unitId] === 'TTPVHCC'
                ? 'TTPVHCC'
                : 'Văn phòng HĐND&UBND',
          }));
        const vpCustomList = splitCustomNames(form.tthcVpCustomText).map((name) => ({
          staffId: null,
          name,
          unitName: 'Văn phòng HĐND&UBND',
        }));
        const ttpvhccCustomList = splitCustomNames(form.tthcTtpvhccCustomText).map((name) => ({
          staffId: null,
          name,
          unitName: 'TTPVHCC',
        }));
        saturdayTthc = {
          signingLeaderId: signL?.id || null,
          signingLeaderName: signL?.fullName || '',
          signingLeaderTitle: signL?.shortTitle || '',
          signingLeaderUnit: signL?.staffGroup === 'ttpvhcc_leader' ? 'TTPVHCC' : 'Văn phòng HĐND&UBND',
          receivingStaffList: [...receivingFromMaster, ...vpCustomList, ...ttpvhccCustomList],
          vpCustomText: form.tthcVpCustomText.trim(),
          ttpvhccCustomText: form.tthcTtpvhccCustomText.trim(),
        };
      }

      const payload = {
        weekKey,
        date: form.date,
        session: form.session,
        recordType: form.recordType,
        startIso: buildVnIsoDateTime(form.date, form.startTimeHHmm),
        endIso: buildVnIsoDateTime(form.date, form.endTimeHHmm),
        startTimeLabel: formatTimeHHgmm(form.startTimeHHmm),
        endTimeLabel: formatTimeHHgmm(form.endTimeHHmm),
        title:
          form.title.trim() ||
          (form.recordType === 'weekend_duty'
            ? 'Trực lãnh đạo và tổ NCTH cuối tuần'
            : form.recordType === 'saturday_tthc'
              ? 'Làm việc sáng Thứ Bảy giải quyết TTHC'
              : ''),
        content: form.content,
        subItems: form.subItems.filter((si) => si.content.trim()),
        meetingFormat: form.recordType === 'meeting' ? form.meetingFormat : 'in_person',
        locationId: form.meetingFormat === 'online' || isOtherLocation ? null : loc?.id || null,
        locationName:
          form.meetingFormat === 'online'
            ? 'Họp trực tuyến'
            : isOtherLocation
              ? form.customLocationName.trim()
              : loc?.name || '',
        locationType:
          form.meetingFormat === 'online'
            ? 'online'
            : isOtherLocation
              ? 'external_location'
              : loc?.type || 'internal_room',
        locationAddress:
          form.meetingFormat === 'online'
            ? ''
            : isOtherLocation
              ? form.customLocationAddress.trim()
              : loc?.address || settings.defaultAddress || '',
        onlineInfo:
          form.meetingFormat === 'online'
            ? {
                platform: form.onlinePlatform,
                meetingUrl: form.onlineUrl.trim(),
                meetingId: form.onlineMeetingId.trim(),
                passcode: form.onlinePasscode.trim(),
              }
            : null,
        delegateDocLinks:
          form.recordType === 'meeting'
            ? form.delegateDocLinks
                .map((d, idx) => ({
                  title: String(d.title || '').trim() || `Tài liệu ${idx + 1}`,
                  url: String(d.url || '').trim(),
                }))
                .filter((d) => d.url)
            : [],
        delegateDocUrl:
          form.recordType === 'meeting'
            ? String(form.delegateDocLinks.find((d) => String(d.url || '').trim())?.url || '').trim()
            : '',
        guestDocUrl: form.recordType === 'meeting' ? form.guestDocUrl.trim() : '',
        enableMeetingRoom: form.recordType === 'meeting' ? Boolean(form.enableMeetingRoom) : false,
        enableAttendance:
          form.recordType === 'meeting' && form.enableMeetingRoom ? Boolean(form.enableAttendance) : false,
        enableVoting:
          form.recordType === 'meeting' && form.enableMeetingRoom ? Boolean(form.enableVoting) : false,
        chairStaffId: chair?.id || null,
        chairName: chair?.fullName || '',
        chairShortTitle: chair?.shortTitle || '',
        chairFullTitle: chair?.fullTitle || '',
        attendeeStaffIds: form.attendeeStaffIds,
        attendeeUnitIds: form.attendeeUnitIds,
        attendeesText: form.attendeesText,
        allowAllInternalDocs: form.allowAllInternalDocs,
        weekendDuty,
        saturdayTthc,
        isFixedTemplate: form.isFixedTemplate,
        note: form.note,
        leaderConflictOverride: confirmLeaderOverride
          ? { confirmed: true, reason: overrideReason || 'Văn phòng xác nhận ngoại lệ' }
          : null,
      };

      await apiRequest('/api/schedules/save', {
        method: 'POST',
        body: { action: 'upsert', meetingId: id || null, payload },
      });

      navigate('/weekly-schedule');
    } catch (err) {
      if (err.code === 'ROOM_CONFLICT') {
        setRoomConflicts(err.conflicts || []);
        setError(err.message);
      } else if (err.code === 'LEADER_CONFLICT_WARNING') {
        setLeaderWarning(err.conflicts || []);
      } else {
        setError(err.message || 'Không thể lưu bản ghi lịch tuần.');
      }
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="p-8 text-center text-xs text-slate-400">Đang tải...</div>;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <button
            onClick={() => navigate('/weekly-schedule')}
            className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-gov-700 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Quay lại Lịch tuần
          </button>
          <h1 className="text-xl font-extrabold text-slate-900">
            {id ? 'Sửa bản ghi Lịch tuần' : 'Thêm mới Lịch tuần'}
          </h1>
        </div>
      </div>

      {roomConflicts.length > 0 && (
        <div className="rounded-2xl border-2 border-red-300 bg-red-50 p-4 text-xs text-red-900 space-y-2">
          <div className="flex items-center gap-2 font-bold text-red-800">
            <ShieldAlert className="h-5 w-5" /> CHẶN CỨNG: Trùng Phòng họp nội bộ
          </div>
          <ul className="list-disc pl-5 space-y-1">
            {roomConflicts.map((c) => (
              <li key={c.id}>
                <strong>{c.locationName}</strong> ({c.timeRange}): {c.title} — <em>{c.ownerUnitName}</em>
              </li>
            ))}
          </ul>
        </div>
      )}

      {leaderWarning && (
        <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-3">
          <div className="flex items-center gap-2 font-bold text-amber-900">
            <AlertTriangle className="h-5 w-5" /> CẢNH BÁO MỀM: Trùng lịch Lãnh đạo
          </div>
          <ul className="list-disc pl-5 space-y-1">
            {leaderWarning.map((c) => (
              <li key={c.id}>
                <strong>{c.timeRange}:</strong> {c.title} (Chủ trì: {c.chairName || '—'})
              </li>
            ))}
          </ul>
          <input
            className="input-field bg-white"
            placeholder="Lý do xác nhận ngoại lệ..."
            value={overrideReason}
            onChange={(e) => setOverrideReason(e.target.value)}
          />
          <div className="flex gap-2">
            <button type="button" onClick={() => setLeaderWarning(null)} className="btn-secondary text-xs">
              Đổi giờ
            </button>
            <button type="button" disabled={saving} onClick={() => submitForm(true)} className="btn-primary bg-amber-700 hover:bg-amber-800 text-xs">
              Xác nhận ngoại lệ &amp; Lưu
            </button>
          </div>
        </div>
      )}

      {error && roomConflicts.length === 0 && (
        <div className="rounded-xl bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">{error}</div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitForm(false);
        }}
        className="card space-y-5 p-6 text-sm"
      >
        {/* 3 Loại bản ghi dạng thẻ chọn trực quan */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {[
            { id: 'meeting', label: 'Cuộc họp / Sự kiện', icon: CalendarDays },
            { id: 'weekend_duty', label: 'Lịch trực cuối tuần', icon: ShieldCheck },
            { id: 'saturday_tthc', label: 'Sáng T7 giải quyết TTHC', icon: Briefcase },
          ].map((rt) => {
            const Icon = rt.icon;
            const active = form.recordType === rt.id;
            return (
              <button
                key={rt.id}
                type="button"
                onClick={() => setForm({ ...form, recordType: rt.id })}
                className={`flex items-center justify-center gap-2 rounded-xl border py-3 text-xs font-bold transition ${
                  active
                    ? 'border-gov-600 bg-gov-50 text-gov-800 shadow-sm'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-4 w-4" /> {rt.label}
              </button>
            );
          })}
        </div>

        {/* Ngày & Khung giờ */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Ngày (dd/mm/yyyy) *</label>
            <VnDateInput
              required
              value={form.date}
              onChange={(iso) => setForm({ ...form, date: iso })}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Từ giờ (24g) *</label>
            <VnTimeInput
              required
              value={form.startTimeHHmm}
              onChange={(hhmm) =>
                setForm({ ...form, startTimeHHmm: hhmm, session: inferSessionFromTime(hhmm) })
              }
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Đến giờ (24g) *</label>
            <VnTimeInput
              required
              value={form.endTimeHHmm}
              onChange={(hhmm) => setForm({ ...form, endTimeHHmm: hhmm })}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Buổi</label>
            <select
              className="input-field"
              value={form.session}
              onChange={(e) => setForm({ ...form, session: e.target.value })}
            >
              <option value="morning">Sáng</option>
              <option value="afternoon">Chiều</option>
              <option value="evening">Tối</option>
            </select>
          </div>
        </div>

        <div className="space-y-3">
          <input
            required
            className="input-field"
            placeholder="Tiêu đề / Tên cuộc họp *"
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
          <textarea
            rows={2}
            className="input-field"
            placeholder="Nội dung chi tiết (tùy chọn)"
            value={form.content}
            onChange={(e) => setForm({ ...form, content: e.target.value })}
          />
        </div>

        {/* ===== LOẠI 1: CUỘC HỌP / SỰ KIỆN ===== */}
        {form.recordType === 'meeting' && (
          <>
            {/* Chỉ 2 Hình thức họp: Trực tiếp | Trực tuyến */}
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { id: 'in_person', label: 'Họp Trực tiếp', icon: MapPin },
                  { id: 'online', label: 'Họp Trực tuyến', icon: Video },
                ].map((fmt) => {
                  const Icon = fmt.icon;
                  const active = form.meetingFormat === fmt.id;
                  return (
                    <button
                      key={fmt.id}
                      type="button"
                      onClick={() => setForm({ ...form, meetingFormat: fmt.id })}
                      className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold transition ${
                        active
                          ? 'border-gov-600 bg-gov-50 text-gov-800'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="h-4 w-4" /> {fmt.label}
                    </button>
                  );
                })}
              </div>

              {/* Địa điểm Trực tiếp: Chọn danh mục HOẶC Khác (tự nhập) */}
              {form.meetingFormat === 'in_person' ? (
                <div className="space-y-2.5 rounded-2xl bg-slate-50 p-4 border border-slate-200">
                  <select
                    required
                    className="input-field"
                    value={form.locationId}
                    onChange={(e) => setForm({ ...form, locationId: e.target.value })}
                  >
                    <option value="">-- Chọn Phòng họp / Địa điểm --</option>
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} ({l.type === 'internal_room' ? 'Phòng nội bộ' : 'Địa điểm ngoài'})
                      </option>
                    ))}
                    <option value={OTHER_LOCATION_VALUE}>Khác (Tự nhập địa điểm)...</option>
                  </select>

                  {form.locationId === OTHER_LOCATION_VALUE && (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <input
                        required
                        className="input-field bg-white"
                        placeholder="Nhập tên địa điểm khác *"
                        value={form.customLocationName}
                        onChange={(e) => setForm({ ...form, customLocationName: e.target.value })}
                      />
                      <input
                        className="input-field bg-white"
                        placeholder="Địa chỉ chi tiết (in Giấy mời)"
                        value={form.customLocationAddress}
                        onChange={(e) => setForm({ ...form, customLocationAddress: e.target.value })}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 rounded-2xl border border-blue-200 bg-blue-50/50 p-4 sm:grid-cols-2">
                  <input
                    className="input-field bg-white"
                    value={form.onlinePlatform}
                    onChange={(e) => setForm({ ...form, onlinePlatform: e.target.value })}
                    placeholder="Nền tảng (Google Meet / Zoom)"
                  />
                  <input
                    type="url"
                    required
                    className="input-field bg-white"
                    value={form.onlineUrl}
                    onChange={(e) => setForm({ ...form, onlineUrl: e.target.value })}
                    placeholder="Link họp trực tuyến *"
                  />
                  <input
                    className="input-field bg-white"
                    value={form.onlineMeetingId}
                    onChange={(e) => setForm({ ...form, onlineMeetingId: e.target.value })}
                    placeholder="Meeting ID (tùy chọn)"
                  />
                  <input
                    className="input-field bg-white"
                    value={form.onlinePasscode}
                    onChange={(e) => setForm({ ...form, onlinePasscode: e.target.value })}
                    placeholder="Mật khẩu (tùy chọn)"
                  />
                </div>
              )}
            </div>

            {/* Link tài liệu cuộc họp: Nhiều tài liệu cho Đại biểu xem trực tiếp + 1 link duy nhất cho Khách mời (tạo Mã QR) */}
            <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-4">
              {/* Phần A: Nhiều tài liệu dành cho Đại biểu nội bộ */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-gov-900">
                      Tài liệu dành cho Đại biểu nội bộ (Nhiều tài liệu — Xem trực tiếp)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Có thể thêm nhiều tài liệu (Báo cáo, Tờ trình, Phụ lục...). Để trống nếu chưa có.
                    </div>
                  </div>
                  <button type="button" onClick={addDelegateDoc} className="btn-secondary py-1 px-2.5 text-xs">
                    <Plus className="h-3.5 w-3.5" /> Thêm tài liệu
                  </button>
                </div>

                <div className="space-y-2">
                  {form.delegateDocLinks.map((docLink, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2">
                      <input
                        className="input-field col-span-12 bg-white sm:col-span-4"
                        placeholder={`Tên tài liệu ${idx + 1} (VD: Báo cáo KTXH...)`}
                        value={docLink.title}
                        onChange={(e) => updateDelegateDoc(idx, 'title', e.target.value)}
                      />
                      <input
                        type="url"
                        className="input-field col-span-10 bg-white sm:col-span-7"
                        placeholder="Link tài liệu (https://drive.google.com/...)"
                        value={docLink.url}
                        onChange={(e) => updateDelegateDoc(idx, 'url', e.target.value)}
                      />
                      <button
                        type="button"
                        onClick={() => removeDelegateDoc(idx)}
                        className="col-span-2 sm:col-span-1 flex items-center justify-center rounded-xl text-red-600 hover:bg-red-50"
                        title="Xóa dòng tài liệu"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Phần B: 1 Link duy nhất chứa toàn bộ tài liệu cho Khách mời */}
              <div className="border-t border-slate-200 pt-3">
                <label className="mb-1 block text-xs font-bold text-emerald-900">
                  Link duy nhất dành cho Khách mời ngoài (Chứa tất cả dữ liệu → Tự tạo Mã QR)
                </label>
                <input
                  type="url"
                  className="input-field bg-white"
                  placeholder="https://drive.google.com/drive/folders/... (1 link duy nhất, hệ thống tự sinh Mã QR cho khách mời)"
                  value={form.guestDocUrl}
                  onChange={(e) => setForm({ ...form, guestDocUrl: e.target.value })}
                />
              </div>
            </div>

            {/* Tùy chọn Phòng họp không giấy: Vào họp -> Điểm danh / Biểu quyết */}
            <div className="space-y-3 rounded-2xl border border-gov-200 bg-gov-50/50 p-4">
              <label className="flex cursor-pointer items-center gap-2.5 text-xs font-extrabold text-gov-900">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300 text-gov-700"
                  checked={form.enableMeetingRoom}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setForm({
                      ...form,
                      enableMeetingRoom: checked,
                      enableAttendance: checked ? form.enableAttendance : false,
                      enableVoting: checked ? form.enableVoting : false,
                    });
                  }}
                />
                <span>Mở Phòng họp không giấy (Hiện nút &quot;Vào họp&quot; trên Lịch tuần)</span>
              </label>

              {form.enableMeetingRoom ? (
                <div className="ml-6 flex flex-wrap items-center gap-5 border-t border-gov-200/70 pt-2.5 text-xs font-semibold text-slate-700">
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-slate-300 text-gov-700"
                      checked={form.enableAttendance}
                      onChange={(e) => setForm({ ...form, enableAttendance: e.target.checked })}
                    />
                    <span>Bật Điểm danh (QR động 30s / Trực tuyến)</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-slate-300 text-gov-700"
                      checked={form.enableVoting}
                      onChange={(e) => setForm({ ...form, enableVoting: e.target.checked })}
                    />
                    <span>Bật Biểu quyết trực tuyến (Đại biểu nội bộ)</span>
                  </label>
                </div>
              ) : (
                <div className="ml-6 text-[11px] text-slate-500">
                  Chưa tích chọn: lịch này chỉ hiển thị trên Lịch công tác tuần và không hiện nút &quot;Vào họp&quot;.
                </div>
              )}
            </div>

            {/* Tiểu mục báo cáo con */}
            <div className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">Khung giờ báo cáo con (tùy chọn)</span>
                <button type="button" onClick={addSubItem} className="btn-secondary py-1 px-2.5 text-xs">
                  <Plus className="h-3.5 w-3.5" /> Thêm giờ con
                </button>
              </div>
              {form.subItems.map((si, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2">
                  <input
                    className="input-field col-span-3 sm:col-span-2"
                    placeholder="14g30"
                    value={si.timeLabel}
                    onChange={(e) => updateSubItem(idx, 'timeLabel', e.target.value)}
                  />
                  <input
                    className="input-field col-span-9 sm:col-span-6"
                    placeholder="Nội dung báo cáo"
                    value={si.content}
                    onChange={(e) => updateSubItem(idx, 'content', e.target.value)}
                  />
                  <input
                    className="input-field col-span-10 sm:col-span-3"
                    placeholder="Đơn vị báo cáo"
                    value={si.presenter}
                    onChange={(e) => updateSubItem(idx, 'presenter', e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => removeSubItem(idx)}
                    className="col-span-2 sm:col-span-1 flex items-center justify-center rounded-xl text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>

            {/* Chủ trì & Thành phần */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <select
                className="input-field"
                value={form.chairStaffId}
                onChange={(e) => setForm({ ...form, chairStaffId: e.target.value })}
              >
                <option value="">-- Chọn Lãnh đạo chủ trì --</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.shortTitle} — {s.fullName}
                  </option>
                ))}
              </select>
              <input
                className="input-field"
                placeholder="Thành phần tham dự (in Lịch tuần)"
                value={form.attendeesText}
                onChange={(e) => setForm({ ...form, attendeesText: e.target.value })}
              />
            </div>

            {/* Phân quyền xem Tài liệu nội bộ */}
            <div className="space-y-2 rounded-2xl border border-slate-200 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-700">Thành phần xem Tài liệu nội bộ &amp; Check trùng Lãnh đạo</span>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-gov-800">
                  <input
                    type="checkbox"
                    checked={form.allowAllInternalDocs}
                    onChange={(e) => setForm({ ...form, allowAllInternalDocs: e.target.checked })}
                  />
                  Mở cho toàn bộ nội bộ
                </label>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="max-h-32 overflow-y-auto rounded-xl border border-slate-200 p-2.5 space-y-1 text-xs">
                  {staff.map((s) => (
                    <label key={s.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={form.attendeeStaffIds.includes(s.id)}
                        onChange={() => toggleMulti('attendeeStaffIds', s.id)}
                      />
                      <span>
                        {s.shortTitle} {s.fullName}
                      </span>
                    </label>
                  ))}
                </div>
                <div className="max-h-32 overflow-y-auto rounded-xl border border-slate-200 p-2.5 space-y-1 text-xs">
                  {units.map((u) => (
                    <label key={u.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={form.attendeeUnitIds.includes(u.id)}
                        onChange={() => toggleMulti('attendeeUnitIds', u.id)}
                      />
                      <span>{u.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}

        {/* ===== LOẠI 2: LỊCH TRỰC CUỐI TUẦN (ĐÃ LỌC CHẶT LÃNH ĐẠO UBND & LÃNH ĐẠO VP) ===== */}
        {form.recordType === 'weekend_duty' && (
          <div className="grid grid-cols-1 gap-4 rounded-2xl border border-purple-200 bg-purple-50/50 p-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-purple-900">
                Trực Lãnh đạo UBND phường ({ubndLeaders.length})
              </label>
              <select
                className="input-field bg-white"
                value={form.wdUbndLeaderId}
                onChange={(e) => setForm({ ...form, wdUbndLeaderId: e.target.value })}
              >
                <option value="">-- Chọn Lãnh đạo UBND phường --</option>
                {ubndLeaders.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.shortTitle} {s.fullName} ({s.phoneMasked || 'Chưa có SĐT'})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-purple-900">
                Trực Lãnh đạo Văn phòng ({vpLeaders.length})
              </label>
              <select
                className="input-field bg-white"
                value={form.wdVpLeaderId}
                onChange={(e) => setForm({ ...form, wdVpLeaderId: e.target.value })}
              >
                <option value="">-- Chọn Lãnh đạo Văn phòng --</option>
                {vpLeaders.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.shortTitle} {s.fullName} ({s.phoneMasked || 'Chưa có SĐT'})
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2 space-y-2">
              <div className="text-xs font-bold text-purple-900">
                Tổ NCTH / Chuyên viên Văn phòng trực ({vpStaffList.length})
              </div>
              {vpStaffList.length > 0 && (
                <div className="grid max-h-32 grid-cols-1 gap-1.5 overflow-y-auto rounded-xl border border-purple-200 bg-white p-3 text-xs sm:grid-cols-2">
                  {vpStaffList.map((s) => (
                    <label key={s.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={form.wdNcthIds.includes(s.id)}
                        onChange={() => toggleMulti('wdNcthIds', s.id)}
                      />
                      <span>
                        {s.fullName} ({s.phoneMasked || '—'})
                      </span>
                    </label>
                  ))}
                </div>
              )}
              <input
                className="input-field bg-white text-xs"
                placeholder="Nhập thêm / nhập tay chuyên viên trực Tổ NCTH (cách nhau bằng dấu phẩy)..."
                value={form.wdNcthCustomText}
                onChange={(e) => setForm({ ...form, wdNcthCustomText: e.target.value })}
              />
            </div>
          </div>
        )}

        {/* ===== LOẠI 3: SÁNG T7 GIẢI QUYẾT TTHC (CHỈ VĂN PHÒNG HOẶC TTPVHCC) ===== */}
        {form.recordType === 'saturday_tthc' && (
          <div className="space-y-4 rounded-2xl border border-teal-200 bg-teal-50/50 p-4">
            <div>
              <label className="mb-1 block text-xs font-bold text-teal-900">
                Lãnh đạo trực ký hồ sơ (Chỉ Văn phòng hoặc TTPVHCC)
              </label>
              <select
                className="input-field bg-white"
                value={form.tthcSigningLeaderId}
                onChange={(e) => setForm({ ...form, tthcSigningLeaderId: e.target.value })}
              >
                <option value="">-- Chọn Lãnh đạo trực ký --</option>
                <optgroup label="Lãnh đạo Văn phòng HĐND&UBND">
                  {vpLeaders.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.shortTitle} {s.fullName}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Lãnh đạo Trung tâm Phục vụ Hành chính công">
                  {ttpvhccLeaders.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.shortTitle} {s.fullName}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div>
              <div className="mb-1.5 text-xs font-bold text-teal-900">
                Chuyên viên tiếp nhận &amp; trả kết quả (Chỉ Văn phòng hoặc TTPVHCC)
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-teal-200 bg-white p-3 space-y-2 text-xs">
                  <div className="font-bold text-slate-700">Văn phòng HĐND&amp;UBND</div>
                  {vpStaffList.length > 0 && (
                    <div className="max-h-32 overflow-y-auto space-y-1.5">
                      {vpStaffList.map((s) => (
                        <label key={s.id} className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={form.tthcReceivingStaffIds.includes(s.id)}
                            onChange={() => toggleMulti('tthcReceivingStaffIds', s.id)}
                          />
                          <span>{s.fullName}</span>
                        </label>
                      ))}
                    </div>
                  )}
                  <textarea
                    rows={2}
                    className="input-field bg-slate-50/60 py-2 text-xs"
                    placeholder="Nhập trực tiếp chuyên viên VP (VD: Đ/c Nguyễn Văn A, Đ/c Trần Thị B)..."
                    value={form.tthcVpCustomText}
                    onChange={(e) => setForm({ ...form, tthcVpCustomText: e.target.value })}
                  />
                </div>

                <div className="rounded-xl border border-teal-200 bg-white p-3 space-y-2 text-xs">
                  <div className="font-bold text-slate-700">Trung tâm Phục vụ Hành chính công</div>
                  {ttpvhccStaffList.length > 0 && (
                    <div className="max-h-32 overflow-y-auto space-y-1.5">
                      {ttpvhccStaffList.map((s) => (
                        <label key={s.id} className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={form.tthcReceivingStaffIds.includes(s.id)}
                            onChange={() => toggleMulti('tthcReceivingStaffIds', s.id)}
                          />
                          <span>{s.fullName}</span>
                        </label>
                      ))}
                    </div>
                  )}
                  <textarea
                    rows={2}
                    className="input-field bg-slate-50/60 py-2 text-xs"
                    placeholder="Nhập trực tiếp chuyên viên TTPVHCC (VD: Đ/c Lê Thị C, Đ/c Phạm Văn D)..."
                    value={form.tthcTtpvhccCustomText}
                    onChange={(e) => setForm({ ...form, tthcTtpvhccCustomText: e.target.value })}
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <input
            className="input-field"
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
            placeholder="Ghi chú (Cột 6 Lịch tuần)"
          />
          <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={form.isFixedTemplate}
              onChange={(e) => setForm({ ...form, isFixedTemplate: e.target.checked })}
            />
            Đánh dấu Lịch cố định (nhân bản tuần sau)
          </label>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <button type="button" onClick={() => navigate('/weekly-schedule')} className="btn-secondary">
            Hủy
          </button>
          <button type="submit" disabled={saving} className="btn-primary">
            <Save className="h-4 w-4" /> {saving ? 'Đang lưu...' : 'Lưu lịch tuần'}
          </button>
        </div>
      </form>
    </div>
  );
}
