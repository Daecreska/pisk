import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import { getSecret, type SupportedSecretKey } from '../secrets.ts';

const execFileAsync = promisify(execFile);

export interface RuntimeDiagnostics {
  checkedAt: string;
  nodeVersion: string;
  python: {
    available: boolean;
    version: string | null;
    modules: {
      playwright: boolean;
      parser_2gis: boolean;
      avito_sdk: boolean;
      vk_api: boolean;
      chat_miner: boolean;
    };
  };
  chromium: {
    available: boolean;
    executablePath: string | null;
    estimatedFootprintNote: string;
  };
  secretsStatus: {
    googlePlacesConfigured: boolean;
    twoGisApiConfigured: boolean;
    yandexMapsApiConfigured: boolean;
    avitoApiConfigured: boolean;
    vkTokenConfigured: boolean;
    geminiConfigured: boolean;
    groqConfigured: boolean;
  };
  geoleadscraper: {
    backendUrl: string;
    backendReachable: boolean;
    mcpScriptPresent: boolean;
  };
}

let cachedBinaryCheck: {
  checkedAtMs: number;
  pythonVersion: string | null;
  modules: RuntimeDiagnostics['python']['modules'];
  chromiumPath: string | null;
} | null = null;

export async function findPythonExecutable(): Promise<{ bin: string; version: string } | null> {
  const candidates = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'];
  for (const bin of candidates) {
    try {
      const args = bin === 'py' ? ['-3', '--version'] : ['--version'];
      const { stdout, stderr } = await execFileAsync(bin, args, { timeout: 2000 });
      const ver = (stdout || stderr).trim();
      if (ver) return { bin, version: ver };
    } catch {
      // not found
    }
  }
  return null;
}

async function checkPythonModule(pythonBin: string, modName: string): Promise<boolean> {
  try {
    const args = pythonBin === 'py' ? ['-3', '-c', `import ${modName}`] : ['-c', `import ${modName}`];
    await execFileAsync(pythonBin, args, { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

export function identifyBrowserName(executablePath: string): string {
  const lower = executablePath.toLowerCase();
  if (lower.includes('brave')) return 'Brave';
  if (lower.includes('msedge') || lower.includes('edge')) return 'Microsoft Edge';
  if (lower.includes('chrome')) return 'Google Chrome';
  return 'Chromium';
}

export async function detectChromiumBinary(): Promise<string | null> {
  const envPath = process.env.CHROME_PATH || process.env.PUPPETEER_EXECUTABLE_PATH;
  if (envPath && fs.existsSync(envPath)) return envPath;

  const localAppData = process.env.LOCALAPPDATA || '';
  const fixed = [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/brave-browser',
    '/usr/bin/brave',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    'C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    localAppData ? path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') : '',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    localAppData ? path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const p of fixed) {
    if (fs.existsSync(p)) return p;
  }

  const lookupCmd = process.platform === 'win32' ? 'where' : 'which';
  const bins =
    process.platform === 'win32'
      ? ['brave.exe', 'chrome.exe', 'msedge.exe']
      : ['brave-browser', 'brave', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
  for (const bin of bins) {
    try {
      const { stdout } = await execFileAsync(lookupCmd, [bin], { timeout: 1500 });
      const resolved = stdout.split(/\r?\n/)[0]?.trim();
      if (resolved && fs.existsSync(resolved)) return resolved;
    } catch {
      // missing
    }
  }
  return null;
}

export async function getRuntimeDiagnostics(
  db: DatabaseSync,
  forceRefresh = false,
): Promise<RuntimeDiagnostics> {
  const nowMs = Date.now();
  if (!cachedBinaryCheck || forceRefresh || nowMs - cachedBinaryCheck.checkedAtMs > 30_000) {
    const py = await findPythonExecutable();
    const pythonVersion = py?.version ?? null;

    const [playwright, parser2gis, avitoSdk, vkApi, chatMiner, chromiumPath] = await Promise.all([
      py ? checkPythonModule(py.bin, 'playwright') : Promise.resolve(false),
      py ? checkPythonModule(py.bin, 'parser_2gis') : Promise.resolve(false),
      py ? checkPythonModule(py.bin, 'avito_sdk') : Promise.resolve(false),
      py ? checkPythonModule(py.bin, 'vk_api') : Promise.resolve(false),
      py ? checkPythonModule(py.bin, 'chatminer') : Promise.resolve(false),
      detectChromiumBinary(),
    ]);

    cachedBinaryCheck = {
      checkedAtMs: nowMs,
      pythonVersion,
      modules: {
        playwright,
        parser_2gis: parser2gis,
        avito_sdk: avitoSdk,
        vk_api: vkApi,
        chat_miner: chatMiner,
      },
      chromiumPath,
    };
  }

  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = 'geoleadscraper_backend_url'")
    .get() as { value: string } | undefined;
  const backendUrl = (row?.value || process.env.GEOLEADSCRAPER_API_URL || 'http://localhost:5050')
    .trim()
    .replace(/\/$/, '');

  let backendReachable = false;
  try {
    const res = await fetch(`${backendUrl}/`, { signal: AbortSignal.timeout(1800) });
    backendReachable = res.ok;
  } catch {
    backendReachable = false;
  }

  const resDir = process.env.LEADHUNTER_RESOURCES_DIR?.trim() || '';
  const mcpScriptPresent =
    (resDir ? fs.existsSync(path.join(resDir, 'geoleadscraper-mcp.mjs')) : false) ||
    fs.existsSync(path.resolve(process.cwd(), 'server', 'geoleadscraper-mcp.mjs'));

  const hasKey = (name: SupportedSecretKey): boolean => {
    return Boolean(getSecret(db, name));
  };

  return {
    checkedAt: new Date().toISOString(),
    nodeVersion: process.version,
    python: {
      available: Boolean(cachedBinaryCheck.pythonVersion),
      version: cachedBinaryCheck.pythonVersion,
      modules: cachedBinaryCheck.modules,
    },
    chromium: {
      available: Boolean(cachedBinaryCheck.chromiumPath),
      executablePath: cachedBinaryCheck.chromiumPath,
      estimatedFootprintNote:
        'Headless Chromium adds ~350-450 MB on disk when installed. Official REST APIs (Google Places, 2GIS Catalog, Yandex Geosearch, VK API, Avito API) run natively in Node.js with zero browser overhead.',
    },
    secretsStatus: {
      googlePlacesConfigured: hasKey('GOOGLE_PLACES_API_KEY'),
      twoGisApiConfigured: hasKey('TWOGIS_API_KEY'),
      yandexMapsApiConfigured: hasKey('YANDEX_MAPS_API_KEY'),
      avitoApiConfigured: hasKey('AVITO_CLIENT_ID') && hasKey('AVITO_CLIENT_SECRET'),
      vkTokenConfigured: hasKey('VK_ACCESS_TOKEN'),
      geminiConfigured: hasKey('GEMINI_API_KEY'),
      groqConfigured: hasKey('GROQ_API_KEY'),
    },
    geoleadscraper: {
      backendUrl,
      backendReachable,
      mcpScriptPresent,
    },
  };
}
