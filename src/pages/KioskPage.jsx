import React, { useEffect, useState, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import { QRCodeSVG } from 'qrcode.react';
import { RefreshCw, Clock, ShieldCheck, AlertTriangle } from 'lucide-react';
import { db } from '../services/firebase';
import { apiRequest } from '../services/apiClient';
import { useSettings } from '../contexts/SettingsContext';
import { formatDateVn } from '../utils/dateUtils';

/**
 * Màn hình trình chiếu Kiosk toàn màn hình tại phòng họp:
 * Hiển thị Mã QR động tự động làm mới sau mỗi 30 giây theo giờ chuẩn Server.
 */
export default function KioskPage() {
  const { id: meetingId } = useParams();
  const { settings } = useSettings();
  const [meeting, setMeeting] = useState(null);
  const [pinCode, setPinCode] = useState('');
  const [qrState, setQrState] = useState(null);
  const [countdownSec, setCountdownSec] = useState(30);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const [mSnap, sSnap] = await Promise.all([
          getDoc(doc(db, 'meetings', meetingId)),
          getDoc(doc(db, 'meeting_secrets', meetingId)),
        ]);
        if (mSnap.exists()) setMeeting({ id: mSnap.id, ...mSnap.data() });
        if (sSnap.exists()) setPinCode(sSnap.data().pinCode || '');
      } catch (err) {
        setError(err.message);
      }
    })();
  }, [meetingId]);

  const fetchToken = useCallback(async () => {
    try {
      const data = await apiRequest(`/api/attendance/qr-token?meetingId=${encodeURIComponent(meetingId)}`, {
        method: 'GET',
      });
      setQrState(data);
      setCountdownSec(Math.max(1, Math.ceil((data.remainingMs || 30000) / 1000)));
      setError('');
    } catch (err) {
      setError(err.message || 'Không thể lấy mã QR động từ máy chủ.');
    }
  }, [meetingId]);

  useEffect(() => {
    fetchToken();
  }, [fetchToken]);

  useEffect(() => {
    const timer = setInterval(() => {
      setCountdownSec((prev) => {
        if (prev <= 1) {
          fetchToken();
          return 30;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [fetchToken]);

  const statusText = {
    open: { label: 'ĐANG MỞ ĐIỂM DANH', cls: 'bg-emerald-500 text-white' },
    too_early: { label: 'CHƯA ĐẾN GIỜ MỞ ĐIỂM DANH (-30 PHÚT)', cls: 'bg-amber-500 text-white' },
    too_late: { label: 'ĐÃ HẾT KHUNG GIỜ ĐIỂM DANH (+20 PHÚT)', cls: 'bg-red-600 text-white' },
    locked: { label: 'ĐÃ CHỐT SỔ ĐIỂM DANH', cls: 'bg-slate-600 text-white' },
    closed: { label: 'CUỘC HỌP ĐÃ ĐÓNG', cls: 'bg-red-800 text-white' },
  }[qrState?.windowStatus || 'open'];

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-gov-900 via-gov-800 to-slate-900 p-6 text-white">
      <div className="w-full max-w-4xl rounded-3xl bg-white p-8 text-slate-900 shadow-2xl">
        <div className="border-b border-slate-200 pb-5 text-center">
          <div className="text-xs font-bold uppercase tracking-widest text-gov-700">{settings.orgName}</div>
          <h1 className="mt-1 text-2xl font-extrabold text-slate-900 sm:text-3xl">
            {meeting?.title || 'Đang tải thông tin cuộc họp...'}
          </h1>
          {meeting && (
            <p className="mt-1 text-sm text-slate-600">
              {formatDateVn(meeting.date)} • {meeting.startTimeLabel} - {meeting.endTimeLabel} • {meeting.locationName}
            </p>
          )}
          {statusText && (
            <div className="mt-3">
              <span className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold ${statusText.cls}`}>
                <Clock className="h-4 w-4" /> {statusText.label}
              </span>
            </div>
          )}
        </div>

        {error && (
          <div className="mt-4 flex items-center justify-center gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-700">
            <AlertTriangle className="h-4 w-4" /> {error}
          </div>
        )}

        <div className="mt-6 grid grid-cols-1 items-center gap-8 md:grid-cols-2">
          {/* Mã QR động 30 giây */}
          <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-gov-100 bg-slate-50 p-6">
            {qrState?.qrPayload ? (
              <QRCodeSVG value={qrState.qrPayload} size={270} level="M" />
            ) : (
              <div className="flex h-[270px] w-[270px] items-center justify-center text-sm text-slate-400">
                Đang sinh mã QR động...
              </div>
            )}
            <div className="mt-4 w-full max-w-[270px] space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                <span className="inline-flex items-center gap-1">
                  <RefreshCw className="h-3.5 w-3.5 text-gov-700" /> Tự đổi mã sau:
                </span>
                <span className="font-mono text-base font-bold text-gov-800">{countdownSec}s</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full bg-gov-700 transition-all duration-1000"
                  style={{ width: `${(countdownSec / 30) * 100}%` }}
                />
              </div>
            </div>
          </div>

          {/* Hướng dẫn 2 luồng */}
          <div className="space-y-4 text-sm">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
              <div className="flex items-center gap-2 font-bold text-emerald-900">
                <ShieldCheck className="h-5 w-5" /> 1. Đại biểu nội bộ (Có tài khoản)
              </div>
              <p className="mt-1 text-xs text-emerald-800 leading-relaxed">
                Đăng nhập ứng dụng trên điện thoại → Mở cuộc họp → Tab <strong>Điểm danh</strong> → Bấm quét mã QR động bên trái để xác nhận 1 chạm.
              </p>
            </div>

            <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4 space-y-2">
              <div className="font-bold text-blue-900">2. Khách mời ngoài (Không cần tài khoản)</div>
              <p className="text-xs text-blue-800 leading-relaxed">
                Mở link Cổng cuộc họp trên Giấy mời, nhập <strong>Mã PIN</strong> dưới đây để xem Tài liệu thường và quét mã QR động điểm danh bằng SĐT 10 số:
              </p>
              <div className="rounded-xl bg-white py-2.5 text-center font-mono text-3xl font-extrabold tracking-[0.25em] text-gov-900 shadow-inner">
                {pinCode || '••••••'}
              </div>
            </div>

            <p className="text-center text-xs text-slate-500">
              Mã QR thay đổi liên tục mỗi 30 giây nhằm chống điểm danh hộ từ xa.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
