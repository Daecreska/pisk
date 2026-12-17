import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import type { DatabaseSync } from 'node:sqlite';

export const SUPPORTED_SECRET_KEYS = [
  'GEMINI_API_KEY',
  'GROQ_API_KEY',
  'OPENROUTER_API_KEY',
  'OLLAMA_BASE_URL',
  'PAGESPEED_API_KEY',
  'JINA_API_KEY',
  'SERPER_API_KEY',
  'FOURSQUARE_API_KEY',
  'HUNTER_API_KEY',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  'OUTBOUND_WEBHOOK_URL',
] as const;

export type SupportedSecretKey = (typeof SUPPORTED_SECRET_KEYS)[number];

export interface SecretStatusItem {
  keyName: SupportedSecretKey;
  configured: boolean;
  masked: string;
  source: 'ui' | 'env' | 'none';
  updatedAt: string | null;
}

const PLACEHOLDER_VALUES = new Set(['MY_GEMINI_API_KEY', 'MY_APP_URL', '']);

let envInitialized = false;

export function loadEnvFiles(force = false): void {
  if (envInitialized && !force) return;
  const appRoot = process.env.LEADHUNTER_APP_ROOT ? path.resolve(process.env.LEADHUNTER_APP_ROOT) : process.cwd();
  const candidates = [
    { filePath: path.resolve(appRoot, '.env'), override: force },
    { filePath: path.resolve(process.cwd(), '.env'), override: force },
    { filePath: path.resolve(process.cwd(), '.env.local'), override: true },
  ];
  if (process.env.LEADHUNTER_USER_ENV) {
    candidates.push({ filePath: path.resolve(process.env.LEADHUNTER_USER_ENV), override: true });
  }

  for (const item of candidates) {
    if (fs.existsSync(item.filePath)) {
      dotenv.config({ path: item.filePath, override: item.override });
    }
  }
  envInitialized = true;
}

export function isSupportedSecretKey(key: string): key is SupportedSecretKey {
  return (SUPPORTED_SECRET_KEYS as readonly string[]).includes(key);
}

function getMasterKeyPath(): string {
  if (process.env.BUILDLY_MASTER_KEY_PATH) {
    return path.resolve(process.env.BUILDLY_MASTER_KEY_PATH);
  }
  if (process.env.BUILDLY_DB_PATH) {
    return path.join(path.dirname(path.resolve(process.env.BUILDLY_DB_PATH)), '.master.key');
  }
  return path.resolve(process.cwd(), 'data', '.master.key');
}

function resolveMasterKey(): Buffer {
  loadEnvFiles();
  const envKey = process.env.BUILDLY_MASTER_KEY?.trim();
  if (envKey) {
    if (/^[0-9a-fA-F]{64}$/.test(envKey)) {
      return Buffer.from(envKey, 'hex');
    }
    const base64Buf = Buffer.from(envKey, 'base64');
    if (base64Buf.length === 32) {
      return base64Buf;
    }
    return crypto.createHash('sha256').update(envKey).digest();
  }

  const keyPath = getMasterKeyPath();
  const dir = path.dirname(keyPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, 'utf-8').trim();
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
  }

  const generated = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, generated.toString('hex'), { mode: 0o600 });
  try {
    fs.chmodSync(keyPath, 0o600);
  } catch {
    // ignore on filesystems without POSIX permissions
  }
  return generated;
}

export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 2)}...${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

export function encryptValue(plaintext: string): {
  encryptedValue: string;
  iv: string;
  authTag: string;
  hint: string;
} {
  const key = resolveMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf-8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encryptedValue: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    hint: maskSecret(plaintext),
  };
}

export function decryptValue(payload: {
  encryptedValue: string;
  iv: string;
  authTag: string;
}): string {
  const key = resolveMasterKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(payload.iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(payload.authTag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.encryptedValue, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf-8');
}

export function setEncryptedSecret(
  db: DatabaseSync,
  keyName: SupportedSecretKey,
  plaintext: string,
): SecretStatusItem {
  const clean = plaintext.trim();
  if (!clean) {
    deleteEncryptedSecret(db, keyName);
    return getSecretStatus(db, keyName);
  }

  const enc = encryptValue(clean);
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO encrypted_secrets (key_name, encrypted_value, iv, auth_tag, hint, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(key_name) DO UPDATE SET
      encrypted_value = excluded.encrypted_value,
      iv = excluded.iv,
      auth_tag = excluded.auth_tag,
      hint = excluded.hint,
      updated_at = excluded.updated_at
  `).run(keyName, enc.encryptedValue, enc.iv, enc.authTag, enc.hint, now);

  return {
    keyName,
    configured: true,
    masked: enc.hint,
    source: 'ui',
    updatedAt: now,
  };
}

export function deleteEncryptedSecret(db: DatabaseSync, keyName: SupportedSecretKey): void {
  db.prepare('DELETE FROM encrypted_secrets WHERE key_name = ?').run(keyName);
}

export function getSecret(db: DatabaseSync, keyName: SupportedSecretKey): string | null {
  loadEnvFiles();
  const row = db
    .prepare('SELECT encrypted_value, iv, auth_tag FROM encrypted_secrets WHERE key_name = ?')
    .get(keyName) as { encrypted_value: string; iv: string; auth_tag: string } | undefined;

  if (row) {
    try {
      const decrypted = decryptValue({
        encryptedValue: row.encrypted_value,
        iv: row.iv,
        authTag: row.auth_tag,
      }).trim();
      if (decrypted && !PLACEHOLDER_VALUES.has(decrypted)) {
        return decrypted;
      }
    } catch {
      // If master key changed or record unreadable, fall back safely to process.env
    }
  }

  const envVal = process.env[keyName]?.trim() ?? '';
  if (!envVal || PLACEHOLDER_VALUES.has(envVal)) {
    return null;
  }
  return envVal;
}

export function getSecretStatus(db: DatabaseSync, keyName: SupportedSecretKey): SecretStatusItem {
  loadEnvFiles();
  const row = db
    .prepare('SELECT hint, updated_at FROM encrypted_secrets WHERE key_name = ?')
    .get(keyName) as { hint: string; updated_at: string } | undefined;

  if (row) {
    return {
      keyName,
      configured: true,
      masked: row.hint,
      source: 'ui',
      updatedAt: row.updated_at,
    };
  }

  const envVal = process.env[keyName]?.trim() ?? '';
  if (envVal && !PLACEHOLDER_VALUES.has(envVal)) {
    return {
      keyName,
      configured: true,
      masked: maskSecret(envVal),
      source: 'env',
      updatedAt: null,
    };
  }

  return {
    keyName,
    configured: false,
    masked: '',
    source: 'none',
    updatedAt: null,
  };
}

export function listSecretsStatus(db: DatabaseSync): SecretStatusItem[] {
  return SUPPORTED_SECRET_KEYS.map((key) => getSecretStatus(db, key));
}
