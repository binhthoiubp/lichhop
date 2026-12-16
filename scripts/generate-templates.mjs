import fs from 'fs';
import path from 'path';
import PizZip from 'pizzip';

const OUT_DIR = path.resolve(process.cwd(), 'public', 'templates');

const CONTENT_TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

const RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOC_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
        <w:sz w:val="26"/>
        <w:szCs w:val="26"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="80" w:line="276" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
</w:styles>`;

function p(text, { bold = false, italic = false, align = 'left', size = 26, spaceBefore = 0, spaceAfter = 60, indentFirst = 0 } = {}) {
  const jc = align ? `<w:jc w:val="${align}"/>` : '';
  const ind = indentFirst ? `<w:ind w:firstLine="${indentFirst}"/>` : '';
  const rPr = `<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>${bold ? '<w:b/>' : ''}${italic ? '<w:i/>' : ''}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>`;
  return `<w:p><w:pPr>${jc}<w:spacing w:before="${spaceBefore}" w:after="${spaceAfter}"/>${ind}</w:pPr><w:r>${rPr}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

function borderNone() {
  return `<w:tblBorders>
    <w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/>
    <w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/>
  </w:tblBorders>`;
}

function borderSingle() {
  return `<w:tblBorders>
    <w:top w:val="single" w:sz="6" w:color="000000"/>
    <w:left w:val="single" w:sz="6" w:color="000000"/>
    <w:bottom w:val="single" w:sz="6" w:color="000000"/>
    <w:right w:val="single" w:sz="6" w:color="000000"/>
    <w:insideH w:val="single" w:sz="4" w:color="000000"/>
    <w:insideV w:val="single" w:sz="4" w:color="000000"/>
  </w:tblBorders>`;
}

function tc(innerXml, widthDxa, { fill = null, vAlign = 'top' } = {}) {
  const shd = fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : '';
  return `<w:tc><w:tcPr><w:tcW w:w="${widthDxa}" w:type="dxa"/>${shd}<w:vAlign w:val="${vAlign}"/><w:tcMar><w:top w:w="80" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar></w:tcPr>${innerXml}</w:tc>`;
}

function buildDocxBuffer(documentXml) {
  const zip = new PizZip();
  zip.file('[Content_Types].xml', CONTENT_TYPES_XML);
  zip.file('_rels/.rels', RELS_XML);
  zip.file('word/_rels/document.xml.rels', DOC_RELS_XML);
  zip.file('word/styles.xml', STYLES_XML);
  zip.file('word/document.xml', documentXml);
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/**
 * 1. TẠO FILE MẪU LỊCH CÔNG TÁC TUẦN (A4 Ngang — 6 cột chuẩn NĐ 30/2020)
 * Kích thước trang A4 Landscape: w=16838, h=11906 dxa; Lề trái 1700 (30mm), phải 850 (15mm), trên/dưới 1134 (20mm)
 * Chiều rộng nội dung khả dụng: ~14288 dxa
 */
function buildWeeklyScheduleTemplateXml() {
  const headerTable = `
  <w:tbl>
    <w:tblPr><w:tblW w:w="14280" w:type="dxa"/>${borderNone()}</w:tblPr>
    <w:tr>
      ${tc(
        p('{parent_org_name}', { align: 'center', size: 24 }) +
        p('{org_name}', { bold: true, align: 'center', size: 24 }) +
        p('___________', { align: 'center', size: 22, spaceAfter: 80 }) +
        p('Số: {schedule_number}', { align: 'center', size: 24 }),
        6200
      )}
      ${tc(
        p('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', { bold: true, align: 'center', size: 24 }) +
        p('Độc lập - Tự do - Hạnh phúc', { bold: true, align: 'center', size: 26 }) +
        p('______________________', { align: 'center', size: 22, spaceAfter: 80 }) +
        p('{locality_name}, ngày {issue_day} tháng {issue_month} năm {issue_year}', { italic: true, align: 'center', size: 24 }),
        8080
      )}
    </w:tr>
  </w:tbl>`;

  const mainTable = `
  <w:tbl>
    <w:tblPr><w:tblW w:w="14280" w:type="dxa"/>${borderSingle()}</w:tblPr>
    <w:tr>
      <w:trPr><w:tblHeader/></w:trPr>
      ${tc(p('Ngày', { bold: true, align: 'center', size: 24 }), 1750, { fill: 'E8EEF5', vAlign: 'center' })}
      ${tc(p('NỘI DUNG', { bold: true, align: 'center', size: 24 }), 4650, { fill: 'E8EEF5', vAlign: 'center' })}
      ${tc(p('Chủ trì', { bold: true, align: 'center', size: 24 }), 1950, { fill: 'E8EEF5', vAlign: 'center' })}
      ${tc(p('Thành phần tham dự', { bold: true, align: 'center', size: 24 }), 2550, { fill: 'E8EEF5', vAlign: 'center' })}
      ${tc(p('Địa điểm', { bold: true, align: 'center', size: 24 }), 1980, { fill: 'E8EEF5', vAlign: 'center' })}
      ${tc(p('Ghi chú', { bold: true, align: 'center', size: 24 }), 1400, { fill: 'E8EEF5', vAlign: 'center' })}
    </w:tr>
    <w:tr>
      ${tc(p('{#rows}{day_cell}', { bold: true, align: 'center', size: 23 }), 1750)}
      ${tc(
        p('{#session_header}{session_header}{/session_header}', { bold: true, size: 23, spaceAfter: 30 }) +
        p('{time_label}: {content}', { size: 23, spaceAfter: 30 }) +
        p('{#sub_items}  - {time}: {content} {presenter_suffix}{/sub_items}', { size: 22, spaceAfter: 20 }),
        4650
      )}
      ${tc(p('{chair}', { size: 23 }), 1950)}
      ${tc(p('{attendees}', { size: 23 }), 2550)}
      ${tc(
        p('{location}', { size: 23, spaceAfter: 20 }) +
        p('{#online_line}{online_line}{/online_line}', { italic: true, size: 21, spaceAfter: 20 }),
        1980
      )}
      ${tc(p('{note}{/rows}', { size: 22 }), 1400)}
    </w:tr>
  </w:tbl>`;

  const footerTable = `
  <w:tbl>
    <w:tblPr><w:tblW w:w="14280" w:type="dxa"/>${borderNone()}</w:tblPr>
    <w:tr>
      ${tc(
        p('Nơi nhận:', { bold: true, italic: true, size: 24, spaceAfter: 40 }) +
        p('{#receivers}- {text}{/receivers}', { size: 22, spaceAfter: 20 }),
        7140
      )}
      ${tc(
        p('{#signer_heading_lines}{line}{/signer_heading_lines}', { bold: true, align: 'center', size: 24, spaceAfter: 30 }) +
        p('', { spaceAfter: 600 }) +
        p('{signer_full_name}', { bold: true, align: 'center', size: 26 }),
        7140
      )}
    </w:tr>
  </w:tbl>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${headerTable}
    ${p('LỊCH CÔNG TÁC TUẦN THỨ {week_number}/{year}', { bold: true, align: 'center', size: 28, spaceBefore: 180, spaceAfter: 40 })}
    ${p('(Từ ngày {week_start_date} đến ngày {week_end_date})', { italic: true, align: 'center', size: 24, spaceAfter: 160 })}
    ${mainTable}
    ${p('{#has_extended_notes}Ghi chú mở rộng:{/has_extended_notes}', { bold: true, italic: true, size: 23, spaceBefore: 140, spaceAfter: 40 })}
    ${p('{#extended_notes}- {text}{/extended_notes}', { size: 22, spaceAfter: 30 })}
    ${p('', { spaceAfter: 120 })}
    ${footerTable}
    <w:sectPr>
      <w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>
      <w:pgMar w:top="1134" w:right="850" w:bottom="1134" w:left="1700"/>
    </w:sectPr>
  </w:body>
</w:document>`;
}

/**
 * 2. TẠO FILE MẪU GIẤY MỜI ĐÍCH DANH HÀNG LOẠT KIỂU A (A4 Dọc — 1 file, ngắt trang sạch)
 * Kích thước A4 Portrait: w=11906, h=16838 dxa; Lề trái 1700 (30mm), phải 850 (15mm), trên/dưới 1134 (20mm)
 * Chiều rộng nội dung khả dụng: ~9356 dxa
 */
function buildInvitationTemplateXml() {
  const headerTable = `
  <w:tbl>
    <w:tblPr><w:tblW w:w="9350" w:type="dxa"/>${borderNone()}</w:tblPr>
    <w:tr>
      ${tc(
        p('{parent_org_name}', { align: 'center', size: 24 }) +
        p('{org_name}', { bold: true, align: 'center', size: 24 }) +
        p('___________', { align: 'center', size: 22, spaceAfter: 80 }) +
        p('Số: {doc_number}/{invitation_symbol}', { align: 'center', size: 26 }),
        4100
      )}
      ${tc(
        p('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', { bold: true, align: 'center', size: 24 }) +
        p('Độc lập - Tự do - Hạnh phúc', { bold: true, align: 'center', size: 26 }) +
        p('______________________', { align: 'center', size: 22, spaceAfter: 80 }) +
        p('{locality_name}, ngày {issue_day} tháng {issue_month} năm {issue_year}', { italic: true, align: 'center', size: 26 }),
        5250
      )}
    </w:tr>
  </w:tbl>`;

  const footerTable = `
  <w:tbl>
    <w:tblPr><w:tblW w:w="9350" w:type="dxa"/>${borderNone()}</w:tblPr>
    <w:tr>
      ${tc(
        p('Nơi nhận:', { bold: true, italic: true, size: 24, spaceAfter: 40 }) +
        p('{#receivers}- {text}{/receivers}', { size: 22, spaceAfter: 20 }),
        4600
      )}
      ${tc(
        p('{#signer_heading_lines}{line}{/signer_heading_lines}', { bold: true, align: 'center', size: 26, spaceAfter: 30 }) +
        p('', { spaceAfter: 720 }) +
        p('{signer_full_name}', { bold: true, align: 'center', size: 28 }),
        4750
      )}
    </w:tr>
  </w:tbl>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${p('{#invitations}', { size: 2, spaceAfter: 0 })}
    ${headerTable}
    ${p('GIẤY MỜI', { bold: true, align: 'center', size: 30, spaceBefore: 240, spaceAfter: 60 })}
    ${p('{meeting_title_upper}', { bold: true, align: 'center', size: 26, spaceAfter: 180 })}
    ${p('Kính gửi: {recipient_display}', { bold: true, align: 'center', size: 28, spaceAfter: 180 })}
    ${p('{org_name_title_case} trân trọng kính mời {recipient_short} đến tham dự cuộc họp với các nội dung sau:', { align: 'both', size: 28, indentFirst: 567, spaceAfter: 100 })}
    ${p('1. Nội dung: {meeting_content}', { align: 'both', size: 28, indentFirst: 567, spaceAfter: 80 })}
    ${p('{#has_sub_items}{#sub_items}   - {time}: {content} {presenter_suffix}{/sub_items}{/has_sub_items}', { align: 'both', size: 26, indentFirst: 567, spaceAfter: 60 })}
    ${p('2. Chủ trì: {chair_full_display}', { align: 'both', size: 28, indentFirst: 567, spaceAfter: 80 })}
    ${p('3. Thời gian: {meeting_time_full}', { align: 'both', size: 28, indentFirst: 567, spaceAfter: 80 })}
    ${p('4. Địa điểm: {location_display}', { align: 'both', size: 28, indentFirst: 567, spaceAfter: 80 })}
    ${p('{#is_online_or_hybrid}   - Kết nối trực tuyến ({online_platform}): {online_url}{/is_online_or_hybrid}', { align: 'both', size: 26, indentFirst: 567, spaceAfter: 40 })}
    ${p('{#is_online_or_hybrid}{#has_meeting_id}   - ID phòng họp: {online_meeting_id}{/has_meeting_id}{/is_online_or_hybrid}', { align: 'both', size: 26, indentFirst: 567, spaceAfter: 40 })}
    ${p('{#is_online_or_hybrid}{#has_passcode}   - Mật khẩu: {online_passcode}{/has_passcode}{/is_online_or_hybrid}', { align: 'both', size: 26, indentFirst: 567, spaceAfter: 60 })}
    ${p('{#has_preparation_note}5. Ghi chú / Tài liệu: {preparation_note}{/has_preparation_note}', { align: 'both', size: 28, indentFirst: 567, spaceAfter: 80 })}
    ${p('{#has_portal_info}(Cổng tài liệu không giấy: {portal_url} — Mã PIN: {meeting_pin}){/has_portal_info}', { italic: true, align: 'both', size: 24, indentFirst: 567, spaceAfter: 100 })}
    ${p('Đề nghị {recipient_short} sắp xếp thời gian tham dự đúng thành phần và đúng giờ./.', { align: 'both', size: 28, indentFirst: 567, spaceAfter: 240 })}
    ${footerTable}
    ${p('{@raw_page_break}', { size: 2, spaceAfter: 0 })}
    ${p('{/invitations}', { size: 2, spaceAfter: 0 })}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1134" w:right="850" w:bottom="1134" w:left="1700"/>
    </w:sectPr>
  </w:body>
</w:document>`;
}

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'lich_tuan_template.docx'), buildDocxBuffer(buildWeeklyScheduleTemplateXml()));
fs.writeFileSync(path.join(OUT_DIR, 'giay_moi_template.docx'), buildDocxBuffer(buildInvitationTemplateXml()));
console.log('Đã tạo thành công 2 file mẫu chuẩn NĐ 30/2020 tại:', OUT_DIR);
