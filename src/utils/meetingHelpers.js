/**
 * Xác định một bản ghi lịch tuần có mở Phòng họp không giấy (hiện nút "Vào họp") hay không.
 * - Với các lịch mới (có trường enableMeetingRoom): tuân theo đúng ô tick "Vào họp" do Văn phòng chọn.
 * - Tương thích ngược với lịch cũ chưa có trường enableMeetingRoom: hiện với Phòng nội bộ hoặc Họp trực tuyến.
 */
export function hasPaperlessMeetingRoom(meeting) {
  if (!meeting || meeting.recordType !== 'meeting') return false;
  if (typeof meeting.enableMeetingRoom === 'boolean') {
    return meeting.enableMeetingRoom;
  }
  return meeting.meetingFormat === 'online' || meeting.locationType === 'internal_room';
}

export function isAttendanceEnabled(meeting) {
  if (!meeting || meeting.recordType !== 'meeting') return false;
  if (typeof meeting.enableAttendance === 'boolean') {
    return meeting.enableAttendance;
  }
  return true;
}

export function isVotingEnabled(meeting) {
  if (!meeting || meeting.recordType !== 'meeting') return false;
  return Boolean(meeting.enableVoting);
}
