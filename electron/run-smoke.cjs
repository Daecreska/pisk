const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

let electronBinary;
try {
  electronBinary = require('electron');
} catch (err) {
  console.error(
    'Electron package binary could not be resolved:',
    err instanceof Error ? err.message : String(err),
  );
  console.error('Run "node node_modules/electron/install.js" to download the Electron runtime binary.');
  process.exit(1);
}

if (!electronBinary || !fs.existsSync(electronBinary)) {
  console.error(`Electron binary not found at: ${electronBinary}`);
  console.error('Run "node node_modules/electron/install.js" to download the Electron runtime binary.');
  process.exit(1);
}

const smokeScript = path.resolve(__dirname, 'smoke-check.mjs');

const result = spawnSync(electronBinary, [smokeScript], {
  encoding: 'utf8',
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
  },
});

if (result.stdout) {
  process.stdout.write(result.stdout);
}
if (result.stderr) {
  process.stderr.write(result.stderr);
}
if (result.error) {
  console.error('Failed to spawn Electron smoke check:', result.error);
  process.exit(1);
}
if (result.status !== 0) {
  console.error(`Electron smoke check exited with code ${result.status}`);
  process.exit(result.status ?? 1);
}
