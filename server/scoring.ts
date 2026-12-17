import type { DatabaseSync } from 'node:sqlite';
import { getSetting } from './queries.ts';

export type ComputedActivityStatus =
  | 'active'
  | 'likely_active'
  | 'not_verified'
  | 'possibly_inactive'
  | 'closed_confirmed';

export type PriorityTier = 'A' | 'B' | 'C' | null;

export interface ScoringWeights {
  need: number;
  commercial: number;
  activity: number;
  contactability: number;
  priorityAMin: number;
  priorityBMin: number;
}

export interface ScoreFactorDetail {
  factor: string;
  points: number;
  maxPoints: number;
  evidence: string;
}

export interface ScoreBreakdown {
  weights: ScoringWeights;
  need: { score: number; max: number; factors: ScoreFactorDetail[] };
  commercial: { score: number; max: number; factors: ScoreFactorDetail[] };
  activity: { score: number; max: number; status: ComputedActivityStatus; factors: ScoreFactorDetail[] };
  contactability: { score: number; max: number; factors: ScoreFactorDetail[] };
  totalScore: number;
  priorityTier: PriorityTier;
  calculatedAt: string;
}

const BOOKING_NICHE_REGEX =
  /barber|барбер|beauty|салон|стомат|dent|clinic|клиник|мед|auto|авто|мойк|car|fitness|фитнес|restaurant|ресторан|cafe|кафе|hotel|гостиниц|vet|ветерин|spa|спа|massage|массаж/i;

const CLOSED_TEXT_REGEX =
  /\b(permanently\s+closed|закрыто\s+навсегда|ликвидирован[ао]?|не\s+работает\s+навсегда)\b/i;

export function getScoringWeights(db: DatabaseSync): ScoringWeights {
  const num = (key: string, def: number) => {
    const val = Number(getSetting(db, key, String(def)));
    return Number.isFinite(val) && val >= 0 ? Math.round(val) : def;
  };
  return {
    need: num('score_weight_need', 35),
    commercial: num('score_weight_commercial', 25),
    activity: num('score_weight_activity', 25),
    contactability: num('score_weight_contactability', 15),
    priorityAMin: Math.min(100, Math.max(50, num('priority_a_min', 75))),
    priorityBMin: Math.min(99, Math.max(20, num('priority_b_min', 55))),
  };
}

function scalePoints(raw: number, rawMax: number, targetMax: number): number {
  if (rawMax <= 0 || targetMax <= 0) return 0;
  return Math.round(Math.min(targetMax, Math.max(0, (raw / rawMax) * targetMax)));
}

export function computeBusinessScore(
  db: DatabaseSync,
  businessId: number,
): ScoreBreakdown {
  const biz = db.prepare('SELECT * FROM businesses WHERE id = ?').get(businessId) as
    | Record<string, unknown>
    | undefined;
  if (!biz) {
    throw new Error(`Business #${businessId} not found.`);
  }

  const latestAudit = db
    .prepare('SELECT * FROM website_audits WHERE business_id = ? ORDER BY id DESC LIMIT 1')
    .get(businessId) as Record<string, unknown> | undefined;

  const contactsCountRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM contacts WHERE business_id = ?')
    .get(businessId) as { cnt: number };

  const weights = getScoringWeights(db);
  const currentYear = new Date().getFullYear();

  const name = String(biz.name ?? '');
  const category = String(biz.category ?? '');
  const description = String(biz.description ?? '');
  const website = typeof biz.website === 'string' && biz.website.trim() ? biz.website.trim() : null;
  const websiteStatus = String(biz.website_status ?? 'not_verified');
  const phone = typeof biz.phone === 'string' && biz.phone.trim() ? biz.phone.trim() : null;
  const email = typeof biz.email === 'string' && biz.email.trim() ? biz.email.trim() : null;
  const socials = typeof biz.socials === 'string' && biz.socials.trim() ? biz.socials.trim() : null;
  const openingHours =
    typeof biz.opening_hours === 'string' && biz.opening_hours.trim() ? biz.opening_hours.trim() : null;
  const rating = typeof biz.rating === 'number' ? biz.rating : null;
  const reviewsCount = typeof biz.reviews_count === 'number' ? biz.reviews_count : null;
  const permanentlyClosed = Number(biz.permanently_closed ?? 0) === 1;
  const existingActivity = String(biz.activity_status ?? 'not_verified');

  // 1. Activity Checker (never assumes closed_confirmed just because website is missing)
  const activityFactors: ScoreFactorDetail[] = [];
  let activityRaw = 0;
  let activityStatus: ComputedActivityStatus = 'not_verified';

  const explicitClosed =
    permanentlyClosed ||
    existingActivity === 'closed_confirmed' ||
    CLOSED_TEXT_REGEX.test(`${name} ${description}`);

  if (explicitClosed) {
    activityStatus = 'closed_confirmed';
    activityFactors.push({
      factor: 'Confirmed closed',
      points: 0,
      maxPoints: 25,
      evidence: permanentlyClosed ? 'permanently_closed flag set' : 'Explicit closed indicator in record',
    });
  } else {
    const auditReachable = latestAudit ? Number(latestAudit.reachable) === 1 : false;
    const copyrightYear =
      latestAudit && typeof latestAudit.copyright_year === 'number'
        ? latestAudit.copyright_year
        : null;

    if (auditReachable) {
      activityRaw += 9;
      activityFactors.push({
        factor: 'Live website response',
        points: 9,
        maxPoints: 9,
        evidence: `HTTP ${latestAudit?.http_status ?? '2xx'} reachable`,
      });
    }
    if (reviewsCount !== null && reviewsCount > 0) {
      const pts = reviewsCount >= 20 ? 8 : reviewsCount >= 5 ? 6 : 4;
      activityRaw += pts;
      activityFactors.push({
        factor: 'Customer reviews present',
        points: pts,
        maxPoints: 8,
        evidence: `${reviewsCount} verified reviews`,
      });
    } else if (rating !== null && rating > 0) {
      activityRaw += 4;
      activityFactors.push({
        factor: 'Directory rating present',
        points: 4,
        maxPoints: 8,
        evidence: `Rating ${rating}/5`,
      });
    }
    if (openingHours) {
      activityRaw += 4;
      activityFactors.push({
        factor: 'Operating hours listed',
        points: 4,
        maxPoints: 4,
        evidence: openingHours,
      });
    }
    if (phone || socials || email) {
      activityRaw += 4;
      activityFactors.push({
        factor: 'Active contact channels',
        points: 4,
        maxPoints: 4,
        evidence: [phone ? 'phone' : '', email ? 'email' : '', socials ? 'socials' : ''].filter(Boolean).join(', '),
      });
    }
    if (copyrightYear && copyrightYear >= currentYear - 2) {
      activityRaw = Math.min(25, activityRaw + 2);
      activityFactors.push({
        factor: 'Recent site copyright',
        points: 2,
        maxPoints: 2,
        evidence: `© ${copyrightYear}`,
      });
    }

    if (auditReachable || (reviewsCount !== null && reviewsCount >= 5) || (openingHours && phone)) {
      activityStatus = 'active';
    } else if (
      websiteStatus === 'unreachable' &&
      !phone &&
      !openingHours &&
      (!reviewsCount || reviewsCount === 0)
    ) {
      activityStatus = 'possibly_inactive';
      activityRaw = Math.min(activityRaw, 6);
    } else if (activityRaw >= 8) {
      activityStatus = 'likely_active';
    } else {
      activityStatus = 'not_verified';
      if (activityRaw === 0) {
        activityRaw = 8;
        activityFactors.push({
          factor: 'Unverified baseline',
          points: 8,
          maxPoints: 25,
          evidence: 'Activity signals not yet verified (cannot assume inactive)',
        });
      }
    }
  }

  // 2. Need Score (max raw 35)
  const needFactors: ScoreFactorDetail[] = [];
  let needRaw = 0;
  const isBookingNiche = BOOKING_NICHE_REGEX.test(category);

  if (websiteStatus === 'confirmed_absent' || (!website && websiteStatus !== 'not_verified')) {
    needRaw = 35;
    needFactors.push({
      factor: 'No website',
      points: 35,
      maxPoints: 35,
      evidence: 'Confirmed absence of website',
    });
  } else if (websiteStatus === 'unreachable') {
    needRaw = 32;
    needFactors.push({
      factor: 'Website unreachable',
      points: 32,
      maxPoints: 35,
      evidence: String(latestAudit?.error_message ?? 'Website failed HTTP check'),
    });
  } else if (!website && websiteStatus === 'not_verified') {
    needRaw = 24;
    needFactors.push({
      factor: 'Website not provided / unverified',
      points: 24,
      maxPoints: 35,
      evidence: 'No website URL on record (not yet verified)',
    });
  } else if (latestAudit) {
    const auditScore = Number(latestAudit.audit_score ?? 50);
    const qualityGap = Math.round(((100 - auditScore) / 100) * 18);
    needRaw += qualityGap;
    needFactors.push({
      factor: 'Technical audit gap',
      points: qualityGap,
      maxPoints: 18,
      evidence: `Website Audit score ${auditScore}/100`,
    });

    if (Number(latestAudit.is_https) === 0) {
      needRaw += 4;
      needFactors.push({ factor: 'Missing HTTPS', points: 4, maxPoints: 4, evidence: 'Plain HTTP only' });
    }
    if (Number(latestAudit.has_viewport_meta) === 0) {
      needRaw += 4;
      needFactors.push({
        factor: 'Not mobile-ready',
        points: 4,
        maxPoints: 4,
        evidence: 'Missing viewport meta tag',
      });
    }
    if (Number(latestAudit.has_contact_form) === 0 && Number(latestAudit.has_messengers) === 0) {
      needRaw += 4;
      needFactors.push({
        factor: 'No lead capture form or messenger links',
        points: 4,
        maxPoints: 4,
        evidence: 'No <form>, WhatsApp, Telegram, or Viber links detected',
      });
    }
    if (isBookingNiche && Number(latestAudit.has_online_booking) === 0) {
      needRaw += 5;
      needFactors.push({
        factor: 'Missing online booking in service niche',
        points: 5,
        maxPoints: 5,
        evidence: `${category} without detected booking widget`,
      });
    }
  } else {
    needRaw = 16;
    needFactors.push({
      factor: 'Website audit pending',
      points: 16,
      maxPoints: 35,
      evidence: 'Website URL exists but HTTP audit has not been run yet',
    });
  }
  needRaw = Math.min(35, needRaw);

  // 3. Commercial Potential (max raw 25 — strictly verifiable facts only)
  const commercialFactors: ScoreFactorDetail[] = [];
  let commercialRaw = 0;

  if (reviewsCount !== null && reviewsCount > 0) {
    const revPts = reviewsCount >= 100 ? 10 : reviewsCount >= 30 ? 8 : reviewsCount >= 10 ? 5 : 3;
    commercialRaw += revPts;
    commercialFactors.push({
      factor: 'Verified review volume',
      points: revPts,
      maxPoints: 10,
      evidence: `${reviewsCount} directory reviews`,
    });
  }
  if (rating !== null && rating > 0) {
    const ratPts = rating >= 4.5 ? 6 : rating >= 4.0 ? 4 : 2;
    commercialRaw += ratPts;
    commercialFactors.push({
      factor: 'Verified customer rating',
      points: ratPts,
      maxPoints: 6,
      evidence: `${rating}/5 stars`,
    });
  }
  if (isBookingNiche) {
    commercialRaw += 5;
    commercialFactors.push({
      factor: 'High digital-conversion service niche',
      points: 5,
      maxPoints: 5,
      evidence: category,
    });
  } else if (category && category !== 'Unknown') {
    commercialRaw += 3;
    commercialFactors.push({
      factor: 'Verified business category',
      points: 3,
      maxPoints: 5,
      evidence: category,
    });
  }
  if (openingHours || (biz.address && biz.address !== 'Unknown')) {
    const locPts = openingHours ? 4 : 2;
    commercialRaw += locPts;
    commercialFactors.push({
      factor: 'Established physical presence',
      points: locPts,
      maxPoints: 4,
      evidence: openingHours ? 'Verified address & hours' : String(biz.address),
    });
  }
  commercialRaw = Math.min(25, commercialRaw);

  // 4. Contactability (max raw 15)
  const contactFactors: ScoreFactorDetail[] = [];
  let contactRaw = 0;

  if (phone) {
    contactRaw += 6;
    contactFactors.push({ factor: 'Phone available', points: 6, maxPoints: 6, evidence: phone });
  }
  if (email) {
    contactRaw += 5;
    contactFactors.push({ factor: 'Email available', points: 5, maxPoints: 5, evidence: email });
  }
  if (socials) {
    contactRaw += 2;
    contactFactors.push({ factor: 'Social links available', points: 2, maxPoints: 2, evidence: 'Social profile on record' });
  }
  if (contactsCountRow.cnt > 1 || (latestAudit && Number(latestAudit.has_messengers) === 1)) {
    contactRaw += 2;
    contactFactors.push({
      factor: 'Multiple contact points',
      points: 2,
      maxPoints: 2,
      evidence: `${Math.max(contactsCountRow.cnt, 1)} verified contact entries`,
    });
  }
  contactRaw = Math.min(15, contactRaw);

  const needScore = scalePoints(needRaw, 35, weights.need);
  const commercialScore = scalePoints(commercialRaw, 25, weights.commercial);
  const activityScore =
    activityStatus === 'closed_confirmed' ? 0 : scalePoints(activityRaw, 25, weights.activity);
  const contactabilityScore = scalePoints(contactRaw, 15, weights.contactability);

  const totalScore =
    activityStatus === 'closed_confirmed'
      ? 0
      : Math.min(100, Math.max(0, needScore + commercialScore + activityScore + contactabilityScore));

  const priorityTier: PriorityTier =
    activityStatus === 'closed_confirmed'
      ? null
      : totalScore >= weights.priorityAMin
        ? 'A'
        : totalScore >= weights.priorityBMin
          ? 'B'
          : 'C';

  return {
    weights,
    need: { score: needScore, max: weights.need, factors: needFactors },
    commercial: { score: commercialScore, max: weights.commercial, factors: commercialFactors },
    activity: {
      score: activityScore,
      max: weights.activity,
      status: activityStatus,
      factors: activityFactors,
    },
    contactability: {
      score: contactabilityScore,
      max: weights.contactability,
      factors: contactFactors,
    },
    totalScore,
    priorityTier,
    calculatedAt: new Date().toISOString(),
  };
}

export function recalculateBusinessScore(db: DatabaseSync, businessId: number): ScoreBreakdown {
  const breakdown = computeBusinessScore(db, businessId);
  const now = breakdown.calculatedAt;

  db.prepare(`
    UPDATE businesses
    SET
      need_score = ?,
      commercial_score = ?,
      activity_score = ?,
      contactability_score = ?,
      lead_score = ?,
      priority_tier = ?,
      activity_status = ?,
      score_breakdown_json = ?,
      last_activity_check_at = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    breakdown.need.score,
    breakdown.commercial.score,
    breakdown.activity.score,
    breakdown.contactability.score,
    breakdown.totalScore,
    breakdown.priorityTier,
    breakdown.activity.status,
    JSON.stringify(breakdown),
    now,
    now,
    businessId,
  );

  return breakdown;
}

export function recalculateAllScores(db: DatabaseSync): {
  updated: number;
  tierCounts: { A: number; B: number; C: number; closed: number };
} {
  const rows = db.prepare('SELECT id FROM businesses ORDER BY id ASC').all() as Array<{ id: number }>;
  const tierCounts = { A: 0, B: 0, C: 0, closed: 0 };

  db.exec('BEGIN');
  try {
    for (const row of rows) {
      const b = recalculateBusinessScore(db, row.id);
      if (b.priorityTier === 'A') tierCounts.A++;
      else if (b.priorityTier === 'B') tierCounts.B++;
      else if (b.priorityTier === 'C') tierCounts.C++;
      else tierCounts.closed++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { updated: rows.length, tierCounts };
}
