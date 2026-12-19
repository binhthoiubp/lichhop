import React, { useEffect, useRef, useState } from 'react';
import { Lock, Globe, FileText, Loader2, AlertTriangle, ZoomIn, ZoomOut, ExternalLink } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { apiFetchBlob } from '../services/apiClient';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function toEmbeddableUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url) return null;
  const driveFile = url.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (driveFile) return `https://drive.google.com/file/d/${driveFile[1]}/preview`;
  const driveOpen = url.match(/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/);
  if (driveOpen) return `https://drive.google.com/file/d/${driveOpen[1]}/preview`;
  const driveFolder = url.match(/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([a-zA-Z0-9_-]+)/);
  if (driveFolder) return `https://drive.google.com/embeddedfolderview?id=${driveFolder[1]}#list`;
  const gDoc = url.match(/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/);
  if (gDoc) return `https://docs.google.com/document/d/${gDoc[1]}/preview`;
  const gSheet = url.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (gSheet) return `https://docs.google.com/spreadsheets/d/${gSheet[1]}/preview`;
  const gSlide = url.match(/docs\.google\.com\/presentation\/d\/([a-zA-Z0-9_-]+)/);
  if (gSlide) return `https://docs.google.com/presentation/d/${gSlide[1]}/embed`;
  return null;
}

/**
 * Trình xem Tài liệu Bảo vệ kép (tương thích PC, Tablet, Mobile):
 *  - Tài liệu thường (public_meeting): Nhúng Google Drive /preview kèm lớp phủ chặn nút mở tab gốc Drive.
 *  - Tài liệu nội bộ (internal_only): Stream qua /api/drive/view-internal (đã verify Token + 2FA + phân quyền)
 *    và render trực tiếp bằng PDF.js / Image nội bộ — không lỗi cookie trên iOS Safari, không lộ link Drive.
 */
export default function DocumentViewer({ meetingId, document: docItem }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [blobUrl, setBlobUrl] = useState('');
  const [pdfDoc, setPdfDoc] = useState(null);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.15);
  const canvasListRef = useRef(null);

  const isExternalLink = docItem?.sourceKind === 'external_link';
  const embedExternalUrl = isExternalLink ? toEmbeddableUrl(docItem?.externalUrl) : null;
  const isInternal = !isExternalLink && docItem?.securityLevel === 'internal_only';
  const isPdf = (docItem?.mimeType || '').includes('pdf') || (docItem?.fileName || '').toLowerCase().endsWith('.pdf');
  const isImage = (docItem?.mimeType || '').startsWith('image/');

  useEffect(() => {
    let active = true;
    let currentObjUrl = '';

    setError('');
    setPdfDoc(null);
    setNumPages(0);
    setBlobUrl('');

    if (!docItem || !isInternal) return undefined;

    (async () => {
      setLoading(true);
      try {
        const blob = await apiFetchBlob(
          `/api/drive/view-internal?meetingId=${encodeURIComponent(meetingId)}&docId=${encodeURIComponent(docItem.id)}`
        );
        if (!active) return;

        if (isPdf) {
          const ab = await blob.arrayBuffer();
          const loadedPdf = await pdfjsLib.getDocument({ data: ab }).promise;
          if (!active) return;
          setPdfDoc(loadedPdf);
          setNumPages(loadedPdf.numPages);
        } else {
          currentObjUrl = URL.createObjectURL(blob);
          setBlobUrl(currentObjUrl);
        }
      } catch (err) {
        if (active) setError(err.message || 'Không thể tải tài liệu nội bộ.');
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      if (currentObjUrl) URL.revokeObjectURL(currentObjUrl);
    };
  }, [meetingId, docItem, isInternal, isPdf]);

  // Render các trang PDF lên canvas khi pdfDoc hoặc scale thay đổi
  useEffect(() => {
    if (!pdfDoc || !canvasListRef.current) return;
    let cancelled = false;

    const container = canvasListRef.current;
    container.innerHTML = '';

    (async () => {
      for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
        if (cancelled) return;
        const page = await pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        canvas.className = 'mx-auto mb-4 max-w-full rounded border border-slate-200 bg-white shadow-sm';
        container.appendChild(canvas);
        await page.render({ canvasContext: ctx, viewport }).promise;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pdfDoc, scale]);

  if (!docItem) {
    return (
      <div className="flex h-[520px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-slate-500">
        <FileText className="mb-2 h-10 w-10 text-slate-400" />
        <p className="text-sm font-medium">Chọn một tài liệu bên danh sách để xem trực tiếp</p>
      </div>
    );
  }

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          {isExternalLink ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gov-100 px-2.5 py-0.5 text-xs font-semibold text-gov-800">
              <FileText className="h-3.5 w-3.5" /> Tài liệu Đại biểu
            </span>
          ) : isInternal ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
              <Lock className="h-3.5 w-3.5" /> Tài liệu nội bộ
            </span>
          ) : (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-800">
              <Globe className="h-3.5 w-3.5" /> Tài liệu thường (Chỉ xem)
            </span>
          )}
          <span className="truncate text-sm font-semibold text-slate-800">{docItem.title}</span>
        </div>

        {isExternalLink && docItem.externalUrl && (
          <a
            href={docItem.externalUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-gov-700 px-2.5 py-1 text-xs font-bold text-white hover:bg-gov-800"
          >
            <ExternalLink className="h-3.5 w-3.5" /> Mở tab mới
          </a>
        )}

        {isInternal && isPdf && numPages > 0 && (
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-slate-500">{numPages} trang</span>
            <button
              type="button"
              onClick={() => setScale((s) => Math.max(0.7, Number((s - 0.15).toFixed(2))))}
              className="rounded border border-slate-300 bg-white p-1 hover:bg-slate-100"
              title="Thu nhỏ"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setScale((s) => Math.min(2.2, Number((s + 0.15).toFixed(2))))}
              className="rounded border border-slate-300 bg-white p-1 hover:bg-slate-100"
              title="Phóng to"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Nội dung hiển thị */}
      {isExternalLink ? (
        embedExternalUrl ? (
          <div className="relative h-[620px] w-full bg-slate-50">
            <iframe
              title={docItem.title}
              src={embedExternalUrl}
              className="h-full w-full border-0"
              allow="autoplay"
            />
          </div>
        ) : (
          <div className="flex h-[420px] flex-col items-center justify-center bg-slate-50 p-6 text-center space-y-3">
            <FileText className="h-12 w-12 text-gov-600" />
            <div className="max-w-md space-y-1">
              <p className="text-sm font-bold text-slate-900">{docItem.title}</p>
              <p className="break-all font-mono text-xs text-slate-500">{docItem.externalUrl}</p>
            </div>
            <a
              href={docItem.externalUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-primary text-xs"
            >
              <ExternalLink className="h-4 w-4" /> Mở xem tài liệu trực tiếp
            </a>
          </div>
        )
      ) : isInternal ? (
        <div className="min-h-[540px] max-h-[75vh] overflow-auto bg-slate-100 p-4">
          {loading && (
            <div className="flex h-80 items-center justify-center gap-2 text-sm text-slate-600">
              <Loader2 className="h-5 w-5 animate-spin text-gov-700" />
              Đang giải mã &amp; tải tài liệu nội bộ bảo mật...
            </div>
          )}
          {error && (
            <div className="mx-auto mt-10 max-w-md rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="h-4 w-4" /> Không thể hiển thị tài liệu nội bộ
              </div>
              <p className="mt-1">{error}</p>
            </div>
          )}
          {!loading && !error && isPdf && <div ref={canvasListRef} />}
          {!loading && !error && !isPdf && isImage && blobUrl && (
            <img src={blobUrl} alt={docItem.title} className="mx-auto max-w-full rounded shadow" />
          )}
          {!loading && !error && !isPdf && !isImage && blobUrl && (
            <div className="mx-auto mt-8 max-w-md rounded-lg border border-slate-200 bg-white p-6 text-center text-sm">
              <p className="font-medium text-slate-800">
                Trình duyệt không hỗ trợ xem trực tiếp định dạng tệp này ({docItem.fileName}).
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Khuyến nghị chuyển tài liệu nội bộ sang PDF trước khi tải lên để xem trực tiếp trên điện thoại/máy tính bảng.
              </p>
              <a
                href={blobUrl}
                download={docItem.fileName}
                className="btn-primary mt-4"
              >
                Tải về máy (Dành cho tài khoản nội bộ được phân quyền)
              </a>
            </div>
          )}
        </div>
      ) : docItem.driveShareStatus === 'revoked' ? (
        <div className="flex h-[420px] flex-col items-center justify-center bg-slate-50 p-6 text-center">
          <Lock className="mb-2 h-10 w-10 text-red-500" />
          <p className="text-sm font-semibold text-slate-800">Liên kết chia sẻ tài liệu đã bị thu hồi</p>
          <p className="mt-1 text-xs text-slate-500">Cuộc họp đã đóng và quyền xem công khai trên Google Drive đã được thu hồi tự động.</p>
        </div>
      ) : (
        <div className="relative h-[620px] w-full bg-slate-900/5">
          {/* Lớp phủ che/chặn nút Pop-out (Mở tab gốc Google Drive) góc trên bên phải */}
          <div
            className="absolute right-0 top-0 z-10 h-14 w-16 cursor-not-allowed bg-slate-100/95"
            title="Đã khóa mở liên kết gốc Google Drive"
            onClick={(e) => e.preventDefault()}
          />
          <iframe
            title={docItem.title}
            src={
              String(docItem.driveFileId || '').startsWith('local_')
                ? `/_local_drive/preview/${docItem.driveFileId}`
                : `https://drive.google.com/file/d/${docItem.driveFileId}/preview`
            }
            className="h-full w-full border-0"
            allow="autoplay"
            sandbox="allow-scripts allow-same-origin"
          />
        </div>
      )}
    </div>
  );
}
