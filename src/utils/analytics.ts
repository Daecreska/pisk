import type { BusinessRecord, WebsiteBreakdownItem, WebsiteStatus } from '../types/dashboard';

export function formatWebsiteStatusLabel(status: WebsiteStatus): string {
  switch (status) {
    case 'verified_ok':
      return 'Verified OK';
    case 'weak':
      return 'Weak Website';
    case 'confirmed_absent':
      return 'No Website';
    case 'unreachable':
      return 'Unreachable';
    case 'not_verified':
    default:
      return 'Not Verified';
  }
}

export function websiteStatusTone(status: WebsiteStatus): string {
  switch (status) {
    case 'verified_ok':
      return 'text-[#22C55E]';
    case 'weak':
      return 'text-[#FF7A45]';
    case 'unreachable':
      return 'text-[#EF4444]';
    case 'confirmed_absent':
      return 'text-[#F59E0B]';
    case 'not_verified':
    default:
      return 'text-[#8E929B]';
  }
}

export function exportBusinessesToCsv(businesses: BusinessRecord[]): string {
  const headers = [
    'ID',
    'Company Name',
    'Category',
    'City',
    'Address',
    'Phone',
    'Email',
    'Website',
    'Website Status',
    'Activity Status',
    'Rating',
    'Reviews',
    'Audit Score',
    'Lead Score',
    'Source',
    'Source Date',
  ];

  const escapeCell = (val: string | number | null | undefined): string => {
    if (val === null || val === undefined) return '';
    let str = String(val);
    if (typeof val === 'string' && /^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = businesses.map((b) =>
    [
      b.id,
      b.name,
      b.category,
      b.city,
      b.address,
      b.phone ?? 'Unknown / Not Verified',
      b.email ?? 'Unknown / Not Verified',
      b.website ?? 'Unknown / Not Verified',
      formatWebsiteStatusLabel(b.website_status),
      b.activity_status,
      b.rating ?? '',
      b.reviews_count ?? '',
      b.audit_score ?? '',
      b.lead_score ?? '',
      b.source,
      b.source_date,
    ]
      .map(escapeCell)
      .join(','),
  );

  return `\uFEFF${[headers.join(','), ...rows].join('\n')}`;
}

export function computeDonutSegments(
  items: WebsiteBreakdownItem[],
  radius: number,
): Array<WebsiteBreakdownItem & { dashArray: string; dashOffset: number }> {
  const circumference = 2 * Math.PI * radius;
  const totalCount = items.reduce((acc, s) => acc + s.count, 0);
  if (totalCount === 0) {
    return [];
  }

  let cumulative = 0;
  return items
    .filter((item) => item.count > 0)
    .map((item) => {
      const normalizedLength = (item.count / totalCount) * circumference;
      const gap = items.filter((i) => i.count > 0).length > 1 ? 3 : 0;
      const visibleLength = Math.max(0, normalizedLength - gap);
      const dashArray = `${visibleLength.toFixed(2)} ${(circumference - visibleLength).toFixed(2)}`;
      const dashOffset = cumulative === 0 ? 0 : -cumulative;
      cumulative += normalizedLength;
      return {
        ...item,
        dashArray,
        dashOffset,
      };
    });
}
