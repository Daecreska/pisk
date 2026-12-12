const { spawnSync } = require('node:child_process');
const path = require('node:path');

const electronBinary = require('electron');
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
