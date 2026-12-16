import fs from 'fs';
import path from 'path';
import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';

const templatesDir = path.resolve(process.cwd(), 'public', 'templates');

// 1. Kiểm thử render Lịch tuần 6 cột
const lichTuanBuf = fs.readFileSync(path.join(templatesDir, 'lich_tuan_template.docx'));
const zip1 = new PizZip(lichTuanBuf);
const doc1 = new Docxtemplater(zip1, { paragraphLoop: true, linebreaks: true, nullGetter: () => '' });
doc1.render({
  parent_org_name: 'ỦY BAN NHÂN DÂN THÀNH PHỐ HỒ CHÍ MINH',
  org_name: 'ỦY BAN NHÂN DÂN PHƯỜNG BÌNH THỚI',
  schedule_number: '51/LCT-UBND',
  locality_name: 'Bình Thới',
  issue_day: '15',
  issue_month: '12',
  issue_year: '2026',
  week_number: 51,
  year: 2026,
  week_start_date: '14/12/2026',
  week_end_date: '20/12/2026',
  rows: [
    {
      day_cell: 'Thứ Hai (14/12/2026)',
      session_header: 'SÁNG',
      time_label: '07g30',
      content: 'Chào cờ đầu tuần',
      sub_items: [],
      chair: 'CT. UBND Nguyễn Văn A',
      attendees: 'Toàn thể CBCC',
      location: 'Phòng họp 1',
      online_line: '',
      note: '',
    },
    {
      day_cell: '[[VMERGE_CONT]]',
      session_header: 'CHIỀU',
      time_label: '14g00',
      content: 'Họp giao ban tuần 51',
      sub_items: [
        { time: '14g00', content: 'Báo cáo trật tự đô thị', presenter_suffix: '(Phòng KTHTĐT)' },
        { time: '14g30', content: 'Báo cáo TTHC', presenter_suffix: '(TTPVHCC)' },
      ],
      chair: 'CT. UBND Nguyễn Văn A',
      attendees: 'Các PCT UBND, Trưởng phòng chuyên môn',
      location: 'Phòng họp 1',
      online_line: 'Kết hợp trực tuyến: https://meet.google.com/abc-defg-hij',
      note: 'Chuẩn bị báo cáo',
    },
  ],
  has_extended_notes: true,
  extended_notes: [{ text: 'Đề nghị các đơn vị gửi lịch đăng ký trước 15g00 thứ Sáu.' }],
  receivers: [{ text: 'Đảng ủy phường;' }, { text: 'Lưu: VT.' }],
  signer_heading_lines: [{ line: 'TL. CHỦ TỊCH' }, { line: 'CHÁNH VĂN PHÒNG' }],
  signer_full_name: 'Trần Văn B',
});
const xml1 = doc1.getZip().file('word/document.xml').asText();
if (!xml1.includes('ỦY BAN NHÂN DÂN PHƯỜNG BÌNH THỚI') || !xml1.includes('14g30') || !xml1.includes('[[VMERGE_CONT]]')) {
  throw new Error('Kiểm thử render lich_tuan_template.docx thất bại!');
}

// 2. Kiểm thử render Giấy mời hàng loạt Kiểu A (2 trang, đúng 1 ngắt trang)
const giayMoiBuf = fs.readFileSync(path.join(templatesDir, 'giay_moi_template.docx'));
const zip2 = new PizZip(giayMoiBuf);
const doc2 = new Docxtemplater(zip2, { paragraphLoop: true, linebreaks: true, nullGetter: () => '' });
const baseInv = {
  parent_org_name: 'ỦY BAN NHÂN DÂN THÀNH PHỐ HỒ CHÍ MINH',
  org_name: 'ỦY BAN NHÂN DÂN PHƯỜNG BÌNH THỚI',
  org_name_title_case: 'Ủy ban nhân dân phường Bình Thới',
  doc_number: '128',
  invitation_symbol: 'GM-UBND',
  locality_name: 'Bình Thới',
  issue_day: '15',
  issue_month: '12',
  issue_year: '2026',
  meeting_title_upper: 'Về việc họp giao ban tuần 51',
  recipient_short: 'Đồng chí',
  meeting_content: 'Đánh giá tiến độ nhiệm vụ tuần 51',
  has_sub_items: false,
  sub_items: [],
  chair_full_display: 'Chủ tịch UBND phường Nguyễn Văn A',
  meeting_time_full: '14g00, Thứ Hai, ngày 14/12/2026',
  location_display: 'Phòng họp 1, số 270 Bình Thới, phường Bình Thới, TP.HCM',
  is_online_or_hybrid: true,
  online_platform: 'Google Meet',
  online_url: 'https://meet.google.com/abc-defg-hij',
  has_meeting_id: true,
  online_meeting_id: '123 456 789',
  has_passcode: true,
  online_passcode: '270270',
  has_preparation_note: true,
  preparation_note: 'Đề nghị mang theo tài liệu.',
  has_portal_info: true,
  portal_url: 'https://app.vercel.app/portal/mtg1',
  meeting_pin: '482915',
  receivers: [{ text: 'Như trên;' }, { text: 'Lưu: VT.' }],
  signer_heading_lines: [{ line: 'TL. CHỦ TỊCH' }, { line: 'CHÁNH VĂN PHÒNG' }],
  signer_full_name: 'Trần Văn B',
  raw_page_break: '<w:p><w:r><w:br w:type="page"/></w:r></w:p>',
};
doc2.render({
  invitations: [
    { ...baseInv, recipient_display: 'Đồng chí Lê Văn C - Phòng VHXH', has_page_break: true },
    { ...baseInv, recipient_display: 'Đồng chí Phạm Thị D - Phòng KTHTĐT', has_page_break: false, raw_page_break: '' },
  ],
});
const xml2 = doc2.getZip().file('word/document.xml').asText();
const pageBreakCount = (xml2.match(/w:type="page"/g) || []).length;
if (!xml2.includes('Lê Văn C') || !xml2.includes('Phạm Thị D') || pageBreakCount !== 1) {
  throw new Error(`Kiểm thử render giay_moi_template.docx thất bại! Số page break: ${pageBreakCount}`);
}

console.log('PASS: Cả 2 file Template .docx render hợp lệ 100% (Lịch tuần 6 cột & Giấy mời Kiểu A 2 trang = 1 ngắt trang).');
