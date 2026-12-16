import { auth } from './firebase';

/**
 * Gọi Vercel Serverless Function có tự động đính kèm Firebase ID Token.
 */
export async function apiRequest(path, { method = 'POST', body = null, requireAuthToken = true } = {}) {
  const headers = {};
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  if (requireAuthToken && auth.currentUser) {
    const idToken = await auth.currentUser.getIdToken();
    headers.Authorization = `Bearer ${idToken}`;
  }

  const res = await fetch(path, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || `Lỗi máy chủ (HTTP ${res.status})` };
  }

  if (!res.ok) {
    const err = new Error(data.error || `Yêu cầu thất bại (HTTP ${res.status})`);
    err.status = res.status;
    err.code = data.code || null;
    err.conflicts = data.conflicts || null;
    err.data = data;
    throw err;
  }

  return data;
}

/**
 * Tải Blob nhị phân từ API nội bộ (dùng xem Tài liệu nội bộ PDF/Ảnh không lộ link Drive).
 */
export async function apiFetchBlob(path) {
  const headers = {};
  if (auth.currentUser) {
    const idToken = await auth.currentUser.getIdToken();
    headers.Authorization = `Bearer ${idToken}`;
  }
  const res = await fetch(path, { method: 'GET', headers });
  if (!res.ok) {
    let msg = `Không thể tải tài liệu (HTTP ${res.status})`;
    try {
      const json = await res.json();
      if (json.error) msg = json.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.blob();
}
