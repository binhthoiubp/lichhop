import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import { saveAs } from 'file-saver';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';
import {
  formatDateVn,
  formatTimestampVn,
  getWeekDaysFromKey,
  getWeekdayNameVn,
  pad2,
  SESSION_ORDER,
} from '../utils/dateUtils';

const VMERGE_MARKER = '[[VMERGE_CONT]]';

/**
 * Hậu xử lý XML gộp ô dọc (Vertical Merge <w:vMerge/>) hoàn toàn miễn phí cho bảng Lịch tuần 6 cột.
 * Quét tất cả các hàng <w:tr> trong bảng dữ liệu; nếu ô đầu tiên chứa [[VMERGE_CONT]],
 * xóa marker và gắn <w:vMerge/> đồng thời gắn <w:vMerge w:val="restart"/> cho hàng bắt đầu nhóm.
 */
export function postProcessDocxTableMerge(zip) {
  const docXmlFile = zip.file('word/document.xml');
  if (!docXmlFile) return;

  const xmlStr = docXmlFile.asText();
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlStr, 'application/xml');
  const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

  const tables = Array.from(xmlDoc.getElementsByTagNameNS(W_NS, 'tbl'));

  const ensureTcPr = (tc) => {
    let tcPr = Array.from(tc.childNodes).find((n) => n.localName === 'tcPr');
    if (!tcPr) {
      tcPr = xmlDoc.createElementNS(W_NS, 'w:tcPr');
      tc.insertBefore(tcPr, tc.firstChild);
    }
    return tcPr;
  };

  const setVMerge = (tc, val) => {
    const tcPr = ensureTcPr(tc);
    const existing = Array.from(tcPr.childNodes).find((n) => n.localName === 'vMerge');
    if (existing) tcPr.removeChild(existing);
    const vMerge = xmlDoc.createElementNS(W_NS, 'w:vMerge');
    if (val) vMerge.setAttributeNS(W_NS, 'w:val', val);
    tcPr.appendChild(vMerge);
  };

  for (const tbl of tables) {
    const rows = Array.from(tbl.childNodes).filter((n) => n.localName === 'tr');
    for (let i = 1; i < rows.length; i++) {
      const cells = Array.from(rows[i].childNodes).filter((n) => n.localName === 'tc');
      if (cells.length === 0) continue;

      const firstCell = cells[0];
      const textContent = firstCell.textContent || '';
      if (textContent.includes(VMERGE_MARKER)) {
        // Xóa marker trong tất cả <w:t> của ô
        const textNodes = Array.from(firstCell.getElementsByTagNameNS(W_NS, 't'));
        textNodes.forEach((tn) => {
          tn.textContent = tn.textContent.replace(VMERGE_MARKER, '').trim();
        });

        setVMerge(firstCell, null);

        // Đảm bảo ô đầu tiên của hàng trên có restart nếu chưa có vMerge
        const prevCells = Array.from(rows[i - 1].childNodes).filter((n) => n.localName === 'tc');
        if (prevCells.length > 0) {
          const prevTcPr = ensureTcPr(prevCells[0]);
          const prevHasVMerge = Array.from(prevTcPr.childNodes).some((n) => n.localName === 'vMerge');
          if (!prevHasVMerge) {
            setVMerge(prevCells[0], 'restart');
          }
        }
      }
    }
  }

  const serializer = new XMLSerializer();
  zip.file('word/document.xml', serializer.serializeToString(xmlDoc));
}

function toTitleCaseOrg(orgUpper) {
  if (!orgUpper) return 'Ủy ban nhân dân phường Bình Thới';
  const lower = orgUpper.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

async function loadTemplateArrayBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Không tìm thấy file Word mẫu tại ${url}. Vui lòng chạy lệnh tạo template hoặc kiểm tra thư mục public/templates/.`);
  }
  return res.arrayBuffer();
}

function buildWeekendDutyContent(m, staffPhonesMap) {
  const wd = m.weekendDuty;
  if (!wd) return m.content || m.title;
  const parts = [];
  if (wd.ubndLeaderName) {
    const p = staffPhonesMap[wd.ubndLeaderId] || wd.ubndLeaderPhone || '';
    parts.push(`Trực LĐ UBND: ${wd.ubndLeaderTitle ? `${wd.ubndLeaderTitle} ` : ''}${wd.ubndLeaderName}${p ? ` (SĐT: ${p})` : ''}`);
  }
  if (wd.vpLeaderName) {
    const p = staffPhonesMap[wd.vpLeaderId] || wd.vpLeaderPhone || '';
    parts.push(`Trực LĐ VP.HĐND&UBND: ${wd.vpLeaderTitle ? `${wd.vpLeaderTitle} ` : ''}${wd.vpLeaderName}${p ? ` (SĐT: ${p})` : ''}`);
  }
  if (Array.isArray(wd.ncthDisplayList) && wd.ncthDisplayList.length > 0) {
    const ncthStr = wd.ncthDisplayList
      .map((s) => {
        const p = staffPhonesMap[s.staffId] || s.phone || '';
        return `${s.name}${p ? ` (${p})` : ''}`;
      })
      .join(', ');
    parts.push(`Tổ NCTH: ${ncthStr}`);
  }
  return parts.join('; ') || m.title;
}

function buildSaturdayTthcContent(m) {
  const tthc = m.saturdayTthc;
  if (!tthc) return m.content || m.title;
  const parts = ['Làm việc sáng Thứ Bảy giải quyết thủ tục hành chính'];
  if (tthc.signingLeaderName) {
    parts.push(`Lãnh đạo trực ký hồ sơ: ${tthc.signingLeaderTitle ? `${tthc.signingLeaderTitle} ` : ''}${tthc.signingLeaderName}`);
  }
  if (Array.isArray(tthc.receivingStaffList) && tthc.receivingStaffList.length > 0) {
    const staffStr = tthc.receivingStaffList
      .map((s) => `${s.name}${s.unitName ? ` (${s.unitName})` : ''}`)
      .join(', ');
    parts.push(`Chuyên viên tiếp nhận/trả kết quả: ${staffStr}`);
  }
  return parts.join('. ');
}

/**
 * 1. XUẤT LỊCH CÔNG TÁC TUẦN (.docx — 6 cột chuẩn NĐ 30/2020, tự gộp ô dọc theo ngày)
 * CHỈ xuất lịch Thường trực UBND (sourceType === 'ubnd_weekly'), TUYỆT ĐỐI không lẫn lịch phòng họp đơn vị.
 */
export async function exportWeeklyScheduleDocx({
  weekKey,
  weekHeader,
  meetings,
  settings,
  signer,
  staffPhonesMap = {},
  scheduleNumber = '.../LCT-UBND',
  actor = null,
}) {
  const ubndOnly = meetings
    .filter((m) => m.sourceType === 'ubnd_weekly')
    .sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      const sDiff = (SESSION_ORDER[a.session] || 9) - (SESSION_ORDER[b.session] || 9);
      if (sDiff !== 0) return sDiff;
      return (a.startTimeLabel || '').localeCompare(b.startTimeLabel || '');
    });

  const weekDays = getWeekDaysFromKey(weekKey);
  const [yStr, wStr] = weekKey.split('-W');
  const now = new Date();

  const rows = [];
  for (const day of weekDays) {
    const dayMeetings = ubndOnly.filter((m) => m.date === day.iso);
    if (dayMeetings.length === 0) {
      rows.push({
        day_cell: `${day.weekday} (${day.vnDate})`,
        session_header: '',
        time_label: '',
        content: '',
        sub_items: [],
        chair: '',
        attendees: '',
        location: '',
        online_line: '',
        note: '',
      });
      continue;
    }

    let lastSession = null;
    dayMeetings.forEach((m, idx) => {
      const showSession = m.session !== lastSession;
      lastSession = m.session;

      let contentText = m.title;
      if (m.content && m.content !== m.title) {
        contentText = `${m.title} — ${m.content}`;
      }
      if (m.recordType === 'weekend_duty') {
        contentText = buildWeekendDutyContent(m, staffPhonesMap);
      } else if (m.recordType === 'saturday_tthc') {
        contentText = buildSaturdayTthcContent(m);
      }

      let onlineLine = '';
      if (m.meetingFormat === 'online' || m.meetingFormat === 'hybrid') {
        const oi = m.onlineInfo || {};
        const extras = [
          oi.meetingUrl ? oi.meetingUrl : '',
          oi.meetingId ? `ID: ${oi.meetingId}` : '',
          oi.passcode ? `MK: ${oi.passcode}` : '',
        ].filter(Boolean);
        if (extras.length > 0) {
          onlineLine = `${m.meetingFormat === 'hybrid' ? 'Kết hợp trực tuyến: ' : 'Trực tuyến: '}${extras.join(' | ')}`;
        }
      }

      rows.push({
        day_cell: idx === 0 ? `${day.weekday} (${day.vnDate})` : VMERGE_MARKER,
        session_header: showSession
          ? m.session === 'morning'
            ? 'SÁNG'
            : m.session === 'afternoon'
              ? 'CHIỀU'
              : 'TỐI'
          : '',
        time_label: m.recordType === 'weekend_duty' ? 'Trực cả ngày' : m.startTimeLabel || '08g00',
        content: contentText,
        sub_items: (m.subItems || []).map((si) => ({
          time: si.timeLabel || '',
          content: si.content || '',
          presenter_suffix: si.presenter ? `(${si.presenter})` : '',
        })),
        chair: m.chairName ? `${m.chairShortTitle ? `${m.chairShortTitle} ` : ''}${m.chairName}` : '',
        attendees: m.attendeesText || '',
        location: m.meetingFormat === 'online' ? 'Họp trực tuyến' : m.locationName || '',
        online_line: onlineLine,
        note: m.note || '',
      });
    });
  }

  const extendedNotes = (weekHeader?.footerNote || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((text) => ({ text }));

  const receiversList = (
    Array.isArray(weekHeader?.receiversOverride) && weekHeader.receiversOverride.length > 0
      ? weekHeader.receiversOverride
      : settings.defaultWeeklyReceivers || []
  ).map((text) => ({ text }));

  const signerLines = (signer?.headingLines || ['TL. CHỦ TỊCH', 'CHÁNH VĂN PHÒNG']).map((line) => ({ line }));

  const templateData = {
    parent_org_name: settings.parentOrgName || '',
    org_name: settings.orgName || '',
    schedule_number: scheduleNumber || '.../LCT-UBND',
    locality_name: settings.localityName || '',
    issue_day: pad2(now.getDate()),
    issue_month: pad2(now.getMonth() + 1),
    issue_year: String(now.getFullYear()),
    week_number: Number(wStr),
    year: Number(yStr),
    week_start_date: weekDays[0].vnDate,
    week_end_date: weekDays[6].vnDate,
    rows,
    has_extended_notes: extendedNotes.length > 0,
    extended_notes: extendedNotes,
    receivers: receiversList,
    signer_heading_lines: signerLines,
    signer_full_name: signer?.signerFullName || '',
  };

  const ab = await loadTemplateArrayBuffer('/templates/lich_tuan_template.docx');
  const zip = new PizZip(ab);
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => '',
  });
  doc.render(templateData);

  const outZip = doc.getZip();
  postProcessDocxTableMerge(outZip);

  const blob = outZip.generate({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  saveAs(blob, `LichCongTac_Tuan${wStr}_${yStr}.docx`);

  if (actor?.uid) {
    try {
      await addDoc(collection(db, 'audit_logs'), {
        action: 'DOCX_WEEKLY_EXPORTED',
        actorUid: actor.uid,
        actorName: actor.fullName || actor.email || '',
        actorRole: actor.role || '',
        targetCollection: 'weekly_schedules',
        targetId: weekKey,
        summary: `Xuất file Word Lịch công tác tuần ${weekKey} (${ubndOnly.length} sự kiện UBND)`,
        beforeData: null,
        afterData: { weekKey, count: ubndOnly.length },
        reason: '',
        createdAt: serverTimestamp(),
      });
    } catch {
      // Không chặn tải file nếu ghi log client lỗi mạng
    }
  }
}

/**
 * 2. XUẤT GIẤY MỜI ĐÍCH DANH HÀNG LOẠT — KIỂU A (1 file .docx duy nhất, ngắt trang sẵn)
 */
export async function exportBatchInvitationsDocx({
  meeting,
  invitees,
  settings,
  signer,
  docNumber = '',
  receivers = ['Như trên;', 'CT, các PCT UBND phường;', 'Lưu: VT.'],
  includePortalInfo = false,
  meetingPin = '',
  preparationNote = '',
  actor = null,
}) {
  if (!Array.isArray(invitees) || invitees.length === 0) {
    throw new Error('Vui lòng thêm ít nhất 1 cá nhân/đơn vị vào danh sách nhận Giấy mời.');
  }

  const now = new Date();
  const isOnlineOrHybrid = meeting.meetingFormat === 'online' || meeting.meetingFormat === 'hybrid';

  let locationDisplay = '';
  if (meeting.meetingFormat === 'online') {
    locationDisplay = `Họp trực tuyến qua ${meeting.onlineInfo?.platform || 'nền tảng trực tuyến'}`;
  } else {
    const addr = meeting.locationAddress || settings.defaultAddress || '';
    const base = [meeting.locationName, addr].filter(Boolean).join(', ');
    locationDisplay =
      meeting.meetingFormat === 'hybrid' ? `${base} (kết hợp họp trực tuyến)` : base;
  }

  const chairFullDisplay = meeting.chairName
    ? `${meeting.chairFullTitle ? `${meeting.chairFullTitle} ` : ''}${meeting.chairName}`
    : 'Lãnh đạo Ủy ban nhân dân';

  const meetingWeekday = getWeekdayNameVn(meeting.date);
  const meetingDateVn = formatDateVn(meeting.date);
  const meetingTimeFull = `${meeting.startTimeLabel || '08g00'}, ${meetingWeekday}, ngày ${meetingDateVn}`;

  const baseUrl = import.meta.env.VITE_APP_BASE_URL || window.location.origin;
  const portalUrl = `${baseUrl}/portal/${meeting.id}`;

  const signerLines = (signer?.headingLines || ['TL. CHỦ TỊCH', 'CHÁNH VĂN PHÒNG']).map((line) => ({ line }));
  const subItemsFormatted = (meeting.subItems || []).map((si) => ({
    time: si.timeLabel || '',
    content: si.content || '',
    presenter_suffix: si.presenter ? `(${si.presenter})` : '',
  }));

  const invitations = invitees.map((inv, idx) => {
    const recipientDisplay = [inv.recipientName, inv.recipientTitle, inv.unitName]
      .map((s) => (s || '').trim())
      .filter(Boolean)
      .join(' - ');

    return {
      parent_org_name: settings.parentOrgName || '',
      org_name: settings.orgName || '',
      org_name_title_case: toTitleCaseOrg(settings.orgName),
      doc_number: docNumber.trim() || '...',
      invitation_symbol: settings.invitationSymbol || 'GM-UBND',
      locality_name: settings.localityName || '',
      issue_day: pad2(now.getDate()),
      issue_month: pad2(now.getMonth() + 1),
      issue_year: String(now.getFullYear()),
      meeting_title_upper: `Về việc ${meeting.title || ''}`,
      recipient_display: recipientDisplay || 'Quý đại biểu',
      recipient_short: inv.salutation || 'Đồng chí',
      meeting_content: meeting.content || meeting.title || '',
      has_sub_items: subItemsFormatted.length > 0,
      sub_items: subItemsFormatted,
      chair_full_display: chairFullDisplay,
      meeting_time_label: meeting.startTimeLabel || '08g00',
      meeting_weekday: meetingWeekday,
      meeting_date: meetingDateVn,
      meeting_time_full: meetingTimeFull,
      location_display: locationDisplay,
      is_online_or_hybrid: isOnlineOrHybrid,
      online_platform: meeting.onlineInfo?.platform || 'Trực tuyến',
      online_url: meeting.onlineInfo?.meetingUrl || '',
      has_meeting_id: Boolean(meeting.onlineInfo?.meetingId),
      online_meeting_id: meeting.onlineInfo?.meetingId || '',
      has_passcode: Boolean(meeting.onlineInfo?.passcode),
      online_passcode: meeting.onlineInfo?.passcode || '',
      has_preparation_note: Boolean((preparationNote || meeting.note || '').trim()),
      preparation_note: (preparationNote || meeting.note || '').trim(),
      has_portal_info: Boolean(includePortalInfo && meetingPin),
      portal_url: portalUrl,
      meeting_pin: meetingPin,
      receivers: receivers.filter(Boolean).map((text) => ({ text })),
      signer_heading_lines: signerLines,
      signer_full_name: signer?.signerFullName || '',
      has_page_break: idx < invitees.length - 1,
      raw_page_break: idx < invitees.length - 1 ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : '',
    };
  });

  const ab = await loadTemplateArrayBuffer('/templates/giay_moi_template.docx');
  const zip = new PizZip(ab);
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => '',
  });
  doc.render({ invitations });

  const blob = doc.getZip().generate({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  saveAs(blob, `GiayMoi_${formatDateVn(meeting.date).replace(/\//g, '-')}_${invitees.length}trang.docx`);

  if (actor?.uid) {
    try {
      await addDoc(collection(db, 'audit_logs'), {
        action: 'DOCX_INVITATION_EXPORTED',
        actorUid: actor.uid,
        actorName: actor.fullName || actor.email || '',
        actorRole: actor.role || '',
        targetCollection: 'meetings',
        targetId: meeting.id,
        summary: `Xuất Giấy mời đích danh Kiểu A (${invitees.length} trang) cho cuộc họp "${meeting.title}"`,
        beforeData: null,
        afterData: { count: invitees.length, docNumber: docNumber || '...' },
        reason: '',
        createdAt: serverTimestamp(),
      });
    } catch {
      // ignore
    }
  }
}

/**
 * 3. XUẤT DANH SÁCH ĐIỂM DANH RA WORD (.docx)
 */
export async function exportAttendanceDocx({ meeting, attendanceList, settings, actor = null }) {
  const esc = (s) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const makeRow = (cells, isHeader = false) =>
    `<w:tr>${cells
      .map(
        (txt) =>
          `<w:tc><w:tcPr>${isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="E8EEF5"/>' : ''}</w:tcPr><w:p><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>${isHeader ? '<w:b/>' : ''}<w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${esc(txt)}</w:t></w:r></w:p></w:tc>`
      )
      .join('')}</w:tr>`;

  const tableRows = [
    makeRow(['STT', 'Họ và tên', 'Chức danh / Đơn vị', 'Đối tượng', 'Trạng thái tham dự', 'Hình thức', 'Thời gian'], true),
    ...attendanceList.map((r, idx) =>
      makeRow([
        String(idx + 1),
        r.fullName,
        [r.title, r.unitName].filter(Boolean).join(' - '),
        r.attendeeType === 'internal' ? 'Nội bộ' : `Khách ngoài (${r.phoneMasked || ''})`,
        r.participationMode === 'proxy' ? `Dự thay: ${r.proxyForName}` : 'Tham dự chính thức',
        r.checkInChannel === 'in_person_qr' ? 'Trực tiếp (QR 30s)' : 'Trực tuyến',
        formatTimestampVn(r.checkedInAt),
      ])
    ),
  ].join('');

  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t>${esc(settings.orgName)}</w:t></w:r></w:p>
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t>DANH SÁCH ĐIỂM DANH ĐẠI BIỂU THAM DỰ CUỘC HỌP</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:sz w:val="24"/></w:rPr><w:t>Cuộc họp: ${esc(meeting.title)}</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:sz w:val="24"/></w:rPr><w:t>Thời gian: ${esc(meeting.startTimeLabel)} ngày ${esc(formatDateVn(meeting.date))} | Địa điểm: ${esc(meeting.locationName)}</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/><w:sz w:val="24"/></w:rPr><w:t>Tổng số đại biểu điểm danh: ${attendanceList.length}</w:t></w:r></w:p>
    <w:tbl>
      <w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>
      ${tableRows}
    </w:tbl>
    <w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1134" w:right="850" w:bottom="1134" w:left="1134"/></w:sectPr>
  </w:body>
</w:document>`;

  const zip = new PizZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file('word/document.xml', xml);

  const blob = zip.generate({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  saveAs(blob, `DiemDanh_${formatDateVn(meeting.date).replace(/\//g, '-')}.docx`);

  if (actor?.uid) {
    try {
      await addDoc(collection(db, 'audit_logs'), {
        action: 'ATTENDANCE_EXPORTED',
        actorUid: actor.uid,
        actorName: actor.fullName || actor.email || '',
        actorRole: actor.role || '',
        targetCollection: 'meetings',
        targetId: meeting.id,
        summary: `Xuất danh sách điểm danh Word (.docx) cho cuộc họp "${meeting.title}" (${attendanceList.length} đại biểu)`,
        beforeData: null,
        afterData: { format: 'docx', count: attendanceList.length },
        reason: '',
        createdAt: serverTimestamp(),
      });
    } catch {
      // ignore
    }
  }
}
