const { execFileSync } = require('node:child_process');
const path = require('node:path');

const electronBinary = require('electron');
const smokeScript = path.resolve(__dirname, 'smoke-check.mjs');

execFileSync(electronBinary, [smokeScript], {
  stdio: 'inherit',
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
  },
});
