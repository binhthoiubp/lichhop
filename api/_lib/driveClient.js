import { google } from 'googleapis';

/**
 * Khởi tạo Google Drive API v3 client bằng OAuth2 Refresh Token của tài khoản Gmail Văn phòng.
 * Chi phí: 0 đồng (miễn phí 15GB Google Drive, không gắn thẻ tín dụng).
 */
export function getDriveClient() {
  const clientId = process.env.GOOGLE_DRIVE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_DRIVE_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Thiếu cấu hình biến môi trường Google Drive (GOOGLE_DRIVE_CLIENT_ID / SECRET / REFRESH_TOKEN).');
  }

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret);
  oauth2Client.setCredentials({ refresh_token: refreshToken });

  const drive = google.drive({ version: 'v3', auth: oauth2Client });
  return { drive, oauth2Client };
}

/**
 * Đảm bảo cuộc họp có thư mục con riêng dưới thư mục gốc trên Google Drive.
 */
export async function ensureMeetingDriveFolder(meetingId, meetingTitle, dateStr, rootFolderIdFromSettings) {
  const { drive } = getDriveClient();
  const rootId = rootFolderIdFromSettings || process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
  if (!rootId) {
    throw new Error('Chưa cấu hình ID thư mục gốc Google Drive (GOOGLE_DRIVE_ROOT_FOLDER_ID hoặc Cài đặt hệ thống).');
  }

  const folderName = `Hop_${dateStr || 'KhongNgay'}_${meetingId.slice(0, 8)}`;
  const created = await drive.files.create({
    requestBody: {
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [rootId],
      description: `Tài liệu cuộc họp: ${meetingTitle || meetingId}`,
    },
    fields: 'id, name',
  });

  return created.data.id;
}

/**
 * Thu hồi toàn bộ quyền chia sẻ công khai (type = 'anyone') của 1 tệp Google Drive.
 */
export async function revokeAnyonePermission(fileId) {
  const { drive } = getDriveClient();
  const listRes = await drive.permissions.list({
    fileId,
    fields: 'permissions(id, type, role)',
  });

  const anyonePerms = (listRes.data.permissions || []).filter((p) => p.type === 'anyone');
  for (const perm of anyonePerms) {
    await drive.permissions.delete({
      fileId,
      permissionId: perm.id,
    });
  }
  return anyonePerms.length;
}
