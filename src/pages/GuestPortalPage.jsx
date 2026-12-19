import React, { useState, Suspense, lazy } from 'react';
import { useParams } from 'react-router-dom';
import {
  Building2,
  KeyRound,
  FileText,
  UserCheck,
  QrCode,
  CheckCircle2,
  Lock,
  Calendar,
  MapPin,
  Video,
  User,
  Users,
} from 'lucide-react';
import { apiRequest } from '../services/apiClient';
import { formatDateVn } from '../utils/dateUtils';
import { isValidVnPhone10 } from '../utils/phoneMask';
import {
  getOrCreateDeviceFingerprint,
  getGuestLocalCheckIn,
  markGuestCheckedInLocally,
} from '../utils/deviceFingerprint';
const DocumentViewer = lazy(() => import('../components/DocumentViewer'));
import QrScannerModal from '../components/QrScannerModal';

export default function GuestPortalPage() {
  const { meetingId } = useParams();
  const isLocalSandbox = import.meta.env.VITE_LOCAL_SANDBOX === 'true';
  const [pinCode, setPinCode] = useState('');
  const [portalData, setPortalData] = useState(null);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [tab, setTab] = useState('docs');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [localChecked, setLocalChecked] = useState(() => getGuestLocalCheckIn(meetingId));
  const [phone, setPhone] = useState('');
  const [fullName, setFullName] = useState('');
  const [unitName, setUnitName] = useState('');
  const [participationMode, setParticipationMode] = useState('official');
  const [proxyForName, setProxyForName] = useState('');
  const [checkInChannel, setCheckInChannel] = useState('in_person_qr');
  const [qrOpen, setQrOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleVerifyPin = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest('/api/portal/verify-pin', {
        method: 'POST',
        requireAuthToken: false,
        body: { meetingId, pinCode: pinCode.trim() },
      });
      setPortalData(res);
      setCheckInChannel(res.meeting.meetingFormat === 'online' ? 'online_direct' : 'in_person_qr');
      if (res.documents?.length > 0) setSelectedDoc(res.documents[0]);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const executeGuestCheckIn = async (qrPayload = '') => {
    setSubmitting(true);
    setError('');
    setSuccess('');
    try {
      const deviceFingerprintHash = getOrCreateDeviceFingerprint();
      const res = await apiRequest('/api/attendance/check-in', {
        method: 'POST',
        requireAuthToken: false,
        body: {
          meetingId,
          mode: 'guest',
          pinCode: pinCode.trim(),
          qrPayload,
          checkInChannel,
          participationMode,
          proxyForName: participationMode === 'proxy' ? proxyForName : '',
          phone: phone.trim(),
          fullName: fullName.trim(),
          unitName: unitName.trim(),
          deviceFingerprintHash,
        },
      });

      const receipt = {
        fullName: fullName.trim(),
        unitName: unitName.trim(),
        phone: phone.trim(),
        participationMode,
        proxyForName,
      };
      markGuestCheckedInLocally(meetingId, receipt);
      setLocalChecked(receipt);
      setSuccess(res.message || 'Điểm danh thành công!');
      setQrOpen(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleGuestSubmit = (e) => {
    e.preventDefault();
    setError('');
    if (!isValidVnPhone10(phone)) {
      setError('Số điện thoại phải gồm đúng 10 chữ số (VD: 0901234567).');
      return;
    }
    if (!fullName.trim() || !unitName.trim()) {
      setError('Vui lòng nhập Họ tên và Đơn vị.');
      return;
    }
    if (participationMode === 'proxy' && !proxyForName.trim()) {
      setError('Vui lòng nhập tên người được dự thay.');
      return;
    }
    if (checkInChannel === 'in_person_qr') {
      setQrOpen(true);
    } else {
      executeGuestCheckIn('');
    }
  };

  if (!portalData) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-gov-900 to-gov-800 p-4">
        <div className="w-full max-w-sm rounded-3xl bg-white p-7 shadow-2xl">
          <div className="mb-6 text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gov-50 text-gov-700">
              <Building2 className="h-7 w-7" />
            </div>
            <h1 className="text-lg font-extrabold text-slate-900">Phòng họp Không giấy</h1>
            <p className="mt-1 text-xs text-slate-500">Cổng dành cho Khách mời</p>
          </div>

          {error && (
            <div className="mb-4 rounded-xl bg-red-50 px-3 py-2.5 text-center text-xs font-semibold text-red-700">
              {error}
            </div>
          )}

          <form onSubmit={handleVerifyPin} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-center text-xs font-semibold text-slate-600">
                Nhập Mã PIN cuộc họp
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                autoFocus
                required
                className="input-field text-center font-mono text-3xl font-bold tracking-[0.35em]"
                placeholder="••••••"
                value={pinCode}
                onChange={(e) => setPinCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            </div>

            {isLocalSandbox && meetingId === 'mtg_live_now' && (
              <button
                type="button"
                onClick={() => setPinCode('123456')}
                className="w-full rounded-xl bg-amber-50 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
              >
                Mã PIN mẫu: 123456 (Bấm để điền)
              </button>
            )}

            <button type="submit" disabled={loading || pinCode.length < 4} className="btn-primary w-full py-3">
              <KeyRound className="h-4 w-4" />
              {loading ? 'Đang mở...' : 'Vào phòng họp'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const m = portalData.meeting;

  return (
    <div className="min-h-screen bg-slate-50 pb-12">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-gov-700">
                {portalData.orgName}
              </div>
              <h1 className="mt-0.5 text-lg font-extrabold text-slate-900">{m.title}</h1>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
              <span className="inline-flex items-center gap-1 rounded-full bg-gov-50 px-3 py-1 text-gov-800">
                <Calendar className="h-3.5 w-3.5" /> {formatDateVn(m.date)} • {m.startTimeLabel}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-slate-700">
                {m.meetingFormat === 'online' ? <Video className="h-3.5 w-3.5" /> : <MapPin className="h-3.5 w-3.5" />}
                {m.locationName}
              </span>
            </div>
          </div>

          {/* 2 Tab lớn, trực quan */}
          <div className="mt-4 grid grid-cols-2 gap-2 sm:inline-flex">
            <button
              onClick={() => setTab('docs')}
              className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold transition ${
                tab === 'docs'
                  ? 'bg-gov-700 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <FileText className="h-4 w-4" /> Tài liệu ({portalData.documents.length})
            </button>
            {m.enableAttendance !== false && (
              <button
                onClick={() => setTab('attendance')}
                className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold transition ${
                  tab === 'attendance'
                    ? 'bg-gov-700 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <UserCheck className="h-4 w-4" /> Điểm danh
                {localChecked && <CheckCircle2 className="h-4 w-4 text-emerald-400" />}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-4 p-4">
        {error && (
          <div className="rounded-xl bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">{error}</div>
        )}
        {success && (
          <div className="rounded-xl bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">{success}</div>
        )}

        {tab === 'docs' && (
          <div className="space-y-4">
            {m.guestDocUrl && (
              <div className="card flex flex-wrap items-center justify-between gap-3 border-emerald-200 bg-emerald-50/70 p-4">
                <div className="space-y-0.5">
                  <div className="text-xs font-extrabold text-emerald-900">Tài liệu cuộc họp dành cho Khách mời</div>
                  <div className="text-[11px] text-emerald-800">Bấm nút bên phải để mở xem trực tiếp bộ tài liệu họp.</div>
                </div>
                <a
                  href={m.guestDocUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-primary py-2 text-xs"
                >
                  <FileText className="h-4 w-4" /> Mở tài liệu cuộc họp
                </a>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="space-y-2 lg:col-span-4">
                {portalData.documents.length === 0 && !m.guestDocUrl && (
                  <div className="card p-6 text-center text-xs text-slate-400">Chưa có tài liệu.</div>
                )}
              {portalData.documents.map((d) => {
                const active = selectedDoc?.id === d.id;
                return (
                  <button
                    key={d.id}
                    onClick={() => setSelectedDoc(d)}
                    className={`flex w-full items-center gap-3 rounded-2xl border p-3.5 text-left transition ${
                      active
                        ? 'border-gov-600 bg-gov-50 shadow-sm'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                        active ? 'bg-gov-700 text-white' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      <FileText className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-slate-900">{d.title}</div>
                      <div className="truncate text-[11px] text-slate-500">{d.fileName}</div>
                    </div>
                  </button>
                );
              })}
            </div>
            <div className="lg:col-span-8">
              <Suspense fallback={<div className="card p-8 text-center text-xs text-slate-400">Đang tải trình xem tài liệu...</div>}>
                <DocumentViewer meetingId={meetingId} document={selectedDoc} />
              </Suspense>
            </div>
          </div>
          </div>
        )}

        {tab === 'attendance' && (
          <div className="mx-auto max-w-lg card p-6">
            {localChecked ? (
              <div className="py-4 text-center space-y-3">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                  <CheckCircle2 className="h-9 w-9" />
                </div>
                <h2 className="text-lg font-extrabold text-slate-900">Đã điểm danh thành công</h2>
                <div className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-700 space-y-1">
                  <div className="font-bold text-slate-900">{localChecked.fullName}</div>
                  <div className="text-xs text-slate-500">{localChecked.unitName}</div>
                  <div className="pt-1 text-xs font-semibold text-emerald-700">
                    {localChecked.participationMode === 'proxy'
                      ? `Dự thay: ${localChecked.proxyForName}`
                      : 'Tham dự chính thức'}
                  </div>
                </div>
              </div>
            ) : m.attendanceWindowStatus !== 'open' ? (
              <div className="py-6 text-center space-y-2">
                <Lock className="mx-auto h-10 w-10 text-amber-500" />
                <div className="text-sm font-bold text-slate-900">
                  {m.attendanceWindowStatus === 'too_early' && 'Chưa mở điểm danh (mở trước 30 phút)'}
                  {m.attendanceWindowStatus === 'too_late' && 'Đã hết thời gian điểm danh (+20 phút)'}
                  {m.attendanceWindowStatus === 'locked' && 'Đã chốt sổ điểm danh'}
                </div>
              </div>
            ) : (
              <form onSubmit={handleGuestSubmit} className="space-y-4">
                <h2 className="text-base font-extrabold text-slate-900">Thông tin điểm danh</h2>

                <div className="space-y-3">
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    required
                    className="input-field"
                    placeholder="Số điện thoại (10 chữ số) *"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  />
                  <input
                    required
                    className="input-field"
                    placeholder="Họ và tên *"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                  <input
                    required
                    className="input-field"
                    placeholder="Đơn vị công tác *"
                    value={unitName}
                    onChange={(e) => setUnitName(e.target.value)}
                  />
                </div>

                {/* Chọn trực quan Chính thức vs Dự thay */}
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: 'official', label: 'Chính thức', icon: User },
                    { id: 'proxy', label: 'Dự thay', icon: Users },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    const active = participationMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setParticipationMode(opt.id)}
                        className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold transition ${
                          active
                            ? 'border-gov-600 bg-gov-50 text-gov-800'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <Icon className="h-4 w-4" /> {opt.label}
                      </button>
                    );
                  })}
                </div>

                {participationMode === 'proxy' && (
                  <input
                    required
                    className="input-field"
                    placeholder="Dự thay cho đồng chí... *"
                    value={proxyForName}
                    onChange={(e) => setProxyForName(e.target.value)}
                  />
                )}

                <button type="submit" disabled={submitting} className="btn-primary w-full py-3">
                  {checkInChannel === 'in_person_qr' ? (
                    <>
                      <QrCode className="h-4 w-4" /> Quét QR 30s để Điểm danh
                    </>
                  ) : (
                    <>
                      <UserCheck className="h-4 w-4" /> Điểm danh trực tuyến
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        )}
      </main>

      <QrScannerModal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        onScanned={(payload) => executeGuestCheckIn(payload)}
      />
    </div>
  );
}
