const GROUP_BASE_RANK = {
  ubnd_leader: 10,
  vp_leader: 20,
  ttpvhcc_leader: 30,
  ncth_vp_staff: 40,
  ttpvhcc_staff: 50,
  specialist_other: 55,
  other_unit: 60,
};

function getVnNameSortKey(fullName) {
  const parts = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length <= 1) return parts[0] || '';
  const given = parts[parts.length - 1];
  const rest = parts.slice(0, -1).join(' ');
  return `${given} ${rest}`;
}

export function getStaffHierarchyRank(staff) {
  const group = staff?.staffGroup || 'other_unit';
  const base = GROUP_BASE_RANK[group] ?? 90;

  const shortT = String(staff?.shortTitle || '').trim().toLowerCase();
  const fullT = String(staff?.fullTitle || '').trim().toLowerCase();
  const combined = `${shortT} ${fullT}`;

  if (group === 'ubnd_leader') {
    const isVice =
      /(?:^|[\s.,/-])pct(?:[\s.,/-]|$)|(?:^|[\s.,/-])p\.?\s*ct(?:[\s.,/-]|$)|phó\s+chủ\s+tịch|p\.?\s*chủ\s+tịch/i.test(
        combined
      );
    const isHead =
      !isVice &&
      (/(?:^|[\s.,/-])ct(?:[\s.,/-]|$)|chủ\s+tịch\s+ubnd|chủ\s+tịch/i.test(combined));
    return base + (isHead ? 1 : isVice ? 2 : 3);
  }

  if (group === 'vp_leader') {
    const isVice =
      /(?:^|[\s.,/-])pcvp(?:[\s.,/-]|$)|(?:^|[\s.,/-])p\.?\s*cvp(?:[\s.,/-]|$)|phó\s+chánh\s+văn\s+phòng|phó\s+chánh\s+vp|p\.?\s*chánh\s+vp/i.test(
        combined
      );
    const isHead =
      !isVice &&
      (/(?:^|[\s.,/-])cvp(?:[\s.,/-]|$)|chánh\s+văn\s+phòng|chánh\s+vp/i.test(combined));
    return base + (isHead ? 1 : isVice ? 2 : 3);
  }

  if (group === 'ttpvhcc_leader') {
    const isVice =
      /(?:^|[\s.,/-])pg[đd](?:[\s.,/-]|$)|(?:^|[\s.,/-])p\.?\s*g[đd](?:[\s.,/-]|$)|phó\s+giám\s+đốc|p\.?\s*giám\s+đốc/i.test(
        combined
      );
    const isHead =
      !isVice &&
      (/(?:^|[\s.,/-])g[đd](?:[\s.,/-]|$)|giám\s+đốc/i.test(combined));
    return base + (isHead ? 1 : isVice ? 2 : 3);
  }

  if (group === 'other_unit') {
    const isDeputy =
      /(?:^|[\s.,/-])ptp(?:[\s.,/-]|$)|(?:^|[\s.,/-])pg[đd](?:[\s.,/-]|$)|phó\s+trưởng|phó\s+giám\s+đốc|phó\s+chỉ\s+huy/i.test(
        combined
      );
    const isHead =
      !isDeputy &&
      (/(?:^|[\s.,/-])tp(?:[\s.,/-]|$)|(?:^|[\s.,/-])g[đd](?:[\s.,/-]|$)|trưởng\s+phòng|trưởng\s+ban|giám\s+đốc|chỉ\s+huy\s+trưởng/i.test(
        combined
      ));
    return base + (isHead ? 1 : isDeputy ? 2 : 3);
  }

  return base;
}

/**
 * Tự động sắp xếp toàn bộ danh mục Cán bộ sau khi Import:
 * 1. Theo cấp bậc hành chính (CT -> PCT -> Chánh VP -> Phó CVP -> GĐ TTPVHCC -> PGĐ -> CV VP -> CV TTPVHCC -> Phòng khác: Trưởng -> Phó -> Chuyên viên)
 * 2. Trong cùng 1 bậc: giữ nguyên thứ tự order/STT nếu đã có sự phân biệt
 * 3. Nếu vẫn bằng nhau: xếp theo Tên tiếng Việt (A -> Z)
 */
export function sortStaffAutoAfterImport(entries = []) {
  return [...entries].sort((a, b) => {
    const rankDiff = getStaffHierarchyRank(a.data) - getStaffHierarchyRank(b.data);
    if (rankDiff !== 0) return rankDiff;
    const oa = Number.isFinite(Number(a.data?.order)) ? Number(a.data.order) : 9999;
    const ob = Number.isFinite(Number(b.data?.order)) ? Number(b.data.order) : 9999;
    if (oa !== ob) return oa - ob;
    return getVnNameSortKey(a.data?.fullName).localeCompare(getVnNameSortKey(b.data?.fullName), 'vi');
  });
}
