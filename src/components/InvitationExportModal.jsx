import React, { useEffect, useState } from 'react';
import { collection, getDocs, orderBy, query } from 'firebase/firestore';
import { FileDown, Plus, Trash2, X, Users, Check } from 'lucide-react';
import { db } from '../services/firebase';
import { exportBatchInvitationsDocx } from '../services/docxExporter';
import { useSettings } from '../contexts/SettingsContext';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../services/apiClient';
import { sortStaffList } from '../utils/staffSort';

/**
 * Modal xuất Giấy mời đích danh hàng loạt — Kiểu A (1 file .docx duy nhất, ngắt trang sẵn).
 * Hỗ trợ chọn nhanh nhiều Cán bộ / Đơn vị từ Danh mục chuẩn (Master Data) + thêm tay khách ngoài.
 */
export default function InvitationExportModal({ open, onClose, meeting, meetingPin = '' }) {
  const { settings } = useSettings();
  const { profile } = useAuth();
  const [signers, setSigners] = useState([]);
  const [masterStaff, setMasterStaff] = useState([]);
  const [masterUnits, setMasterUnits] = useState([]);
  const [nbOfficials, setNbOfficials] = useState([]);
  const [selectedSignerId, setSelectedSignerId] = useState('');
  const [docNumber, setDocNumber] = useState('');
  const [includePortalInfo, setIncludePortalInfo] = useState(Boolean(meetingPin));
  const [preparationNote, setPreparationNote] = useState(meeting?.note || '');
  const [receiversText, setReceiversText] = useState('Như trên;\nCT, các PCT UBND phường;\nLưu: VT.');
  const [invitees, setInvitees] = useState([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerTab, setPickerTab] = useState('staff'); // 'staff' | 'units' | 'nb_officials'
  const [pickedStaffIds, setPickedStaffIds] = useState([]);
  const [pickedUnitIds, setPickedUnitIds] = useState([]);
  const [pickedNbIds, setPickedNbIds] = useState([]);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setPickerOpen(false);
    setPickedStaffIds([]);
    setPickedUnitIds([]);
    setPickedNbIds([]);
    setPreparationNote(meeting?.note || '');
    setInvitees(
      Array.isArray(meeting?.invitees) && meeting.invitees.length > 0
        ? meeting.invitees.map((i) => ({ salutation: 'Đồng chí', ...i }))
        : [{ recipientName: '', recipientTitle: '', unitName: '', salutation: 'Đồng chí' }]
    );

    (async () => {
      try {
        const [sgSnap, stSnap, uSnap] = await Promise.all([
          getDocs(query(collection(db, 'master_signers'), orderBy('order', 'asc'))),
          getDocs(query(collection(db, 'master_staff'), orderBy('order', 'asc'))),
          getDocs(query(collection(db, 'master_units'), orderBy('order', 'asc'))),
        ]);
        const sgList = sgSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((s) => s.isActive !== false);
        setSigners(sgList);
        if (sgList.length > 0) setSelectedSignerId(sgList[0].id);
        setMasterStaff(sortStaffList(stSnap.docs.map((d) => ({ id: d.id, ...d.data() }))));
        setMasterUnits(uSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
        try {
          const nbRes = await apiRequest('/api/admin/master-data', {
            method: 'POST',
            body: { action: 'list_neighborhoods' },
          });
          setNbOfficials(nbRes.officials || []);
        } catch {
          setNbOfficials([]);
        }
      } catch (e) {
        console.error(e);
      }
    })();
  }, [open, meeting]);

  if (!open || !meeting) return null;

  const addRow = () =>
    setInvitees((prev) => [...prev, { recipientName: '', recipientTitle: '', unitName: '', salutation: 'Đồng chí' }]);

  const updateRow = (idx, field, val) =>
    setInvitees((prev) => prev.map((row, i) => (i === idx ? { ...row, [field]: val } : row)));

  const removeRow = (idx) => setInvitees((prev) => prev.filter((_, i) => i !== idx));

  const togglePick = (list, setList, id) => {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const applyQuickPick = () => {
    const added = [];
    pickedStaffIds.forEach((sid) => {
      const s = masterStaff.find((x) => x.id === sid);
      if (s) {
        added.push({
          recipientName: `Đồng chí ${s.fullName}`,
          recipientTitle: s.fullTitle || s.shortTitle || '',
          unitName: s.unitName || '',
          salutation: 'Đồng chí',
        });
      }
    });
    pickedUnitIds.forEach((uid) => {
      const u = masterUnits.find((x) => x.id === uid);
      if (u) {
        added.push({
          recipientName: u.name,
          recipientTitle: '',
          unitName: '',
          salutation: 'Quý cơ quan',
        });
      }
    });

    pickedNbIds.forEach((oid) => {
      const o = nbOfficials.find((x) => x.id === oid);
      if (o) {
        added.push({
          recipientName: `${o.roleType === 'bi_thu' ? 'Đồng chí' : 'Ông/Bà'} ${o.fullName}`,
          recipientTitle: o.roleLabel || '',
          unitName: o.neighborhoodName || '',
          salutation: o.roleType === 'bi_thu' ? 'Đồng chí' : 'Ông/Bà',
        });
      }
    });

    if (added.length > 0) {
      setInvitees((prev) => {
        const nonEmpty = prev.filter((r) => r.recipientName.trim() || r.unitName.trim());
        const existingKeys = new Set(nonEmpty.map((r) => `${r.recipientName}|${r.unitName}`));
        const uniqueNew = added.filter((r) => !existingKeys.has(`${r.recipientName}|${r.unitName}`));
        return [...nonEmpty, ...uniqueNew];
      });
    }
    setPickedStaffIds([]);
    setPickedUnitIds([]);
    setPickedNbIds([]);
    setPickerOpen(false);
  };

  const handleExport = async () => {
    setError('');
    const validInvitees = invitees.filter((i) => i.recipientName.trim() || i.unitName.trim());
    if (validInvitees.length === 0) {
      setError('Vui lòng thêm ít nhất 1 cá nhân hoặc đơn vị nhận Giấy mời.');
      return;
    }

    setExporting(true);
    try {
      const signer = signers.find((s) => s.id === selectedSignerId) || {
        headingLines: ['TL. CHỦ TỊCH', 'CHÁNH VĂN PHÒNG'],
        signerFullName: '',
      };
      await exportBatchInvitationsDocx({
        meeting,
        invitees: validInvitees,
        settings,
        signer,
        docNumber,
        receivers: receiversText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        includePortalInfo,
        meetingPin,
        preparationNote,
        actor: profile,
      });
      onClose();
    } catch (err) {
      setError(err.message || 'Xuất Giấy mời thất bại.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">Xuất Giấy mời Đích danh Hàng loạt (Kiểu A)</h3>
            <p className="text-xs text-slate-500">1 file .docx ngắt trang sẵn theo chuẩn NĐ 30/2020/NĐ-CP</p>
          </div>
          <button onClick={onClose} className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          {error && <div className="rounded-xl bg-red-50 p-3 text-xs font-semibold text-red-700">{error}</div>}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Số hiệu dùng chung (Số: .../{settings.invitationSymbol})
              </label>
              <input
                type="text"
                className="input-field"
                placeholder="Để trống nếu Văn thư đóng số sau"
                value={docNumber}
                onChange={(e) => setDocNumber(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Thẩm quyền ký Giấy mời</label>
              <select
                className="input-field"
                value={selectedSignerId}
                onChange={(e) => setSelectedSignerId(e.target.value)}
              >
                {signers.length === 0 && <option value="">Mặc định (TL. Chủ tịch - Chánh Văn phòng)</option>}
                {signers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} — {s.signerFullName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Danh sách Kính gửi + Chọn nhanh Master Data */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-700">
                Danh sách Kính gửi ({invitees.length} trang)
              </label>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setPickerOpen((v) => !v)}
                  className="btn-secondary py-1.5 px-3 text-xs text-gov-800 border-gov-300"
                >
                  <Users className="h-3.5 w-3.5" /> Chọn nhanh từ Danh mục
                </button>
                <button type="button" onClick={addRow} className="btn-secondary py-1.5 px-3 text-xs">
                  <Plus className="h-3.5 w-3.5" /> Thêm khách ngoài
                </button>
              </div>
            </div>

            {/* Hộp chọn nhanh Cán bộ / Đơn vị */}
            {pickerOpen && (
              <div className="rounded-2xl border border-gov-200 bg-gov-50/60 p-3.5 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPickerTab('staff')}
                      className={`rounded-lg px-3 py-1 font-bold ${
                        pickerTab === 'staff' ? 'bg-gov-700 text-white' : 'bg-white text-slate-600'
                      }`}
                    >
                      Cán bộ / Công chức ({masterStaff.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPickerTab('units')}
                      className={`rounded-lg px-3 py-1 font-bold ${
                        pickerTab === 'units' ? 'bg-gov-700 text-white' : 'bg-white text-slate-600'
                      }`}
                    >
                      Đơn vị ({masterUnits.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPickerTab('nb_officials')}
                      className={`rounded-lg px-3 py-1 font-bold ${
                        pickerTab === 'nb_officials' ? 'bg-gov-700 text-white' : 'bg-white text-slate-600'
                      }`}
                    >
                      Cán bộ Khu phố ({nbOfficials.length})
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={applyQuickPick}
                    disabled={pickedStaffIds.length === 0 && pickedUnitIds.length === 0 && pickedNbIds.length === 0}
                    className="btn-primary py-1 px-3 text-xs"
                  >
                    <Check className="h-3.5 w-3.5" /> Thêm ({pickedStaffIds.length + pickedUnitIds.length + pickedNbIds.length})
                  </button>
                </div>

                {pickerTab === 'nb_officials' && nbOfficials.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { role: 'bi_thu', label: 'Chọn tất cả Bí thư Chi bộ' },
                      { role: 'truong_kp', label: 'Chọn tất cả Trưởng Khu phố' },
                      { role: 'truong_ban_ctmt', label: 'Chọn tất cả Trưởng Ban CT MTTQ' },
                    ].map((preset) => (
                      <button
                        key={preset.role}
                        type="button"
                        onClick={() => {
                          const ids = nbOfficials.filter((o) => o.roleType === preset.role).map((o) => o.id);
                          setPickedNbIds((prev) => Array.from(new Set([...prev, ...ids])));
                        }}
                        className="rounded-lg border border-gov-200 bg-white px-2 py-1 text-[11px] font-semibold text-gov-800 hover:bg-gov-100"
                      >
                        + {preset.label}
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto rounded-xl bg-white p-2.5 sm:grid-cols-2">
                  {pickerTab === 'staff'
                    ? masterStaff.map((s) => (
                        <label key={s.id} className="flex cursor-pointer items-center gap-2 rounded p-1 hover:bg-slate-50">
                          <input
                            type="checkbox"
                            checked={pickedStaffIds.includes(s.id)}
                            onChange={() => togglePick(pickedStaffIds, setPickedStaffIds, s.id)}
                          />
                          <span className="truncate">
                            <strong>{s.fullName}</strong> ({s.shortTitle})
                          </span>
                        </label>
                      ))
                    : pickerTab === 'units'
                    ? masterUnits.map((u) => (
                        <label key={u.id} className="flex cursor-pointer items-center gap-2 rounded p-1 hover:bg-slate-50">
                          <input
                            type="checkbox"
                            checked={pickedUnitIds.includes(u.id)}
                            onChange={() => togglePick(pickedUnitIds, setPickedUnitIds, u.id)}
                          />
                          <span className="truncate font-semibold">{u.name}</span>
                        </label>
                      ))
                    : nbOfficials.map((o) => (
                        <label key={o.id} className="flex cursor-pointer items-center gap-2 rounded p-1 hover:bg-slate-50">
                          <input
                            type="checkbox"
                            checked={pickedNbIds.includes(o.id)}
                            onChange={() => togglePick(pickedNbIds, setPickedNbIds, o.id)}
                          />
                          <span className="truncate">
                            <strong>{o.fullName}</strong> — {o.roleLabel} ({o.neighborhoodName})
                          </span>
                        </label>
                      ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              {invitees.map((row, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2">
                  <input
                    className="input-field col-span-12 py-1.5 text-xs sm:col-span-4"
                    placeholder="Họ tên / Cơ quan"
                    value={row.recipientName}
                    onChange={(e) => updateRow(idx, 'recipientName', e.target.value)}
                  />
                  <input
                    className="input-field col-span-6 py-1.5 text-xs sm:col-span-3"
                    placeholder="Chức danh"
                    value={row.recipientTitle}
                    onChange={(e) => updateRow(idx, 'recipientTitle', e.target.value)}
                  />
                  <input
                    className="input-field col-span-6 py-1.5 text-xs sm:col-span-3"
                    placeholder="Đơn vị"
                    value={row.unitName}
                    onChange={(e) => updateRow(idx, 'unitName', e.target.value)}
                  />
                  <div className="col-span-12 flex items-center gap-1 sm:col-span-2">
                    <select
                      className="input-field px-2 py-1.5 text-xs"
                      value={row.salutation || 'Đồng chí'}
                      onChange={(e) => updateRow(idx, 'salutation', e.target.value)}
                    >
                      <option value="Đồng chí">Đồng chí</option>
                      <option value="Quý cơ quan">Quý cơ quan</option>
                      <option value="Ông/Bà">Ông/Bà</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => removeRow(idx)}
                      className="rounded-lg p-1.5 text-red-600 hover:bg-red-50"
                      title="Xóa dòng"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Ghi chú chuẩn bị</label>
              <textarea
                rows={3}
                className="input-field text-xs"
                value={preparationNote}
                onChange={(e) => setPreparationNote(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Khối Nơi nhận</label>
              <textarea
                rows={3}
                className="input-field text-xs"
                value={receiversText}
                onChange={(e) => setReceiversText(e.target.value)}
              />
            </div>
          </div>

          {meetingPin && (
            <label className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900">
              <input
                type="checkbox"
                checked={includePortalInfo}
                onChange={(e) => setIncludePortalInfo(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              <span>
                In kèm đường dẫn <strong>Phòng họp không giấy</strong> &amp; <strong>Mã PIN ({meetingPin})</strong>
              </span>
            </label>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button type="button" onClick={onClose} className="btn-secondary py-2 text-xs">
            Hủy
          </button>
          <button type="button" disabled={exporting} onClick={handleExport} className="btn-primary py-2 text-xs">
            <FileDown className="h-4 w-4" />
            {exporting ? 'Đang xuất...' : `Xuất Word (${invitees.length} trang)`}
          </button>
        </div>
      </div>
    </div>
  );
}
