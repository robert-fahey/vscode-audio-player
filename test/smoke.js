// Smoke test run inside VS Code via --extensionTestsPath.
// Opens each test file in the Audio Player and waits for the webview to report
// that metadata loaded, the waveform decoded, and the media element decoded data after a seek to 60%.
// (Actual play() needs a user click inside the webview, so it isn't automated.)
'use strict';

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

const FILES = ['test.flac', 'test.wav', 'test-float.wav', 'test.mp3', 'cbr-id3v23.mp3', 'mono-v24.mp3', 'info.wav'];

async function run() {
  const logFile = process.env.AUDIO_PLAYER_TEST_LOG;
  const dir = path.join(__dirname, '..', 'test-audio');
  const failures = [];
  for (const f of FILES) {
    await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(path.join(dir, f)), 'audioPlayer.player');
    const ok = await waitFor(() => {
      const log = fs.readFileSync(logFile, 'utf8');
      const mine = log.split('\n').filter((l) => l.startsWith(f + ' '));
      if (mine.some((l) => l.includes('ERROR') || l.includes('waveform failed'))) return 'fail';
      const done = mine.some((l) => /seeked t=\S+ readyState=[2-4]/.test(l)) && mine.some((l) => l.includes(' waveform ok'));
      return done ? 'ok' : null;
    }, 20000);
    fs.appendFileSync(logFile, `RESULT ${f} ${ok || 'timeout'}\n`);
    if (ok !== 'ok') failures.push(f);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  }
  if (failures.length) throw new Error('Failed: ' + failures.join(', '));
}

async function waitFor(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = fn();
    if (r) return r;
    await new Promise((res) => setTimeout(res, 250));
  }
  return null;
}

module.exports = { run };
