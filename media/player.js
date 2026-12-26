// @ts-check
(function () {
  'use strict';

  // @ts-ignore acquireVsCodeApi is injected by VS Code
  const vscode = acquireVsCodeApi();
  const init = JSON.parse(/** @type {HTMLElement} */ (document.getElementById('init')).textContent || '{}');
  const meta = init.meta || { tags: {} };
  const saved = vscode.getState() || {};

  const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
  const main = document.querySelector('.player');
  /** @type {HTMLAudioElement} */
  const audio = $('audio');
  /** @type {HTMLCanvasElement} */
  const canvas = $('wave');
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const waveWrap = $('waveWrap');
  const waveStatus = $('waveStatus');
  const hover = $('hover');

  const status = (text) => vscode.postMessage({ type: 'status', text });
  const fail = (text) => {
    const el = $('error');
    el.textContent = text;
    el.hidden = false;
    vscode.postMessage({ type: 'error', text });
  };

  // ---------- header & details ----------
  const tags = meta.tags || {};
  $('title').textContent = tags.title || init.name;
  $('title').title = init.name;
  $('subtitle').textContent = [tags.artist, tags.album, tags.date].filter(Boolean).join(' · ');
  document.title = init.name;

  const khz = (hz) => (hz / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' kHz';
  const badges = [
    meta.format || init.ext.toUpperCase(),
    meta.sampleRate && khz(meta.sampleRate),
    meta.bitsPerSample && `${meta.bitsPerSample}-bit`,
    meta.bitrate && `${meta.bitrate} kbps${meta.vbr ? ' VBR' : ''}`,
    meta.channels && (meta.channels === 1 ? 'Mono' : meta.channels === 2 ? 'Stereo' : `${meta.channels} ch`),
  ].filter(Boolean);
  for (const b of badges) {
    const span = document.createElement('span');
    span.className = 'badge';
    span.textContent = b;
    $('badges').appendChild(span);
  }

  function renderDetails(duration) {
    const rows = [
      ['File', init.name],
      ['Size', meta.size != null ? formatBytes(meta.size) : null],
      ['Duration', duration ? formatTime(duration, true) : null],
      ['Codec', meta.codec || meta.format],
      ['Sample rate', meta.sampleRate ? `${meta.sampleRate.toLocaleString()} Hz` : null],
      ['Bit depth', meta.bitsPerSample ? `${meta.bitsPerSample}-bit` : null],
      ['Bitrate', meta.bitrate ? `${meta.bitrate} kbps${meta.vbr ? ' (VBR)' : ''}` : null],
      ['Channels', meta.channels || null],
      ['Genre', tags.genre],
      ['BPM', tags.bpm],
      ['Key', tags.key],
      ['Track', tags.track],
    ];
    const dl = $('details');
    dl.textContent = '';
    for (const [k, v] of rows) {
      if (v == null || v === '') continue;
      const div = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = k;
      dd.textContent = String(v);
      dd.title = String(v);
      div.append(dt, dd);
      dl.appendChild(div);
    }
  }
  renderDetails(meta.duration);

  // ---------- audio element ----------
  audio.src = init.src;
  audio.volume = clamp(saved.volume ?? init.volume ?? 0.8, 0, 1);
  audio.muted = !!saved.muted;
  audio.loop = !!saved.loop;
  audio.playbackRate = saved.rate || 1;
  $('vol').value = String(audio.volume);
  $('rate').value = String(audio.playbackRate);
  syncToggles();

  const duration = () => (isFinite(audio.duration) && audio.duration > 0 ? audio.duration : meta.duration || 0);

  audio.addEventListener('loadedmetadata', () => {
    status(`loadedmetadata duration=${audio.duration.toFixed(3)}`);
    $('dur').textContent = formatTime(duration());
    renderDetails(duration());
    if (saved.time && saved.time < duration() - 0.5) audio.currentTime = saved.time;
    if (init.testMode) {
      // Smoke test: VS Code blocks play() without a click, so prove decoding by seeking instead.
      audio.addEventListener('seeked', () => status(`seeked t=${audio.currentTime.toFixed(2)} readyState=${audio.readyState}`), { once: true });
      audio.currentTime = duration() * 0.6;
    }
    draw();
  });
  audio.addEventListener('canplay', () => status('canplay'), { once: true });
  audio.addEventListener('play', () => {
    main.classList.add('playing');
    $('play').setAttribute('aria-label', 'Pause');
    vscode.postMessage({ type: 'playing' });
    loop();
  });
  audio.addEventListener('pause', () => {
    main.classList.remove('playing');
    $('play').setAttribute('aria-label', 'Play');
    save();
    draw();
  });
  audio.addEventListener('seeked', draw);
  audio.addEventListener('ended', () => { save(); draw(); });
  audio.addEventListener('timeupdate', () => {
    if (!audio.paused && audio.currentTime > 1 && !reportedProgress) {
      reportedProgress = true;
      status(`playing t=${audio.currentTime.toFixed(2)}`);
    }
  });
  let reportedProgress = false;
  audio.addEventListener('error', () => {
    const e = audio.error;
    const why = e ? ({ 1: 'aborted', 2: 'network error', 3: 'decode error', 4: 'format not supported' }[e.code] || `code ${e.code}`) : 'unknown';
    fail(`Can't play this file (${why}${e && e.message ? ': ' + e.message : ''}). ` +
      `VS Code's built-in media engine may not support this codec or bit depth.`);
  });

  function play() {
    const p = audio.play();
    if (p) p.catch((err) => { if (err.name !== 'AbortError') status(`play() rejected: ${err.name}`); });
  }
  function toggle() { audio.paused ? play() : audio.pause(); }
  function seek(t) {
    const d = duration();
    if (!d) return;
    audio.currentTime = clamp(t, 0, Math.max(0, d - 0.01));
    draw();
  }
  function setVolume(v) {
    audio.volume = clamp(v, 0, 1);
    audio.muted = false;
    $('vol').value = String(audio.volume);
    syncToggles();
    save();
  }
  function setRate(r) {
    audio.playbackRate = r;
    $('rate').value = String(r);
    save();
  }
  function syncToggles() {
    $('loop').setAttribute('aria-pressed', String(audio.loop));
    $('mute').classList.toggle('muted', audio.muted || audio.volume === 0);
  }
  function save() {
    vscode.setState({ time: audio.currentTime, volume: audio.volume, muted: audio.muted, loop: audio.loop, rate: audio.playbackRate });
  }

  $('play').addEventListener('click', toggle);
  $('back').addEventListener('click', () => seek(audio.currentTime - 5));
  $('fwd').addEventListener('click', () => seek(audio.currentTime + 5));
  $('loop').addEventListener('click', () => { audio.loop = !audio.loop; syncToggles(); save(); });
  $('mute').addEventListener('click', () => { audio.muted = !audio.muted; syncToggles(); save(); });
  $('vol').addEventListener('input', (e) => setVolume(Number(e.target.value)));
  $('rate').addEventListener('change', (e) => setRate(Number(e.target.value)));

  const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = /** @type {HTMLElement} */ (e.target).tagName;
    if (tag === 'SELECT' || (tag === 'INPUT' && e.key !== ' ')) return;
    const step = e.shiftKey ? 1 : 5;
    let handled = true;
    switch (e.key) {
      case ' ': case 'k': case 'K': toggle(); break;
      case 'ArrowLeft': case 'j': case 'J': seek(audio.currentTime - step); break;
      case 'ArrowRight': seek(audio.currentTime + step); break;
      case 'ArrowUp': setVolume(audio.volume + 0.05); break;
      case 'ArrowDown': setVolume(audio.volume - 0.05); break;
      case 'Home': seek(0); break;
      case 'End': seek(duration()); break;
      case 'l': case 'L': $('loop').click(); break;
      case 'm': case 'M': $('mute').click(); break;
      case '[': setRate(RATES[Math.max(0, RATES.indexOf(audio.playbackRate) - 1)] || 1); break;
      case ']': setRate(RATES[Math.min(RATES.length - 1, RATES.indexOf(audio.playbackRate) + 1)] || 1); break;
      default:
        if (/^[0-9]$/.test(e.key)) seek((duration() * Number(e.key)) / 10);
        else handled = false;
    }
    if (handled) {
      e.preventDefault();
      // Keep focus off buttons so Space doesn't also "click" them.
      if (tag === 'BUTTON') /** @type {HTMLElement} */ (main).focus();
    }
  });

  window.addEventListener('message', (e) => {
    const msg = e.data;
    if (msg.type === 'pause') audio.pause();
    else if (msg.type === 'focus') /** @type {HTMLElement} */ (main).focus();
  });

  // ---------- waveform ----------
  /** @type {Float32Array|null} min/max pairs, one pair per bucket */
  let peaks = null;
  const BUCKETS = 4000;
  let baseImg = /** @type {HTMLCanvasElement|null} */ (null);
  let playedImg = /** @type {HTMLCanvasElement|null} */ (null);
  let hoverX = -1;

  async function loadWaveform() {
    // Huge files would use a lot of memory to decode; skip the waveform for them.
    if (meta.size > 600 * 1024 * 1024) {
      waveStatus.textContent = 'File too large for waveform: seek bar only';
      return;
    }
    try {
      const res = await fetch(init.src);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.arrayBuffer();
      // Decode at a low sample rate: enough for drawing, far less memory than full-rate PCM.
      const off = new OfflineAudioContext(1, 1, 11025);
      const buf = await off.decodeAudioData(data);
      peaks = computePeaks(buf, BUCKETS);
      waveStatus.textContent = '';
      status(`waveform ok channels=${buf.numberOfChannels} len=${buf.duration.toFixed(3)}s`);
      if (!meta.duration) { meta.duration = buf.duration; renderDetails(duration()); $('dur').textContent = formatTime(duration()); }
      renderImages();
      draw();
    } catch (err) {
      waveStatus.textContent = 'Waveform unavailable: click to seek';
      status(`waveform failed: ${err && err.message || err}`);
      renderImages();
      draw();
    }
  }

  /** @param {AudioBuffer} buf */
  function computePeaks(buf, n) {
    const out = new Float32Array(n * 2);
    const chans = [];
    for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
    const len = buf.length;
    let globalMax = 0;
    for (let i = 0; i < n; i++) {
      const start = Math.floor((i * len) / n);
      const end = Math.max(start + 1, Math.floor(((i + 1) * len) / n));
      let lo = 0, hi = 0;
      for (const ch of chans) {
        for (let j = start; j < end && j < len; j++) {
          const v = ch[j];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      out[i * 2] = lo;
      out[i * 2 + 1] = hi;
      globalMax = Math.max(globalMax, hi, -lo);
    }
    // Normalise quiet files so the shape is still visible, but don't blow up silence.
    const scale = globalMax > 0.01 ? Math.min(1 / globalMax, 8) : 1;
    for (let i = 0; i < out.length; i++) out[i] *= scale;
    return out;
  }

  function cssVar(name, fallback) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  }

  function renderImages() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.floor(waveWrap.clientWidth * dpr));
    const h = Math.max(1, Math.floor(waveWrap.clientHeight * dpr));
    canvas.width = w;
    canvas.height = h;
    baseImg = paint(w, h, cssVar('--wave', '#858585'), dpr);
    playedImg = paint(w, h, cssVar('--wave-played', '#3794ff'), dpr);
  }

  function paint(w, h, color, dpr) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
    g.fillStyle = color;
    const mid = h / 2;
    if (!peaks) {
      g.fillRect(0, mid - dpr, w, 2 * dpr); // flat line as a seek bar
      return c;
    }
    const bar = Math.max(1, Math.round(2 * dpr));
    const gap = Math.max(1, Math.round(dpr));
    const n = peaks.length / 2;
    for (let x = 0; x < w; x += bar + gap) {
      const a = Math.floor((x / w) * n);
      const b = Math.max(a + 1, Math.floor(((x + bar + gap) / w) * n));
      let lo = 0, hi = 0;
      for (let i = a; i < b && i < n; i++) {
        if (peaks[i * 2] < lo) lo = peaks[i * 2];
        if (peaks[i * 2 + 1] > hi) hi = peaks[i * 2 + 1];
      }
      const top = mid - hi * mid * 0.92;
      const bot = mid - lo * mid * 0.92;
      g.fillRect(x, top, bar, Math.max(dpr, bot - top));
    }
    return c;
  }

  function draw() {
    if (!baseImg || !playedImg) return;
    const w = canvas.width, h = canvas.height;
    const d = duration();
    const px = d ? Math.round((audio.currentTime / d) * w) : 0;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(baseImg, 0, 0);
    if (px > 0) ctx.drawImage(playedImg, 0, 0, px, h, 0, 0, px, h);
    if (hoverX >= 0) {
      ctx.fillStyle = cssVar('--muted', '#888');
      ctx.globalAlpha = 0.5;
      ctx.fillRect(Math.round(hoverX * (window.devicePixelRatio || 1)), 0, 1, h);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = cssVar('--head', '#fff');
    ctx.fillRect(Math.min(px, w - 2), 0, 2, h);
    $('cur').textContent = formatTime(audio.currentTime, true);
  }

  let raf = 0;
  function loop() {
    cancelAnimationFrame(raf);
    const tick = () => {
      draw();
      if (!audio.paused) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }

  // Click / drag to seek
  let dragging = false;
  const timeAt = (/** @type {PointerEvent} */ e) => {
    const r = waveWrap.getBoundingClientRect();
    return clamp((e.clientX - r.left) / r.width, 0, 1) * duration();
  };
  waveWrap.addEventListener('pointerdown', (e) => {
    dragging = true;
    waveWrap.setPointerCapture(e.pointerId);
    seek(timeAt(e));
  });
  waveWrap.addEventListener('pointermove', (e) => {
    const r = waveWrap.getBoundingClientRect();
    hoverX = clamp(e.clientX - r.left, 0, r.width);
    hover.hidden = !duration();
    hover.style.left = clamp(hoverX, 30, r.width - 30) + 'px';
    hover.textContent = formatTime(timeAt(e), true);
    if (dragging) seek(timeAt(e));
    else if (audio.paused) draw();
  });
  const endDrag = () => { if (dragging) { dragging = false; save(); } };
  waveWrap.addEventListener('pointerup', endDrag);
  waveWrap.addEventListener('pointercancel', endDrag);
  waveWrap.addEventListener('pointerleave', () => {
    hoverX = -1;
    hover.hidden = true;
    if (audio.paused) draw();
  });

  new ResizeObserver(() => { renderImages(); draw(); }).observe(waveWrap);
  // Theme changes update CSS variables via body class; repaint with new colours.
  new MutationObserver(() => { renderImages(); draw(); }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  renderImages();
  draw();
  loadWaveform();
  /** @type {HTMLElement} */ (main).focus();

  // ---------- helpers ----------
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function formatTime(s, tenths) {
    if (!isFinite(s) || s < 0) s = 0;
    s = tenths ? Math.floor(s * 10) / 10 : Math.floor(s);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const ss = tenths ? sec.toFixed(1).padStart(4, '0') : String(Math.floor(sec)).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  }
  function formatBytes(n) {
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
  }
})();
