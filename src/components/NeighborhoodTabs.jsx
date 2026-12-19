import React, { useMemo, useRef, useState } from 'react';
import {
  Plus,
  Save,
  Edit3,
  Trash2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Upload,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  X,
} from 'lucide-react';
import { apiRequest } from '../services/apiClient';
import { isValidVnPhone10 } from '../utils/phoneMask';
import {
  downloadNeighborhoodOfficialsTemplate,
  parseNeighborhoodOfficialsExcel,
} from '../utils/staffExcel';

const EMPTY_BUNDLE = {
  id: null,
  code: '',
  name: '',
  address: '',
  order: '',
  biThuName: '',
  biThuPhone: '',
  truongKpName: '',
  truongKpPhone: '',
  ctmtName: '',
  ctmtPhone: '',
};

/**
 * Tab hợp nhất "Khu phố" (15 Khu phố):
 * Mỗi dòng tương ứng 1 Khu phố kèm đủ 3 chức danh chủ chốt:
 *  - Bí thư Chi bộ
 *  - Trưởng Khu phố
 *  - Trưởng Ban công tác MTTQ
 * Bấm Sửa 1 lần để cập nhật trọn bộ thông tin Khu phố và cả 3 chức danh, hoặc Import Excel 15 dòng.
 */
export default function NeighborhoodTabs({
  isAdmin,
  isOffice,
  neighborhoods,
  officials,
  showPhones,
  setShowPhones,
  onReload,
  setError,
  setSuccess,
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [bundleForm, setBundleForm] = useState(EMPTY_BUNDLE);
  const [saving, setSaving] = useState(false);
  const [seeding15, setSeeding15] = useState(false);

  // Import Excel 15 Khu phố
  const excelRef = useRef(null);
  const [importPreview, setImportPreview] = useState(null);
  const [updateExisting, setUpdateExisting] = useState(true);
  const [importing, setImporting] = useState(false);

  // Gom 3 chức danh theo từng Khu phố
  const officialsByNb = useMemo(() => {
    const map = {};
    officials.forEach((o) => {
      if (!o.neighborhoodId) return;
      if (!map[o.neighborhoodId]) map[o.neighborhoodId] = {};
      map[o.neighborhoodId][o.roleType] = o;
    });
    return map;
  }, [officials]);

  const openCreateModal = () => {
    const nextIdx = neighborhoods.length + 1;
    setBundleForm({
      ...EMPTY_BUNDLE,
      code: `KP${nextIdx}`,
      name: `Khu phố ${nextIdx}`,
      order: nextIdx,
    });
    setModalOpen(true);
  };

  const openEditModal = (nb) => {
    const roles = officialsByNb[nb.id] || {};
    setBundleForm({
      id: nb.id,
      code: nb.code || '',
      name: nb.name || '',
      address: nb.address || '',
      order: nb.order || '',
      biThuName: roles.bi_thu?.fullName || '',
      biThuPhone: roles.bi_thu?.phone || '',
      truongKpName: roles.truong_kp?.fullName || '',
      truongKpPhone: roles.truong_kp?.phone || '',
      ctmtName: roles.truong_ban_ctmt?.fullName || '',
      ctmtPhone: roles.truong_ban_ctmt?.phone || '',
    });
    setModalOpen(true);
  };

  const handleSeed15 = async () => {
    if (!window.confirm('Khởi tạo nhanh 15 Khu phố (Khu phố 1 → Khu phố 15)? Các Khu phố đã có sẽ được giữ nguyên.')) {
      return;
    }
    setSeeding15(true);
    setError('');
    setSuccess('');
    try {
      const res = await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: { action: 'seed_15_neighborhoods' },
      });
      setSuccess(`Đã khởi tạo thêm ${res.created || 0} Khu phố chuẩn (KP1 → KP15) & ghi Audit Log.`);
      await onReload();
    } catch (err) {
      setError(err.message);
    } finally {
      setSeeding15(false);
    }
  };

  const handleSaveBundle = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    for (const [label, phone] of [
      ['Bí thư Chi bộ', bundleForm.biThuPhone],
      ['Trưởng Khu phố', bundleForm.truongKpPhone],
      ['Trưởng Ban công tác MTTQ', bundleForm.ctmtPhone],
    ]) {
      if (phone && !isValidVnPhone10(phone)) {
        setError(`Số điện thoại của ${label} phải đúng 10 chữ số Việt Nam.`);
        return;
      }
    }

    setSaving(true);
    try {
      await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: {
          action: 'save_neighborhood_bundle',
          id: bundleForm.id,
          payload: {
            ...bundleForm,
            keepExistingPhones: Boolean(bundleForm.id),
          },
        },
      });
      setModalOpen(false);
      setSuccess(
        bundleForm.id
          ? `Đã cập nhật ${bundleForm.name} & 3 chức danh Khu phố (ghi Audit Log).`
          : `Đã thêm ${bundleForm.name} & bộ máy Khu phố (ghi Audit Log).`
      );
      await onReload();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteNeighborhood = async (nb) => {
    if (!window.confirm(`Xác nhận xóa ${nb.name} cùng toàn bộ thông tin Bí thư, Trưởng KP, Trưởng Ban CT MTTQ của Khu phố này?`)) {
      return;
    }
    setError('');
    setSuccess('');
    try {
      await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: { action: 'delete', targetCollection: 'master_neighborhoods', id: nb.id },
      });
      setSuccess(`Đã xóa ${nb.name} & ghi Audit Log.`);
      await onReload();
    } catch (err) {
      setError(err.message);
    }
  };

  const handlePickExcel = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setSuccess('');
    try {
      const parsed = await parseNeighborhoodOfficialsExcel(file, {
        neighborhoods,
        existingOfficials: officials,
      });
      setUpdateExisting(true);
      setImportPreview({ fileName: file.name, ...parsed });
    } catch (err) {
      setError(err.message || 'Không đọc được file Excel.');
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    const rowsToSend = importPreview.rows.filter(
      (r) => r.status === 'valid' || (updateExisting && r.status === 'duplicate_existing')
    );
    if (rowsToSend.length === 0) return;
    setImporting(true);
    setError('');
    setSuccess('');
    try {
      const res = await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: {
          action: 'bulk_import_neighborhood_officials',
          updateExisting,
          items: rowsToSend.map((r) => r.data),
        },
      });
      setImportPreview(null);
      setSuccess(
        `Đã import danh sách Khu phố thành công: thêm mới ${res.created || 0}, cập nhật ${res.updated || 0}, bỏ qua ${res.skipped || 0}.`
      );
      await onReload();
    } catch (err) {
      setError(err.message);
    } finally {
      setImporting(false);
    }
  };

  const renderPersonCell = (person) => {
    if (!person) return <span className="text-slate-300">—</span>;
    return (
      <div>
        <div className="font-bold text-slate-900">{person.fullName}</div>
        {(person.phone || person.phoneMasked) && (
          <div className="font-mono text-[11px] text-slate-500">
            {showPhones && person.phone ? person.phone : person.phoneMasked}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 text-xs">
          <div>
            <span className="font-extrabold text-slate-800">
              Danh sách Khu phố ({neighborhoods.length} Khu phố • {officials.length} nhân sự)
            </span>
            <p className="text-[11px] text-slate-500">
              Mỗi Khu phố gồm: Bí thư Chi bộ, Trưởng Khu phố, Trưởng Ban công tác MTTQ.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && neighborhoods.length < 15 && (
              <button
                type="button"
                disabled={seeding15}
                onClick={handleSeed15}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 font-bold text-amber-800 hover:bg-amber-100"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {seeding15 ? 'Đang tạo...' : 'Khởi tạo nhanh 15 Khu phố'}
              </button>
            )}
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-1 rounded-lg bg-gov-700 px-2.5 py-1.5 font-bold text-white hover:bg-gov-800"
                >
                  <Plus className="h-3.5 w-3.5" /> Thêm Khu phố
                </button>
                <button
                  type="button"
                  onClick={() => downloadNeighborhoodOfficialsTemplate(neighborhoods)}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 font-semibold text-emerald-800 hover:bg-emerald-100"
                  title="Tải file Excel mẫu gọn 15 dòng (1 dòng = 1 Khu phố đủ 3 chức danh)"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Tải Excel mẫu (15 KP)
                </button>
                <button
                  type="button"
                  onClick={() => excelRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-gov-200 bg-gov-50 px-2.5 py-1.5 font-semibold text-gov-800 hover:bg-gov-100"
                >
                  <Upload className="h-3.5 w-3.5" /> Import Excel
                </button>
                <input ref={excelRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handlePickExcel} />
              </>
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
                <th className="w-12 px-3 py-2.5 text-center">STT</th>
                <th className="px-4 py-2.5">Khu phố</th>
                <th className="px-4 py-2.5">Bí thư Chi bộ</th>
                <th className="px-4 py-2.5">Trưởng Khu phố</th>
                <th className="px-4 py-2.5">Trưởng Ban công tác MTTQ</th>
                {isAdmin && <th className="px-4 py-2.5 text-right">Thao tác</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {neighborhoods.length === 0 && (
                <tr>
                  <td colSpan={isAdmin ? 6 : 5} className="px-4 py-10 text-center text-slate-400">
                    Chưa có Khu phố nào. Admin hãy bấm nút <strong>&quot;Khởi tạo nhanh 15 Khu phố&quot;</strong> ở góc trên để tạo ngay KP1 → KP15.
                  </td>
                </tr>
              )}
              {neighborhoods.map((nb, idx) => {
                const roles = officialsByNb[nb.id] || {};
                return (
                  <tr key={nb.id} className="hover:bg-slate-50 align-top">
                    <td className="px-3 py-3 text-center font-mono font-bold text-slate-500">{idx + 1}</td>
                    <td className="px-4 py-3">
                      <div className="font-extrabold text-gov-800">{nb.name}</div>
                      <div className="font-mono text-[11px] text-slate-400">
                        {nb.code}
                        {nb.address ? ` • ${nb.address}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3">{renderPersonCell(roles.bi_thu)}</td>
                    <td className="px-4 py-3">{renderPersonCell(roles.truong_kp)}</td>
                    <td className="px-4 py-3">{renderPersonCell(roles.truong_ban_ctmt)}</td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-right space-x-1 whitespace-nowrap">
                        <button
                          onClick={() => openEditModal(nb)}
                          className="inline-flex items-center gap-1 rounded-lg border border-gov-200 bg-gov-50 px-2.5 py-1 text-[11px] font-bold text-gov-800 hover:bg-gov-100"
                          title="Nhập / Sửa bộ máy 3 chức danh của Khu phố này"
                        >
                          <Edit3 className="h-3.5 w-3.5" /> Cập nhật
                        </button>
                        <button
                          onClick={() => handleDeleteNeighborhood(nb)}
                          className="rounded-lg p-1.5 text-red-600 hover:bg-red-50"
                          title="Xóa Khu phố"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Nhập / Sửa trọn bộ 1 Khu phố + 3 chức danh (Bí thư Chi bộ, Trưởng KP, Trưởng Ban CT MTTQ) */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <form onSubmit={handleSaveBundle} className="w-full max-w-2xl rounded-3xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-extrabold text-slate-900">
                {bundleForm.id ? `Cập nhật ${bundleForm.name}` : 'Thêm Khu phố mới'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-xl p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
              <div>
                <label className="mb-1 block font-bold text-slate-700">Mã Khu phố *</label>
                <input
                  required
                  className="input-field"
                  placeholder="KP1"
                  value={bundleForm.code}
                  onChange={(e) => setBundleForm({ ...bundleForm, code: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block font-bold text-slate-700">Tên Khu phố *</label>
                <input
                  required
                  className="input-field"
                  placeholder="Khu phố 1"
                  value={bundleForm.name}
                  onChange={(e) => setBundleForm({ ...bundleForm, name: e.target.value })}
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-600">Địa bàn / Ghi chú</label>
                <input
                  className="input-field"
                  placeholder="Tùy chọn"
                  value={bundleForm.address}
                  onChange={(e) => setBundleForm({ ...bundleForm, address: e.target.value })}
                />
              </div>
            </div>

            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-xs">
              <div className="font-extrabold text-slate-800">3 Chức danh chủ chốt của Khu phố</div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-bold text-red-800">1. Bí thư Chi bộ</label>
                  <input
                    className="input-field bg-white"
                    placeholder="Họ và tên Bí thư Chi bộ"
                    value={bundleForm.biThuName}
                    onChange={(e) => setBundleForm({ ...bundleForm, biThuName: e.target.value })}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">SĐT Bí thư Chi bộ (10 số)</label>
                  <input
                    maxLength={10}
                    className="input-field bg-white"
                    placeholder="090xxxxxxx"
                    value={bundleForm.biThuPhone}
                    onChange={(e) =>
                      setBundleForm({ ...bundleForm, biThuPhone: e.target.value.replace(/\D/g, '').slice(0, 10) })
                    }
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-bold text-gov-800">2. Trưởng Khu phố</label>
                  <input
                    className="input-field bg-white"
                    placeholder="Họ và tên Trưởng Khu phố"
                    value={bundleForm.truongKpName}
                    onChange={(e) => setBundleForm({ ...bundleForm, truongKpName: e.target.value })}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">SĐT Trưởng Khu phố (10 số)</label>
                  <input
                    maxLength={10}
                    className="input-field bg-white"
                    placeholder="090xxxxxxx"
                    value={bundleForm.truongKpPhone}
                    onChange={(e) =>
                      setBundleForm({ ...bundleForm, truongKpPhone: e.target.value.replace(/\D/g, '').slice(0, 10) })
                    }
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-bold text-amber-800">3. Trưởng Ban công tác MTTQ</label>
                  <input
                    className="input-field bg-white"
                    placeholder="Họ và tên Trưởng Ban công tác MTTQ"
                    value={bundleForm.ctmtName}
                    onChange={(e) => setBundleForm({ ...bundleForm, ctmtName: e.target.value })}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">SĐT Trưởng Ban CT MTTQ (10 số)</label>
                  <input
                    maxLength={10}
                    className="input-field bg-white"
                    placeholder="090xxxxxxx"
                    value={bundleForm.ctmtPhone}
                    onChange={(e) =>
                      setBundleForm({ ...bundleForm, ctmtPhone: e.target.value.replace(/\D/g, '').slice(0, 10) })
                    }
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary py-2 text-xs">
                Hủy
              </button>
              <button type="submit" disabled={saving} className="btn-primary py-2 text-xs">
                <Save className="h-4 w-4" /> {saving ? 'Đang lưu...' : 'Lưu thông tin Khu phố'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Xem trước Import Excel 15 Khu phố */}
      {importPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <div className="flex max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                  <FileSpreadsheet className="h-5 w-5 text-emerald-700" />
                  Xem trước Import Excel — 15 Khu phố
                </h2>
                <p className="text-xs text-slate-500">Tệp: {importPreview.fileName}</p>
              </div>
              <button onClick={() => setImportPreview(null)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-5 py-3 text-xs">
              <div className="flex flex-wrap gap-2">
                <span className="rounded-full bg-slate-200 px-2.5 py-1 font-bold">Tổng: {importPreview.summary.total} nhân sự</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 font-bold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Hợp lệ mới: {importPreview.summary.validNew}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 font-bold text-amber-800">
                  <AlertTriangle className="h-3.5 w-3.5" /> Đã có: {importPreview.summary.existingMatches}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 font-bold text-red-700">
                  <XCircle className="h-3.5 w-3.5" /> Lỗi: {importPreview.summary.errors}
                </span>
              </div>
              {importPreview.summary.existingMatches > 0 && (
                <label className="flex cursor-pointer items-center gap-2 font-semibold text-slate-700">
                  <input type="checkbox" checked={updateExisting} onChange={(e) => setUpdateExisting(e.target.checked)} />
                  Cập nhật đè {importPreview.summary.existingMatches} người đã có
                </label>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-auto">
              <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
                <thead className="sticky top-0 bg-slate-100 font-bold text-slate-600">
                  <tr>
                    <th className="px-3 py-2 text-center">Dòng</th>
                    <th className="px-3 py-2">Khu phố</th>
                    <th className="px-3 py-2">Chức danh</th>
                    <th className="px-3 py-2">Họ và tên</th>
                    <th className="px-3 py-2">SĐT</th>
                    <th className="px-3 py-2">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {importPreview.rows.map((r) => (
                    <tr key={r.rowNumber} className={r.status === 'error' ? 'bg-red-50/70' : r.status === 'duplicate_existing' ? 'bg-amber-50/60' : ''}>
                      <td className="px-3 py-2 text-center font-mono text-slate-500">{r.displayRow || r.rowNumber}</td>
                      <td className="px-3 py-2 font-bold">{r.data.neighborhoodName}</td>
                      <td className="px-3 py-2">{r.data.roleLabel}</td>
                      <td className="px-3 py-2 font-bold">{r.data.fullName}</td>
                      <td className="px-3 py-2 font-mono">{r.data.phone || '—'}</td>
                      <td className="px-3 py-2">
                        {r.status === 'valid' && <span className="font-semibold text-emerald-700">Sẵn sàng thêm</span>}
                        {r.status === 'duplicate_existing' && (
                          <span className="text-amber-800">{updateExisting ? 'Cập nhật đè' : 'Bỏ qua'} ({r.matchReason})</span>
                        )}
                        {r.status === 'error' && <span className="text-red-700">{r.issues.join('; ')}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button type="button" onClick={() => setImportPreview(null)} className="btn-secondary py-2 text-xs">
                Hủy
              </button>
              <button
                type="button"
                disabled={importing || importPreview.summary.validNew + (updateExisting ? importPreview.summary.existingMatches : 0) === 0}
                onClick={handleConfirmImport}
                className="btn-primary py-2 text-xs"
              >
                <Upload className="h-4 w-4" />
                {importing
                  ? 'Đang import...'
                  : `Xác nhận Import (${importPreview.summary.validNew + (updateExisting ? importPreview.summary.existingMatches : 0)})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
