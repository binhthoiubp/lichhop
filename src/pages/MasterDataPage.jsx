import React, { useEffect, useRef, useState } from 'react';
import { collection, getDocs, orderBy, query } from 'firebase/firestore';
import {
  Database,
  Plus,
  Trash2,
  Eye,
  EyeOff,
  Edit3,
  Save,
  X,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  AlertTriangle,
  XCircle,
} from 'lucide-react';
import { db } from '../services/firebase';
import { apiRequest } from '../services/apiClient';
import { useAuth } from '../contexts/AuthContext';
import { isValidVnPhone10 } from '../utils/phoneMask';
import { sortStaffList, sortStaffByHierarchyOnly, isSpecialistStaff } from '../utils/staffSort';
import {
  downloadStaffImportTemplate,
  downloadSpecialistImportTemplate,
  parseStaffExcelFile,
} from '../utils/staffExcel';
import NeighborhoodTabs from '../components/NeighborhoodTabs';

const normalizeKey = (str) => String(str || '').trim().replace(/\s+/g, ' ').toLowerCase();

const LEADER_GROUP_LABELS = {
  ubnd_leader: 'Lãnh đạo UBND phường',
  vp_leader: 'Lãnh đạo Văn phòng',
  ttpvhcc_leader: 'Lãnh đạo TTPVHCC',
  other_unit: 'Phòng chuyên môn khác',
};

const SPECIALIST_GROUP_LABELS = {
  ncth_vp_staff: 'Chuyên viên Văn phòng (Tổ NCTH)',
  ttpvhcc_staff: 'Chuyên viên TTPVHCC',
  specialist_other: 'Chuyên viên phòng chuyên môn khác',
};

const STAFF_GROUP_LABELS = {
  ...LEADER_GROUP_LABELS,
  ...SPECIALIST_GROUP_LABELS,
};

const EMPTY_STAFF = { fullName: '', shortTitle: '', fullTitle: '', unitId: '', staffGroup: 'other_unit', phone: '', isLeader: false, order: '' };
const EMPTY_SPECIALIST = { fullName: '', shortTitle: '', fullTitle: '', unitId: '', staffGroup: 'ncth_vp_staff', phone: '', isLeader: false, order: '' };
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
  const [neighborhoods, setNeighborhoods] = useState([]);
  const [nbOfficials, setNbOfficials] = useState([]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [editingId, setEditingId] = useState(null);
  const [staffForm, setStaffForm] = useState(EMPTY_STAFF);
  const [locForm, setLocForm] = useState(EMPTY_LOC);
  const [unitForm, setUnitForm] = useState(EMPTY_UNIT);
  const [signerForm, setSignerForm] = useState(EMPTY_SIGNER);

  // Import Excel danh mục Cán bộ
  const excelInputRef = useRef(null);
  const [importPreview, setImportPreview] = useState(null); // { fileName, rows, summary }
  const [updateExistingOnImport, setUpdateExistingOnImport] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);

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

      try {
        const nbRes = await apiRequest('/api/admin/master-data', {
          method: 'POST',
          body: { action: 'list_neighborhoods' },
        });
        setNeighborhoods(nbRes.neighborhoods || []);
        setNbOfficials(nbRes.officials || []);
      } catch {
        // ignore if not loaded yet
      }
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const leaderStaff = staff.filter((s) => !isSpecialistStaff(s));
  const specialistStaff = staff.filter((s) => isSpecialistStaff(s));
  const isSpecialistTab = tab === 'specialists';
  const activeStaffList = isSpecialistTab ? specialistStaff : leaderStaff;

  const cancelEdit = (targetTab = tab) => {
    setEditingId(null);
    setStaffForm(targetTab === 'specialists' ? EMPTY_SPECIALIST : EMPTY_STAFF);
    setLocForm(EMPTY_LOC);
    setUnitForm(EMPTY_UNIT);
    setSignerForm(EMPTY_SIGNER);
  };

  const switchTab = (nextTab) => {
    setTab(nextTab);
    cancelEdit(nextTab);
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
            staffCategory: isSpecialistTab ? 'specialist' : 'leader',
            isLeader: isSpecialistTab ? false : Boolean(staffForm.isLeader),
            order: resolvedOrder,
            unitName: unitObj?.name || '',
            keepExistingPhone: Boolean(editingId && !staffForm.phone && privatePhones[editingId]),
          },
        },
      });
      setSuccess(
        editingId
          ? `Đã cập nhật ${isSpecialistTab ? 'công chức / chuyên viên' : 'cán bộ / lãnh đạo'} & ghi Audit Log.`
          : `Đã thêm ${isSpecialistTab ? 'công chức / chuyên viên' : 'cán bộ / lãnh đạo'} mới & ghi Audit Log.`
      );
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

  const handlePickExcelFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setSuccess('');
    try {
      const parsed = await parseStaffExcelFile(file, {
        units,
        existingStaff: staff,
        privatePhones,
      });
      setUpdateExistingOnImport(false);
      setImportPreview({ fileName: file.name, ...parsed });
    } catch (err) {
      setError(err.message || 'Không đọc được file Excel.');
    }
  };

  const handleConfirmImportExcel = async () => {
    if (!importPreview) return;
    const rowsToSend = importPreview.rows.filter(
      (r) => r.status === 'valid' || (updateExistingOnImport && r.status === 'duplicate_existing')
    );
    if (rowsToSend.length === 0) {
      setError('Không có dòng hợp lệ nào để import.');
      return;
    }
    setImportingExcel(true);
    setError('');
    setSuccess('');
    try {
      const res = await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: {
          action: 'bulk_import_staff',
          targetCollection: 'master_staff',
          updateExisting: updateExistingOnImport,
          defaultStaffCategory: isSpecialistTab ? 'specialist' : 'leader',
          items: rowsToSend.map((r) => ({
            ...r.data,
            staffCategory: isSpecialistTab ? 'specialist' : 'leader',
          })),
        },
      });
      setImportPreview(null);
      setSuccess(
        `Đã import Excel thành công: thêm mới ${res.created || 0}, cập nhật ${res.updated || 0}, bỏ qua ${res.skipped || 0} & ghi Audit Log.`
      );
      await loadAll();
    } catch (err) {
      setError(err.message || 'Import Excel thất bại.');
    } finally {
      setImportingExcel(false);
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
          { id: 'staff', label: `Cán bộ / Lãnh đạo (${leaderStaff.length})` },
          { id: 'specialists', label: `Công chức / Chuyên viên (${specialistStaff.length})` },
          { id: 'nb_officials', label: `Cán bộ Khu phố (${nbOfficials.length})` },
          { id: 'neighborhoods', label: `Khu phố (${neighborhoods.length})` },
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

      {/* TAB 1 (CÁN BỘ / LÃNH ĐẠO) & TAB 2 (CÔNG CHỨC / CHUYÊN VIÊN) */}
      {(tab === 'staff' || tab === 'specialists') && (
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
                placeholder={isSpecialistTab ? 'Viết tắt (VD: CV.VP, CV.TTPVHCC) *' : 'Viết tắt (Lịch tuần: CT. UBND) *'}
                value={staffForm.shortTitle}
                onChange={(e) => setStaffForm({ ...staffForm, shortTitle: e.target.value })}
              />
              <input
                required
                className="input-field"
                placeholder={isSpecialistTab ? 'Chức danh đầy đủ (VD: Chuyên viên Văn phòng) *' : 'Chức danh đầy đủ (Giấy mời) *'}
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
                    isLeader: isSpecialistTab ? false : ['ubnd_leader', 'vp_leader', 'ttpvhcc_leader'].includes(grp),
                  });
                }}
              >
                {Object.entries(isSpecialistTab ? SPECIALIST_GROUP_LABELS : LEADER_GROUP_LABELS).map(([k, v]) => (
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
                  {!isSpecialistTab && (
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                      <input
                        type="checkbox"
                        checked={staffForm.isLeader}
                        onChange={(e) => setStaffForm({ ...staffForm, isLeader: e.target.checked })}
                      />
                      Kiểm tra trùng lịch Lãnh đạo
                    </label>
                  )}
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
              <span className="font-bold text-slate-700">
                {isSpecialistTab ? 'Danh sách Công chức / Chuyên viên' : 'Danh sách Cán bộ / Lãnh đạo'}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {isAdmin && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        isSpecialistTab ? downloadSpecialistImportTemplate(units) : downloadStaffImportTemplate(units)
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800 hover:bg-emerald-100"
                      title="Tải file Excel mẫu có sẵn bảng mã Đơn vị & Nhóm chức vụ"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      Tải file Excel mẫu
                    </button>
                    <button
                      type="button"
                      onClick={() => excelInputRef.current?.click()}
                      className="inline-flex items-center gap-1 rounded-lg border border-gov-200 bg-gov-50 px-2.5 py-1 font-semibold text-gov-800 hover:bg-gov-100"
                      title="Nhập nhanh hàng loạt từ file Excel (.xlsx, .xls, .csv)"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Import Excel
                    </button>
                    <input
                      ref={excelInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      className="hidden"
                      onChange={handlePickExcelFile}
                    />
                  </>
                )}
                {isAdmin && !isSpecialistTab && leaderStaff.length > 1 && (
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
                  {activeStaffList.length === 0 && (
                    <tr>
                      <td colSpan={isAdmin ? 7 : 6} className="px-4 py-8 text-center text-slate-400">
                        {isSpecialistTab
                          ? 'Chưa có công chức / chuyên viên nào. Bạn có thể thêm trực tiếp hoặc Import Excel.'
                          : 'Chưa có cán bộ / lãnh đạo nào.'}
                      </td>
                    </tr>
                  )}
                  {activeStaffList.map((s, idx) => (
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
                            onClick={() => handleMoveItem('master_staff', activeStaffList, idx, -1)}
                            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                            title="Đưa lên trên"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === activeStaffList.length - 1}
                            onClick={() => handleMoveItem('master_staff', activeStaffList, idx, 1)}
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

      {/* TAB CÁN BỘ KHU PHỐ & TAB 15 KHU PHỐ */}
      {(tab === 'nb_officials' || tab === 'neighborhoods') && (
        <NeighborhoodTabs
          tab={tab}
          isAdmin={isAdmin}
          isOffice={isOffice}
          neighborhoods={neighborhoods}
          officials={nbOfficials}
          showPhones={showPhones}
          setShowPhones={setShowPhones}
          onReload={loadAll}
          setError={setError}
          setSuccess={setSuccess}
        />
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

      {/* MODAL XEM TRƯỚC & XÁC NHẬN IMPORT EXCEL CÁN BỘ */}
      {importPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <div className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                  <FileSpreadsheet className="h-5 w-5 text-emerald-700" />
                  Xem trước Import Excel — Cán bộ / Lãnh đạo
                </h2>
                <p className="text-xs text-slate-500">Tệp: {importPreview.fileName}</p>
              </div>
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50 px-5 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-slate-200 px-2.5 py-1 font-bold text-slate-800">
                  Tổng: {importPreview.summary.total} dòng
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 font-bold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Hợp lệ mới: {importPreview.summary.validNew}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 font-bold text-amber-800">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Đã có trong hệ thống: {importPreview.summary.existingMatches}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 font-bold text-red-700">
                  <XCircle className="h-3.5 w-3.5" />
                  Lỗi (bỏ qua): {importPreview.summary.errors}
                </span>
              </div>

              {importPreview.summary.existingMatches > 0 && (
                <label className="flex cursor-pointer items-center gap-2 font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={updateExistingOnImport}
                    onChange={(e) => setUpdateExistingOnImport(e.target.checked)}
                  />
                  Cập nhật đè {importPreview.summary.existingMatches} cán bộ đã tồn tại
                </label>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-auto">
              <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
                <thead className="sticky top-0 bg-slate-100 font-bold text-slate-600">
                  <tr>
                    <th className="px-3 py-2 text-center">Dòng</th>
                    <th className="px-3 py-2">Họ và tên</th>
                    <th className="px-3 py-2">Viết tắt / Đầy đủ</th>
                    <th className="px-3 py-2">Đơn vị</th>
                    <th className="px-3 py-2">Nhóm chức vụ</th>
                    <th className="px-3 py-2">SĐT</th>
                    <th className="px-3 py-2">Trạng thái kiểm tra</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {importPreview.rows.map((r) => (
                    <tr
                      key={r.rowNumber}
                      className={
                        r.status === 'error'
                          ? 'bg-red-50/70'
                          : r.status === 'duplicate_existing'
                          ? 'bg-amber-50/60'
                          : 'hover:bg-slate-50'
                      }
                    >
                      <td className="px-3 py-2 text-center font-mono text-slate-500">{r.rowNumber}</td>
                      <td className="px-3 py-2 font-bold text-slate-900">{r.data.fullName || '—'}</td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-800">{r.data.shortTitle || '—'}</div>
                        <div className="text-[11px] text-slate-500">{r.data.fullTitle || '—'}</div>
                      </td>
                      <td className="px-3 py-2">{r.data.unitName || '—'}</td>
                      <td className="px-3 py-2">{STAFF_GROUP_LABELS[r.data.staffGroup] || r.data.staffGroup}</td>
                      <td className="px-3 py-2 font-mono">{r.data.phone || '—'}</td>
                      <td className="px-3 py-2">
                        {r.status === 'valid' && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800">
                            <CheckCircle2 className="h-3 w-3" /> Sẵn sàng thêm mới
                          </span>
                        )}
                        {r.status === 'duplicate_existing' && (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                              <AlertTriangle className="h-3 w-3" />
                              {updateExistingOnImport ? 'Sẽ cập nhật đè' : 'Bỏ qua (đã có)'}
                            </span>
                            <div className="text-[11px] text-amber-800">{r.matchReason}</div>
                          </div>
                        )}
                        {r.status === 'error' && (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 font-semibold text-red-700">
                              <XCircle className="h-3 w-3" /> Lỗi dữ liệu
                            </span>
                            <div className="text-[11px] text-red-700">{r.issues.join('; ')}</div>
                          </div>
                        )}
                        {r.warnings.length > 0 && (
                          <div className="mt-0.5 text-[11px] text-slate-500">Lưu ý: {r.warnings.join('; ')}</div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <p className="text-xs text-slate-500">
                Các dòng lỗi sẽ tự động được bỏ qua. Sau khi import, danh sách tự động sắp theo thứ tự CT → PCT.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={importingExcel}
                  onClick={() => setImportPreview(null)}
                  className="btn-secondary py-2 text-xs"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={
                    importingExcel ||
                    importPreview.summary.validNew + (updateExistingOnImport ? importPreview.summary.existingMatches : 0) ===
                      0
                  }
                  onClick={handleConfirmImportExcel}
                  className="btn-primary py-2 text-xs"
                >
                  <Upload className="h-4 w-4" />
                  {importingExcel
                    ? 'Đang import...'
                    : `Xác nhận Import (${
                        importPreview.summary.validNew +
                        (updateExistingOnImport ? importPreview.summary.existingMatches : 0)
                      } cán bộ)`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
