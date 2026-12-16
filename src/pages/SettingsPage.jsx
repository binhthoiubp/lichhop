import React, { useEffect, useState } from 'react';
import { Save, CheckCircle2, Settings } from 'lucide-react';
import { apiRequest } from '../services/apiClient';
import { useSettings } from '../contexts/SettingsContext';

export default function SettingsPage() {
  const { settings, reloadSettings } = useSettings();
  const [form, setForm] = useState(settings);
  const [receiversText, setReceiversText] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setForm(settings);
    setReceiversText((settings.defaultWeeklyReceivers || []).join('\n'));
  }, [settings]);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSavedMsg('');
    try {
      const payload = {
        parentOrgName: form.parentOrgName.trim(),
        orgName: form.orgName.trim(),
        localityName: form.localityName.trim(),
        defaultAddress: form.defaultAddress.trim(),
        invitationSymbol: form.invitationSymbol.trim() || 'GM-UBND',
        driveRootFolderId: (form.driveRootFolderId || '').trim(),
        attendanceWindowBeforeMin: Number(form.attendanceWindowBeforeMin) || 30,
        attendanceWindowAfterMin: Number(form.attendanceWindowAfterMin) || 20,
        defaultWeeklyReceivers: receiversText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      };

      await apiRequest('/api/admin/master-data', {
        method: 'POST',
        body: { action: 'save_settings', payload },
      });
      await reloadSettings();
      setSavedMsg('Đã lưu Cài đặt Hệ thống và ghi nhận vào Audit Log.');
    } catch (err) {
      setError(err.message || 'Không thể lưu cấu hình hệ thống.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
          <Settings className="h-5 w-5 text-gov-700" /> Cài đặt Hệ thống động (Nhân rộng đa cơ quan)
        </h1>
        <p className="text-sm text-slate-500">
          Tùy chỉnh thông tin hành chính theo Nghị định 30/2020/NĐ-CP — tự động áp dụng khi xuất Lịch công tác tuần và Giấy mời.
        </p>
      </div>

      {savedMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> {savedMsg}
        </div>
      )}
      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <form onSubmit={handleSave} className="card space-y-5 p-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Tên cơ quan chủ quản (IN HOA)</label>
            <input
              className="input-field"
              value={form.parentOrgName || ''}
              onChange={(e) => setForm({ ...form, parentOrgName: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Tên cơ quan / đơn vị (IN HOA)</label>
            <input
              className="input-field"
              value={form.orgName || ''}
              onChange={(e) => setForm({ ...form, orgName: e.target.value })}
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Địa danh hành chính</label>
            <input
              className="input-field"
              value={form.localityName || ''}
              onChange={(e) => setForm({ ...form, localityName: e.target.value })}
              placeholder="VD: Bình Thới"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Ký hiệu viết tắt Giấy mời</label>
            <input
              className="input-field"
              value={form.invitationSymbol || ''}
              onChange={(e) => setForm({ ...form, invitationSymbol: e.target.value })}
              placeholder="VD: GM-UBND"
              required
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Địa chỉ trụ sở mặc định</label>
          <input
            className="input-field"
            value={form.defaultAddress || ''}
            onChange={(e) => setForm({ ...form, defaultAddress: e.target.value })}
            required
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            Khối "Nơi nhận" mặc định của Lịch công tác tuần (mỗi dòng 1 mục)
          </label>
          <textarea
            rows={5}
            className="input-field"
            value={receiversText}
            onChange={(e) => setReceiversText(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Google Drive Root Folder ID</label>
            <input
              className="input-field font-mono text-xs"
              placeholder="Để trống sẽ dùng biến môi trường server"
              value={form.driveRootFolderId || ''}
              onChange={(e) => setForm({ ...form, driveRootFolderId: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Mở điểm danh trước giờ họp (phút)</label>
            <input
              type="number"
              min={5}
              max={120}
              className="input-field"
              value={form.attendanceWindowBeforeMin ?? 30}
              onChange={(e) => setForm({ ...form, attendanceWindowBeforeMin: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Khóa điểm danh sau giờ họp (phút)</label>
            <input
              type="number"
              min={5}
              max={120}
              className="input-field"
              value={form.attendanceWindowAfterMin ?? 20}
              onChange={(e) => setForm({ ...form, attendanceWindowAfterMin: e.target.value })}
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button type="submit" disabled={saving} className="btn-primary">
            <Save className="h-4 w-4" />
            {saving ? 'Đang lưu...' : 'Lưu Cài đặt Hệ thống'}
          </button>
        </div>
      </form>
    </div>
  );
}
