/**
 * Xác định một bản ghi lịch tuần có tổ chức Phòng họp không giấy (hiện nút "Vào họp") hay không.
 * Quy tắc tự động 100% theo địa điểm:
 *  - Chỉ hiện nút "Vào họp" khi là bản ghi cuộc họp (recordType === 'meeting') VÀ:
 *      + Họp trực tuyến (meetingFormat === 'online'), HOẶC
 *      + Họp trực tiếp tại Phòng họp nội bộ (locationType === 'internal_room').
 *  - Địa điểm bên ngoài (external_location / tự nhập địa điểm ngoài), Lịch trực cuối tuần,
 *    Lịch sáng Thứ Bảy TTHC: luôn ẩn nút "Vào họp".
 */
export function hasPaperlessMeetingRoom(meeting) {
  if (!meeting || meeting.recordType !== 'meeting') return false;
  return meeting.meetingFormat === 'online' || meeting.locationType === 'internal_room';
}
