export function isValidVnPhone10(phone) {
  return /^0[35789]\d{8}$/.test(String(phone || '').trim());
}

export function maskPhone(phone) {
  const clean = String(phone || '').replace(/\D/g, '');
  if (clean.length !== 10) return clean || '';
  return `${clean.slice(0, 3)}****${clean.slice(7)}`;
}
