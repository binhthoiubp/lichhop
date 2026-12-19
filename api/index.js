import { sendJson } from './_lib/authMiddleware.js';

import auth2faSetup from './_handlers/auth/2fa-setup.js';
import auth2faConfirm from './_handlers/auth/2fa-confirm.js';
import auth2faVerify from './_handlers/auth/2fa-verify.js';
import authSessionPing from './_handlers/auth/session-ping.js';
import authSessionLogout from './_handlers/auth/session-logout.js';

import adminUsers from './_handlers/admin/users.js';
import adminMasterData from './_handlers/admin/master-data.js';

import schedulesSave from './_handlers/schedules/save.js';
import schedulesCloneFixed from './_handlers/schedules/clone-fixed.js';
import schedulesPublish from './_handlers/schedules/publish.js';

import bookingsCreate from './_handlers/bookings/create.js';
import bookingsAction from './_handlers/bookings/action.js';

import driveInitUpload from './_handlers/drive/init-upload.js';
import driveFinalizeUpload from './_handlers/drive/finalize-upload.js';
import driveViewInternal from './_handlers/drive/view-internal.js';

import meetingsClose from './_handlers/meetings/close.js';
import meetingsVotes from './_handlers/meetings/votes.js';
import portalVerifyPin from './_handlers/portal/verify-pin.js';

import attendanceQrToken from './_handlers/attendance/qr-token.js';
import attendanceCheckIn from './_handlers/attendance/check-in.js';
import attendanceManage from './_handlers/attendance/manage.js';

const ROUTES = {
  '/api/auth/2fa-setup': auth2faSetup,
  '/api/auth/2fa-confirm': auth2faConfirm,
  '/api/auth/2fa-verify': auth2faVerify,
  '/api/auth/session-ping': authSessionPing,
  '/api/auth/session-logout': authSessionLogout,
  '/api/admin/users': adminUsers,
  '/api/admin/master-data': adminMasterData,
  '/api/schedules/save': schedulesSave,
  '/api/schedules/clone-fixed': schedulesCloneFixed,
  '/api/schedules/publish': schedulesPublish,
  '/api/bookings/create': bookingsCreate,
  '/api/bookings/action': bookingsAction,
  '/api/drive/init-upload': driveInitUpload,
  '/api/drive/finalize-upload': driveFinalizeUpload,
  '/api/drive/view-internal': driveViewInternal,
  '/api/meetings/close': meetingsClose,
  '/api/meetings/votes': meetingsVotes,
  '/api/portal/verify-pin': portalVerifyPin,
  '/api/attendance/qr-token': attendanceQrToken,
  '/api/attendance/check-in': attendanceCheckIn,
  '/api/attendance/manage': attendanceManage,
};

/**
 * Bộ định tuyến tập trung (Single Serverless Function = 1/12 hạn mức gói Vercel Hobby Free).
 * Phục vụ toàn bộ 20 endpoint /api/* mà không vượt giới hạn 12 Serverless Functions của Vercel Hobby.
 */
export default async function handler(req, res) {
  const urlObj = new URL(req.url || '/api', 'http://localhost');
  const routeParam = req.query?.__route || urlObj.searchParams.get('__route');
  const routeStr = Array.isArray(routeParam) ? routeParam.join('/') : routeParam;

  const normalizedPath = routeStr
    ? `/api/${String(routeStr).replace(/^\/+/, '').replace(/\/+$/, '')}`
    : urlObj.pathname.replace(/\/+$/, '');

  if (normalizedPath === '/api/health' || normalizedPath === '/api') {
    return sendJson(res, 200, { ok: true, service: 'lichhop-ubndpbt', routes: Object.keys(ROUTES).length });
  }

  const targetHandler = ROUTES[normalizedPath];
  if (!targetHandler) {
    return sendJson(res, 404, { error: `Không tìm thấy API endpoint: ${normalizedPath}` });
  }

  return targetHandler(req, res);
}
