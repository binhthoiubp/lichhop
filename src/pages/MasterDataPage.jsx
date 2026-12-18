import React, { useEffect, useState } from 'react';
import { collection, getDocs, orderBy, query } from 'firebase/firestore';
import { Database, Plus, Trash2, Eye, EyeOff, Edit3, Save, X, ArrowUp, ArrowDown, ArrowUpDown } from 'lucide-react';
import { db } from '../services/firebase';
import { apiRequest } from '../services/apiClient';
import { useAuth } from '../contexts/AuthContext';
import { isValidVnPhone10 } from '../utils/phoneMask';
import { sortStaffList, sortStaffByHierarchyOnly } from '../utils/staffSort';

const normalizeKey = (str) => String(str || '').trim().replace(/\s+/g, ' ').toLowerCase();

const STAFF_GROUP_LABELS = {
  ubnd_leader: 'Lãnh đạo UBND phường',
  vp_leader: 'Lãnh đạo Văn phòng',
  ttpvhcc_leader: 'Lãnh đạo TTPVHCC',
  ncth_vp_staff: 'Chuyên viên Văn phòng (Tổ NCTH)',
  ttpvhcc_staff: 'Chuyên viên TTPVHCC',
  other_unit: 'Phòng chuyên môn khác',
};

const EMPTY_STAFF = { fullName: '', shortTitle: '', fullTitle: '', unitId: '', staffGroup: 'other_unit', phone: '', isLeader: false, order: '' };
const EMPTY_LOC = { name: '', type: 'internal_room', address: '', capacity: 30, order: 10 };
const EMPTY_UNIT = { code: '', name: '', shortName: '', order: 10 };
const EMPTY_SIGNER = { label: '', headingLinesText: 'TL. CHỦ TỊCH\nCHÁNH VĂN PHÒNG', signerFullName: '', order: 10 };

export default function MasterDataPage() {
  const { isAdmin, isOffice } = useAuth();
  const [tab, setTab] = useState('staff');
  const [staff, setStaff] = useState([]);
  const [privatePhones, setPrivatePhones] = useState({});
  const [showPhones, setShowPhones] = useState(false);
  const [locations, setLocations] = useState([]);
  const [units, setUnits] = useState([]);
  const [signers, setSigners] = useState([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [editingId, setEditingId] = useState(null);
  const [staffForm, setStaffForm] = useState(EMPTY_STAFF);
  const [locForm, setLocForm] = useState(EMPTY_LOC);
  const [unitForm, setUnitForm] = useState(EMPTY_UNIT);
  const [signerForm, setSignerForm] = useState(EMPTY_SIGNER);

  const loadAll = async () => {
    setError('');
    try {
      const [sSnap, lSnap, uSnap, sgSnap] = await Promise.all([
        getDocs(query(collection(db, 'master_staff'), orderBy('order', 'asc'))),
        getDocs(query(collection(db, 'master_locations'), orderBy('order', 'asc'))),
        getDocs(query(collection(db, 'master_units'), orderBy('order', 'asc'))),
        getDocs(query(collection(db, 'master_signers'), orderBy('order', 'asc'))),
      ]);
      setStaff(sortStaffList(sSnap.docs.map((d) => ({ id: d.id, ...d.data() }))));
      setLocations(lSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setUnits(uSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setSigners(sgSnap.docs.map((d) => ({ id: d.id, ...d.data() })));

      if (isOffice) {
        const privSnap = await getDocs(collection(db, 'master_staff_private'));
        const map = {};
        privSnap.forEach((d) => {
          map[d.id] = d.data().phone || '';
        });
        setPrivatePhones(map);
      }
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const cancelEdit = () => {
    setEditingId(null);
    setStaffForm(EMPTY_STAFF);
    setLocForm(EMPTY_LOC);
    setUnitForm(EMPTY_UNIT);
    setSignerForm(EMPTY_SIGNER);
  };

  const switchTab = (nextTab) => {
    setTab(nextTab);
    cancelEdit();
    setError('');
    setSuccess('');
  };

  const handleSaveStaff = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (staffForm.phone && !isValidVnPhone10(staffForm.phone)) {
      setError('Số điện thoại phải đúng 10 chữ số Việt Nam (VD: 0901234567).');
      return;
    }
    if (staffForm.phone) {
      const dupPhoneEntry = Object.entries(privatePhones).find(
        ([sid, p]) => sid !== editingId && String(p || '').replace(/\D/g, '') === staffForm.phone
      );
      if (dupPhoneEntry) {
        setError(`Số điện thoại "${staffForm.phone}" đã được gắn cho một cán bộ khác trong danh mục.`);
        return;
      }
    }
    try {
      const unitObj = units.find((u) => u.id === staffForm.unitId);
      let resolvedOrder = Number(staffForm.order);
      if (!Number.isFinite(resolvedOrder) || resolvedOrder <= 0) {
        const allSameDefault = staff.length === 0 || staff.every((s) => Number(s.order || 10) === 10);
        resolvedOrder = allSameDefault ? 10 : Math.max(0, ...staff.map((s) => Number(s.order) || 0)) + 1;
      }
      await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: {
          action: 'upsert',
          targetCollection: 'master_staff',
          id: editingId,
          payload: {
            ...staffForm,
            order: resolvedOrder,
            unitName: unitObj?.name || '',
            keepExistingPhone: Boolean(editingId && !staffForm.phone && privatePhones[editingId]),
          },
        },
      });
      setSuccess(editingId ? 'Đã cập nhật cán bộ & ghi Audit Log.' : 'Đã thêm cán bộ mới & ghi Audit Log.');
      cancelEdit();
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleSaveLocation = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const locName = String(locForm.name || '').trim();
    const dupLoc = locations.find((l) => l.id !== editingId && normalizeKey(l.name) === normalizeKey(locName));
    if (dupLoc) {
      setError(`Phòng họp / địa điểm "${locName}" đã tồn tại trong danh mục.`);
      return;
    }
    try {
      await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: { action: 'upsert', targetCollection: 'master_locations', id: editingId, payload: locForm },
      });
      setSuccess(editingId ? 'Đã cập nhật địa điểm & ghi Audit Log.' : 'Đã thêm địa điểm & ghi Audit Log.');
      cancelEdit();
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleSaveUnit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const unitCode = String(unitForm.code || '').trim().toUpperCase();
    const unitName = String(unitForm.name || '').trim();
    const dupCode = units.find((u) => u.id !== editingId && normalizeKey(u.code) === normalizeKey(unitCode));
    if (dupCode) {
      setError(`Mã đơn vị "${unitCode}" đã tồn tại trong danh mục (${dupCode.name}).`);
      return;
    }
    const dupName = units.find((u) => u.id !== editingId && normalizeKey(u.name) === normalizeKey(unitName));
    if (dupName) {
      setError(`Tên đơn vị "${unitName}" đã tồn tại trong danh mục (Mã: ${dupName.code}).`);
      return;
    }
    try {
      await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: { action: 'upsert', targetCollection: 'master_units', id: editingId, payload: unitForm },
      });
      setSuccess(editingId ? 'Đã cập nhật đơn vị & ghi Audit Log.' : 'Đã thêm đơn vị & ghi Audit Log.');
      cancelEdit();
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleSaveSigner = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const signerLabel = String(signerForm.label || '').trim();
    const dupSigner = signers.find((sg) => sg.id !== editingId && normalizeKey(sg.label) === normalizeKey(signerLabel));
    if (dupSigner) {
      setError(`Thẩm quyền ký "${signerLabel}" đã tồn tại trong danh mục.`);
      return;
    }
    try {
      await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: {
          action: 'upsert',
          targetCollection: 'master_signers',
          id: editingId,
          payload: {
            label: signerForm.label,
            headingLines: signerForm.headingLinesText
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean),
            signerFullName: signerForm.signerFullName,
            order: signerForm.order,
          },
        },
      });
      setSuccess(editingId ? 'Đã cập nhật thẩm quyền ký & ghi Audit Log.' : 'Đã thêm thẩm quyền ký & ghi Audit Log.');
      cancelEdit();
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleMoveItem = async (targetCollection, list, index, direction) => {
    const nextIdx = index + direction;
    if (nextIdx < 0 || nextIdx >= list.length) return;
    setError('');
    setSuccess('');
    const reordered = [...list];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(nextIdx, 0, moved);
    const orderedIds = reordered.map((item) => item.id);
    try {
      await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: { action: 'reorder', targetCollection, orderedIds },
      });
      setSuccess('Đã cập nhật thứ tự hiển thị & ghi Audit Log.');
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleAutoSortStaff = async () => {
    if (staff.length < 2) return;
    setError('');
    setSuccess('');
    const sorted = sortStaffByHierarchyOnly(staff);
    try {
      await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: { action: 'reorder', targetCollection: 'master_staff', orderedIds: sorted.map((s) => s.id) },
      });
      setSuccess('Đã sắp xếp tự động theo cấp bậc hành chính (CT → PCT → Chánh VP → ...) & lưu thứ tự.');
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDelete = async (targetCollection, id) => {
    if (!window.confirm('Xác nhận xóa mục danh mục này?')) return;
    try {
      await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: { action: 'delete', targetCollection, id },
      });
      if (editingId === id) cancelEdit();
      setSuccess('Đã xóa và ghi nhận vào Audit Log.');
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-xl font-extrabold text-slate-900">
          <Database className="h-5 w-5 text-gov-700" /> Danh mục chuẩn (Master Data)
        </h1>
        {editingId && (
          <button onClick={cancelEdit} className="btn-secondary py-1.5 text-xs">
            <X className="h-3.5 w-3.5" /> Hủy chế độ sửa
          </button>
        )}
      </div>

      {error && <div className="rounded-xl bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700">{error}</div>}
      {success && <div className="rounded-xl bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">{success}</div>}

      <div className="flex flex-wrap gap-2">
        {[
          { id: 'staff', label: `Cán bộ / Lãnh đạo (${staff.length})` },
          { id: 'locations', label: `Phòng họp & Địa điểm (${locations.length})` },
          { id: 'units', label: `Đơn vị (${units.length})` },
          { id: 'signers', label: `Thẩm quyền ký (${signers.length})` },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => switchTab(t.id)}
            className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
              tab === t.id ? 'bg-gov-700 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: CÁN BỘ / LÃNH ĐẠO */}
      {tab === 'staff' && (
        <div className="space-y-4">
          {isAdmin && (
            <form
              onSubmit={handleSaveStaff}
              className={`card grid grid-cols-1 gap-3 p-4 sm:grid-cols-3 ${editingId ? 'ring-2 ring-gov-500' : ''}`}
            >
              <input
                required
                className="input-field"
                placeholder="Họ và tên *"
                value={staffForm.fullName}
                onChange={(e) => setStaffForm({ ...staffForm, fullName: e.target.value })}
              />
              <input
                required
                className="input-field"
                placeholder="Viết tắt (Lịch tuần: CT. UBND) *"
                value={staffForm.shortTitle}
                onChange={(e) => setStaffForm({ ...staffForm, shortTitle: e.target.value })}
              />
              <input
                required
                className="input-field"
                placeholder="Chức danh đầy đủ (Giấy mời) *"
                value={staffForm.fullTitle}
                onChange={(e) => setStaffForm({ ...staffForm, fullTitle: e.target.value })}
              />
              <select
                className="input-field"
                value={staffForm.unitId}
                onChange={(e) => setStaffForm({ ...staffForm, unitId: e.target.value })}
              >
                <option value="">-- Đơn vị công tác --</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
              <select
                className="input-field"
                value={staffForm.staffGroup}
                onChange={(e) => {
                  const grp = e.target.value;
                  setStaffForm({
                    ...staffForm,
                    staffGroup: grp,
                    isLeader: ['ubnd_leader', 'vp_leader', 'ttpvhcc_leader'].includes(grp),
                  });
                }}
              >
                {Object.entries(STAFF_GROUP_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <input
                maxLength={10}
                className="input-field"
                placeholder="SĐT 10 số (Lịch trực & Điểm danh)"
                value={staffForm.phone}
                onChange={(e) => setStaffForm({ ...staffForm, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-3">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={staffForm.isLeader}
                      onChange={(e) => setStaffForm({ ...staffForm, isLeader: e.target.checked })}
                    />
                    Kiểm tra trùng lịch Lãnh đạo
                  </label>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                    <span>STT:</span>
                    <input
                      type="number"
                      min={1}
                      className="input-field w-24 py-1 text-xs"
                      placeholder="Tự động"
                      value={staffForm.order}
                      onChange={(e) => setStaffForm({ ...staffForm, order: e.target.value })}
                    />
                  </label>
                </div>
                <button type="submit" className="btn-primary py-2 text-xs">
                  {editingId ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                  {editingId ? 'Lưu sửa' : 'Thêm'}
                </button>
              </div>
            </form>
          )}

          <div className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5 text-xs">
              <span className="font-bold text-slate-700">Danh sách Cán bộ</span>
              <div className="flex items-center gap-3">
                {isAdmin && staff.length > 1 && (
                  <button
                    type="button"
                    onClick={handleAutoSortStaff}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                    title="Tự động sắp xếp Chủ tịch -> Phó Chủ tịch -> Chánh VP -> Phó CVP -> Chuyên viên"
                  >
                    <ArrowUpDown className="h-3.5 w-3.5 text-gov-700" />
                    Sắp theo chức vụ (CT → PCT)
                  </button>
                )}
                {isOffice && (
                  <button
                    onClick={() => setShowPhones((v) => !v)}
                    className="inline-flex items-center gap-1 font-semibold text-gov-700 hover:underline"
                  >
                    {showPhones ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    {showPhones ? 'Che SĐT' : 'Hiện đủ SĐT'}
                  </button>
                )}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
                <thead className="bg-slate-50 font-bold text-slate-600">
                  <tr>
                    <th className="w-14 px-3 py-2.5 text-center">STT</th>
                    <th className="px-4 py-2.5">Họ và tên</th>
                    <th className="px-4 py-2.5">Nhóm chức vụ</th>
                    <th className="px-4 py-2.5">Viết tắt / Đầy đủ</th>
                    <th className="px-4 py-2.5">Đơn vị</th>
                    <th className="px-4 py-2.5">SĐT</th>
                    {isAdmin && <th className="px-4 py-2.5 text-right">Thao tác</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {staff.map((s, idx) => (
                    <tr key={s.id} className={editingId === s.id ? 'bg-gov-50' : 'hover:bg-slate-50'}>
                      <td className="px-3 py-2.5 text-center font-mono font-bold text-slate-500">{idx + 1}</td>
                      <td className="px-4 py-2.5 font-bold text-slate-900">{s.fullName}</td>
                      <td className="px-4 py-2.5">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {STAFF_GROUP_LABELS[s.staffGroup] || 'Khác'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-800">{s.shortTitle}</div>
                        <div className="text-[11px] text-slate-500">{s.fullTitle}</div>
                      </td>
                      <td className="px-4 py-2.5">{s.unitName || '—'}</td>
                      <td className="px-4 py-2.5 font-mono">
                        {showPhones && privatePhones[s.id] ? privatePhones[s.id] : s.phoneMasked || '—'}
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-2.5 text-right space-x-1 whitespace-nowrap">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMoveItem('master_staff', staff, idx, -1)}
                            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                            title="Đưa lên trên"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === staff.length - 1}
                            onClick={() => handleMoveItem('master_staff', staff, idx, 1)}
                            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                            title="Đưa xuống dưới"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => {
                              setEditingId(s.id);
                              setStaffForm({
                                fullName: s.fullName || '',
                                shortTitle: s.shortTitle || '',
                                fullTitle: s.fullTitle || '',
                                unitId: s.unitId || '',
                                staffGroup: s.staffGroup || 'other_unit',
                                phone: privatePhones[s.id] || '',
                                isLeader: Boolean(s.isLeader),
                                order: s.order || idx + 1,
                              });
                            }}
                            className="rounded-lg p-1.5 text-gov-700 hover:bg-gov-50"
                            title="Sửa trực tiếp"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button onClick={() => handleDelete('master_staff', s.id)} className="rounded-lg p-1.5 text-red-600 hover:bg-red-50">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PHÒNG HỌP & ĐỊA ĐIỂM */}
      {tab === 'locations' && (
        <div className="space-y-4">
          {isAdmin && (
            <form
              onSubmit={handleSaveLocation}
              className={`card grid grid-cols-1 gap-3 p-4 sm:grid-cols-4 ${editingId ? 'ring-2 ring-gov-500' : ''}`}
            >
              <input
                required
                className="input-field"
                placeholder="Tên phòng / Địa điểm *"
                value={locForm.name}
                onChange={(e) => setLocForm({ ...locForm, name: e.target.value })}
              />
              <select
                className="input-field"
                value={locForm.type}
                onChange={(e) => setLocForm({ ...locForm, type: e.target.value })}
              >
                <option value="internal_room">Phòng họp nội bộ</option>
                <option value="external_location">Địa điểm bên ngoài</option>
              </select>
              <input
                className="input-field"
                placeholder="Địa chỉ chi tiết"
                value={locForm.address}
                onChange={(e) => setLocForm({ ...locForm, address: e.target.value })}
              />
              <button type="submit" className="btn-primary text-xs">
                {editingId ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                {editingId ? 'Lưu sửa' : 'Thêm'}
              </button>
            </form>
          )}
          <div className="card overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
              <thead className="bg-slate-50 font-bold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Tên phòng / Địa điểm</th>
                  <th className="px-4 py-2.5">Phân loại</th>
                  <th className="px-4 py-2.5">Địa chỉ</th>
                  {isAdmin && <th className="px-4 py-2.5 text-right">Thao tác</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {locations.map((l) => (
                  <tr key={l.id} className={editingId === l.id ? 'bg-gov-50' : 'hover:bg-slate-50'}>
                    <td className="px-4 py-2.5 font-bold text-slate-900">{l.name}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-semibold ${
                          l.type === 'internal_room' ? 'bg-blue-100 text-blue-800' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {l.type === 'internal_room' ? 'Phòng nội bộ' : 'Địa điểm ngoài'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">{l.address || '(Trụ sở mặc định)'}</td>
                    {isAdmin && (
                      <td className="px-4 py-2.5 text-right space-x-1 whitespace-nowrap">
                        <button
                          onClick={() => {
                            setEditingId(l.id);
                            setLocForm({
                              name: l.name || '',
                              type: l.type || 'internal_room',
                              address: l.address || '',
                              capacity: l.capacity || 30,
                              order: l.order || 10,
                            });
                          }}
                          className="rounded-lg p-1.5 text-gov-700 hover:bg-gov-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button onClick={() => handleDelete('master_locations', l.id)} className="rounded-lg p-1.5 text-red-600 hover:bg-red-50">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: ĐƠN VỊ TRỰC THUỘC */}
      {tab === 'units' && (
        <div className="space-y-4">
          {isAdmin && (
            <form
              onSubmit={handleSaveUnit}
              className={`card grid grid-cols-1 gap-3 p-4 sm:grid-cols-4 ${editingId ? 'ring-2 ring-gov-500' : ''}`}
            >
              <input
                required
                className="input-field"
                placeholder="Mã đơn vị (VHXH...) *"
                value={unitForm.code}
                onChange={(e) => setUnitForm({ ...unitForm, code: e.target.value })}
              />
              <input
                required
                className="input-field"
                placeholder="Tên đầy đủ *"
                value={unitForm.name}
                onChange={(e) => setUnitForm({ ...unitForm, name: e.target.value })}
              />
              <input
                className="input-field"
                placeholder="Tên viết tắt"
                value={unitForm.shortName}
                onChange={(e) => setUnitForm({ ...unitForm, shortName: e.target.value })}
              />
              <button type="submit" className="btn-primary text-xs">
                {editingId ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                {editingId ? 'Lưu sửa' : 'Thêm'}
              </button>
            </form>
          )}
          <div className="card overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
              <thead className="bg-slate-50 font-bold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Mã</th>
                  <th className="px-4 py-2.5">Tên đơn vị</th>
                  <th className="px-4 py-2.5">Viết tắt</th>
                  {isAdmin && <th className="px-4 py-2.5 text-right">Thao tác</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {units.map((u) => (
                  <tr key={u.id} className={editingId === u.id ? 'bg-gov-50' : 'hover:bg-slate-50'}>
                    <td className="px-4 py-2.5 font-mono font-bold text-gov-700">{u.code}</td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{u.name}</td>
                    <td className="px-4 py-2.5">{u.shortName}</td>
                    {isAdmin && (
                      <td className="px-4 py-2.5 text-right space-x-1 whitespace-nowrap">
                        <button
                          onClick={() => {
                            setEditingId(u.id);
                            setUnitForm({ code: u.code || '', name: u.name || '', shortName: u.shortName || '', order: u.order || 10 });
                          }}
                          className="rounded-lg p-1.5 text-gov-700 hover:bg-gov-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button onClick={() => handleDelete('master_units', u.id)} className="rounded-lg p-1.5 text-red-600 hover:bg-red-50">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: THẨM QUYỀN KÝ */}
      {tab === 'signers' && (
        <div className="space-y-4">
          {isAdmin && (
            <form
              onSubmit={handleSaveSigner}
              className={`card grid grid-cols-1 gap-3 p-4 sm:grid-cols-3 ${editingId ? 'ring-2 ring-gov-500' : ''}`}
            >
              <input
                required
                className="input-field"
                placeholder="Nhãn thẩm quyền *"
                value={signerForm.label}
                onChange={(e) => setSignerForm({ ...signerForm, label: e.target.value })}
              />
              <textarea
                rows={2}
                required
                className="input-field"
                placeholder="Các dòng chức danh ký"
                value={signerForm.headingLinesText}
                onChange={(e) => setSignerForm({ ...signerForm, headingLinesText: e.target.value })}
              />
              <div className="flex flex-col gap-2">
                <input
                  required
                  className="input-field"
                  placeholder="Họ và tên người ký *"
                  value={signerForm.signerFullName}
                  onChange={(e) => setSignerForm({ ...signerForm, signerFullName: e.target.value })}
                />
                <button type="submit" className="btn-primary text-xs">
                  {editingId ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                  {editingId ? 'Lưu sửa' : 'Thêm'}
                </button>
              </div>
            </form>
          )}
          <div className="card overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
              <thead className="bg-slate-50 font-bold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Nhãn thẩm quyền</th>
                  <th className="px-4 py-2.5">Khối ký NĐ 30</th>
                  <th className="px-4 py-2.5">Người ký</th>
                  {isAdmin && <th className="px-4 py-2.5 text-right">Thao tác</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {signers.map((sg) => (
                  <tr key={sg.id} className={editingId === sg.id ? 'bg-gov-50' : 'hover:bg-slate-50'}>
                    <td className="px-4 py-2.5 font-bold text-slate-900">{sg.label}</td>
                    <td className="px-4 py-2.5 whitespace-pre-line font-mono text-[11px]">{(sg.headingLines || []).join('\n')}</td>
                    <td className="px-4 py-2.5 font-semibold">{sg.signerFullName}</td>
                    {isAdmin && (
                      <td className="px-4 py-2.5 text-right space-x-1 whitespace-nowrap">
                        <button
                          onClick={() => {
                            setEditingId(sg.id);
                            setSignerForm({
                              label: sg.label || '',
                              headingLinesText: (sg.headingLines || []).join('\n'),
                              signerFullName: sg.signerFullName || '',
                              order: sg.order || 10,
                            });
                          }}
                          className="rounded-lg p-1.5 text-gov-700 hover:bg-gov-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button onClick={() => handleDelete('master_signers', sg.id)} className="rounded-lg p-1.5 text-red-600 hover:bg-red-50">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
