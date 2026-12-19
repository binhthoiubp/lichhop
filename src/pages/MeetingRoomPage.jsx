import React, { useEffect, useRef, useState, useCallback, Suspense, lazy } from 'react';
import { Link, useParams } from 'react-router-dom';
import { collection, doc, getDoc, getDocs, orderBy, query } from 'firebase/firestore';
import { QRCodeSVG } from 'qrcode.react';
import {
  FileText,
  UserCheck,
  Shield,
  Upload,
  Trash2,
  QrCode,
  Lock,
  FileDown,
  FileSpreadsheet,
  Mail,
  Monitor,
  Edit3,
  CheckCircle2,
  Globe,
  Video,
  Copy,
  Check,
  Download,
  ExternalLink,
  Calendar,
  MapPin,
  User,
  Users,
  Plus,
  X,
  Vote,
} from 'lucide-react';
import { db } from '../services/firebase';
import { apiRequest } from '../services/apiClient';
import { exportAttendanceDocx } from '../services/docxExporter';
import { exportAttendanceExcel } from '../services/excelExporter';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { formatDateVn, formatTimestampVn } from '../utils/dateUtils';
import { isAttendanceEnabled, isVotingEnabled } from '../utils/meetingHelpers';
const DocumentViewer = lazy(() => import('../components/DocumentViewer'));
import QrScannerModal from '../components/QrScannerModal';
import InvitationExportModal from '../components/InvitationExportModal';
import VotingPanel from '../components/VotingPanel';

export default function MeetingRoomPage() {
  const { id: meetingId } = useParams();
  const { profile, isLeaderOrAdmin, isOffice, isUnitUser } = useAuth();
  const { settings } = useSettings();

  const [tab, setTab] = useState('docs');
  const [meeting, setMeeting] = useState(null);
  const [copiedKey, setCopiedKey] = useState('');
  const guestQrWrapRef = useRef(null);
  const [meetingPin, setMeetingPin] = useState('');
  const [documents, setDocuments] = useState([]);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [attendanceList, setAttendanceList] = useState([]);
  const [myAttendance, setMyAttendance] = useState(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Modal upload gọn
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadLevel, setUploadLevel] = useState('public_meeting');
  const [uploadFile, setUploadFile] = useState(null);
  const [uploading, setUploading] = useState(false);

  // Điểm danh nội bộ
  const [participationMode, setParticipationMode] = useState('official');
  const [proxyForName, setProxyForName] = useState('');
  const [checkInChannel, setCheckInChannel] = useState('in_person_qr');
  const [qrOpen, setQrOpen] = useState(false);
  const [checkingIn, setCheckingIn] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

  const canManage = Boolean(
    meeting &&
      (isLeaderOrAdmin ||
        (profile?.role === 'office_staff' && meeting.sourceType === 'ubnd_weekly') ||
        (isUnitUser &&
          meeting.sourceType === 'unit_booking' &&
          meeting.ownerUnitId === profile?.unitId &&
          (meeting.bookingStatus === 'approved' || meeting.bookingStatus === 'relocated')))
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const mSnap = await getDoc(doc(db, 'meetings', meetingId));
      if (!mSnap.exists()) {
        setError('Không tìm thấy cuộc họp.');
        setLoading(false);
        return;
      }
      const mData = { id: mSnap.id, ...mSnap.data() };
      setMeeting(mData);
      setCheckInChannel(mData.meetingFormat === 'online' ? 'online_direct' : 'in_person_qr');

      const rawLinks =
        Array.isArray(mData.delegateDocLinks) && mData.delegateDocLinks.length > 0
          ? mData.delegateDocLinks
          : mData.delegateDocUrl
          ? [{ title: 'Tài liệu cuộc họp', url: mData.delegateDocUrl }]
          : [];
      const firstLinkDoc =
        rawLinks.length > 0
          ? {
              id: 'ext_link_0',
              title: rawLinks[0].title || 'Tài liệu 1',
              sourceKind: 'external_link',
              externalUrl: rawLinks[0].url,
            }
          : null;

      try {
        const docsSnap = await getDocs(
          query(collection(db, 'meetings', meetingId, 'documents'), orderBy('uploadedAt', 'desc'))
        );
        const docList = docsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setDocuments(docList);
        if (!selectedDoc) {
          if (firstLinkDoc) setSelectedDoc(firstLinkDoc);
          else if (docList.length > 0) setSelectedDoc(docList[0]);
        }
      } catch {
        setDocuments([]);
        if (!selectedDoc && firstLinkDoc) setSelectedDoc(firstLinkDoc);
      }

      try {
        const secSnap = await getDoc(doc(db, 'meeting_secrets', meetingId));
        if (secSnap.exists()) setMeetingPin(secSnap.data().pinCode || '');
      } catch {
        // ignore
      }

      if (profile?.uid) {
        try {
          const mySnap = await getDoc(doc(db, 'meetings', meetingId, 'attendance', `uid_${profile.uid}`));
          setMyAttendance(mySnap.exists() ? mySnap.data() : null);
        } catch {
          setMyAttendance(null);
        }
      }

      const isMgr =
        isLeaderOrAdmin ||
        (profile?.role === 'office_staff' && mData.sourceType === 'ubnd_weekly') ||
        (isUnitUser &&
          mData.sourceType === 'unit_booking' &&
          mData.ownerUnitId === profile?.unitId &&
          (mData.bookingStatus === 'approved' || mData.bookingStatus === 'relocated'));

      if (isMgr) {
        try {
          const attSnap = await getDocs(
            query(collection(db, 'meetings', meetingId, 'attendance'), orderBy('checkedInAt', 'asc'))
          );
          setAttendanceList(attSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
        } catch {
          setAttendanceList([]);
        }
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [meetingId, profile, isLeaderOrAdmin, isUnitUser]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleUploadDoc = async (e) => {
    e.preventDefault();
    if (!uploadFile || !uploadTitle.trim()) return;
    if (uploadLevel === 'internal_only' && uploadFile.size > 4.2 * 1024 * 1024) {
      setError('Tài liệu nội bộ tối đa 4MB.');
      return;
    }

    setUploading(true);
    setError('');
    setSuccess('');
    try {
      const initRes = await apiRequest('/api/drive/init-upload', {
        method: 'POST',
        body: {
          meetingId,
          fileName: uploadFile.name,
          mimeType: uploadFile.type || 'application/pdf',
          sizeBytes: uploadFile.size,
        },
      });

      const putRes = await fetch(initRes.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': uploadFile.type || 'application/octet-stream' },
        body: uploadFile,
      });
      if (!putRes.ok) throw new Error(`Upload lỗi (HTTP ${putRes.status})`);
      const driveFile = await putRes.json();

      await apiRequest('/api/drive/finalize-upload', {
        method: 'POST',
        body: {
          action: 'finalize',
          meetingId,
          driveFileId: driveFile.id,
          title: uploadTitle.trim(),
          fileName: uploadFile.name,
          mimeType: uploadFile.type || 'application/pdf',
          sizeBytes: uploadFile.size,
          securityLevel: uploadLevel,
        },
      });

      setUploadTitle('');
      setUploadFile(null);
      setUploadOpen(false);
      setSuccess('Đã tải tài liệu lên Drive.');
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteDoc = async (d) => {
    if (!window.confirm(`Xóa "${d.title}"?`)) return;
    try {
      await apiRequest('/api/drive/finalize-upload', {
        method: 'POST',
        body: { action: 'delete', meetingId, docId: d.id },
      });
      if (selectedDoc?.id === d.id) setSelectedDoc(null);
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const executeInternalCheckIn = async (qrPayload = '') => {
    setCheckingIn(true);
    setError('');
    setSuccess('');
    try {
      const res = await apiRequest('/api/attendance/check-in', {
        method: 'POST',
        body: {
          meetingId,
          mode: 'internal',
          qrPayload,
          checkInChannel,
          participationMode,
          proxyForName: participationMode === 'proxy' ? proxyForName : '',
        },
      });
      setSuccess(res.message || 'Điểm danh thành công!');
      setQrOpen(false);
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setCheckingIn(false);
    }
  };

  const handleInternalCheckInClick = () => {
    setError('');
    if (participationMode === 'proxy' && !proxyForName.trim()) {
      setError('Vui lòng nhập tên người được dự thay.');
      return;
    }
    if (checkInChannel === 'in_person_qr') setQrOpen(true);
    else executeInternalCheckIn('');
  };

  const handleEditAttendance = async (rec) => {
    const newUnit = window.prompt('Sửa Đơn vị:', rec.unitName);
    if (newUnit === null) return;
    const reason = window.prompt('Lý do hiệu chỉnh (ghi Audit Log):', 'Hiệu chỉnh thông tin');
    if (!reason?.trim()) return;
    try {
      await apiRequest('/api/attendance/manage', {
        method: 'POST',
        body: { action: 'edit', meetingId, recordId: rec.recordId || rec.id, updates: { unitName: newUnit }, reason },
      });
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDeleteAttendance = async (rec) => {
    const reason = window.prompt(`Lý do xóa lượt điểm danh của "${rec.fullName}":`, 'Điểm danh nhầm');
    if (!reason?.trim()) return;
    try {
      await apiRequest('/api/attendance/manage', {
        method: 'POST',
        body: { action: 'delete', meetingId, recordId: rec.recordId || rec.id, reason },
      });
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleLockAttendance = async () => {
    if (!window.confirm('Xác nhận chốt sổ điểm danh?')) return;
    try {
      await apiRequest('/api/attendance/manage', {
        method: 'POST',
        body: { action: 'lock', meetingId, reason: 'Chốt sổ điểm danh' },
      });
      setSuccess('Đã chốt sổ điểm danh.');
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCloseMeeting = async () => {
    if (!window.confirm('Đóng cuộc họp & tự động thu hồi toàn bộ liên kết Tài liệu thường trên Google Drive?')) return;
    try {
      const res = await apiRequest('/api/meetings/close', {
        method: 'POST',
        body: { meetingId, reason: 'Kết thúc cuộc họp' },
      });
      setSuccess(`Đã đóng họp & thu hồi ${res.revokedCount} liên kết Drive.`);
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  if (loading) return <div className="p-8 text-center text-xs text-slate-400">Đang tải...</div>;
  if (!meeting) return <div className="p-8 text-center text-sm text-red-600">{error}</div>;

  const isClosed = meeting.paperless?.status === 'closed';
  const isAttLocked = Boolean(meeting.paperless?.attendanceLocked);
  const attendanceOn = isAttendanceEnabled(meeting);
  const votingOn = isVotingEnabled(meeting);
  const appOrigin = import.meta.env.VITE_APP_BASE_URL || window.location.origin;
  const delegateUrl = `${appOrigin}/meetings/${meeting.id}`;
  const portalUrl = `${appOrigin}/portal/${meeting.id}`;
  const hasGuestDocLink = Boolean(meeting.guestDocUrl);
  const guestQrTargetUrl = meeting.guestDocUrl || portalUrl;
  const delegateLinkItems = (
    Array.isArray(meeting.delegateDocLinks) && meeting.delegateDocLinks.length > 0
      ? meeting.delegateDocLinks
      : meeting.delegateDocUrl
      ? [{ title: 'Tài liệu cuộc họp', url: meeting.delegateDocUrl }]
      : []
  )
    .filter((d) => d?.url)
    .map((d, idx) => ({
      id: `ext_link_${idx}`,
      title: d.title || `Tài liệu ${idx + 1}`,
      sourceKind: 'external_link',
      externalUrl: d.url,
    }));
  const totalDocsCount = delegateLinkItems.length + documents.length;

  const handleCopyText = async (key, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      setError('Trình duyệt chặn tự động sao chép, vui lòng bôi đen để copy.');
    }
  };

  const handleDownloadGuestQrPng = () => {
    const svgEl = guestQrWrapRef.current?.querySelector('svg');
    if (!svgEl) return;
    const svgData = new XMLSerializer().serializeToString(svgEl);
    const svgBlob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 520;
      canvas.height = 640;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Tiêu đề phía trên
      ctx.fillStyle = '#1e3a8a';
      ctx.font = 'bold 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('MÃ QR KHÁCH MỜI — PHÒNG HỌP KHÔNG GIẤY', canvas.width / 2, 42);

      ctx.fillStyle = '#334155';
      ctx.font = '600 14px sans-serif';
      const titleTrim = (meeting.title || '').length > 52 ? `${meeting.title.slice(0, 50)}…` : meeting.title || '';
      ctx.fillText(titleTrim, canvas.width / 2, 70);
      ctx.fillText(`${formatDateVn(meeting.date)} • ${meeting.startTimeLabel}`, canvas.width / 2, 92);

      // Ảnh mã QR ở giữa
      ctx.drawImage(img, 90, 115, 340, 340);

      // Khung chú thích / Mã PIN phía dưới
      ctx.fillStyle = '#eff6ff';
      ctx.fillRect(90, 480, 340, 96);
      ctx.strokeStyle = '#bfdbfe';
      ctx.lineWidth = 2;
      ctx.strokeRect(90, 480, 340, 96);

      if (hasGuestDocLink) {
        ctx.fillStyle = '#047857';
        ctx.font = 'bold 16px sans-serif';
        ctx.fillText('QUÉT MÃ QR ĐỂ XEM TÀI LIỆU HỌP', canvas.width / 2, 520);
        ctx.fillStyle = '#334155';
        ctx.font = '600 14px sans-serif';
        ctx.fillText(`(Khách mời ngoài • PIN điểm danh: ${meetingPin || '------'})`, canvas.width / 2, 552);
      } else {
        ctx.fillStyle = '#1d4ed8';
        ctx.font = 'bold 14px sans-serif';
        ctx.fillText('MÃ PIN TRUY CẬP TÀI LIỆU & ĐIỂM DANH', canvas.width / 2, 508);
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 40px monospace';
        ctx.fillText(meetingPin || '------', canvas.width / 2, 556);
      }

      ctx.fillStyle = '#64748b';
      ctx.font = '13px sans-serif';
      ctx.fillText(
        hasGuestDocLink ? 'Dùng Camera điện thoại hoặc Zalo để quét mã QR' : 'Quét mã QR bằng Camera/Zalo rồi nhập Mã PIN',
        canvas.width / 2,
        608
      );

      URL.revokeObjectURL(url);
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `QR_KhachMoi_${formatDateVn(meeting.date).replace(/\//g, '-')}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    };
    img.src = url;
  };

  return (
    <div className="space-y-4">
      {/* Header thẻ cuộc họp gọn */}
      <div className="card p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-2 min-w-0">
            <h1 className="text-lg font-extrabold text-slate-900 sm:text-xl">{meeting.title}</h1>
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
              <span className="inline-flex items-center gap-1 rounded-full bg-gov-50 px-3 py-1 text-gov-800">
                <Calendar className="h-3.5 w-3.5" /> {formatDateVn(meeting.date)} • {meeting.startTimeLabel}–{meeting.endTimeLabel}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-slate-700">
                {meeting.meetingFormat === 'online' ? <Video className="h-3.5 w-3.5" /> : <MapPin className="h-3.5 w-3.5" />}
                {meeting.locationName}
              </span>
              {meeting.chairName && (
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-slate-700">
                  <User className="h-3.5 w-3.5" /> {meeting.chairShortTitle} {meeting.chairName}
                </span>
              )}
              <span
                className={`rounded-full px-3 py-1 ${
                  isClosed ? 'bg-red-100 text-red-800' : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {isClosed ? 'Đã đóng' : 'Đang mở'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {meeting.meetingFormat === 'online' && meeting.onlineInfo?.meetingUrl && !isClosed && (
              <a
                href={meeting.onlineInfo.meetingUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-blue-700"
              >
                <Video className="h-4 w-4" /> Tham gia {meeting.onlineInfo.platform || 'Trực tuyến'}
              </a>
            )}
            {isOffice && meeting.sourceType === 'ubnd_weekly' && (
              <button onClick={() => setInviteOpen(true)} className="btn-secondary py-2 text-xs">
                <Mail className="h-4 w-4" /> Giấy mời
              </button>
            )}
            {canManage && !isClosed && attendanceOn && (
              <Link to={`/meetings/${meeting.id}/kiosk`} target="_blank" className="btn-primary py-2 text-xs">
                <Monitor className="h-4 w-4" /> Chiếu QR 30s
              </Link>
            )}
          </div>
        </div>

        {/* Các Tab chính của Phòng họp (ẩn/hiện theo tùy chọn Điểm danh & Biểu quyết của cuộc họp) */}
        <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
          {[
            { id: 'docs', label: `Tài liệu (${totalDocsCount})`, icon: FileText },
            ...(attendanceOn
              ? [{ id: 'attendance', label: `Điểm danh${canManage ? ` (${attendanceList.length})` : ''}`, icon: UserCheck }]
              : []),
            ...(votingOn ? [{ id: 'voting', label: 'Biểu quyết', icon: Vote }] : []),
            ...(canManage ? [{ id: 'control', label: 'Chia sẻ & Đóng họp', icon: Shield }] : []),
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                  tab === t.id ? 'bg-gov-700 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" /> {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {error && <div className="rounded-xl bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700">{error}</div>}
      {success && <div className="rounded-xl bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">{success}</div>}

      {/* TAB 1: TÀI LIỆU HỌP */}
      {tab === 'docs' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="space-y-2.5 lg:col-span-4">
              {canManage && !isClosed && (
                <div className="flex gap-2">
                  <button onClick={() => setUploadOpen(true)} className="btn-primary flex-1 py-2.5 text-xs">
                    <Plus className="h-4 w-4" /> Tải tệp Drive
                  </button>
                  {meeting.guestDocUrl && (
                    <button
                      type="button"
                      onClick={() => setTab('control')}
                      className="btn-secondary shrink-0 py-2.5 px-3 text-xs"
                      title="Xem Mã QR tài liệu Khách mời"
                    >
                      <QrCode className="h-4 w-4 text-emerald-700" /> QR Khách mời
                    </button>
                  )}
                </div>
              )}

              {totalDocsCount === 0 && (
                <div className="card p-6 text-center text-xs text-slate-400">Chưa có tài liệu nào.</div>
              )}

              {/* Danh sách tài liệu Đại biểu gắn bằng Link (nhiều tài liệu, xem trực tiếp) */}
              {delegateLinkItems.map((item, idx) => {
                const active = selectedDoc?.id === item.id;
                return (
                  <div
                    key={item.id}
                    onClick={() => setSelectedDoc(item)}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded-2xl border p-3.5 transition ${
                      active ? 'border-gov-600 bg-gov-50 shadow-sm' : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gov-100 text-xs font-extrabold text-gov-800">
                        {idx + 1}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-slate-900">{item.title}</div>
                        <div className="mt-0.5 text-[11px] font-medium text-gov-700">Xem trực tiếp (Đại biểu)</div>
                      </div>
                    </div>
                    <a
                      href={item.externalUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-gov-100 hover:text-gov-700"
                      title="Mở tab mới"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  </div>
                );
              })}

            {documents.map((d) => {
              const active = selectedDoc?.id === d.id;
              return (
                <div
                  key={d.id}
                  onClick={() => setSelectedDoc(d)}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded-2xl border p-3.5 transition ${
                    active ? 'border-gov-600 bg-gov-50 shadow-sm' : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                        d.securityLevel === 'internal_only' ? 'bg-amber-100 text-amber-700' : 'bg-blue-100 text-blue-700'
                      }`}
                    >
                      {d.securityLevel === 'internal_only' ? <Lock className="h-4 w-4" /> : <Globe className="h-4 w-4" />}
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold text-slate-900">{d.title}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                        <span>{d.securityLevel === 'internal_only' ? 'Nội bộ' : 'Thường'}</span>
                        {d.driveShareStatus === 'revoked' && (
                          <span className="font-semibold text-red-600">• Đã thu hồi</span>
                        )}
                      </div>
                    </div>
                  </div>
                  {canManage && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteDoc(d);
                      }}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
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

      {/* TAB 2: ĐIỂM DANH */}
      {tab === 'attendance' && attendanceOn && (
        <div className="space-y-4">
          <div className="card p-5">
            {myAttendance ? (
              <div className="flex items-center gap-3 text-emerald-800">
                <CheckCircle2 className="h-8 w-8 shrink-0 text-emerald-600" />
                <div>
                  <div className="text-sm font-extrabold">Bạn đã điểm danh thành công</div>
                  <div className="text-xs text-emerald-700">
                    {myAttendance.participationMode === 'proxy'
                      ? `Dự thay: ${myAttendance.proxyForName}`
                      : 'Tham dự chính thức'}{' '}
                    • {formatTimestampVn(myAttendance.checkedInAt)}
                  </div>
                </div>
              </div>
            ) : isClosed || isAttLocked ? (
              <div className="text-center text-xs font-semibold text-slate-500 py-2">
                Sổ điểm danh đã khóa.
              </div>
            ) : (
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  {[
                    { id: 'official', label: 'Chính thức', icon: User },
                    { id: 'proxy', label: 'Dự thay', icon: Users },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setParticipationMode(opt.id)}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold ${
                          participationMode === opt.id
                            ? 'border-gov-600 bg-gov-50 text-gov-800'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" /> {opt.label}
                      </button>
                    );
                  })}

                  {participationMode === 'proxy' && (
                    <input
                      className="input-field w-56 py-2 text-xs"
                      placeholder="Tên đồng chí dự thay *"
                      value={proxyForName}
                      onChange={(e) => setProxyForName(e.target.value)}
                    />
                  )}
                </div>

                <button disabled={checkingIn} onClick={handleInternalCheckInClick} className="btn-primary text-xs">
                  {checkInChannel === 'in_person_qr' ? (
                    <>
                      <QrCode className="h-4 w-4" /> Quét QR 30s
                    </>
                  ) : (
                    <>
                      <UserCheck className="h-4 w-4" /> Điểm danh ngay
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {canManage && (
            <div className="space-y-3">
              {/* 3 thẻ đếm nhanh sỹ số */}
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="card p-3">
                  <div className="text-xl font-extrabold text-slate-900">{attendanceList.length}</div>
                  <div className="text-[11px] font-semibold text-slate-500">Tổng điểm danh</div>
                </div>
                <div className="card p-3">
                  <div className="text-xl font-extrabold text-emerald-700">
                    {attendanceList.filter((r) => r.participationMode !== 'proxy').length}
                  </div>
                  <div className="text-[11px] font-semibold text-slate-500">Chính thức</div>
                </div>
                <div className="card p-3">
                  <div className="text-xl font-extrabold text-amber-700">
                    {attendanceList.filter((r) => r.participationMode === 'proxy').length}
                  </div>
                  <div className="text-[11px] font-semibold text-slate-500">Dự thay</div>
                </div>
              </div>

              <div className="card overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                  <span className="text-sm font-bold text-slate-800">Danh sách ({attendanceList.length})</span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() => exportAttendanceExcel({ meeting, attendanceList, showFullPhone: isOffice, actor: profile })}
                    className="btn-secondary py-1.5 px-3 text-xs"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" /> Excel
                  </button>
                  <button
                    onClick={() => exportAttendanceDocx({ meeting, attendanceList, settings, actor: profile })}
                    className="btn-secondary py-1.5 px-3 text-xs"
                  >
                    <FileDown className="h-3.5 w-3.5 text-gov-700" /> Word
                  </button>
                  {!isAttLocked && !isClosed && (
                    <button onClick={handleLockAttendance} className="btn-danger py-1.5 px-3 text-xs">
                      <Lock className="h-3.5 w-3.5" /> Chốt sổ
                    </button>
                  )}
                </div>
              </div>

              <div className="divide-y divide-slate-100">
                {attendanceList.length === 0 && (
                  <div className="p-6 text-center text-xs text-slate-400">Chưa có ai điểm danh.</div>
                )}
                {attendanceList.map((r, idx) => (
                  <div key={r.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 font-bold text-slate-600">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-bold text-slate-900">{r.fullName}</div>
                        <div className="truncate text-[11px] text-slate-500">
                          {r.unitName} • {r.participationMode === 'proxy' ? `Dự thay: ${r.proxyForName}` : 'Chính thức'}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="hidden rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 sm:inline">
                        {formatTimestampVn(r.checkedInAt)}
                      </span>
                      <button onClick={() => handleEditAttendance(r)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button onClick={() => handleDeleteAttendance(r)} className="rounded-lg p-1.5 text-red-500 hover:bg-red-50">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB BIỂU QUYẾT (CHỈ ĐẠI BIỂU NỘI BỘ) */}
      {tab === 'voting' && votingOn && (
        <VotingPanel meetingId={meeting.id} canManage={canManage} isClosed={isClosed} />
      )}

      {/* TAB 3: CHIA SẺ (LINK ĐẠI BIỂU VS MÃ QR KHÁCH MỜI) & ĐÓNG HỌP */}
      {tab === 'control' && canManage && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* KHỐI 1: LINK DÀNH CHO ĐẠI BIỂU NỘI BỘ (XEM TRỰC TIẾP) */}
            <div className="card flex flex-col justify-between p-5 space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                    <Users className="h-4 w-4 text-gov-700" />
                    Link dành cho Đại biểu nội bộ
                  </div>
                  <span className="rounded-full bg-gov-50 px-2.5 py-0.5 text-[11px] font-bold text-gov-800">
                    Xem trực tiếp
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-slate-500">
                  Gửi link này cho <strong>Đại biểu nội bộ (đã có tài khoản)</strong>. Khi bấm vào sẽ mở thẳng phòng họp để xem trực tiếp toàn bộ tài liệu (kể cả tài liệu nội bộ) và điểm danh 1 chạm.
                </p>

                {delegateLinkItems.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-gov-200 bg-gov-50/60 p-3">
                    <div className="text-[11px] font-bold text-gov-900">
                      Danh sách tài liệu Đại biểu ({delegateLinkItems.length} tài liệu — Xem trực tiếp):
                    </div>
                    <div className="space-y-1.5">
                      {delegateLinkItems.map((item, idx) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-gov-200 bg-white px-2.5 py-1.5 text-xs"
                        >
                          <span className="truncate font-semibold text-slate-800">
                            {idx + 1}. {item.title}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <a
                              href={item.externalUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-semibold text-gov-800 hover:bg-gov-100"
                            >
                              Mở xem
                            </a>
                            <button
                              type="button"
                              onClick={() => handleCopyText(item.id, item.externalUrl)}
                              className="inline-flex items-center gap-1 rounded-md bg-gov-700 px-2 py-1 text-[11px] font-bold text-white hover:bg-gov-800"
                            >
                              {copiedKey === item.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                              {copiedKey === item.id ? 'Đã copy' : 'Copy'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-slate-500">Link vào Phòng họp không giấy:</div>
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                    <span className="truncate font-mono text-gov-800">{delegateUrl}</span>
                    <button
                      type="button"
                      onClick={() => handleCopyText('delegate', delegateUrl)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-gov-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-gov-800"
                    >
                      {copiedKey === 'delegate' ? (
                        <>
                          <Check className="h-3.5 w-3.5" /> Đã sao chép
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" /> Sao chép
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {meeting.meetingFormat === 'online' && meeting.onlineInfo?.meetingUrl && (
                  <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 font-bold text-blue-900">
                        <Video className="h-3.5 w-3.5" /> Link phòng họp trực tuyến ({meeting.onlineInfo.platform || 'Online'})
                      </span>
                      <a
                        href={meeting.onlineInfo.meetingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-bold text-blue-700 hover:underline"
                      >
                        Mở <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                    <div className="truncate font-mono text-[11px] text-blue-800">{meeting.onlineInfo.meetingUrl}</div>
                    {(meeting.onlineInfo.meetingId || meeting.onlineInfo.passcode) && (
                      <div className="text-[11px] text-blue-900">
                        {meeting.onlineInfo.meetingId && <span className="mr-3">ID: <strong>{meeting.onlineInfo.meetingId}</strong></span>}
                        {meeting.onlineInfo.passcode && <span>Mật khẩu: <strong>{meeting.onlineInfo.passcode}</strong></span>}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* KHỐI 2: MÃ QR DÀNH CHO KHÁCH MỜI NGOÀI (CHỈ HIỆN MÃ QR + PIN) */}
            <div className="card p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                  <QrCode className="h-4 w-4 text-emerald-700" />
                  Mã QR dành cho Khách mời ngoài
                </div>
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                  Chỉ quét QR
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-500">
                {hasGuestDocLink ? (
                  <>
                    Hệ thống tự động tạo <strong>Mã QR từ Link tài liệu Khách mời</strong> đã gắn khi tạo lịch. Khách mời chỉ cần dùng Camera/Zalo quét mã QR để mở tài liệu.
                  </>
                ) : (
                  <>
                    Khách mời ngoài (không cần tài khoản) chỉ cần <strong>quét Mã QR</strong> bên dưới và nhập <strong>Mã PIN</strong> để xem Tài liệu thường và điểm danh bằng Số điện thoại.
                  </>
                )}
              </p>

              <div className="flex flex-col items-center gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:justify-around">
                <div ref={guestQrWrapRef} className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm">
                  <QRCodeSVG value={guestQrTargetUrl} size={156} level="M" includeMargin={false} />
                </div>
                <div className="flex flex-col items-center gap-2.5 text-center">
                  <div className="w-full rounded-xl bg-gov-50 px-5 py-3">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-gov-700">
                      {hasGuestDocLink ? 'Mã PIN điểm danh' : 'Mã PIN khách mời'}
                    </div>
                    <div className="mt-0.5 font-mono text-3xl font-extrabold tracking-[0.22em] text-gov-900">
                      {meetingPin || '••••••'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadGuestQrPng}
                    className="btn-secondary w-full py-2 text-xs"
                  >
                    <Download className="h-4 w-4 text-gov-700" /> Tải ảnh QR (.png)
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* KHỐI 3: ĐÓNG CUỘC HỌP & THU HỒI GOOGLE DRIVE */}
          <div className="card flex flex-col justify-between gap-4 border-red-200 p-5 sm:flex-row sm:items-center">
            <div className="space-y-1">
              <div className="text-sm font-bold text-red-700">Đóng cuộc họp &amp; Thu hồi Google Drive</div>
              <p className="text-xs text-slate-500">
                Tự động thu hồi toàn bộ link chia sẻ Tài liệu thường trên Google Drive và khóa cổng QR/PIN khách mời.
              </p>
            </div>
            {isLeaderOrAdmin ? (
              <button disabled={isClosed} onClick={handleCloseMeeting} className="btn-danger shrink-0 text-xs">
                <Lock className="h-4 w-4" /> {isClosed ? 'Đã đóng & thu hồi Drive' : 'Đóng cuộc họp ngay'}
              </button>
            ) : (
              <div className="text-xs font-medium text-amber-700">Chỉ Lãnh đạo Văn phòng / Quản trị viên có quyền đóng họp.</div>
            )}
          </div>
        </div>
      )}

      {/* Modal Upload tài liệu */}
      {uploadOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
          <form onSubmit={handleUploadDoc} className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900">Tải tài liệu lên Google Drive</h3>
              <button type="button" onClick={() => setUploadOpen(false)} className="rounded-xl p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <input
              required
              className="input-field"
              placeholder="Tên tài liệu *"
              value={uploadTitle}
              onChange={(e) => setUploadTitle(e.target.value)}
            />
            <div className="grid grid-cols-2 gap-2">
              {[
                { id: 'public_meeting', label: 'Tài liệu thường', icon: Globe },
                { id: 'internal_only', label: 'Tài liệu nội bộ', icon: Lock },
              ].map((lv) => {
                const Icon = lv.icon;
                return (
                  <button
                    key={lv.id}
                    type="button"
                    onClick={() => setUploadLevel(lv.id)}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-bold ${
                      uploadLevel === lv.id
                        ? 'border-gov-600 bg-gov-50 text-gov-800'
                        : 'border-slate-200 text-slate-600'
                    }`}
                  >
                    <Icon className="h-4 w-4" /> {lv.label}
                  </button>
                );
              })}
            </div>
            <input
              type="file"
              required
              accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg"
              onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
              className="block w-full text-xs text-slate-600 file:mr-2 file:rounded-xl file:border-0 file:bg-gov-50 file:px-3 file:py-2 file:text-xs file:font-bold file:text-gov-800"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setUploadOpen(false)} className="btn-secondary text-xs">
                Hủy
              </button>
              <button type="submit" disabled={uploading} className="btn-primary text-xs">
                <Upload className="h-4 w-4" /> {uploading ? 'Đang tải...' : 'Tải lên'}
              </button>
            </div>
          </form>
        </div>
      )}

      <QrScannerModal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        onScanned={(payload) => executeInternalCheckIn(payload)}
      />

      <InvitationExportModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        meeting={meeting}
        meetingPin={meetingPin}
      />
    </div>
  );
}
