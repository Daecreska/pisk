import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let dbInstance: DatabaseSync | null = null;

export function getDbPath(): string {
  if (process.env.BUILDLY_DB_PATH) {
    return path.resolve(process.env.BUILDLY_DB_PATH);
  }
  return path.resolve(process.cwd(), 'data', 'buildly.db');
}

function ensureColumn(
  db: DatabaseSync,
  table: string,
  column: string,
  definition: string,
): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

export function getDb(): DatabaseSync {
  if (dbInstance) {
    return dbInstance;
  }

  const dbPath = getDbPath();
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS businesses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Unknown',
      city TEXT NOT NULL DEFAULT 'Unknown',
      address TEXT NOT NULL DEFAULT 'Unknown',
      phone TEXT,
      email TEXT,
      website TEXT,
      website_status TEXT NOT NULL DEFAULT 'not_verified',
      activity_status TEXT NOT NULL DEFAULT 'not_verified',
      rating REAL,
      reviews_count INTEGER,
      source TEXT NOT NULL DEFAULT 'Manual',
      source_date TEXT NOT NULL,
      audit_score INTEGER,
      lead_score INTEGER,
      opening_hours TEXT,
      latitude REAL,
      longitude REAL,
      socials TEXT,
      maps_url TEXT,
      place_id TEXT,
      permanently_closed INTEGER NOT NULL DEFAULT 0,
      need_score INTEGER,
      commercial_score INTEGER,
      activity_score INTEGER,
      contactability_score INTEGER,
      priority_tier TEXT,
      score_breakdown_json TEXT,
      last_audited_at TEXT,
      last_activity_check_at TEXT,
      description TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS website_audits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      url_checked TEXT NOT NULL,
      reachable INTEGER NOT NULL,
      http_status INTEGER,
      response_time_ms INTEGER,
      is_https INTEGER NOT NULL DEFAULT 0,
      page_title TEXT,
      has_meta_description INTEGER NOT NULL DEFAULT 0,
      has_viewport_meta INTEGER NOT NULL DEFAULT 0,
      has_h1 INTEGER NOT NULL DEFAULT 0,
      audit_score INTEGER NOT NULL,
      is_weak INTEGER NOT NULL DEFAULT 0,
      issues_json TEXT NOT NULL,
      error_message TEXT,
      has_contact_form INTEGER NOT NULL DEFAULT 0,
      has_phone_link INTEGER NOT NULL DEFAULT 0,
      has_email_link INTEGER NOT NULL DEFAULT 0,
      has_messengers INTEGER NOT NULL DEFAULT 0,
      has_online_booking INTEGER NOT NULL DEFAULT 0,
      booking_providers_json TEXT,
      has_robots_txt INTEGER NOT NULL DEFAULT 0,
      has_sitemap_xml INTEGER NOT NULL DEFAULT 0,
      is_spa_shell INTEGER NOT NULL DEFAULT 0,
      copyright_year INTEGER,
      lighthouse_performance INTEGER,
      lighthouse_seo INTEGER,
      lighthouse_accessibility INTEGER,
      lcp_ms INTEGER,
      extracted_contacts_json TEXT,
      audit_evidence_json TEXT,
      checked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_analyses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      lead_score INTEGER NOT NULL,
      summary TEXT NOT NULL,
      website_assessment TEXT NOT NULL,
      opportunities_json TEXT NOT NULL,
      recommended_offer TEXT NOT NULL,
      data_gaps_json TEXT NOT NULL,
      confidence_note TEXT NOT NULL,
      business_status_assessment TEXT,
      problems_json TEXT,
      recommended_service TEXT,
      reasoning TEXT,
      confidence_level TEXT,
      analyzed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS crm_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL UNIQUE REFERENCES businesses(id) ON DELETE CASCADE,
      stage TEXT NOT NULL DEFAULT 'New',
      notes TEXT NOT NULL DEFAULT '',
      offer_text TEXT NOT NULL DEFAULT '',
      follow_up_date TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      report_type TEXT NOT NULL,
      total_companies INTEGER NOT NULL,
      audited_count INTEGER NOT NULL,
      analyzed_count INTEGER NOT NULL,
      avg_lead_score REAL NOT NULL,
      snapshot_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saved_presets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      label TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(kind, label)
    );

    CREATE TABLE IF NOT EXISTS search_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id TEXT NOT NULL,
      city TEXT NOT NULL,
      category TEXT NOT NULL,
      platform TEXT NOT NULL,
      query TEXT NOT NULL,
      requested_limit INTEGER,
      external_job_id TEXT,
      transport TEXT NOT NULL DEFAULT 'mcp',
      status TEXT NOT NULL,
      found_count INTEGER NOT NULL DEFAULT 0,
      processed_count INTEGER NOT NULL DEFAULT 0,
      imported_count INTEGER NOT NULL DEFAULT 0,
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      options_json TEXT NOT NULL,
      post_process_summary TEXT,
      error_message TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      value TEXT NOT NULL,
      label TEXT,
      source TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(business_id, type, value)
    );

    CREATE TABLE IF NOT EXISTS crm_interactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      crm_id INTEGER REFERENCES crm_records(id) ON DELETE CASCADE,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      channel TEXT NOT NULL,
      direction TEXT NOT NULL DEFAULT 'outbound',
      summary TEXT NOT NULL,
      outcome TEXT NOT NULL DEFAULT '',
      payload TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS encrypted_secrets (
      key_name TEXT PRIMARY KEY,
      encrypted_value TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      hint TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_type TEXT NOT NULL,
      business_id INTEGER REFERENCES businesses(id) ON DELETE CASCADE,
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      run_after TEXT NOT NULL,
      last_error TEXT,
      result_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS scheduled_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      engine TEXT NOT NULL DEFAULT 'overpass_osm',
      city TEXT NOT NULL,
      categories_json TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'google_maps',
      limit_count INTEGER NOT NULL DEFAULT 50,
      interval_minutes INTEGER NOT NULL DEFAULT 1440,
      options_json TEXT NOT NULL DEFAULT '{}',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run_at TEXT,
      next_run_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      level TEXT NOT NULL DEFAULT 'info',
      module TEXT NOT NULL,
      message TEXT NOT NULL,
      details_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS website_concepts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      title TEXT NOT NULL,
      headline TEXT NOT NULL,
      value_proposition TEXT NOT NULL,
      sections_json TEXT NOT NULL,
      cta_text TEXT NOT NULL,
      html_preview TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS search_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id TEXT NOT NULL UNIQUE,
      countries_json TEXT NOT NULL DEFAULT '[]',
      cities_json TEXT NOT NULL DEFAULT '[]',
      categories_json TEXT NOT NULL DEFAULT '[]',
      sources_json TEXT NOT NULL DEFAULT '[]',
      per_source_limit INTEGER NOT NULL DEFAULT 30,
      total_limit INTEGER,
      max_concurrency INTEGER NOT NULL DEFAULT 2,
      options_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'running',
      total_jobs INTEGER NOT NULL DEFAULT 0,
      completed_jobs INTEGER NOT NULL DEFAULT 0,
      failed_jobs INTEGER NOT NULL DEFAULT 0,
      found_count INTEGER NOT NULL DEFAULT 0,
      imported_count INTEGER NOT NULL DEFAULT 0,
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS source_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id TEXT NOT NULL,
      source TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL,
      category TEXT NOT NULL,
      query TEXT NOT NULL,
      requested_limit INTEGER NOT NULL DEFAULT 30,
      status TEXT NOT NULL DEFAULT 'queued',
      supports_cancel INTEGER NOT NULL DEFAULT 0,
      supports_progress INTEGER NOT NULL DEFAULT 0,
      progress_current INTEGER,
      progress_total INTEGER,
      found_count INTEGER NOT NULL DEFAULT 0,
      imported_count INTEGER NOT NULL DEFAULT 0,
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER,
      post_process_summary TEXT,
      error_message TEXT,
      started_at TEXT,
      finished_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS search_batch_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id TEXT NOT NULL,
      source_job_id INTEGER NOT NULL REFERENCES source_jobs(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS source_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_job_id INTEGER NOT NULL REFERENCES source_jobs(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      transport TEXT NOT NULL DEFAULT 'adapter',
      status TEXT NOT NULL DEFAULT 'running',
      logs_json TEXT NOT NULL DEFAULT '[]',
      started_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS source_errors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_job_id INTEGER NOT NULL REFERENCES source_jobs(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      error_code TEXT NOT NULL,
      message TEXT NOT NULL,
      occurred_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS business_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      source_record_id TEXT NOT NULL,
      source_url TEXT,
      seller_type TEXT,
      listing_type TEXT,
      verification_status TEXT,
      discovered_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      raw_payload_json TEXT,
      UNIQUE(business_id, source, source_record_id)
    );

    CREATE TABLE IF NOT EXISTS source_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_job_id INTEGER NOT NULL REFERENCES source_jobs(id) ON DELETE CASCADE,
      business_id INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
      source TEXT NOT NULL,
      source_record_id TEXT,
      source_url TEXT,
      raw_lead_json TEXT NOT NULL,
      match_level TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mail_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL DEFAULT '',
      provider TEXT NOT NULL DEFAULT 'gmail',
      smtp_host TEXT NOT NULL,
      smtp_port INTEGER NOT NULL DEFAULT 465,
      smtp_secure INTEGER NOT NULL DEFAULT 1,
      imap_host TEXT NOT NULL,
      imap_port INTEGER NOT NULL DEFAULT 993,
      imap_secure INTEGER NOT NULL DEFAULT 1,
      auth_user TEXT NOT NULL,
      password_encrypted TEXT NOT NULL,
      password_iv TEXT NOT NULL,
      password_auth_tag TEXT NOT NULL,
      password_hint TEXT NOT NULL,
      daily_limit INTEGER NOT NULL DEFAULT 20,
      warmup_enabled INTEGER NOT NULL DEFAULT 1,
      warmup_started_at TEXT NOT NULL,
      min_delay_sec INTEGER NOT NULL DEFAULT 90,
      status TEXT NOT NULL DEFAULT 'active',
      cooldown_until TEXT,
      last_error TEXT,
      last_sent_at TEXT,
      last_smtp_check_at TEXT,
      last_imap_check_at TEXT,
      last_imap_uid INTEGER NOT NULL DEFAULT 0,
      imap_uid_validity TEXT,
      sent_total INTEGER NOT NULL DEFAULT 0,
      replies_total INTEGER NOT NULL DEFAULT 0,
      bounces_total INTEGER NOT NULL DEFAULT 0,
      opens_total INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      filters_json TEXT NOT NULL DEFAULT '{}',
      steps_json TEXT NOT NULL,
      sender_signature TEXT NOT NULL DEFAULT '',
      schedule_timezone TEXT NOT NULL DEFAULT 'Europe/Minsk',
      send_window_start TEXT NOT NULL DEFAULT '09:30',
      send_window_end TEXT NOT NULL DEFAULT '17:30',
      skip_weekends INTEGER NOT NULL DEFAULT 1,
      max_per_domain_days INTEGER NOT NULL DEFAULT 7,
      notify_tg_mode TEXT NOT NULL DEFAULT 'digest',
      open_tracking_enabled INTEGER NOT NULL DEFAULT 0,
      total_enrolled INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      opened_count INTEGER NOT NULL DEFAULT 0,
      replied_count INTEGER NOT NULL DEFAULT 0,
      bounced_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      opt_out_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_campaign_enrollments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      to_email TEXT NOT NULL,
      to_domain TEXT NOT NULL,
      assigned_account_id INTEGER REFERENCES mail_accounts(id) ON DELETE SET NULL,
      current_step INTEGER NOT NULL DEFAULT 0,
      next_step_number INTEGER NOT NULL DEFAULT 1,
      next_send_at TEXT,
      root_message_id TEXT,
      root_subject TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(campaign_id, business_id)
    );

    CREATE TABLE IF NOT EXISTS email_outreach_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER REFERENCES email_campaigns(id) ON DELETE SET NULL,
      enrollment_id INTEGER REFERENCES email_campaign_enrollments(id) ON DELETE SET NULL,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      account_id INTEGER REFERENCES mail_accounts(id) ON DELETE SET NULL,
      from_email TEXT NOT NULL,
      to_email TEXT NOT NULL,
      to_domain TEXT NOT NULL,
      step_number INTEGER NOT NULL DEFAULT 1,
      subject TEXT NOT NULL,
      body_text TEXT NOT NULL,
      body_html TEXT,
      smtp_message_id TEXT,
      in_reply_to TEXT,
      references_header TEXT,
      tracking_token TEXT UNIQUE,
      status TEXT NOT NULL DEFAULT 'queued',
      attempt_count INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      sent_at TEXT,
      opened_at TEXT,
      open_count INTEGER NOT NULL DEFAULT 0,
      first_open_ua TEXT,
      replied_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_outreach_replies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES mail_accounts(id) ON DELETE CASCADE,
      business_id INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
      campaign_id INTEGER REFERENCES email_campaigns(id) ON DELETE SET NULL,
      enrollment_id INTEGER REFERENCES email_campaign_enrollments(id) ON DELETE SET NULL,
      original_message_id INTEGER REFERENCES email_outreach_messages(id) ON DELETE SET NULL,
      imap_uid INTEGER,
      message_id_header TEXT,
      in_reply_to_header TEXT,
      references_header TEXT,
      from_email TEXT NOT NULL,
      from_name TEXT NOT NULL DEFAULT '',
      to_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      snippet TEXT NOT NULL,
      full_text TEXT NOT NULL,
      classification TEXT NOT NULL DEFAULT 'human_reply',
      intent TEXT NOT NULL DEFAULT 'unknown',
      ai_summary TEXT,
      ai_suggested_reply TEXT,
      is_handled INTEGER NOT NULL DEFAULT 0,
      telegram_notified INTEGER NOT NULL DEFAULT 0,
      telegram_message_id INTEGER,
      received_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(account_id, message_id_header)
    );

    CREATE TABLE IF NOT EXISTS email_stop_list (
      email TEXT PRIMARY KEY,
      domain TEXT,
      reason TEXT NOT NULL,
      source_business_id INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_mx_cache (
      domain TEXT PRIMARY KEY,
      has_mx INTEGER NOT NULL,
      mx_records_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT,
      checked_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_task_queue_status_run ON task_queue(status, run_after);
    CREATE INDEX IF NOT EXISTS idx_contacts_business ON contacts(business_id);
    CREATE INDEX IF NOT EXISTS idx_crm_interactions_business ON crm_interactions(business_id);
    CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON activity_logs(id DESC);
    CREATE INDEX IF NOT EXISTS idx_source_jobs_batch ON source_jobs(batch_id);
    CREATE INDEX IF NOT EXISTS idx_business_sources_biz ON business_sources(business_id);

    CREATE INDEX IF NOT EXISTS idx_outreach_msg_status_sent ON email_outreach_messages(status, sent_at DESC);
    CREATE INDEX IF NOT EXISTS idx_outreach_msg_to_status ON email_outreach_messages(to_email, status);
    CREATE INDEX IF NOT EXISTS idx_outreach_msg_account_sent ON email_outreach_messages(account_id, sent_at DESC);
    CREATE INDEX IF NOT EXISTS idx_outreach_msg_smtp_id ON email_outreach_messages(smtp_message_id);
    CREATE INDEX IF NOT EXISTS idx_outreach_msg_track_token ON email_outreach_messages(tracking_token);
    CREATE INDEX IF NOT EXISTS idx_outreach_enroll_status_next ON email_campaign_enrollments(status, next_send_at);
    CREATE INDEX IF NOT EXISTS idx_outreach_enroll_domain_status ON email_campaign_enrollments(to_domain, status);
    CREATE INDEX IF NOT EXISTS idx_outreach_replies_class_recv ON email_outreach_replies(classification, received_at DESC);
    CREATE INDEX IF NOT EXISTS idx_outreach_replies_biz ON email_outreach_replies(business_id);
  `);

  // Safe migrations for existing data/buildly.db files
  ensureColumn(db, 'businesses', 'opening_hours', 'TEXT');
  ensureColumn(db, 'businesses', 'latitude', 'REAL');
  ensureColumn(db, 'businesses', 'longitude', 'REAL');
  ensureColumn(db, 'businesses', 'socials', 'TEXT');
  ensureColumn(db, 'businesses', 'maps_url', 'TEXT');
  ensureColumn(db, 'businesses', 'place_id', 'TEXT');
  ensureColumn(db, 'businesses', 'permanently_closed', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'businesses', 'need_score', 'INTEGER');
  ensureColumn(db, 'businesses', 'commercial_score', 'INTEGER');
  ensureColumn(db, 'businesses', 'activity_score', 'INTEGER');
  ensureColumn(db, 'businesses', 'contactability_score', 'INTEGER');
  ensureColumn(db, 'businesses', 'priority_tier', 'TEXT');
  ensureColumn(db, 'businesses', 'score_breakdown_json', 'TEXT');
  ensureColumn(db, 'businesses', 'last_audited_at', 'TEXT');
  ensureColumn(db, 'businesses', 'last_activity_check_at', 'TEXT');
  ensureColumn(db, 'businesses', 'description', 'TEXT');
  ensureColumn(db, 'businesses', 'country', 'TEXT');
  ensureColumn(db, 'businesses', 'seller_type', 'TEXT');
  ensureColumn(db, 'businesses', 'listing_type', 'TEXT');
  ensureColumn(db, 'businesses', 'discovered_at', 'TEXT');
  ensureColumn(db, 'businesses', 'last_seen_at', 'TEXT');
  ensureColumn(db, 'businesses', 'verification_status', 'TEXT');
  ensureColumn(db, 'businesses', 'field_provenance_json', 'TEXT');

  ensureColumn(db, 'website_audits', 'has_contact_form', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'website_audits', 'has_phone_link', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'website_audits', 'has_email_link', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'website_audits', 'has_messengers', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'website_audits', 'has_online_booking', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'website_audits', 'booking_providers_json', 'TEXT');
  ensureColumn(db, 'website_audits', 'has_robots_txt', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'website_audits', 'has_sitemap_xml', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'website_audits', 'is_spa_shell', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'website_audits', 'copyright_year', 'INTEGER');
  ensureColumn(db, 'website_audits', 'lighthouse_performance', 'INTEGER');
  ensureColumn(db, 'website_audits', 'lighthouse_seo', 'INTEGER');
  ensureColumn(db, 'website_audits', 'lighthouse_accessibility', 'INTEGER');
  ensureColumn(db, 'website_audits', 'lcp_ms', 'INTEGER');
  ensureColumn(db, 'website_audits', 'extracted_contacts_json', 'TEXT');
  ensureColumn(db, 'website_audits', 'audit_evidence_json', 'TEXT');

  ensureColumn(db, 'ai_analyses', 'business_status_assessment', 'TEXT');
  ensureColumn(db, 'ai_analyses', 'problems_json', 'TEXT');
  ensureColumn(db, 'ai_analyses', 'recommended_service', 'TEXT');
  ensureColumn(db, 'ai_analyses', 'reasoning', 'TEXT');
  ensureColumn(db, 'ai_analyses', 'confidence_level', 'TEXT');

  ensureColumn(db, 'crm_interactions', 'outcome', "TEXT NOT NULL DEFAULT ''");

  dbInstance = db;
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function logActivity(
  db: DatabaseSync,
  level: 'info' | 'warn' | 'error' | 'success',
  module: string,
  message: string,
  details?: Record<string, unknown>,
): void {
  try {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO activity_logs (level, module, message, details_json, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(level, module, message, details ? JSON.stringify(details) : null, now);

    // Keep logs bounded cleanly to last 500 records
    db.exec(`
      DELETE FROM activity_logs
      WHERE id NOT IN (SELECT id FROM activity_logs ORDER BY id DESC LIMIT 500);
    `);
  } catch {
    // Non-fatal logging failure
  }
}
