/**
 * Sinh mã định danh trình duyệt bền vững (0 đồng, không chặn IP Wifi cơ quan)
 * để ràng buộc 1 thiết bị/trình duyệt chỉ gửi form điểm danh không tài khoản 1 lần/cuộc họp.
 */

const STORAGE_KEY = 'qlh_browser_instance_id_v1';
const CHECKED_MEETINGS_KEY = 'qlh_guest_checked_meetings_v1';

function setCookie(name, value, days = 365) {
  const expires = new Date(Date.now() + days * 86400000).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
}

function getCookie(name) {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function createUuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `dev_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

export function getOrCreateDeviceFingerprint() {
  let instanceId = null;
  try {
    instanceId = localStorage.getItem(STORAGE_KEY) || getCookie(STORAGE_KEY);
    if (!instanceId) {
      instanceId = createUuid();
    }
    localStorage.setItem(STORAGE_KEY, instanceId);
    setCookie(STORAGE_KEY, instanceId);
  } catch {
    instanceId = createUuid();
  }

  const traits = [
    instanceId,
    navigator.language || '',
    `${window.screen?.width || 0}x${window.screen?.height || 0}`,
    Intl.DateTimeFormat().resolvedOptions().timeZone || '',
  ].join('|');

  return traits;
}

export function markGuestCheckedInLocally(meetingId, info) {
  try {
    const raw = localStorage.getItem(CHECKED_MEETINGS_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[meetingId] = { ...info, savedAt: Date.now() };
    localStorage.setItem(CHECKED_MEETINGS_KEY, JSON.stringify(map));
  } catch {
    // Bỏ qua nếu trình duyệt chặn storage
  }
}

export function getGuestLocalCheckIn(meetingId) {
  try {
    const raw = localStorage.getItem(CHECKED_MEETINGS_KEY);
    const map = raw ? JSON.parse(raw) : {};
    return map[meetingId] || null;
  } catch {
    return null;
  }
}
