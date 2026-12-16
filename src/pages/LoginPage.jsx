import React, { useState, useEffect } from 'react';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { QRCodeSVG } from 'qrcode.react';
import {
  Building2,
  KeyRound,
  ShieldCheck,
  LogOut,
  AlertTriangle,
  Loader2,
  UserCog,
  FileText,
  DoorOpen,
  User,
  ExternalLink,
} from 'lucide-react';
import { auth, isFirebaseConfigured, DEFAULT_SYSTEM_SETTINGS } from '../services/firebase';
import { apiRequest } from '../services/apiClient';
import { useAuth } from '../contexts/AuthContext';

export default function LoginPage() {
  const { authStatus, profile, logoutReason, clearLogoutReason, refreshSession, logout } = useAuth();
  const isLocalSandbox = import.meta.env.VITE_LOCAL_SANDBOX === 'true';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [localOtpHint, setLocalOtpHint] = useState('');
  const [qrSetup, setQrSetup] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isLocalSandbox || (authStatus !== 'need_2fa_verify' && authStatus !== 'need_2fa_setup')) {
      setLocalOtpHint('');
      return undefined;
    }
    let active = true;
    const fetchHint = async () => {
      try {
        const res = await apiRequest('/_local_auth/otp-hint', { method: 'GET' });
        if (active && res.code) setLocalOtpHint(res.code);
      } catch {
        // ignore
      }
    };
    fetchHint();
    const timer = setInterval(fetchHint, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [isLocalSandbox, authStatus, qrSetup]);

  useEffect(() => {
    if (authStatus !== 'need_2fa_setup') return;
    let active = true;
    (async () => {
      setLoading(true);
      setError('');
      try {
        const res = await apiRequest('/api/auth/2fa-setup', { method: 'POST', body: {} });
        if (active) setQrSetup(res);
      } catch (err) {
        if (active) setError(err.message || 'Không thể khởi tạo mã QR 2FA.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [authStatus]);

  const handlePasswordLogin = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch {
      setError('Email hoặc mật khẩu không chính xác.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm2FA = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const endpoint = authStatus === 'need_2fa_setup' ? '/api/auth/2fa-confirm' : '/api/auth/2fa-verify';
      await apiRequest(endpoint, { method: 'POST', body: { code: otpCode.trim() } });
      setOtpCode('');
      await refreshSession();
    } catch (err) {
      setError(err.message || 'Mã xác thực 6 số không đúng.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-gov-900 to-gov-800 p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-7 shadow-2xl sm:p-8">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gov-50 text-gov-700 shadow-inner">
            <Building2 className="h-7 w-7" />
          </div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-gov-700">
            {DEFAULT_SYSTEM_SETTINGS.orgName}
          </p>
          <h1 className="mt-1 text-xl font-extrabold text-slate-900">Phòng họp Không giấy</h1>
        </div>

        {!isFirebaseConfigured && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Chưa cấu hình tệp <code className="font-mono">.env</code>.</span>
          </div>
        )}

        {logoutReason && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900">
            {logoutReason}
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-xl bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700">
            {error}
          </div>
        )}

        {(authStatus === 'no_profile' || authStatus === 'inactive') && (
          <div className="space-y-4 text-center text-sm">
            <div className="rounded-xl bg-amber-50 p-4 text-amber-900">
              {authStatus === 'no_profile' ? 'Tài khoản chưa được cấp quyền.' : 'Tài khoản đang bị tạm khóa.'}
            </div>
            <button onClick={logout} className="btn-secondary w-full">
              <LogOut className="h-4 w-4" /> Đăng xuất
            </button>
          </div>
        )}

        {authStatus === 'unauthenticated' && (
          <form onSubmit={handlePasswordLogin} className="space-y-4">
            <div className="space-y-3">
              <input
                type="email"
                required
                className="input-field"
                placeholder="Email công vụ"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <input
                type="password"
                required
                className="input-field"
                placeholder="Mật khẩu"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <button type="submit" disabled={loading} onClick={clearLogoutReason} className="btn-primary w-full py-3">
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
              Đăng nhập nội bộ
            </button>

            <p className="text-center text-[11px] text-slate-500">
              Quên mật khẩu hoặc đổi thiết bị 2FA? Liên hệ <strong>Quản trị viên (Văn phòng)</strong> để cấp lại.
            </p>

            {isLocalSandbox && (
              <div className="space-y-2.5 border-t border-slate-100 pt-4">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500">
                  <span>CHỌN NHANH VAI TRÒ THỬ NGHIỆM</span>
                  <span className="font-mono text-slate-400">MK: 12345678</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { label: 'Quản trị hệ thống', email: 'admin@binhthoi.gov.vn', icon: UserCog },
                    { label: 'Lãnh đạo VP', email: 'lanhdao@binhthoi.gov.vn', icon: ShieldCheck },
                    { label: 'Chuyên viên VP', email: 'vanphong@binhthoi.gov.vn', icon: FileText },
                    { label: 'Đơn vị (VHXH)', email: 'vhxh@binhthoi.gov.vn', icon: DoorOpen },
                    { label: 'Đại biểu nội bộ', email: 'daibieu@binhthoi.gov.vn', icon: User },
                  ].map((acc) => {
                    const Icon = acc.icon;
                    const active = email === acc.email;
                    return (
                      <button
                        key={acc.email}
                        type="button"
                        onClick={() => {
                          setEmail(acc.email);
                          setPassword('12345678');
                        }}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition ${
                          active
                            ? 'border-gov-600 bg-gov-50 text-gov-800'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0 text-gov-700" />
                        <span className="truncate">{acc.label}</span>
                      </button>
                    );
                  })}
                </div>
                <a
                  href="/portal/mtg_live_now"
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-slate-100 py-2 text-xs font-semibold text-gov-800 hover:bg-slate-200"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Cổng Khách mời (PIN: 123456)
                </a>
              </div>
            )}
          </form>
        )}

        {authStatus === 'need_2fa_setup' && (
          <form onSubmit={handleConfirm2FA} className="space-y-4">
            <div className="text-center text-xs font-medium text-slate-600">
              Quét mã bằng <strong>Google Authenticator</strong>
            </div>
            {qrSetup?.otpauthUrl ? (
              <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <QRCodeSVG value={qrSetup.otpauthUrl} size={170} />
                <code className="mt-2 rounded bg-white px-2 py-0.5 font-mono text-[11px] text-slate-600">
                  {qrSetup.manualKey}
                </code>
              </div>
            ) : (
              <div className="flex justify-center py-8 text-xs text-slate-500">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Đang tạo mã QR...
              </div>
            )}

            {isLocalSandbox && localOtpHint && (
              <div className="flex items-center justify-between rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <span>
                  OTP Local: <strong className="font-mono text-sm">{localOtpHint}</strong>
                </span>
                <button type="button" onClick={() => setOtpCode(localOtpHint)} className="font-bold text-gov-700 underline">
                  Điền ngay
                </button>
              </div>
            )}

            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              className="input-field text-center font-mono text-2xl tracking-[0.4em]"
              placeholder="••••••"
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            />

            <div className="flex gap-2">
              <button type="button" onClick={logout} className="btn-secondary flex-1">
                Hủy
              </button>
              <button type="submit" disabled={loading || otpCode.length !== 6} className="btn-primary flex-1">
                <ShieldCheck className="h-4 w-4" /> Kích hoạt
              </button>
            </div>
          </form>
        )}

        {authStatus === 'need_2fa_verify' && (
          <form onSubmit={handleConfirm2FA} className="space-y-4">
            <div className="text-center">
              <div className="text-sm font-bold text-slate-900">{profile?.fullName}</div>
              <div className="text-xs text-slate-500">Nhập mã 6 số Google Authenticator</div>
            </div>

            {isLocalSandbox && localOtpHint && (
              <div className="flex items-center justify-between rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <span>
                  OTP Local: <strong className="font-mono text-sm">{localOtpHint}</strong>
                </span>
                <button type="button" onClick={() => setOtpCode(localOtpHint)} className="font-bold text-gov-700 underline">
                  Điền ngay
                </button>
              </div>
            )}

            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              autoFocus
              required
              className="input-field text-center font-mono text-2xl tracking-[0.4em]"
              placeholder="••••••"
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            />

            <div className="flex gap-2">
              <button type="button" onClick={logout} className="btn-secondary flex-1">
                Thoát
              </button>
              <button type="submit" disabled={loading || otpCode.length !== 6} className="btn-primary flex-1">
                <ShieldCheck className="h-4 w-4" /> Xác nhận
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
