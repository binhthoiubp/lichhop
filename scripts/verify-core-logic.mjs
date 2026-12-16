import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  encryptText,
  decryptText,
  hmacSha256Hex,
  safeEqualHex,
  isValidVnPhone10,
  maskPhone,
} from '../api/_lib/crypto.js';
import {
  formatDateVn,
  formatTimeHHgmm,
  getWeekDaysFromKey,
  shiftWeekKey,
} from '../src/utils/dateUtils.js';

// 1. Kiểm thử mã hóa AES-256-GCM cho TOTP secret & QR HMAC secret
process.env.TOTP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
const plainSecret = 'JBSWY3DPEHPK3PXP';
const enc = encryptText(plainSecret);
assert.notEqual(enc.ciphertext, plainSecret);
assert.equal(decryptText(enc), plainSecret);

// 2. Kiểm thử QR động 30 giây (HMAC + hết hạn sau > 1 bước)
const meetingId = 'mtg_test_01';
const qrKey = crypto.randomBytes(32).toString('hex');
const currentStep = Math.floor(Date.now() / 30000);
const validSig = hmacSha256Hex(qrKey, `${meetingId}:${currentStep}`);
const prevSig = hmacSha256Hex(qrKey, `${meetingId}:${currentStep - 1}`);
assert.equal(safeEqualHex(validSig, hmacSha256Hex(qrKey, `${meetingId}:${currentStep}`)), true);
assert.equal(safeEqualHex(validSig, prevSig), false);

// 3. Kiểm thử SĐT 10 số Việt Nam & che SĐT
assert.equal(isValidVnPhone10('0901234567'), true);
assert.equal(isValidVnPhone10('0387654321'), true);
assert.equal(isValidVnPhone10('0123456789'), false);
assert.equal(isValidVnPhone10('090123456'), false);
assert.equal(maskPhone('0901234567'), '090****567');

// 4. Kiểm thử định dạng ngày dd/MM/yyyy, giờ HHgmm & sinh tuần Thứ Hai -> Chủ nhật
assert.equal(formatDateVn('2026-12-15'), '15/12/2026');
assert.equal(formatTimeHHgmm('08:00'), '08g00');
assert.equal(formatTimeHHgmm('14:30'), '14g30');
const days = getWeekDaysFromKey('2026-W51');
assert.equal(days.length, 7);
assert.equal(days[0].weekday, 'Thứ Hai');
assert.equal(days[0].vnDate, '14/12/2026');
assert.equal(days[6].weekday, 'Chủ nhật');
assert.equal(days[6].vnDate, '20/12/2026');
assert.equal(shiftWeekKey('2026-W51', 1), '2026-W52');

console.log('PASS: Toàn bộ kiểm thử lõi (AES-256-GCM, QR 30s HMAC, SĐT 10 số, dd/MM/yyyy, HHgmm, Tuần ISO) đều đạt 100%!');
