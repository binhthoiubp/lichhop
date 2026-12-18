import React, { useEffect, useState } from 'react';
import { collection, getDocs, orderBy, query } from 'firebase/firestore';
import { Users, UserPlus, RefreshCw, ShieldAlert, Lock, Unlock, KeyRound } from 'lucide-react';
import { db } from '../services/firebase';
import { apiRequest } from '../services/apiClient';
import { sortStaffList } from '../utils/staffSort';
import { ROLE_LABELS } from '../contexts/AuthContext';

export default function AdminUsersPage() {
  const [users, setUsers] = useState([]);
  const [units, setUnits] = useState([]);
  const [staffList, setStaffList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [form, setForm] = useState({
    email: '',
    password: '',
    fullName: '',
    role: 'internal_delegate',
    unitId: '',
    staffId: '',
    shortTitle: '',
    fullTitle: '',
    phone: '',
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [uSnap, unitSnap, sSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), orderBy('fullName', 'asc'))),
        getDocs(query(collection(db, 'master_units'), orderBy('order', 'asc'))),
        getDocs(query(collection(db, 'master_staff'), orderBy('order', 'asc'))),
      ]);
      setUsers(uSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setUnits(unitSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      setStaffList(sortStaffList(sSnap.docs.map((d) => ({ id: d.id, ...d.data() }))));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    setSuccess('');
    try {
      const unitObj = units.find((u) => u.id === form.unitId);
      await apiRequest('/api/admin/users', {
        method: 'POST',
        body: {
          action: 'create',
          ...form,
          unitName: unitObj?.name || '',
        },
      });
      setSuccess(`Đã tạo tài khoản ${form.email} thành công! Người dùng sẽ được yêu cầu quét QR kích hoạt 2FA khi đăng nhập lần đầu.`);
      setForm({
        email: '',
        password: '',
        fullName: '',
        role: 'internal_delegate',
        unitId: '',
        staffId: '',
        shortTitle: '',
        fullTitle: '',
        phone: '',
      });
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset2FA = async (u) => {
    const reason = window.prompt(`Nhập lý do đặt lại 2FA cho ${u.fullName}:`, 'Người dùng thay đổi/mất điện thoại');
    if (!reason) return;
    try {
      await apiRequest('/api/admin/users', {
        method: 'POST',
        body: { action: 'reset_2fa', uid: u.uid, reason },
      });
      setSuccess(`Đã đặt lại 2FA cho ${u.fullName}.`);
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleResetPassword = async (u) => {
    const newPassword = window.prompt(`Nhập mật khẩu mới (>= 8 ký tự) cấp lại cho ${u.fullName}:`);
    if (!newPassword) return;
    if (newPassword.length < 8) {
      setError('Mật khẩu mới phải có tối thiểu 8 ký tự.');
      return;
    }
    const reason = window.prompt('Nhập lý do cấp lại mật khẩu (ghi Audit Log):', 'Cán bộ quên mật khẩu, liên hệ Quản trị viên');
    if (!reason) return;
    try {
      await apiRequest('/api/admin/users', {
        method: 'POST',
        body: { action: 'reset_password', uid: u.uid, newPassword, reason },
      });
      setSuccess(`Đã cấp lại mật khẩu mới cho ${u.fullName} và thu hồi phiên đăng nhập cũ.`);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleToggleActive = async (u) => {
    const nextState = !u.isActive;
    const reason = window.prompt(`Nhập lý do ${nextState ? 'mở khóa' : 'khóa'} tài khoản ${u.fullName}:`);
    if (reason === null) return;
    try {
      await apiRequest('/api/admin/users', {
        method: 'POST',
        body: { action: 'toggle_active', uid: u.uid, isActive: nextState, reason },
      });
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleChangeRole = async (u, newRole) => {
    try {
      await apiRequest('/api/admin/users', {
        method: 'POST',
        body: { action: 'update', uid: u.uid, role: newRole },
      });
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
          <Users className="h-5 w-5 text-gov-700" /> Quản lý Tài khoản &amp; Phân quyền (4 Vai trò + 2FA)
        </h1>
        <p className="text-sm text-slate-500">
          Cấp tài khoản nội bộ, gán vai trò, liên kết đơn vị/cán bộ và hỗ trợ đặt lại 2FA khi cán bộ đổi điện thoại.
        </p>
      </div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {success && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{success}</div>}

      {/* Form tạo tài khoản mới */}
      <form onSubmit={handleCreate} className="card space-y-4 p-5">
        <h2 className="flex items-center gap-2 text-sm font-bold text-slate-800">
          <UserPlus className="h-4 w-4 text-gov-700" /> Tạo tài khoản nội bộ mới
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <input
            type="email"
            required
            className="input-field"
            placeholder="Email đăng nhập *"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
          <input
            type="password"
            required
            minLength={8}
            className="input-field"
            placeholder="Mật khẩu ban đầu (>= 8 ký tự) *"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
          <input
            type="text"
            required
            className="input-field"
            placeholder="Họ và tên *"
            value={form.fullName}
            onChange={(e) => setForm({ ...form, fullName: e.target.value })}
          />
          <select
            className="input-field"
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
          >
            {Object.entries(ROLE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>

          <select
            className="input-field"
            value={form.unitId}
            onChange={(e) => setForm({ ...form, unitId: e.target.value })}
          >
            <option value="">-- Chọn Đơn vị công tác --</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>

          <select
            className="input-field"
            value={form.staffId}
            onChange={(e) => {
              const s = staffList.find((x) => x.id === e.target.value);
              setForm({
                ...form,
                staffId: e.target.value,
                fullName: form.fullName || s?.fullName || '',
                shortTitle: form.shortTitle || s?.shortTitle || '',
                fullTitle: form.fullTitle || s?.fullTitle || '',
              });
            }}
          >
            <option value="">-- Liên kết Danh mục Cán bộ (tùy chọn) --</option>
            {staffList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.fullName} ({s.shortTitle})
              </option>
            ))}
          </select>

          <input
            type="text"
            className="input-field"
            placeholder="Chức danh đầy đủ"
            value={form.fullTitle}
            onChange={(e) => setForm({ ...form, fullTitle: e.target.value })}
          />

          <input
            type="text"
            maxLength={10}
            className="input-field"
            placeholder="SĐT 10 số (chống trùng chéo điểm danh)"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })}
          />
        </div>
        <div className="flex justify-end">
          <button type="submit" disabled={submitting} className="btn-primary">
            <UserPlus className="h-4 w-4" /> {submitting ? 'Đang tạo...' : 'Tạo tài khoản'}
          </button>
        </div>
      </form>

      {/* Bảng danh sách tài khoản */}
      <div className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h2 className="text-sm font-bold text-slate-800">Danh sách tài khoản ({users.length})</h2>
          <button onClick={loadData} className="btn-secondary py-1.5 text-xs">
            <RefreshCw className="h-3.5 w-3.5" /> Tải lại
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3">Cán bộ / Email</th>
                <th className="px-4 py-3">Đơn vị / Chức danh</th>
                <th className="px-4 py-3">Vai trò</th>
                <th className="px-4 py-3">2FA</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    Đang tải danh sách tài khoản...
                  </td>
                </tr>
              )}
              {!loading &&
                users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{u.fullName}</div>
                      <div className="text-slate-500">{u.email}</div>
                      {u.phoneMasked && <div className="font-mono text-[11px] text-slate-400">{u.phoneMasked}</div>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-slate-800">{u.unitName || '—'}</div>
                      <div className="text-slate-500">{u.fullTitle || u.shortTitle || ''}</div>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        value={u.role}
                        onChange={(e) => handleChangeRole(u, e.target.value)}
                      >
                        {Object.entries(ROLE_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      {u.twoFactorEnabled ? (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-medium text-emerald-800">Đã bật</span>
                      ) : (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800">Chưa kích hoạt</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {u.isActive ? (
                        <span className="text-emerald-700 font-semibold">Hoạt động</span>
                      ) : (
                        <span className="text-red-600 font-semibold">Đã khóa</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        onClick={() => handleResetPassword(u)}
                        className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-1 text-blue-800 hover:bg-blue-100"
                        title="Cấp lại mật khẩu"
                      >
                        <KeyRound className="h-3.5 w-3.5" /> Reset MK
                      </button>
                      <button
                        onClick={() => handleReset2FA(u)}
                        className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-amber-800 hover:bg-amber-100"
                        title="Đặt lại 2FA"
                      >
                        <ShieldAlert className="h-3.5 w-3.5" /> Reset 2FA
                      </button>
                      <button
                        onClick={() => handleToggleActive(u)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-slate-700 hover:bg-slate-100"
                      >
                        {u.isActive ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                        {u.isActive ? 'Khóa' : 'Mở'}
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
