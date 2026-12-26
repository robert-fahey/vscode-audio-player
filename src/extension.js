'use strict';

const vscode = require('vscode');
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const { readMetadata } = require('./metadata');

const VIEW_TYPE = 'audioPlayer.player';

/** @type {vscode.OutputChannel} */
let log;

function activate(context) {
  log = vscode.window.createOutputChannel('Audio Player');
  context.subscriptions.push(
    log,
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, new AudioEditorProvider(context), {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    }),
    vscode.commands.registerCommand('audioPlayer.open', (uri) => {
      uri = uri || vscode.window.activeTextEditor?.document.uri;
      if (uri) vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE);
    })
  );
}

class AudioEditorProvider {
  constructor(context) {
    this.context = context;
    /** @type {Set<vscode.WebviewPanel>} */
    this.panels = new Set();
  }

  openCustomDocument(uri) {
    return { uri, dispose() {} };
  }

  async resolveCustomEditor(document, panel) {
    const { uri } = document;
    const mediaRoot = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [mediaRoot, vscode.Uri.joinPath(uri, '..')],
    };

    // Pause other players when this one starts, so two files never play over each other.
    this.panels.add(panel);
    panel.onDidDispose(() => this.panels.delete(panel));

    const cfg = vscode.workspace.getConfiguration('audioPlayer');
    let meta = { tags: {} };
    if (uri.scheme === 'file') {
      try {
        meta = await readMetadata(uri.fsPath);
      } catch (err) {
        log.appendLine(`metadata failed for ${uri.fsPath}: ${err}`);
      }
    }

    panel.webview.html = this.html(panel.webview, mediaRoot, {
      src: panel.webview.asWebviewUri(uri).toString(),
      name: path.basename(uri.path),
      ext: path.extname(uri.path).slice(1).toLowerCase(),
      meta,
      // Test-only: lets the smoke test check decoding by seeking.
      testMode: !!process.env.AUDIO_PLAYER_TEST_LOG,
      volume: cfg.get('volume', 0.8),
    });

    panel.webview.onDidReceiveMessage((msg) => {
      switch (msg.type) {
        case 'playing':
          for (const other of this.panels) {
            if (other !== panel) other.webview.postMessage({ type: 'pause' });
          }
          break;
        case 'status':
          log.appendLine(`[${path.basename(uri.path)}] ${msg.text}`);
          testLog(`${path.basename(uri.path)} ${msg.text}`);
          break;
        case 'error':
          log.appendLine(`[${path.basename(uri.path)}] ERROR ${msg.text}`);
          testLog(`${path.basename(uri.path)} ERROR ${msg.text}`);
          break;
        case 'reveal':
          vscode.commands.executeCommand('revealFileInOS', uri);
          break;
      }
    });

    // Space bar should work as soon as the editor is shown.
    panel.onDidChangeViewState((e) => {
      if (e.webviewPanel.active) panel.webview.postMessage({ type: 'focus' });
    });
  }

  html(webview, mediaRoot, init) {
    const nonce = crypto.randomBytes(16).toString('base64');
    const res = (f) => webview.asWebviewUri(vscode.Uri.joinPath(mediaRoot, f));
    const csp = [
      `default-src 'none'`,
      `img-src ${webview.cspSource} data:`,
      `media-src ${webview.cspSource} blob:`,
      `connect-src ${webview.cspSource}`,
      `style-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');
    // JSON in a <script type="application/json"> block: escape "<" so tag text can't close it.
    const initJson = JSON.stringify(init).replace(/</g, '\\u003c');
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${res('player.css')}">
<title>Audio Player</title>
</head>
<body>
<script id="init" type="application/json">${initJson}</script>
<main class="player" tabindex="0">
  <header class="head">
    <div class="title-block">
      <h1 id="title"></h1>
      <div id="subtitle" class="subtitle"></div>
    </div>
    <div id="badges" class="badges"></div>
  </header>

  <section class="wave-wrap" id="waveWrap" aria-label="Waveform. Click or drag to seek.">
    <canvas id="wave"></canvas>
    <div id="hover" class="hover-time" hidden></div>
    <div id="waveStatus" class="wave-status">Loading waveform…</div>
  </section>

  <div class="times">
    <span id="cur">0:00.0</span>
    <span id="dur">--:--</span>
  </div>

  <section class="controls">
    <button id="back" class="icon" title="Back 5 s (←)" aria-label="Back 5 seconds">
      <svg viewBox="0 0 24 24"><path d="M11 18V6l-8.5 6 8.5 6zm.5-6 8.5 6V6l-8.5 6z"/></svg>
    </button>
    <button id="play" class="icon play" title="Play / pause (Space)" aria-label="Play">
      <svg class="i-play" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
      <svg class="i-pause" viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
    </button>
    <button id="fwd" class="icon" title="Forward 5 s (→)" aria-label="Forward 5 seconds">
      <svg viewBox="0 0 24 24"><path d="M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z"/></svg>
    </button>
    <button id="loop" class="icon toggle" title="Loop (L)" aria-label="Loop" aria-pressed="false">
      <svg viewBox="0 0 24 24"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/></svg>
    </button>

    <div class="spacer"></div>

    <label class="rate" title="Playback speed ([ and ])">
      <select id="rate" aria-label="Playback speed">
        <option value="0.5">0.5×</option>
        <option value="0.75">0.75×</option>
        <option value="1" selected>1×</option>
        <option value="1.25">1.25×</option>
        <option value="1.5">1.5×</option>
        <option value="2">2×</option>
      </select>
    </label>

    <button id="mute" class="icon" title="Mute (M)" aria-label="Mute">
      <svg class="i-vol" viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>
      <svg class="i-muted" viewBox="0 0 24 24"><path d="M16.5 12A4.5 4.5 0 0 0 14 8v2.2l2.5 2.5V12zM19 12a7 7 0 0 1-.6 2.8l1.5 1.5A9 9 0 0 0 14 3.2v2.1a7 7 0 0 1 5 6.7zM4.3 3 3 4.3 7.7 9H3v6h4l5 5v-6.7l4.3 4.3a7 7 0 0 1-2.3 1.2v2.1a9 9 0 0 0 3.7-1.8l2 2 1.3-1.3L4.3 3zM12 4 9.9 6.1 12 8.2V4z"/></svg>
    </button>
    <input id="vol" type="range" min="0" max="1" step="0.01" aria-label="Volume" title="Volume (↑ / ↓)">
  </section>

  <dl id="details" class="details"></dl>
  <div id="error" class="error" hidden></div>
  <p class="keys">Space play/pause · ← → 5 s · Shift+← → 1 s · Home/End · 0–9 jump · L loop · M mute · [ ] speed</p>
  <audio id="audio" preload="auto"></audio>
</main>
<script nonce="${nonce}" src="${res('player.js')}"></script>
</body>
</html>`;
  }
}

// Used by the smoke test only: set AUDIO_PLAYER_TEST_LOG to a file path.
function testLog(line) {
  const file = process.env.AUDIO_PLAYER_TEST_LOG;
  if (file) fs.appendFileSync(file, line + '\n');
}

function deactivate() {}

module.exports = { activate, deactivate };
