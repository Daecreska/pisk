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
  `);

  // Safe migrations for existing data/buildly.db files
  ensureColumn(db, 'businesses', 'opening_hours', 'TEXT');
  ensureColumn(db, 'businesses', 'latitude', 'REAL');
  ensureColumn(db, 'businesses', 'longitude', 'REAL');
  ensureColumn(db, 'businesses', 'socials', 'TEXT');
  ensureColumn(db, 'businesses', 'maps_url', 'TEXT');
  ensureColumn(db, 'businesses', 'place_id', 'TEXT');

  dbInstance = db;
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}
