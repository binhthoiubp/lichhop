import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, X, Keyboard } from 'lucide-react';

/**
 * Modal quét Mã QR động 30 giây tại phòng họp (dùng Camera trên Mobile/Tablet/Laptop)
 * kèm tùy chọn dán chuỗi QR thủ công khi kiểm thử trên máy không có webcam.
 */
export default function QrScannerModal({ open, onClose, onScanned }) {
  const scannerRef = useRef(null);
  const [camError, setCamError] = useState('');
  const [manualMode, setManualMode] = useState(false);
  const [manualValue, setManualValue] = useState('');

  useEffect(() => {
    if (!open || manualMode) return undefined;
    let isMounted = true;
    const regionId = 'qr-reader-region';

    const startScanner = async () => {
      setCamError('');
      try {
        const qr = new Html5Qrcode(regionId);
        scannerRef.current = qr;
        await qr.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          (decodedText) => {
            if (!isMounted) return;
            qr.stop().catch(() => {});
            onScanned(decodedText.trim());
          },
          () => {}
        );
      } catch (err) {
        if (isMounted) {
          setCamError('Không thể mở camera (thiết bị chưa cấp quyền hoặc không có camera). Bạn có thể chuyển sang nhập chuỗi mã QR.');
        }
      }
    };

    const timer = setTimeout(startScanner, 150);
    return () => {
      isMounted = false;
      clearTimeout(timer);
      if (scannerRef.current) {
        scannerRef.current.stop().catch(() => {});
        scannerRef.current = null;
      }
    };
  }, [open, manualMode, onScanned]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4">
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <Camera className="h-5 w-5 text-gov-700" />
            Quét Mã QR động 30 giây tại phòng họp
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-4">
          {!manualMode ? (
            <>
              <div id="qr-reader-region" className="min-h-[260px] w-full overflow-hidden rounded-xl bg-slate-900" />
              {camError && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  {camError}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700">
                Nhập/dán chuỗi mã QR động hiển thị trên màn hình Kiosk
              </label>
              <input
                type="text"
                className="input-field font-mono text-xs"
                placeholder="meetingId.step.signature..."
                value={manualValue}
                onChange={(e) => setManualValue(e.target.value)}
              />
              <button
                type="button"
                disabled={!manualValue.trim()}
                onClick={() => onScanned(manualValue.trim())}
                className="btn-primary w-full"
              >
                Xác nhận mã QR
              </button>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => setManualMode((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-gov-700 hover:underline"
            >
              <Keyboard className="h-3.5 w-3.5" />
              {manualMode ? 'Quay lại quét Camera' : 'Nhập mã thủ công (khi không có camera)'}
            </button>
            <button type="button" onClick={onClose} className="btn-secondary py-1.5 text-xs">
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
