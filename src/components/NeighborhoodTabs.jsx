import React, { useRef, useState } from 'react';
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
  NEIGHBORHOOD_ROLE_OPTIONS,
  downloadNeighborhoodOfficialsTemplate,
  parseNeighborhoodOfficialsExcel,
} from '../utils/staffExcel';

const EMPTY_NB = { code: '', name: '', address: '', order: '' };
const EMPTY_OFF = { neighborhoodId: '', roleType: 'bi_thu', fullName: '', phone: '' };

/**
 * 2 Tab mới trong Danh mục chuẩn:
 *  - tab === 'nb_officials': Cán bộ Khu phố (Bí thư Chi bộ, Trưởng Khu phố, Trưởng Ban công tác Mặt trận)
 *  - tab === 'neighborhoods': Danh mục 15 Khu phố (có nút Khởi tạo nhanh 15 Khu phố)
 */
export default function NeighborhoodTabs({
  tab,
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
  const [editingId, setEditingId] = useState(null);
  const [nbForm, setNbForm] = useState(EMPTY_NB);
  const [offForm, setOffForm] = useState(EMPTY_OFF);
  const [filterNbId, setFilterNbId] = useState('');
  const [filterRole, setFilterRole] = useState('');
  const [seeding15, setSeeding15] = useState(false);

  // Import Excel Cán bộ Khu phố
  const excelRef = useRef(null);
  const [importPreview, setImportPreview] = useState(null);
  const [updateExisting, setUpdateExisting] = useState(false);
  const [importing, setImporting] = useState(false);

  const cancelEdit = () => {
    setEditingId(null);
    setNbForm(EMPTY_NB);
    setOffForm(EMPTY_OFF);
  };

  const handleSeed15 = async () => {
    if (!window.confirm('Khởi tạo nhanh 15 Khu phố (từ Khu phố 1 đến Khu phố 15)? Các Khu phố đã tồn tại sẽ được giữ nguyên.')) {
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

  const handleSaveNeighborhood = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: {
          action: 'upsert',
          targetCollection: 'master_neighborhoods',
          id: editingId,
          payload: nbForm,
        },
      });
      setSuccess(editingId ? 'Đã cập nhật Khu phố & ghi Audit Log.' : 'Đã thêm Khu phố mới & ghi Audit Log.');
      cancelEdit();
      await onReload();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleSaveOfficial = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (offForm.phone && !isValidVnPhone10(offForm.phone)) {
      setError('Số điện thoại phải đúng 10 chữ số Việt Nam (VD: 0901234567).');
      return;
    }
    try {
      await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: {
          action: 'upsert',
          targetCollection: 'master_neighborhood_officials',
          id: editingId,
          payload: {
            ...offForm,
            keepExistingPhone: Boolean(editingId && !offForm.phone),
          },
        },
      });
      setSuccess(editingId ? 'Đã cập nhật Cán bộ Khu phố & ghi Audit Log.' : 'Đã thêm Cán bộ Khu phố mới & ghi Audit Log.');
      cancelEdit();
      await onReload();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDelete = async (targetCollection, id) => {
    if (!window.confirm('Xác nhận xóa mục này khỏi danh mục?')) return;
    setError('');
    setSuccess('');
    try {
      await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: { action: 'delete', targetCollection, id },
      });
      if (editingId === id) cancelEdit();
      setSuccess('Đã xóa và ghi nhận vào Audit Log.');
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
      setUpdateExisting(false);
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
        `Đã import Cán bộ Khu phố thành công: thêm mới ${res.created || 0}, cập nhật ${res.updated || 0}, bỏ qua ${res.skipped || 0}.`
      );
      await onReload();
    } catch (err) {
      setError(err.message);
    } finally {
      setImporting(false);
    }
  };

  // ===== TAB: 15 KHU PHỐ =====
  if (tab === 'neighborhoods') {
    return (
      <div className="space-y-4">
        {isAdmin && (
          <form
            onSubmit={handleSaveNeighborhood}
            className={`card grid grid-cols-1 gap-3 p-4 sm:grid-cols-4 ${editingId ? 'ring-2 ring-gov-500' : ''}`}
          >
            <input
              required
              className="input-field"
              placeholder="Mã Khu phố (KP1, KP2...) *"
              value={nbForm.code}
              onChange={(e) => setNbForm({ ...nbForm, code: e.target.value })}
            />
            <input
              required
              className="input-field"
              placeholder="Tên Khu phố (Khu phố 1...) *"
              value={nbForm.name}
              onChange={(e) => setNbForm({ ...nbForm, name: e.target.value })}
            />
            <input
              className="input-field"
              placeholder="Địa bàn / Ghi chú (tùy chọn)"
              value={nbForm.address}
              onChange={(e) => setNbForm({ ...nbForm, address: e.target.value })}
            />
            <div className="flex gap-2">
              <button type="submit" className="btn-primary flex-1 text-xs">
                {editingId ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                {editingId ? 'Lưu sửa' : 'Thêm'}
              </button>
              {editingId && (
                <button type="button" onClick={cancelEdit} className="btn-secondary px-3 text-xs">
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </form>
        )}

        <div className="card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5 text-xs">
            <span className="font-bold text-slate-700">Danh sách Khu phố ({neighborhoods.length} Khu phố)</span>
            {isAdmin && (
              <button
                type="button"
                disabled={seeding15}
                onClick={handleSeed15}
                className="inline-flex items-center gap-1 rounded-lg border border-gov-200 bg-gov-50 px-3 py-1 font-bold text-gov-800 hover:bg-gov-100"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {seeding15 ? 'Đang khởi tạo...' : 'Khởi tạo nhanh 15 Khu phố (KP1 → KP15)'}
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100 text-left text-xs">
              <thead className="bg-slate-50 font-bold text-slate-600">
                <tr>
                  <th className="w-14 px-3 py-2.5 text-center">STT</th>
                  <th className="px-4 py-2.5">Mã</th>
                  <th className="px-4 py-2.5">Tên Khu phố</th>
                  <th className="px-4 py-2.5">Địa bàn / Ghi chú</th>
                  {isAdmin && <th className="px-4 py-2.5 text-right">Thao tác</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {neighborhoods.length === 0 && (
                  <tr>
                    <td colSpan={isAdmin ? 5 : 4} className="px-4 py-8 text-center text-slate-400">
                      Chưa có Khu phố nào. Admin có thể bấm nút &quot;Khởi tạo nhanh 15 Khu phố&quot; ở góc trên để tạo ngay KP1 → KP15.
                    </td>
                  </tr>
                )}
                {neighborhoods.map((n, idx) => (
                  <tr key={n.id} className={editingId === n.id ? 'bg-gov-50' : 'hover:bg-slate-50'}>
                    <td className="px-3 py-2.5 text-center font-mono font-bold text-slate-500">{idx + 1}</td>
                    <td className="px-4 py-2.5 font-mono font-bold text-gov-700">{n.code}</td>
                    <td className="px-4 py-2.5 font-bold text-slate-900">{n.name}</td>
                    <td className="px-4 py-2.5 text-slate-600">{n.address || '—'}</td>
                    {isAdmin && (
                      <td className="px-4 py-2.5 text-right space-x-1 whitespace-nowrap">
                        <button
                          onClick={() => {
                            setEditingId(n.id);
                            setNbForm({ code: n.code || '', name: n.name || '', address: n.address || '', order: n.order || idx + 1 });
                          }}
                          className="rounded-lg p-1.5 text-gov-700 hover:bg-gov-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => handleDelete('master_neighborhoods', n.id)}
                          className="rounded-lg p-1.5 text-red-600 hover:bg-red-50"
                        >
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
    );
  }

  // ===== TAB: CÁN BỘ KHU PHỐ (BÍ THƯ CHI BỘ, TRƯỞNG KHU PHỐ, TRƯỞNG BAN CTMT) =====
  const filteredOfficials = officials.filter((o) => {
    if (filterNbId && o.neighborhoodId !== filterNbId) return false;
    if (filterRole && o.roleType !== filterRole) return false;
    return true;
  });

  return (
    <div className="space-y-4">
      {isAdmin && (
        <form
          onSubmit={handleSaveOfficial}
          className={`card grid grid-cols-1 gap-3 p-4 sm:grid-cols-5 ${editingId ? 'ring-2 ring-gov-500' : ''}`}
        >
          <select
            required
            className="input-field"
            value={offForm.neighborhoodId}
            onChange={(e) => setOffForm({ ...offForm, neighborhoodId: e.target.value })}
          >
            <option value="">-- Chọn Khu phố * --</option>
            {neighborhoods.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name} ({n.code})
              </option>
            ))}
          </select>

          <select
            required
            className="input-field"
            value={offForm.roleType}
            onChange={(e) => setOffForm({ ...offForm, roleType: e.target.value })}
          >
            {NEIGHBORHOOD_ROLE_OPTIONS.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </select>

          <input
            required
            className="input-field"
            placeholder="Họ và tên *"
            value={offForm.fullName}
            onChange={(e) => setOffForm({ ...offForm, fullName: e.target.value })}
          />

          <input
            maxLength={10}
            className="input-field"
            placeholder="SĐT 10 số"
            value={offForm.phone}
            onChange={(e) => setOffForm({ ...offForm, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })}
          />

          <div className="flex gap-2">
            <button type="submit" className="btn-primary flex-1 text-xs">
              {editingId ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              {editingId ? 'Lưu sửa' : 'Thêm'}
            </button>
            {editingId && (
              <button type="button" onClick={cancelEdit} className="btn-secondary px-3 text-xs">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </form>
      )}

      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-slate-700">Cán bộ Khu phố ({filteredOfficials.length})</span>
            <select
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
              value={filterNbId}
              onChange={(e) => setFilterNbId(e.target.value)}
            >
              <option value="">Tất cả Khu phố</option>
              {neighborhoods.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
            <select
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
              value={filterRole}
              onChange={(e) => setFilterRole(e.target.value)}
            >
              <option value="">Tất cả chức danh</option>
              {NEIGHBORHOOD_ROLE_OPTIONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => downloadNeighborhoodOfficialsTemplate(neighborhoods)}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Tải Excel mẫu
                </button>
                <button
                  type="button"
                  onClick={() => excelRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-gov-200 bg-gov-50 px-2.5 py-1 font-semibold text-gov-800 hover:bg-gov-100"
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
                <th className="w-14 px-3 py-2.5 text-center">STT</th>
                <th className="px-4 py-2.5">Khu phố</th>
                <th className="px-4 py-2.5">Chức danh</th>
                <th className="px-4 py-2.5">Họ và tên</th>
                <th className="px-4 py-2.5">SĐT</th>
                {isAdmin && <th className="px-4 py-2.5 text-right">Thao tác</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredOfficials.length === 0 && (
                <tr>
                  <td colSpan={isAdmin ? 6 : 5} className="px-4 py-8 text-center text-slate-400">
                    {neighborhoods.length === 0
                      ? 'Hãy vào tab "Khu phố (15 KP)" bấm Khởi tạo 15 Khu phố trước khi thêm Cán bộ Khu phố.'
                      : 'Chưa có Cán bộ Khu phố nào.'}
                  </td>
                </tr>
              )}
              {filteredOfficials.map((o, idx) => (
                <tr key={o.id} className={editingId === o.id ? 'bg-gov-50' : 'hover:bg-slate-50'}>
                  <td className="px-3 py-2.5 text-center font-mono font-bold text-slate-500">{idx + 1}</td>
                  <td className="px-4 py-2.5 font-bold text-gov-800">{o.neighborhoodName}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        o.roleType === 'bi_thu'
                          ? 'bg-red-50 text-red-800'
                          : o.roleType === 'truong_kp'
                          ? 'bg-blue-50 text-blue-800'
                          : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {o.roleLabel}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-bold text-slate-900">{o.fullName}</td>
                  <td className="px-4 py-2.5 font-mono">
                    {showPhones && o.phone ? o.phone : o.phoneMasked || '—'}
                  </td>
                  {isAdmin && (
                    <td className="px-4 py-2.5 text-right space-x-1 whitespace-nowrap">
                      <button
                        onClick={() => {
                          setEditingId(o.id);
                          setOffForm({
                            neighborhoodId: o.neighborhoodId || '',
                            roleType: o.roleType || 'bi_thu',
                            fullName: o.fullName || '',
                            phone: o.phone || '',
                          });
                        }}
                        className="rounded-lg p-1.5 text-gov-700 hover:bg-gov-50"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => handleDelete('master_neighborhood_officials', o.id)}
                        className="rounded-lg p-1.5 text-red-600 hover:bg-red-50"
                      >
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

      {/* Modal Xem trước Import Excel Cán bộ Khu phố */}
      {importPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <div className="flex max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                  <FileSpreadsheet className="h-5 w-5 text-emerald-700" />
                  Xem trước Import Excel — Cán bộ 15 Khu phố
                </h2>
                <p className="text-xs text-slate-500">Tệp: {importPreview.fileName}</p>
              </div>
              <button onClick={() => setImportPreview(null)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-5 py-3 text-xs">
              <div className="flex flex-wrap gap-2">
                <span className="rounded-full bg-slate-200 px-2.5 py-1 font-bold">Tổng: {importPreview.summary.total}</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 font-bold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Hợp lệ: {importPreview.summary.validNew}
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
                      <td className="px-3 py-2 text-center font-mono text-slate-500">{r.rowNumber}</td>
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
