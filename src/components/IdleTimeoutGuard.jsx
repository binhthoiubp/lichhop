import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Clock, LogOut, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../services/apiClient';
import { useAuth } from '../contexts/AuthContext';

const IDLE_LIMIT_MS = 15 * 60 * 1000; // Tự động khóa sau 15 phút không tương tác
const WARN_BEFORE_MS = 60 * 1000; // Cảnh báo đếm ngược trước 60 giây (tại phút thứ 14)
const PING_INTERVAL_MS = 5 * 60 * 1000; // Gia hạn phiên phía server mỗi 5 phút nếu còn tương tác
const ACTIVITY_STORAGE_KEY = 'qlh_last_activity_ms';

/**
 * Giám sát trạng thái hoạt động của người dùng (Idle Session Timeout 15 phút):
 *  - Nếu người dùng vẫn thao tác: tự động ping gia hạn phiên 2FA mỗi 5 phút (không làm phiền).
 *  - Nếu không tương tác 14 phút: hiện cảnh báo đếm ngược 60 giây.
 *  - Đủ 15 phút không tương tác: tự động hủy phiên 2FA và đăng xuất bảo mật.
 */
export default function IdleTimeoutGuard() {
  const { authStatus, logout } = useAuth();
  const [warnSeconds, setWarnSeconds] = useState(null);
  const lastActivityRef = useRef(Date.now());
  const lastPingRef = useRef(Date.now());
  const loggingOutRef = useRef(false);

  const recordActivity = useCallback(() => {
    const now = Date.now();
    // Throttle cập nhật mỗi 1 giây
    if (now - lastActivityRef.current < 1000) return;
    lastActivityRef.current = now;
    try {
      localStorage.setItem(ACTIVITY_STORAGE_KEY, String(now));
    } catch {
      // ignore
    }
    setWarnSeconds(null);
  }, []);

  const triggerPing = useCallback(async () => {
    try {
      await apiRequest('/api/auth/session-ping', { method: 'POST', body: {} });
      lastPingRef.current = Date.now();
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        if (!loggingOutRef.current) {
          loggingOutRef.current = true;
          logout('idle_timeout');
        }
      }
    }
  }, [logout]);

  useEffect(() => {
    if (authStatus !== 'authenticated') return undefined;

    loggingOutRef.current = false;
    lastActivityRef.current = Date.now();
    lastPingRef.current = Date.now();
    try {
      localStorage.setItem(ACTIVITY_STORAGE_KEY, String(Date.now()));
    } catch {
      // ignore
    }

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, recordActivity, { passive: true }));

    const onStorage = (e) => {
      if (e.key === ACTIVITY_STORAGE_KEY && e.newValue) {
        const synced = Number(e.newValue);
        if (synced > lastActivityRef.current) {
          lastActivityRef.current = synced;
          setWarnSeconds(null);
        }
      }
    };
    window.addEventListener('storage', onStorage);

    const ticker = setInterval(() => {
      const now = Date.now();
      const idleMs = now - lastActivityRef.current;

      if (idleMs >= IDLE_LIMIT_MS) {
        if (!loggingOutRef.current) {
          loggingOutRef.current = true;
          logout('idle_timeout');
        }
        return;
      }

      if (idleMs >= IDLE_LIMIT_MS - WARN_BEFORE_MS) {
        setWarnSeconds(Math.max(1, Math.ceil((IDLE_LIMIT_MS - idleMs) / 1000)));
      } else {
        setWarnSeconds(null);
      }

      // Nếu người dùng vẫn còn hoạt động và đã qua 5 phút kể từ lần ping trước -> gia hạn server
      if (idleMs < PING_INTERVAL_MS && now - lastPingRef.current >= PING_INTERVAL_MS) {
        triggerPing();
      }
    }, 1000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, recordActivity));
      window.removeEventListener('storage', onStorage);
      clearInterval(ticker);
    };
  }, [authStatus, recordActivity, triggerPing, logout]);

  if (warnSeconds === null) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl space-y-4">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-amber-600">
          <ShieldAlert className="h-7 w-7" />
        </div>
        <div className="space-y-1">
          <h3 className="text-base font-extrabold text-slate-900">Phiên sắp tự động khóa</h3>
          <p className="text-xs text-slate-600">
            Bạn không thao tác gần 15 phút. Hệ thống sẽ tự đăng xuất để bảo mật sau:
          </p>
        </div>
        <div className="inline-flex items-center gap-1.5 rounded-2xl bg-amber-50 px-5 py-2 font-mono text-2xl font-extrabold text-amber-700">
          <Clock className="h-5 w-5" /> {warnSeconds}s
        </div>
        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={() => logout('manual')}
            className="btn-secondary flex-1 text-xs"
          >
            <LogOut className="h-4 w-4" /> Đăng xuất
          </button>
          <button
            type="button"
            onClick={() => {
              recordActivity();
              triggerPing();
            }}
            className="btn-primary flex-1 text-xs"
          >
            Tiếp tục làm việc
          </button>
        </div>
      </div>
    </div>
  );
}
