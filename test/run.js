// Downloads a separate VS Code build and runs test/smoke.js inside it.
// Usage: npm run fixtures && npm install --no-save @vscode/test-electron && npm test
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { runTests, downloadAndUnzipVSCode } = require('@vscode/test-electron');

(async () => {
  const root = path.resolve(__dirname, '..');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-'));
  const settings = path.join(tmp, 'ud', 'User');
  fs.mkdirSync(settings, { recursive: true });
  fs.writeFileSync(path.join(settings, 'settings.json'), JSON.stringify({
    'audioPlayer.volume': 0,
    'workbench.startupEditor': 'none', 'security.workspace.trust.enabled': false, 'update.mode': 'none',
  }));
  const log = path.join(tmp, 'log.txt');
  fs.writeFileSync(log, '');
  try {
    await runTests({
      extensionDevelopmentPath: root,
      vscodeExecutablePath: await findVSCode(),
      extensionTestsPath: path.join(__dirname, 'smoke.js'),
      launchArgs: ['--disable-extensions', '--user-data-dir', path.join(tmp, 'ud'), '--autoplay-policy=no-user-gesture-required'],
      extensionTestsEnv: { AUDIO_PLAYER_TEST_LOG: log },
    });
    console.log(fs.readFileSync(log, 'utf8'));
    console.log('SMOKE TEST PASSED');
  } catch (e) {
    console.log(fs.readFileSync(log, 'utf8'));
    console.error('SMOKE TEST FAILED', e);
    process.exit(1);
  }
})();

// Newer macOS builds name the binary "Code", not "Electron". test-electron
// still expects "Electron", so fix the path if needed.
async function findVSCode() {
  if (process.env.VSCODE_BIN) return process.env.VSCODE_BIN;
  const exe = await downloadAndUnzipVSCode();
  if (fs.existsSync(exe)) return exe;
  const alt = path.join(path.dirname(exe), 'Code');
  return fs.existsSync(alt) ? alt : exe;
}
