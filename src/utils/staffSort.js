const GROUP_BASE_RANK = {
  ubnd_leader: 10,
  vp_leader: 20,
  ttpvhcc_leader: 30,
  ncth_vp_staff: 40,
  ttpvhcc_staff: 50,
  specialist_other: 55,
  other_unit: 60,
};

export const SPECIALIST_GROUPS = new Set(['ncth_vp_staff', 'ttpvhcc_staff', 'specialist_other']);

export function isSpecialistStaff(staff) {
  if (!staff) return false;
  if (staff.staffCategory === 'specialist') return true;
  if (staff.staffCategory === 'leader') return false;
  return SPECIALIST_GROUPS.has(staff.staffGroup);
}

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

/**
 * Xếp hạng cấp bậc hành chính tự động:
 * - Lãnh đạo UBND: Chủ tịch (CT) -> Phó Chủ tịch (PCT) -> khác
 * - Lãnh đạo Văn phòng: Chánh VP (CVP) -> Phó Chánh VP (PCVP) -> khác
 * - Lãnh đạo TTPVHCC: Giám đốc (GĐ) -> Phó Giám đốc (PGĐ) -> khác
 * - Chuyên viên VP -> Chuyên viên TTPVHCC -> Phòng chuyên môn khác (Trưởng -> Phó -> Chuyên viên)
 * Lưu ý: Không bắt từ "Phó" đơn lẻ để tránh nhầm "Phó Bí thư Đảng ủy, Chủ tịch UBND phường".
 */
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
 * Sắp xếp thuần theo cấp bậc hành chính (CT -> PCT -> Chánh VP -> Phó CVP -> ... -> Tên tiếng Việt).
 */
export function sortStaffByHierarchyOnly(list = []) {
  return [...list].sort((a, b) => {
    const rankDiff = getStaffHierarchyRank(a) - getStaffHierarchyRank(b);
    if (rankDiff !== 0) return rankDiff;
    return getVnNameSortKey(a.fullName).localeCompare(getVnNameSortKey(b.fullName), 'vi');
  });
}

/**
 * Sắp xếp chuẩn dùng toàn hệ thống:
 * 1. Ưu tiên thứ tự Admin đã sắp (order nhỏ đứng trước).
 * 2. Nếu cùng order (vd: mặc định = 10) thì tự động xếp theo cấp bậc hành chính (CT -> PCT -> ...).
 * 3. Nếu vẫn ngang bậc thì xếp theo Tên tiếng Việt.
 */
export function sortStaffList(list = []) {
  return [...list].sort((a, b) => {
    const oa = Number.isFinite(Number(a.order)) ? Number(a.order) : 999;
    const ob = Number.isFinite(Number(b.order)) ? Number(b.order) : 999;
    if (oa !== ob) return oa - ob;
    const rankDiff = getStaffHierarchyRank(a) - getStaffHierarchyRank(b);
    if (rankDiff !== 0) return rankDiff;
    return getVnNameSortKey(a.fullName).localeCompare(getVnNameSortKey(b.fullName), 'vi');
  });
}
