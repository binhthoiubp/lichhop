import crypto from 'crypto';

/**
 * Lấy khóa 32 bytes (AES-256-GCM) từ biến môi trường server TOTP_ENCRYPTION_KEY.
 */
function getEncryptionKey() {
  const hex = process.env.TOTP_ENCRYPTION_KEY;
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('Biến môi trường TOTP_ENCRYPTION_KEY phải là chuỗi hex đúng 64 ký tự (32 bytes).');
  }
  return Buffer.from(hex, 'hex');
}

export function encryptText(plainText) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
  };
}

export function decryptText({ ciphertext, iv, authTag }) {
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(authTag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function hmacSha256Hex(secret, message) {
  return crypto.createHmac('sha256', secret).update(message).digest('hex');
}

export function safeEqualHex(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export function generatePin6() {
  return String(crypto.randomInt(100000, 999999));
}

export function generateRandomHex(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function maskPhone(phone) {
  const clean = String(phone || '').replace(/\D/g, '');
  if (clean.length !== 10) return clean;
  return `${clean.slice(0, 3)}****${clean.slice(7)}`;
}

export function isValidVnPhone10(phone) {
  return /^0[35789]\d{8}$/.test(String(phone || '').trim());
}
