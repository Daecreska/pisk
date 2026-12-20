import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import type { DatabaseSync } from 'node:sqlite';
import { validatePublicHttpUrl } from './auditor.ts';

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
  'GOOGLE_PLACES_API_KEY',
  'TWOGIS_API_KEY',
  'YANDEX_MAPS_API_KEY',
  'AVITO_CLIENT_ID',
  'AVITO_CLIENT_SECRET',
  'VK_ACCESS_TOKEN',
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
  unreadable?: boolean;
  error?: string;
}

const PLACEHOLDER_VALUES = new Set([
  '',
  'MY_GEMINI_API_KEY',
  'MY_APP_URL',
  'YOUR_API_KEY',
  'YOUR_GEMINI_API_KEY',
  'YOUR_GROQ_API_KEY',
  'API_KEY',
  'REPLACE_ME',
  'CHANGEME',
  'TODO',
  'NONE',
  'NULL',
  'TEST',
  'DEMO',
  'EXAMPLE',
]);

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

export function validateSecretFormatSync(keyName: SupportedSecretKey, rawValue: string): string {
  const clean = rawValue.trim();
  if (!clean) {
    throw new Error(`${keyName}: значение не может быть пустым.`);
  }
  if (PLACEHOLDER_VALUES.has(clean) || PLACEHOLDER_VALUES.has(clean.toUpperCase())) {
    throw new Error(`${keyName}: укажите реальный ключ вместо демонстрационного плейсхолдера.`);
  }

  if (keyName === 'OLLAMA_BASE_URL' || keyName === 'OUTBOUND_WEBHOOK_URL') {
    if (/\s/.test(clean)) {
      throw new Error(`${keyName}: URL не должен содержать пробелы или переносы строк.`);
    }
    let parsed: URL;
    try {
      parsed = new URL(clean);
    } catch {
      throw new Error(`${keyName}: некорректный URL (ожидается http:// или https://).`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`${keyName}: поддерживаются только протоколы http:// и https://.`);
    }
    return parsed.toString().replace(/\/$/, '');
  }

  if (/[^\x21-\x7E]/.test(clean)) {
    throw new Error(
      `${keyName}: допускаются только печатные ASCII-символы без пробелов, переносов строк и кириллицы.`,
    );
  }

  try {
    new Headers({ Authorization: `Bearer ${clean}` });
  } catch {
    throw new Error(`${keyName}: содержит недопустимые символы для HTTP-заголовков.`);
  }

  switch (keyName) {
    case 'GEMINI_API_KEY':
      if (!/^(?:AIza|AQ\.)[0-9A-Za-z._-]{20,}$/.test(clean)) {
        throw new Error(
          'GEMINI_API_KEY должен начинаться с "AIza" или "AQ." и содержать не менее 24 символов ASCII.',
        );
      }
      break;
    case 'GROQ_API_KEY':
      if (!/^gsk_[0-9A-Za-z_-]{20,}$/.test(clean)) {
        throw new Error('GROQ_API_KEY должен начинаться с "gsk_" и содержать не менее 24 символов ASCII.');
      }
      break;
    case 'OPENROUTER_API_KEY':
      if (!/^sk-or-v1-[0-9A-Za-z_-]{20,}$/.test(clean)) {
        throw new Error('OPENROUTER_API_KEY должен начинаться с "sk-or-v1-" и содержать не менее 29 символов ASCII.');
      }
      break;
    case 'JINA_API_KEY':
      if (!/^jina_[0-9A-Za-z_-]{16,}$/.test(clean)) {
        throw new Error('JINA_API_KEY должен начинаться с "jina_" и содержать не менее 21 символа ASCII.');
      }
      break;
    case 'PAGESPEED_API_KEY':
    case 'SERPER_API_KEY':
    case 'HUNTER_API_KEY':
    case 'GOOGLE_PLACES_API_KEY':
    case 'TWOGIS_API_KEY':
    case 'YANDEX_MAPS_API_KEY':
      if (!/^[0-9A-Za-z_-]{16,}$/.test(clean)) {
        throw new Error(`${keyName} должен состоять из латинских букв, цифр, "_" или "-" (от 16 символов).`);
      }
      break;
    case 'AVITO_CLIENT_ID':
    case 'AVITO_CLIENT_SECRET':
      if (!/^[0-9A-Za-z_-]{8,}$/.test(clean)) {
        throw new Error(`${keyName} должен состоять из латинских букв, цифр, "_" или "-" (от 8 символов).`);
      }
      break;
    case 'VK_ACCESS_TOKEN':
      if (!/^[0-9A-Za-z._-]{16,}$/.test(clean)) {
        throw new Error('VK_ACCESS_TOKEN должен содержать не менее 16 ASCII-символов (латиница, цифры, ".", "_", "-").');
      }
      break;
    case 'FOURSQUARE_API_KEY':
      if (!/^[\x21-\x7E]{20,}$/.test(clean)) {
        throw new Error('FOURSQUARE_API_KEY должен содержать не менее 20 печатных ASCII-символов без пробелов.');
      }
      break;
    case 'TELEGRAM_BOT_TOKEN':
      if (!/^\d{6,15}:[A-Za-z0-9_-]{25,60}$/.test(clean)) {
        throw new Error('TELEGRAM_BOT_TOKEN должен соответствовать формату <digits>:<token> (например 123456:ABC-DEF...).');
      }
      break;
    case 'TELEGRAM_CHAT_ID':
      if (!/^(?:-?\d{5,20}|@[A-Za-z0-9_]{5,32})$/.test(clean)) {
        throw new Error('TELEGRAM_CHAT_ID должен быть числовым ID (например -1001234567890) или @username.');
      }
      break;
  }

  return clean;
}

export async function validateSecretFormat(keyName: SupportedSecretKey, rawValue: string): Promise<string> {
  const clean = validateSecretFormatSync(keyName, rawValue);
  if (keyName === 'OUTBOUND_WEBHOOK_URL') {
    await validatePublicHttpUrl(clean);
  }
  return clean;
}

export async function verifySecretConnection(keyName: SupportedSecretKey, rawValue: string): Promise<string> {
  const clean = await validateSecretFormat(keyName, rawValue);

  if (keyName === 'GROQ_API_KEY') {
    let res: Response;
    try {
      res = await fetch('https://api.groq.com/openai/v1/models', {
        headers: {
          Authorization: `Bearer ${clean}`,
          Accept: 'application/json',
          'User-Agent': 'LeadHunter/1.0',
        },
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      throw new Error(`Не удалось проверить GROQ_API_KEY: ${err instanceof Error ? err.message : 'network error'}`);
    }
    if (!res.ok) {
      const bodyText = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim();
      const snippet = bodyText.slice(0, 180);
      if (res.status === 403) {
        const isCloudflare1010 = /1010|browser_signature_banned|cloudflare/i.test(bodyText);
        const hint = isCloudflare1010
          ? 'Блокировка Cloudflare / WAF (проверьте сеть, VPN/прокси или User-Agent).'
          : 'HTTP 403 от Groq обычно означает блокировку по региону/IP (нужен прокси/VPN для Node.js-сервера, не только в браузере) или ограничение доступа у проекта.';
        throw new Error(
          `Groq вернул HTTP 403 (доступ запрещён). ${hint}${snippet ? ` Ответ: ${snippet}` : ''}`,
        );
      }
      throw new Error(
        `Groq отклонил API-ключ (HTTP ${res.status}). Проверьте правильность ключа.${snippet ? ` Ответ: ${snippet}` : ''}`,
      );
    }
    return clean;
  }

  if (keyName === 'OPENROUTER_API_KEY') {
    let res: Response;
    try {
      res = await fetch('https://openrouter.ai/api/v1/auth/key', {
        headers: { Authorization: `Bearer ${clean}` },
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      throw new Error(`Не удалось проверить OPENROUTER_API_KEY: ${err instanceof Error ? err.message : 'network error'}`);
    }
    if (!res.ok) {
      throw new Error(`OpenRouter отклонил API-ключ (HTTP ${res.status}). Проверьте правильность ключа.`);
    }
    return clean;
  }

  if (keyName === 'GEMINI_API_KEY') {
    let res: Response;
    try {
      res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
        headers: {
          'x-goog-api-key': clean,
          Accept: 'application/json',
          'User-Agent': 'LeadHunter/1.0',
        },
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      throw new Error(`Не удалось проверить GEMINI_API_KEY: ${err instanceof Error ? err.message : 'network error'}`);
    }
    if (!res.ok) {
      const bodyText = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim();
      const snippet = bodyText.slice(0, 180);
      if (res.status === 403) {
        throw new Error(
          `Google Gemini вернул HTTP 403 (доступ запрещён). Проверьте доступность API для вашего региона/IP и права ключа в проекте.${snippet ? ` Ответ: ${snippet}` : ''}`,
        );
      }
      throw new Error(
        `Google Gemini отклонил API-ключ (HTTP ${res.status}). Проверьте правильность ключа.${snippet ? ` Ответ: ${snippet}` : ''}`,
      );
    }
    return clean;
  }

  if (keyName === 'OLLAMA_BASE_URL') {
    let res: Response;
    try {
      res = await fetch(`${clean}/api/tags`, { signal: AbortSignal.timeout(4000) });
    } catch {
      throw new Error(`Ollama недоступна по адресу ${clean}. Убедитесь, что локальный сервер Ollama запущен.`);
    }
    if (!res.ok) {
      throw new Error(`Ollama по адресу ${clean} вернула HTTP ${res.status}.`);
    }
    return clean;
  }

  if (keyName === 'TELEGRAM_BOT_TOKEN') {
    let res: Response;
    try {
      res = await fetch(`https://api.telegram.org/bot${clean}/getMe`, {
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      throw new Error(`Не удалось проверить TELEGRAM_BOT_TOKEN: ${err instanceof Error ? err.message : 'network error'}`);
    }
    const data = (await res.json().catch(() => null)) as { ok?: boolean; description?: string } | null;
    if (!res.ok || !data?.ok) {
      throw new Error(`Telegram отклонил Bot Token: ${data?.description || `HTTP ${res.status}`}`);
    }
    return clean;
  }

  if (keyName === 'HUNTER_API_KEY') {
    let res: Response;
    try {
      res = await fetch(`https://api.hunter.io/v2/account?api_key=${encodeURIComponent(clean)}`, {
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      throw new Error(`Не удалось проверить HUNTER_API_KEY: ${err instanceof Error ? err.message : 'network error'}`);
    }
    if (!res.ok) {
      throw new Error(`Hunter.io отклонил API-ключ (HTTP ${res.status}). Проверьте правильность ключа.`);
    }
    return clean;
  }

  return clean;
}

function isUsableSecretValue(keyName: SupportedSecretKey, value: string): boolean {
  try {
    validateSecretFormatSync(keyName, value);
    return true;
  } catch {
    return false;
  }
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
    const raw = fs.readFileSync(keyPath, 'utf-8').replace(/^\uFEFF/, '').trim();
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
    console.warn(`[secrets] Existing master key file at ${path.basename(keyPath)} has invalid format; regenerating.`);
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
  const trimmed = plaintext.trim();
  if (!trimmed) {
    deleteEncryptedSecret(db, keyName);
    return getSecretStatus(db, keyName);
  }

  const clean = validateSecretFormatSync(keyName, trimmed);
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
      if (isUsableSecretValue(keyName, decrypted)) {
        return keyName === 'OLLAMA_BASE_URL' || keyName === 'OUTBOUND_WEBHOOK_URL'
          ? validateSecretFormatSync(keyName, decrypted)
          : decrypted;
      }
    } catch {
      // If master key changed, record unreadable, or legacy invalid value exists, fall back safely
    }
  }

  const envVal = process.env[keyName]?.trim() ?? '';
  if (!isUsableSecretValue(keyName, envVal)) {
    return null;
  }
  return keyName === 'OLLAMA_BASE_URL' || keyName === 'OUTBOUND_WEBHOOK_URL'
    ? validateSecretFormatSync(keyName, envVal)
    : envVal;
}

export function getSecretStatus(db: DatabaseSync, keyName: SupportedSecretKey): SecretStatusItem {
  loadEnvFiles();
  const row = db
    .prepare('SELECT encrypted_value, iv, auth_tag, hint, updated_at FROM encrypted_secrets WHERE key_name = ?')
    .get(keyName) as
    | { encrypted_value: string; iv: string; auth_tag: string; hint: string; updated_at: string }
    | undefined;

  let unreadableError: string | null = null;
  if (row) {
    try {
      const decrypted = decryptValue({
        encryptedValue: row.encrypted_value,
        iv: row.iv,
        authTag: row.auth_tag,
      }).trim();
      if (isUsableSecretValue(keyName, decrypted)) {
        return {
          keyName,
          configured: true,
          masked: row.hint,
          source: 'ui',
          updatedAt: row.updated_at,
        };
      }
      unreadableError = 'Stored key format is invalid; please re-enter it.';
    } catch {
      // Legacy corrupted key or master key mismatch — surface explicitly instead of hiding as "Not set"
      unreadableError =
        'Saved key could not be decrypted (.master.key or BUILDLY_MASTER_KEY changed). Re-enter the key to replace it.';
    }
  }

  const envVal = process.env[keyName]?.trim() ?? '';
  if (isUsableSecretValue(keyName, envVal)) {
    return {
      keyName,
      configured: true,
      masked: maskSecret(envVal),
      source: 'env',
      updatedAt: null,
    };
  }

  if (unreadableError) {
    return {
      keyName,
      configured: false,
      masked: row?.hint ?? '',
      source: 'none',
      updatedAt: row?.updated_at ?? null,
      unreadable: true,
      error: unreadableError,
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
