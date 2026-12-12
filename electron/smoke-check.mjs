import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const mem = new DatabaseSync(':memory:');
mem.exec('CREATE TABLE ping (id INTEGER PRIMARY KEY)');
mem.close();

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'leadhunter-smoke-'));
process.env.NODE_ENV = 'production';
process.env.LEADHUNTER_EMBEDDED = '1';
process.env.LEADHUNTER_APP_ROOT = process.cwd();
process.env.BUILDLY_DB_PATH = path.join(tmpDir, 'buildly.db');

try {
  const serverPath = path.resolve(process.cwd(), 'dist-server', 'server.mjs');
  const mod = await import(pathToFileURL(serverPath).href);
  const handle = await mod.startServer({ port: 0, host: '127.0.0.1' });
  const res = await fetch(`http://127.0.0.1:${handle.port}/api/dashboard`);
  if (!res.ok) {
    throw new Error(`Dashboard HTTP check failed with status ${res.status}`);
  }
  const htmlRes = await fetch(`http://127.0.0.1:${handle.port}/`);
  if (!htmlRes.ok) {
    throw new Error(`Frontend HTML check failed with status ${htmlRes.status}`);
  }
  handle.shutdown();
  console.log(`Electron desktop smoke check OK (Node ${process.versions.node}, port ${handle.port})`);
} finally {
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (cleanupErr) {
    console.warn('Smoke check temp cleanup warning:', cleanupErr instanceof Error ? cleanupErr.message : cleanupErr);
  }
}
process.exit(0);
