import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { SettingsProvider } from './contexts/SettingsContext';
import Layout from './components/Layout';
import LoginPage from './pages/LoginPage';
import GuestPortalPage from './pages/GuestPortalPage';
import DashboardPage from './pages/DashboardPage';
import WeeklySchedulePage from './pages/WeeklySchedulePage';
import ScheduleFormPage from './pages/ScheduleFormPage';
import RoomBookingsPage from './pages/RoomBookingsPage';
import MeetingRoomPage from './pages/MeetingRoomPage';
import KioskPage from './pages/KioskPage';
import MasterDataPage from './pages/MasterDataPage';
import AdminUsersPage from './pages/AdminUsersPage';
import SettingsPage from './pages/SettingsPage';
import AuditLogsPage from './pages/AuditLogsPage';

const RETURN_TO_KEY = 'lichhop_return_to';

function ProtectedRoute({ children, allowedRoles = null }) {
  const { authStatus, role } = useAuth();
  const location = useLocation();

  if (authStatus === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-gov-700" /> Đang kiểm tra phiên đăng nhập &amp; bảo mật 2FA...
      </div>
    );
  }

  if (authStatus !== 'authenticated') {
    const targetPath = `${location.pathname}${location.search || ''}`;
    if (targetPath && targetPath !== '/' && targetPath !== '/login') {
      try {
        sessionStorage.setItem(RETURN_TO_KEY, targetPath);
      } catch {
        // ignore storage errors
      }
    }
    return <Navigate to="/login" state={{ from: targetPath }} replace />;
  }

  if (Array.isArray(allowedRoles) && !allowedRoles.includes(role)) {
    return <Navigate to="/" replace />;
  }

  return children;
}

function LoginGate() {
  const { authStatus } = useAuth();
  const location = useLocation();
  if (authStatus === 'authenticated') {
    let dest = location.state?.from || '';
    if (!dest) {
      try {
        dest = sessionStorage.getItem(RETURN_TO_KEY) || '';
      } catch {
        dest = '';
      }
    }
    try {
      sessionStorage.removeItem(RETURN_TO_KEY);
    } catch {
      // ignore
    }
    const safeDest = dest && dest.startsWith('/') && !dest.startsWith('/login') ? dest : '/';
    return <Navigate to={safeDest} replace />;
  }
  return <LoginPage />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <SettingsProvider>
          <Routes>
            {/* Luồng công khai & Khách mời ngoài */}
            <Route path="/login" element={<LoginGate />} />
            <Route path="/portal/:meetingId" element={<GuestPortalPage />} />

            {/* Màn hình trình chiếu Kiosk QR động 30s (Toàn màn hình, không Sidebar) */}
            <Route
              path="/meetings/:id/kiosk"
              element={
                <ProtectedRoute allowedRoles={['admin', 'office_leader', 'office_staff', 'unit_user']}>
                  <KioskPage />
                </ProtectedRoute>
              }
            />

            {/* Không gian nội bộ (Bắt buộc đăng nhập + 2FA) */}
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <Layout />
                </ProtectedRoute>
              }
            >
              <Route index element={<DashboardPage />} />
              <Route path="weekly-schedule" element={<WeeklySchedulePage />} />
              <Route
                path="weekly-schedule/new"
                element={
                  <ProtectedRoute allowedRoles={['admin', 'office_leader', 'office_staff']}>
                    <ScheduleFormPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="weekly-schedule/edit/:id"
                element={
                  <ProtectedRoute allowedRoles={['admin', 'office_leader', 'office_staff']}>
                    <ScheduleFormPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="room-bookings"
                element={
                  <ProtectedRoute allowedRoles={['admin', 'office_leader', 'office_staff', 'unit_user']}>
                    <RoomBookingsPage />
                  </ProtectedRoute>
                }
              />
              <Route path="meetings/:id" element={<MeetingRoomPage />} />
              <Route
                path="master-data"
                element={
                  <ProtectedRoute allowedRoles={['admin', 'office_leader', 'office_staff']}>
                    <MasterDataPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="admin/users"
                element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <AdminUsersPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="admin/settings"
                element={
                  <ProtectedRoute allowedRoles={['admin']}>
                    <SettingsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="admin/audit-logs"
                element={
                  <ProtectedRoute allowedRoles={['admin', 'office_leader']}>
                    <AuditLogsPage />
                  </ProtectedRoute>
                }
              />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </SettingsProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
