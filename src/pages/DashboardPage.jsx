import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, getDocs, query, where } from 'firebase/firestore';
import {
  CalendarDays,
  DoorOpen,
  AlertTriangle,
  FolderOpen,
  Clock,
  CheckCircle2,
  Plus,
  MapPin,
  Video,
  User,
} from 'lucide-react';
import { db } from '../services/firebase';
import { useAuth } from '../contexts/AuthContext';
import { formatDateVn, getIsoWeekKey, getTodayIsoVn } from '../utils/dateUtils';
import { hasPaperlessMeetingRoom } from '../utils/meetingHelpers';

export default function DashboardPage() {
  const { profile, isLeaderOrAdmin, isOffice } = useAuth();
  const [todayMeetings, setTodayMeetings] = useState([]);
  const [pendingBookings, setPendingBookings] = useState([]);
  const [unclosedMeetings, setUnclosedMeetings] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const todayIso = getTodayIsoVn();
        const weekKey = getIsoWeekKey(new Date());

        const [weekSnap, pendingSnap] = await Promise.all([
          getDocs(query(collection(db, 'meetings'), where('weekKey', '==', weekKey))),
          getDocs(
            query(
              collection(db, 'meetings'),
              where('sourceType', '==', 'unit_booking'),
              where('bookingStatus', '==', 'pending')
            )
          ),
        ]);

        const allWeek = weekSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const nowMs = Date.now();

        setTodayMeetings(
          allWeek
            .filter(
              (m) =>
                m.date === todayIso &&
                (m.bookingStatus === 'approved' || m.bookingStatus === 'relocated')
            )
            .sort((a, b) => (a.startTimeLabel || '').localeCompare(b.startTimeLabel || ''))
        );

        setUnclosedMeetings(
          allWeek.filter(
            (m) =>
              hasPaperlessMeetingRoom(m) &&
              m.paperless?.status !== 'closed' &&
              m.endTime?.toMillis &&
              m.endTime.toMillis() < nowMs
          )
        );

        setPendingBookings(pendingSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
      } catch (err) {
        console.error('[Dashboard]', err);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const todayVn = formatDateVn(getTodayIsoVn());

  return (
    <div className="space-y-6">
      {/* Header gọn + Lối tắt nhanh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900">
            Xin chào, {profile?.fullName || profile?.email}
          </h1>
          <p className="text-xs font-medium text-slate-500">Hôm nay, {todayVn}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isOffice && (
            <Link to="/weekly-schedule/new" className="btn-primary text-xs">
              <Plus className="h-4 w-4" /> Thêm lịch tuần
            </Link>
          )}
          <Link to="/room-bookings" className="btn-secondary text-xs">
            <DoorOpen className="h-4 w-4" /> Đặt phòng họp
          </Link>
        </div>
      </div>

      {/* 3 Thẻ chỉ số trực quan */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Link to="/weekly-schedule" className="card flex items-center gap-4 p-5 transition hover:border-gov-300">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-50 text-gov-700">
            <CalendarDays className="h-6 w-6" />
          </div>
          <div>
            <div className="text-2xl font-extrabold text-slate-900">{todayMeetings.length}</div>
            <div className="text-xs font-semibold text-slate-500">Lịch hôm nay</div>
          </div>
        </Link>

        <Link to="/room-bookings" className="card flex items-center gap-4 p-5 transition hover:border-amber-300">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
            <DoorOpen className="h-6 w-6" />
          </div>
          <div>
            <div className="text-2xl font-extrabold text-amber-700">{pendingBookings.length}</div>
            <div className="text-xs font-semibold text-slate-500">Phòng chờ duyệt</div>
          </div>
        </Link>

        <div className="card flex items-center gap-4 p-5">
          <div
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
              unclosedMeetings.length > 0 ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-600'
            }`}
          >
            {unclosedMeetings.length > 0 ? (
              <AlertTriangle className="h-6 w-6" />
            ) : (
              <CheckCircle2 className="h-6 w-6" />
            )}
          </div>
          <div>
            <div
              className={`text-2xl font-extrabold ${
                unclosedMeetings.length > 0 ? 'text-red-600' : 'text-emerald-700'
              }`}
            >
              {unclosedMeetings.length}
            </div>
            <div className="text-xs font-semibold text-slate-500">Chưa đóng / thu hồi Drive</div>
          </div>
        </div>
      </div>

      {/* Cảnh báo gọn nếu có cuộc họp chưa đóng Drive */}
      {isLeaderOrAdmin && unclosedMeetings.length > 0 && (
        <div className="rounded-2xl border border-red-200 bg-red-50/80 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-red-700">
            <AlertTriangle className="h-4 w-4" /> Cần đóng cuộc họp để thu hồi link Drive
          </div>
          <div className="space-y-1.5">
            {unclosedMeetings.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between gap-2 rounded-xl bg-white px-3.5 py-2.5 text-xs shadow-sm"
              >
                <span className="truncate font-semibold text-slate-800">
                  {m.title} <span className="font-normal text-slate-500">({formatDateVn(m.date)})</span>
                </span>
                <Link to={`/meetings/${m.id}`} className="shrink-0 font-bold text-red-700 hover:underline">
                  Đóng họp →
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Timeline Lịch hôm nay */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold text-slate-800">
            <Clock className="h-4 w-4 text-gov-700" /> Cuộc họp hôm nay
          </h2>
          <Link to="/weekly-schedule" className="text-xs font-semibold text-gov-700 hover:underline">
            Xem cả tuần →
          </Link>
        </div>

        {loading && <div className="card p-8 text-center text-xs text-slate-400">Đang tải...</div>}

        {!loading && todayMeetings.length === 0 && (
          <div className="card flex flex-col items-center justify-center p-10 text-center text-xs text-slate-400">
            <CheckCircle2 className="mb-2 h-8 w-8 text-emerald-400" />
            Hôm nay chưa có lịch họp.
          </div>
        )}

        <div className="space-y-2.5">
          {!loading &&
            todayMeetings.map((m) => (
              <div
                key={m.id}
                className="card flex flex-col gap-3 p-4 transition hover:border-gov-300 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="shrink-0 rounded-xl bg-gov-50 px-3 py-2 text-center">
                    <div className="text-sm font-extrabold text-gov-800">{m.startTimeLabel}</div>
                    <div className="text-[10px] font-medium text-slate-500">{m.endTimeLabel}</div>
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <div className="text-sm font-bold text-slate-900">{m.title}</div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 font-medium">
                        {m.meetingFormat === 'online' ? (
                          <Video className="h-3 w-3 text-blue-600" />
                        ) : (
                          <MapPin className="h-3 w-3 text-gov-700" />
                        )}
                        {m.locationName}
                      </span>
                      {m.chairName && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 font-medium">
                          <User className="h-3 w-3 text-slate-500" />
                          {m.chairShortTitle} {m.chairName}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                {hasPaperlessMeetingRoom(m) && (
                  <Link to={`/meetings/${m.id}`} className="btn-primary shrink-0 py-2 text-xs">
                    <FolderOpen className="h-4 w-4" /> Vào họp
                  </Link>
                )}
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
