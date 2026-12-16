import React, { useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  CalendarDays,
  DoorOpen,
  LayoutDashboard,
  Database,
  Users,
  Settings,
  ShieldCheck,
  FileClock,
  LogOut,
  Menu,
  X,
  Building2,
} from 'lucide-react';
import { useAuth, ROLE_LABELS } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import IdleTimeoutGuard from './IdleTimeoutGuard';

const PAGE_TITLES = {
  '/': 'Tổng quan',
  '/weekly-schedule': 'Lịch công tác tuần',
  '/weekly-schedule/new': 'Thêm lịch tuần',
  '/room-bookings': 'Phòng họp nội bộ',
  '/master-data': 'Danh mục chuẩn',
  '/admin/users': 'Tài khoản & Phân quyền',
  '/admin/settings': 'Cài đặt hệ thống',
  '/admin/audit-logs': 'Nhật ký hệ thống',
};

export default function Layout() {
  const { profile, isAdmin, isLeaderOrAdmin, isOffice, isUnitUser, logout } = useAuth();
  const { settings } = useSettings();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems = [
    { to: '/', label: 'Tổng quan', icon: LayoutDashboard, show: true },
    { to: '/weekly-schedule', label: 'Lịch tuần', icon: CalendarDays, show: true },
    { to: '/room-bookings', label: 'Phòng họp', icon: DoorOpen, show: isOffice || isUnitUser },
    { to: '/master-data', label: 'Danh mục', icon: Database, show: isOffice },
    { to: '/admin/users', label: 'Tài khoản', icon: Users, show: isAdmin },
    { to: '/admin/settings', label: 'Cài đặt', icon: Settings, show: isAdmin },
    { to: '/admin/audit-logs', label: 'Audit Log', icon: FileClock, show: isLeaderOrAdmin },
  ].filter((item) => item.show);

  const currentTitle =
    PAGE_TITLES[location.pathname] ||
    (location.pathname.startsWith('/meetings/') ? 'Phòng họp không giấy' : 'Lịch công tác');

  const sidebarContent = (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-900 text-slate-100">
      <div className="flex shrink-0 items-center gap-3 border-b border-white/10 px-4 py-3.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gov-600 text-white shadow">
          <Building2 className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <div className="truncate text-xs font-bold uppercase tracking-wider text-amber-300">
            Họp Không giấy
          </div>
          <div className="truncate text-xs text-slate-300" title={settings.orgName}>
            {settings.localityName || settings.orgName}
          </div>
        </div>
      </div>

      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 py-3">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3.5 py-2 text-sm font-medium transition ${
                  isActive
                    ? 'bg-gov-600 text-white shadow-sm'
                    : 'text-slate-300 hover:bg-white/10 hover:text-white'
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <div className="shrink-0 space-y-2 border-t border-white/10 p-3">
        <div className="rounded-xl bg-white/5 px-3 py-2.5">
          <div className="truncate text-xs font-bold text-white">{profile?.fullName || profile?.email}</div>
          <div className="mt-1 flex items-center justify-between gap-1">
            <span className="truncate text-[11px] text-slate-300">{ROLE_LABELS[profile?.role]}</span>
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
              <ShieldCheck className="h-3 w-3" /> 2FA
            </span>
          </div>
        </div>
        <button
          onClick={logout}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-red-600 hover:bg-red-600 hover:text-white"
        >
          <LogOut className="h-3.5 w-3.5" /> Đăng xuất
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-50 lg:h-screen lg:overflow-hidden">
      <IdleTimeoutGuard />
      <aside className="hidden w-60 shrink-0 lg:flex lg:h-screen lg:flex-col lg:overflow-hidden">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 flex h-full w-64 max-w-[82vw] flex-col">
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-3 rounded-lg bg-white/10 p-1.5 text-white"
              aria-label="Đóng menu"
            >
              <X className="h-5 w-5" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col lg:h-screen lg:overflow-hidden">
        <header className="sticky top-0 z-30 flex shrink-0 items-center justify-between border-b border-slate-200/80 bg-white/90 px-4 py-3 backdrop-blur lg:static lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => setMobileOpen(true)}
              className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 lg:hidden"
              aria-label="Mở menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h2 className="truncate text-base font-bold text-slate-900">{currentTitle}</h2>
          </div>

          <Link
            to="/weekly-schedule"
            className="hidden items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200 sm:inline-flex"
          >
            <Building2 className="h-3.5 w-3.5 text-gov-700" />
            <span className="max-w-[260px] truncate">{settings.orgName}</span>
          </Link>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-6xl p-4 lg:p-6">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
