import * as XLSX from 'xlsx';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { db } from './firebase';
import { formatDateVn, formatTimestampVn } from '../utils/dateUtils';

/**
 * Xuất danh sách điểm danh cuộc họp ra file Excel (.xlsx).
 */
export async function exportAttendanceExcel({ meeting, attendanceList, showFullPhone = false, actor = null }) {
  const rows = attendanceList.map((r, idx) => ({
    STT: idx + 1,
    'Họ và tên': r.fullName,
    'Chức danh': r.title || '',
    'Đơn vị công tác': r.unitName || '',
    'Đối tượng': r.attendeeType === 'internal' ? 'Đại biểu nội bộ' : 'Khách mời ngoài',
    'Số điện thoại': showFullPhone ? r.phone || '' : r.phoneMasked || '',
    'Trạng thái tham dự':
      r.participationMode === 'proxy' ? `Dự thay cho đ/c ${r.proxyForName}` : 'Tham dự chính thức',
    'Hình thức điểm danh': r.checkInChannel === 'in_person_qr' ? 'Trực tiếp (QR động 30s)' : 'Trực tuyến',
    'Thời gian điểm danh': formatTimestampVn(r.checkedInAt),
    'Hiệu chỉnh (nếu có)': r.editReason ? `${r.editReason} (${r.editedByName || ''})` : '',
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'DiemDanh');
  XLSX.writeFile(wb, `DiemDanh_${formatDateVn(meeting.date).replace(/\//g, '-')}.xlsx`);

  if (actor?.uid) {
    try {
      await addDoc(collection(db, 'audit_logs'), {
        action: 'ATTENDANCE_EXPORTED',
        actorUid: actor.uid,
        actorName: actor.fullName || actor.email || '',
        actorRole: actor.role || '',
        targetCollection: 'meetings',
        targetId: meeting.id,
        summary: `Xuất danh sách điểm danh Excel (.xlsx) cho cuộc họp "${meeting.title}" (${attendanceList.length} đại biểu)`,
        beforeData: null,
        afterData: { format: 'xlsx', count: attendanceList.length },
        reason: '',
        createdAt: serverTimestamp(),
      });
    } catch {
      // ignore
    }
  }
}
