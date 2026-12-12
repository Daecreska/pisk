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

    CREATE TABLE IF NOT EXISTS search_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id TEXT NOT NULL UNIQUE,
      countries_json TEXT NOT NULL,
      cities_json TEXT NOT NULL,
      categories_json TEXT NOT NULL,
      sources_json TEXT NOT NULL,
      per_source_limit INTEGER NOT NULL DEFAULT 30,
      total_limit INTEGER,
      max_concurrency INTEGER NOT NULL DEFAULT 2,
      options_json TEXT NOT NULL,
      status TEXT NOT NULL,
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
      status TEXT NOT NULL,
      progress_current INTEGER,
      progress_total INTEGER,
      supports_cancel INTEGER NOT NULL DEFAULT 1,
      supports_progress INTEGER NOT NULL DEFAULT 0,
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
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS source_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_job_id INTEGER NOT NULL REFERENCES source_jobs(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      transport TEXT NOT NULL,
      status TEXT NOT NULL,
      logs_json TEXT NOT NULL DEFAULT '[]',
      started_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS business_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      source_record_id TEXT,
      source_url TEXT,
      seller_type TEXT,
      listing_type TEXT,
      verification_status TEXT NOT NULL DEFAULT 'not_verified',
      discovered_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      raw_payload_json TEXT,
      UNIQUE(business_id, source, source_record_id)
    );

    CREATE TABLE IF NOT EXISTS source_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_job_id INTEGER NOT NULL REFERENCES source_jobs(id) ON DELETE CASCADE,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      source_record_id TEXT,
      source_url TEXT,
      raw_lead_json TEXT NOT NULL,
      match_level TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS source_errors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_job_id INTEGER REFERENCES source_jobs(id) ON DELETE CASCADE,
      source TEXT NOT NULL,
      error_code TEXT NOT NULL,
      message TEXT NOT NULL,
      occurred_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_source_jobs_batch ON source_jobs(batch_id);
    CREATE INDEX IF NOT EXISTS idx_source_jobs_status ON source_jobs(status);
    CREATE INDEX IF NOT EXISTS idx_business_sources_biz ON business_sources(business_id);
    CREATE INDEX IF NOT EXISTS idx_business_sources_ext ON business_sources(source, source_record_id);
  `);

  // Safe migrations for existing data/buildly.db files
  ensureColumn(db, 'businesses', 'opening_hours', 'TEXT');
  ensureColumn(db, 'businesses', 'latitude', 'REAL');
  ensureColumn(db, 'businesses', 'longitude', 'REAL');
  ensureColumn(db, 'businesses', 'socials', 'TEXT');
  ensureColumn(db, 'businesses', 'maps_url', 'TEXT');
  ensureColumn(db, 'businesses', 'place_id', 'TEXT');
  ensureColumn(db, 'businesses', 'country', 'TEXT');
  ensureColumn(db, 'businesses', 'description', 'TEXT');
  ensureColumn(db, 'businesses', 'seller_type', 'TEXT');
  ensureColumn(db, 'businesses', 'listing_type', 'TEXT');
  ensureColumn(db, 'businesses', 'discovered_at', 'TEXT');
  ensureColumn(db, 'businesses', 'last_seen_at', 'TEXT');
  ensureColumn(db, 'businesses', 'verification_status', "TEXT DEFAULT 'not_verified'");
  ensureColumn(db, 'businesses', 'field_provenance_json', "TEXT DEFAULT '{}'");

  dbInstance = db;
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}
