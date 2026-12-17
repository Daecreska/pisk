import type { DatabaseSync } from 'node:sqlite';

export interface DashboardResponse {
  kpis: {
    totalCompanies: number;
    activeBusinesses: number;
    withoutWebsite: number;
    weakWebsites: number;
    avgLeadScore: number | null;
    analyzedCount: number;
    auditedCount: number;
    crmCount: number;
  };
  websiteBreakdown: Array<{
    status: string;
    label: string;
    count: number;
    percentage: number;
    color: string;
  }>;
  categoryChart: Array<{
    category: string;
    companiesCount: number;
    avgAuditScore: number | null;
    avgLeadScore: number | null;
    weakOrAbsentCount: number;
  }>;
  recentAnalyses: Array<{
    id: number;
    business_id: number;
    business_name: string;
    category: string;
    provider: string;
    model: string;
    lead_score: number;
    summary: string;
    recommended_offer: string;
    analyzed_at: string;
  }>;
  recentBusinesses: Array<Record<string, unknown>>;
}

export function getSetting(db: DatabaseSync, key: string, fallback: string): string {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : fallback;
}

export function setSetting(db: DatabaseSync, key: string, value: string): void {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, value, now);
}

export function getDashboardData(db: DatabaseSync): DashboardResponse {
  const totals = db
    .prepare(`
      SELECT
        COUNT(*) AS totalCompanies,
        SUM(CASE WHEN activity_status IN ('active', 'likely_active') THEN 1 ELSE 0 END) AS activeBusinesses,
        SUM(CASE WHEN website_status = 'confirmed_absent' THEN 1 ELSE 0 END) AS withoutWebsite,
        SUM(CASE WHEN website_status IN ('weak', 'unreachable') THEN 1 ELSE 0 END) AS weakWebsites,
        AVG(CASE WHEN lead_score IS NOT NULL THEN lead_score END) AS avgLeadScore,
        SUM(CASE WHEN EXISTS (SELECT 1 FROM ai_analyses aa WHERE aa.business_id = businesses.id) THEN 1 ELSE 0 END) AS analyzedCount,
        SUM(CASE WHEN audit_score IS NOT NULL THEN 1 ELSE 0 END) AS auditedCount
      FROM businesses
    `)
    .get() as {
    totalCompanies: number;
    activeBusinesses: number | null;
    withoutWebsite: number | null;
    weakWebsites: number | null;
    avgLeadScore: number | null;
    analyzedCount: number | null;
    auditedCount: number | null;
  };

  const crmRow = db.prepare('SELECT COUNT(*) AS cnt FROM crm_records').get() as { cnt: number };

  const totalCompanies = totals.totalCompanies || 0;
  const breakdownCounts = db
    .prepare(`
      SELECT website_status, COUNT(*) AS cnt
      FROM businesses
      GROUP BY website_status
    `)
    .all() as Array<{ website_status: string; cnt: number }>;

  const countMap = new Map<string, number>();
  breakdownCounts.forEach((b) => countMap.set(b.website_status, b.cnt));

  const statusMeta: Array<{ status: string; label: string; color: string }> = [
    { status: 'verified_ok', label: 'Verified OK', color: '#22C55E' },
    { status: 'weak', label: 'Weak Website', color: '#FF7A45' },
    { status: 'confirmed_absent', label: 'No Website', color: '#F4F4F5' },
    { status: 'unreachable', label: 'Unreachable', color: '#EF4444' },
    { status: 'not_verified', label: 'Not Verified', color: '#52555E' },
  ];

  const websiteBreakdown = statusMeta.map((item) => {
    const count = countMap.get(item.status) ?? 0;
    const percentage = totalCompanies > 0 ? Math.round((count / totalCompanies) * 100) : 0;
    return {
      status: item.status,
      label: item.label,
      count,
      percentage,
      color: item.color,
    };
  });

  const categoryRows = db
    .prepare(`
      SELECT
        category,
        COUNT(*) AS companiesCount,
        AVG(CASE WHEN audit_score IS NOT NULL THEN audit_score END) AS avgAuditScore,
        AVG(CASE WHEN lead_score IS NOT NULL THEN lead_score END) AS avgLeadScore,
        SUM(CASE WHEN website_status IN ('weak', 'unreachable', 'confirmed_absent') THEN 1 ELSE 0 END) AS weakOrAbsentCount
      FROM businesses
      GROUP BY category
      ORDER BY companiesCount DESC, category ASC
      LIMIT 8
    `)
    .all() as Array<{
    category: string;
    companiesCount: number;
    avgAuditScore: number | null;
    avgLeadScore: number | null;
    weakOrAbsentCount: number;
  }>;

  const recentAnalyses = db
    .prepare(`
      SELECT
        a.id,
        a.business_id,
        b.name AS business_name,
        b.category,
        a.provider,
        a.model,
        a.lead_score,
        a.summary,
        a.recommended_offer,
        a.analyzed_at
      FROM ai_analyses a
      JOIN businesses b ON b.id = a.business_id
      ORDER BY a.id DESC
      LIMIT 3
    `)
    .all() as DashboardResponse['recentAnalyses'];

  const recentBusinesses = db
    .prepare(`
      SELECT
        b.*,
        c.stage AS crm_stage
      FROM businesses b
      LEFT JOIN crm_records c ON c.business_id = b.id
      ORDER BY b.id DESC
      LIMIT 10
    `)
    .all() as Array<Record<string, unknown>>;

  return {
    kpis: {
      totalCompanies,
      activeBusinesses: totals.activeBusinesses ?? 0,
      withoutWebsite: totals.withoutWebsite ?? 0,
      weakWebsites: totals.weakWebsites ?? 0,
      avgLeadScore:
        totals.avgLeadScore !== null && totals.avgLeadScore !== undefined
          ? Math.round(totals.avgLeadScore)
          : null,
      analyzedCount: totals.analyzedCount ?? 0,
      auditedCount: totals.auditedCount ?? 0,
      crmCount: crmRow.cnt ?? 0,
    },
    websiteBreakdown,
    categoryChart: categoryRows.map((r) => ({
      category: r.category,
      companiesCount: r.companiesCount,
      avgAuditScore: r.avgAuditScore !== null ? Math.round(r.avgAuditScore) : null,
      avgLeadScore: r.avgLeadScore !== null ? Math.round(r.avgLeadScore) : null,
      weakOrAbsentCount: r.weakOrAbsentCount ?? 0,
    })),
    recentAnalyses,
    recentBusinesses,
  };
}

export function queryBusinesses(
  db: DatabaseSync,
  filters: {
    search?: string;
    category?: string;
    websiteStatus?: string;
    priorityTier?: string;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
  },
): Array<Record<string, unknown>> {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filters.search && filters.search.trim()) {
    const like = `%${filters.search.trim()}%`;
    conditions.push('(b.name LIKE ? OR b.city LIKE ? OR b.address LIKE ? OR b.category LIKE ?)');
    params.push(like, like, like, like);
  }
  if (filters.category && filters.category !== 'All') {
    conditions.push('b.category = ?');
    params.push(filters.category);
  }
  if (filters.websiteStatus && filters.websiteStatus !== 'All') {
    conditions.push('b.website_status = ?');
    params.push(filters.websiteStatus);
  }
  if (filters.priorityTier && filters.priorityTier !== 'All') {
    conditions.push('b.priority_tier = ?');
    params.push(filters.priorityTier);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const allowedSortColumns: Record<string, string> = {
    name: 'b.name',
    category: 'b.category',
    city: 'b.city',
    audit_score: 'b.audit_score',
    lead_score: 'b.lead_score',
    rating: 'b.rating',
    priority_tier: 'b.priority_tier',
    created_at: 'b.id',
  };
  const sortCol = allowedSortColumns[filters.sortBy ?? 'created_at'] ?? 'b.id';
  const sortDir = filters.sortDir === 'asc' ? 'ASC' : 'DESC';

  return db
    .prepare(`
      SELECT
        b.*,
        c.id AS crm_id,
        c.stage AS crm_stage,
        (SELECT COUNT(*) FROM website_audits wa WHERE wa.business_id = b.id) AS audits_count,
        (SELECT COUNT(*) FROM ai_analyses aa WHERE aa.business_id = b.id) AS analyses_count,
        (SELECT has_online_booking FROM website_audits wa WHERE wa.business_id = b.id ORDER BY wa.id DESC LIMIT 1) AS has_online_booking,
        (SELECT has_contact_form FROM website_audits wa WHERE wa.business_id = b.id ORDER BY wa.id DESC LIMIT 1) AS has_contact_form,
        COALESCE((SELECT COUNT(DISTINCT bs.source) FROM business_sources bs WHERE bs.business_id = b.id), 1) AS sources_count,
        (SELECT GROUP_CONCAT(DISTINCT bs.source) FROM business_sources bs WHERE bs.business_id = b.id) AS sources_list
      FROM businesses b
      LEFT JOIN crm_records c ON c.business_id = b.id
      ${whereClause}
      ORDER BY ${sortCol} ${sortDir}, b.id DESC
    `)
    .all(...params) as Array<Record<string, unknown>>;
}

export function queryMarketIntelligence(db: DatabaseSync) {
  const byCategory = db
    .prepare(`
      SELECT
        category,
        COUNT(*) AS count,
        SUM(CASE WHEN website_status = 'confirmed_absent' THEN 1 ELSE 0 END) AS no_website_count,
        SUM(CASE WHEN website_status IN ('weak', 'unreachable') THEN 1 ELSE 0 END) AS weak_website_count,
        AVG(CASE WHEN rating IS NOT NULL THEN rating END) AS avg_rating,
        AVG(CASE WHEN audit_score IS NOT NULL THEN audit_score END) AS avg_audit_score,
        AVG(CASE WHEN lead_score IS NOT NULL THEN lead_score END) AS avg_lead_score
      FROM businesses
      GROUP BY category
      ORDER BY count DESC, category ASC
    `)
    .all();

  const byCity = db
    .prepare(`
      SELECT
        city,
        COUNT(*) AS count,
        SUM(CASE WHEN website_status IN ('confirmed_absent', 'weak', 'unreachable') THEN 1 ELSE 0 END) AS opportunity_count,
        AVG(CASE WHEN lead_score IS NOT NULL THEN lead_score END) AS avg_lead_score
      FROM businesses
      GROUP BY city
      ORDER BY count DESC, city ASC
      LIMIT 20
    `)
    .all();

  return { byCategory, byCity };
}

export function queryRecommendations(
  db: DatabaseSync,
  filter: string = 'all_prospective',
): Array<Record<string, unknown>> {
  const rows = db
    .prepare(`
      SELECT
        b.*,
        c.id AS crm_id,
        c.stage AS crm_stage,
        wa.has_online_booking,
        wa.has_contact_form,
        wa.has_viewport_meta,
        wa.has_meta_description,
        wa.is_https,
        wa.issues_json,
        aa.recommended_service,
        aa.recommended_offer,
        aa.summary AS ai_summary
      FROM businesses b
      LEFT JOIN crm_records c ON c.business_id = b.id
      LEFT JOIN website_audits wa ON wa.id = (
        SELECT id FROM website_audits w2 WHERE w2.business_id = b.id ORDER BY w2.id DESC LIMIT 1
      )
      LEFT JOIN ai_analyses aa ON aa.id = (
        SELECT id FROM ai_analyses a2 WHERE a2.business_id = b.id ORDER BY a2.id DESC LIMIT 1
      )
      WHERE b.activity_status != 'closed_confirmed'
      ORDER BY COALESCE(b.lead_score, 0) DESC, b.id DESC
    `)
    .all() as Array<Record<string, unknown>>;

  return rows.filter((r) => {
    const score = Number(r.lead_score ?? 0);
    const ws = String(r.website_status ?? '');
    switch (filter) {
      case 'no_website':
        return ws === 'confirmed_absent';
      case 'weak_website':
        return ws === 'weak' || ws === 'unreachable';
      case 'no_booking':
        return r.website && r.has_online_booking === 0;
      case 'needs_seo':
        return r.website && (r.has_meta_description === 0 || r.has_viewport_meta === 0 || r.is_https === 0);
      case 'priority_a':
        return r.priority_tier === 'A';
      case 'all_prospective':
      default:
        return score >= 50 || ws === 'confirmed_absent' || ws === 'weak' || ws === 'unreachable';
    }
  });
}

export function queryCompetitorComparison(db: DatabaseSync, businessId: number) {
  const target = db
    .prepare(`
      SELECT b.*,
        wa.is_https, wa.has_viewport_meta, wa.has_online_booking, wa.has_contact_form, wa.lighthouse_performance
      FROM businesses b
      LEFT JOIN website_audits wa ON wa.id = (
        SELECT id FROM website_audits w2 WHERE w2.business_id = b.id ORDER BY w2.id DESC LIMIT 1
      )
      WHERE b.id = ?
    `)
    .get(businessId) as Record<string, unknown> | undefined;

  if (!target) {
    return null;
  }

  const peers = db
    .prepare(`
      SELECT b.*,
        wa.is_https, wa.has_viewport_meta, wa.has_online_booking, wa.has_contact_form, wa.lighthouse_performance
      FROM businesses b
      LEFT JOIN website_audits wa ON wa.id = (
        SELECT id FROM website_audits w2 WHERE w2.business_id = b.id ORDER BY w2.id DESC LIMIT 1
      )
      WHERE b.category = ? AND b.city = ? AND b.id != ?
      ORDER BY COALESCE(b.rating, 0) DESC, COALESCE(b.reviews_count, 0) DESC
      LIMIT 25
    `)
    .all(String(target.category), String(target.city), businessId) as Array<Record<string, unknown>>;

  const ratings = peers.map((p) => p.rating).filter((v): v is number => typeof v === 'number');
  const reviews = peers.map((p) => p.reviews_count).filter((v): v is number => typeof v === 'number');
  const auditScores = peers.map((p) => p.audit_score).filter((v): v is number => typeof v === 'number');

  const avg = (arr: number[]) =>
    arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null;

  return {
    target,
    competitors: peers,
    benchmarks: {
      peerCount: peers.length,
      avgRating: avg(ratings),
      avgReviews: avg(reviews),
      avgAuditScore: avg(auditScores),
      withWebsiteCount: peers.filter((p) => Boolean(p.website)).length,
      withBookingCount: peers.filter((p) => p.has_online_booking === 1).length,
    },
  };
}
