import type { AspectRatio, CodeRenderFormat } from '../types';

export interface CanvasDims {
  width: number;
  height: number;
}

export function getCanvasDimensions(aspectRatio: AspectRatio): CanvasDims {
  if (aspectRatio === '16:9') return { width: 1280, height: 720 };
  if (aspectRatio === '1:1') return { width: 960, height: 960 };
  return { width: 720, height: 1280 };
}

export function detectCodeFormat(raw: string): CodeRenderFormat {
  const code = raw.trim();
  const lower = code.toLowerCase();
  if (/^\s*<svg[\s>]/i.test(code) || (lower.includes('<svg') && !lower.includes('<html') && !lower.includes('<div'))) {
    return 'svg';
  }
  if (/\bTHREE\./.test(code) || /getContext\(\s*['"]webgl2?['"]\s*\)/i.test(code) || /\bgl_FragColor\b/.test(code)) {
    return 'webgl';
  }
  if (
    /function\s+setup\s*\(/.test(code) ||
    /function\s+draw\s*\(/.test(code) ||
    /\bcreateCanvas\s*\(/.test(code) ||
    (/\bbackground\s*\(/.test(code) && /\bfill\s*\(/.test(code))
  ) {
    return 'p5';
  }
  if (/^\s*<!doctype|^\s*<html|^\s*<div|^\s*<style|^\s*<section|^\s*<main/i.test(code)) {
    return 'html';
  }
  return 'canvas2d';
}

export const CODE_FORMAT_LABELS: Record<CodeRenderFormat, string> = {
  svg: 'SVG Vector',
  html: 'HTML / CSS Card',
  canvas2d: 'Canvas 2D',
  p5: 'p5.js Loop',
  webgl: 'Three.js / WebGL',
};

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length > maxChars && current) {
      lines.push(current);
      current = w;
      if (lines.length >= maxLines - 1) break;
    } else {
      current = candidate;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (words.length > 0 && lines.length === maxLines) {
    const last = lines[lines.length - 1];
    if (last.length > maxChars) {
      lines[lines.length - 1] = `${last.slice(0, Math.max(4, maxChars - 1))}…`;
    }
  }
  return lines;
}

/**
 * Deterministic, zero-API local SVG graphic card generator used when Gemini
 * is rate-limited, locked, timed out, or offline.
 */
export function generateLocalFallbackCanvasCode(opts: {
  title: string;
  caption: string;
  prompt: string;
  aspectRatio: AspectRatio;
}): string {
  const { width, height } = getCanvasDimensions(opts.aspectRatio);
  const seed = hashString(`${opts.title}|${opts.caption}|${opts.prompt}`);
  const palettes = [
    { bg1: '#07131A', bg2: '#0E2433', accent: '#10B981', pop: '#F59E0B', rim: '#34D399' },
    { bg1: '#120D1F', bg2: '#23173D', accent: '#F59E0B', pop: '#10B981', rim: '#FBBF24' },
    { bg1: '#0B131B', bg2: '#152A38', accent: '#38BDF8', pop: '#F59E0B', rim: '#7DD3FC' },
    { bg1: '#14110D', bg2: '#2B2014', accent: '#FB923C', pop: '#10B981', rim: '#FDBA74' },
  ];
  const pal = palettes[seed % palettes.length];
  const isWide = opts.aspectRatio === '16:9';
  const isSquare = opts.aspectRatio === '1:1';

  const cx = isWide ? Math.round(width * 0.72) : Math.round(width * 0.5);
  const cy = isWide ? Math.round(height * 0.52) : Math.round(height * (isSquare ? 0.42 : 0.44));
  const scale = isWide ? 0.92 : isSquare ? 0.95 : 1.05;

  const titleLines = wrapLines(opts.title || 'TrendPulse Scene', isWide ? 24 : 18, 2);
  const captionLines = wrapLines(opts.caption || opts.prompt, isWide ? 34 : 26, 3);
  const promptPreview = wrapLines(opts.prompt, isWide ? 42 : 34, 2);

  const ringCount = 5;
  const rings = Array.from({ length: ringCount }, (_, i) => {
    const r = Math.round((95 + i * 54) * scale);
    const op = (0.28 - i * 0.045).toFixed(2);
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${i % 2 === 0 ? pal.accent : pal.pop}" stroke-width="${i === 0 ? 3 : 1.5}" stroke-opacity="${op}" stroke-dasharray="${i % 2 === 0 ? '18 10' : '6 8'}" />`;
  }).join('\n  ');

  const rayCount = 12;
  const rays = Array.from({ length: rayCount }, (_, i) => {
    const angle = ((i * 360) / rayCount + (seed % 25)) * (Math.PI / 180);
    const r1 = 80 * scale;
    const r2 = Math.max(width, height) * 0.9;
    const x1 = (cx + Math.cos(angle) * r1).toFixed(1);
    const y1 = (cy + Math.sin(angle) * r1).toFixed(1);
    const x2 = (cx + Math.cos(angle) * r2).toFixed(1);
    const y2 = (cy + Math.sin(angle) * r2).toFixed(1);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${pal.accent}" stroke-width="1.5" stroke-opacity="0.10" />`;
  }).join('\n  ');

  const eyebrow = seed % 2 === 0 ? 'STYLIZED SCENE CARD' : 'EDITORIAL FRAME';
  const textX = isWide ? 72 : Math.round(width * 0.08);
  const titleY = isWide ? 245 : Math.round(height * (isSquare ? 0.68 : 0.69));
  const titleSize = isWide ? 58 : isSquare ? 52 : 56;
  const captionSize = isWide ? 30 : 28;
  const jerseyHue = seed % 3 === 0 ? pal.accent : seed % 3 === 1 ? '#1E3A5F' : '#1F2937';

  const titleMarkup = titleLines
    .map(
      (line, idx) =>
        `<text x="${textX}" y="${titleY + idx * Math.round(titleSize * 1.06)}" fill="#FFFFFF" font-family="Impact, 'Arial Narrow', sans-serif" font-size="${titleSize}" font-weight="900" letter-spacing="1.5">${escapeXml(line.toUpperCase())}</text>`
    )
    .join('\n  ');

  const captionStartY = titleY + titleLines.length * Math.round(titleSize * 1.06) + 22;
  const captionMarkup = captionLines
    .map(
      (line, idx) =>
        `<text x="${textX}" y="${captionStartY + idx * 36}" fill="${pal.rim}" font-family="system-ui, -apple-system, sans-serif" font-size="${captionSize}" font-weight="700">${escapeXml(line)}</text>`
    )
    .join('\n  ');

  const footY = height - 66;
  const promptMarkup = promptPreview
    .map(
      (line, idx) =>
        `<text x="${textX}" y="${footY - 24 + idx * 20}" fill="#94A3B8" font-family="ui-monospace, monospace" font-size="14">${escapeXml(line)}</text>`
    )
    .join('\n  ');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${pal.bg1}" />
      <stop offset="100%" stop-color="${pal.bg2}" />
    </linearGradient>
    <radialGradient id="spot" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${pal.accent}" stop-opacity="0.45" />
      <stop offset="60%" stop-color="${pal.pop}" stop-opacity="0.12" />
      <stop offset="100%" stop-color="${pal.bg1}" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="bottomFade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#05080D" stop-opacity="0" />
      <stop offset="55%" stop-color="#05080D" stop-opacity="0.72" />
      <stop offset="100%" stop-color="#05080D" stop-opacity="0.96" />
    </linearGradient>
  </defs>

  <rect width="${width}" height="${height}" fill="url(#bgGrad)" />
  ${rays}
  <circle cx="${cx}" cy="${cy}" r="${Math.round(330 * scale)}" fill="url(#spot)" />
  ${rings}

  <!-- Stylized caricature silhouette -->
  <g transform="translate(${cx}, ${cy}) scale(${scale.toFixed(2)})">
    <!-- Ground shadow -->
    <ellipse cx="0" cy="185" rx="145" ry="26" fill="#000000" fill-opacity="0.45" />
    <!-- Shoulders & generic unbranded kit -->
    <path d="M-128 175 C-122 88, -68 58, 0 58 C68 58, 122 88, 128 175 Z" fill="${jerseyHue}" stroke="${pal.rim}" stroke-width="3" />
    <path d="M-42 62 L0 108 L42 62" fill="none" stroke="#FFFFFF" stroke-width="6" stroke-opacity="0.88" stroke-linecap="round" stroke-linejoin="round" />
    <!-- Neck -->
    <rect x="-26" y="16" width="52" height="58" rx="22" fill="#8C583A" />
    <!-- Head -->
    <ellipse cx="0" cy="-28" rx="68" ry="82" fill="#A96B47" stroke="#0B1117" stroke-width="4" />
    <!-- Stylized hair fade -->
    <path d="M-66 -40 C-72 -118, 72 -118, 66 -40 C56 -72, -56 -72, -66 -40 Z" fill="#131922" />
    <!-- Expressive brows -->
    <path d="M-44 -48 Q-24 -64 -6 -48" fill="none" stroke="#131922" stroke-width="7" stroke-linecap="round" />
    <path d="M8 -48 Q26 -62 46 -46" fill="none" stroke="#131922" stroke-width="7" stroke-linecap="round" />
    <!-- Eyes -->
    <ellipse cx="-24" cy="-30" rx="13" ry="15" fill="#FFFFFF" />
    <ellipse cx="24" cy="-30" rx="13" ry="15" fill="#FFFFFF" />
    <circle cx="-22" cy="-29" r="7" fill="#0B1117" />
    <circle cx="26" cy="-29" r="7" fill="#0B1117" />
    <circle cx="-19" cy="-33" r="2.5" fill="#FFFFFF" />
    <circle cx="29" cy="-33" r="2.5" fill="#FFFFFF" />
    <!-- Cheeky grin -->
    <path d="M-28 12 Q0 38 30 8" fill="none" stroke="#0B1117" stroke-width="6" stroke-linecap="round" />
    <path d="M-20 14 Q0 29 22 11" fill="#FFFFFF" fill-opacity="0.92" />
    <!-- Accent spark props -->
    <polygon points="-132,-68 -122,-46 -98,-44 -116,-28 -111,-4 -132,-17 -153,-4 -148,-28 -166,-44 -142,-46" fill="${pal.pop}" />
    <polygon points="130,-94 137,-78 154,-76 141,-64 145,-47 130,-56 115,-47 119,-64 106,-76 123,-78" fill="${pal.accent}" />
  </g>

  <!-- Subtle frame border & top badge -->
  <rect x="26" y="26" width="${width - 52}" height="${height - 52}" rx="28" fill="none" stroke="${pal.accent}" stroke-width="2" stroke-opacity="0.45" />
  <rect x="${textX}" y="54" width="232" height="36" rx="18" fill="${pal.accent}" />
  <text x="${textX + 116}" y="78" text-anchor="middle" fill="#05080D" font-family="system-ui, sans-serif" font-size="14" font-weight="800" letter-spacing="1.4">${eyebrow}</text>

  <!-- Editorial lower-third scrim -->
  <rect x="0" y="${Math.round(height * 0.45)}" width="${width}" height="${Math.round(height * 0.55)}" fill="url(#bottomFade)" />

  <!-- Headline & caption -->
  <rect x="${textX}" y="${titleY - 62}" width="64" height="6" rx="3" fill="${pal.pop}" />
  ${titleMarkup}
  ${captionMarkup}
  ${promptMarkup}
</svg>`;
}

/**
 * Lightweight loop-iteration guard for user-pasted JavaScript loops so accidental
 * infinite loops throw cleanly instead of freezing the sandboxed iframe tab.
 */
function injectLoopGuard(code: string): string {
  const guardHeader = `let __tpOps = 0; function __tpTick() { if (++__tpOps > 250000) throw new Error('Loop safety limit reached (250k iterations).'); }\n`;
  // Only instrument simple loop headers to avoid breaking strings/template literals
  const guarded = code
    .replace(/\bwhile\s*\(([^)]*)\)\s*\{/g, 'while ($1) { __tpTick();')
    .replace(/\bfor\s*\(([^;]*;[^;]*;[^)]*)\)\s*\{/g, 'for ($1) { __tpTick();');
  return guardHeader + guarded;
}

const P5_SHIM_JS = `
(function() {
  const _c = document.getElementById('tp-canvas');
  const _ctx = _c.getContext('2d');
  window.width = _c.width;
  window.height = _c.height;
  window.frameCount = 0;
  window.PI = Math.PI;
  window.TWO_PI = Math.PI * 2;
  window.HALF_PI = Math.PI / 2;
  window.CENTER = 'center';
  window.LEFT = 'left';
  window.RIGHT = 'right';
  let _doFill = true;
  let _doStroke = true;
  let _rectMode = 'corner';
  let _startTime = performance.now();

  function _toColor(args) {
    if (args.length === 1) {
      if (typeof args[0] === 'string') return args[0];
      const v = Math.max(0, Math.min(255, Number(args[0]) || 0));
      return 'rgb(' + v + ',' + v + ',' + v + ')';
    }
    if (args.length === 2) {
      const v = Math.max(0, Math.min(255, Number(args[0]) || 0));
      const a = Math.max(0, Math.min(255, Number(args[1]) || 0)) / 255;
      return 'rgba(' + v + ',' + v + ',' + v + ',' + a + ')';
    }
    if (args.length === 3) {
      return 'rgb(' + args[0] + ',' + args[1] + ',' + args[2] + ')';
    }
    const a = (Number(args[3]) || 255) / 255;
    return 'rgba(' + args[0] + ',' + args[1] + ',' + args[2] + ',' + a + ')';
  }

  window.createCanvas = function(w, h) {
    if (w && h) { _c.width = w; _c.height = h; window.width = w; window.height = h; }
    return _c;
  };
  window.millis = function() { return performance.now() - _startTime; };
  window.background = function() {
    _ctx.save();
    _ctx.fillStyle = _toColor(arguments);
    _ctx.fillRect(0, 0, _c.width, _c.height);
    _ctx.restore();
  };
  window.clear = function() { _ctx.clearRect(0, 0, _c.width, _c.height); };
  window.fill = function() { _doFill = true; _ctx.fillStyle = _toColor(arguments); };
  window.noFill = function() { _doFill = false; };
  window.stroke = function() { _doStroke = true; _ctx.strokeStyle = _toColor(arguments); };
  window.noStroke = function() { _doStroke = false; };
  window.strokeWeight = function(w) { _ctx.lineWidth = w; };
  window.rectMode = function(m) { _rectMode = m; };
  window.push = function() { _ctx.save(); };
  window.pop = function() { _ctx.restore(); };
  window.translate = function(x, y) { _ctx.translate(x, y); };
  window.rotate = function(a) { _ctx.rotate(a); };
  window.scale = function(x, y) { _ctx.scale(x, y == null ? x : y); };
  window.rect = function(x, y, w, h, r) {
    const rx = _rectMode === 'center' ? x - w / 2 : x;
    const ry = _rectMode === 'center' ? y - h / 2 : y;
    _ctx.beginPath();
    if (r && _ctx.roundRect) { _ctx.roundRect(rx, ry, w, h, r); } else { _ctx.rect(rx, ry, w, h); }
    if (_doFill) _ctx.fill();
    if (_doStroke) _ctx.stroke();
  };
  window.ellipse = function(x, y, w, h) {
    _ctx.beginPath();
    _ctx.ellipse(x, y, Math.abs(w / 2), Math.abs((h == null ? w : h) / 2), 0, 0, Math.PI * 2);
    if (_doFill) _ctx.fill();
    if (_doStroke) _ctx.stroke();
  };
  window.circle = function(x, y, d) { window.ellipse(x, y, d, d); };
  window.line = function(x1, y1, x2, y2) {
    _ctx.beginPath(); _ctx.moveTo(x1, y1); _ctx.lineTo(x2, y2); _ctx.stroke();
  };
  window.triangle = function(x1, y1, x2, y2, x3, y3) {
    _ctx.beginPath(); _ctx.moveTo(x1, y1); _ctx.lineTo(x2, y2); _ctx.lineTo(x3, y3); _ctx.closePath();
    if (_doFill) _ctx.fill();
    if (_doStroke) _ctx.stroke();
  };
  window.textSize = function(s) { _ctx.font = '700 ' + s + 'px system-ui, sans-serif'; };
  window.textAlign = function(h) { _ctx.textAlign = h; };
  window.text = function(str, x, y) {
    if (_doFill) _ctx.fillText(String(str), x, y);
    if (_doStroke) _ctx.strokeText(String(str), x, y);
  };
  window.sin = Math.sin;
  window.cos = Math.cos;
  window.abs = Math.abs;
  window.sqrt = Math.sqrt;
  window.min = Math.min;
  window.max = Math.max;
  window.floor = Math.floor;
  window.ceil = Math.ceil;
  window.round = Math.round;
  window.map = function(n, a, b, c, d) { return c + ((n - a) / (b - a || 1)) * (d - c); };
  window.lerp = function(a, b, t) { return a + (b - a) * t; };
  window.random = function(a, b) {
    if (a == null) return Math.random();
    if (b == null) return Math.random() * a;
    return a + Math.random() * (b - a);
  };
  window.noise = function(x, y) {
    return (Math.sin(x * 1.7 + (y || 0) * 2.3) * 0.5 + Math.cos(x * 0.9 - (y || 0) * 1.1) * 0.5) * 0.5 + 0.5;
  };
  window.drawingContext = _ctx;
  window._tpCanvas = _c;
  window._tpCtx = _ctx;
})();
`;

export interface SandboxedRenderOptions {
  code: string;
  format: CodeRenderFormat;
  width: number;
  height: number;
  mode: 'preview' | 'png' | 'webm';
  durationSeconds?: number;
  fps?: number;
}

export function buildSandboxedSrcDoc(opts: SandboxedRenderOptions): string {
  const durationSeconds = Math.min(10, Math.max(1, opts.durationSeconds ?? 4));
  const fps = Math.min(30, Math.max(10, opts.fps ?? 30));
  const maxFrames = Math.round(durationSeconds * fps);
  const safeCodeForInline = opts.code.replace(/<\/script/gi, '<\\/script');

  // If HTML/CSS full document or snippet, render inside the sandbox with a capture bridge
  if (opts.format === 'html') {
    const isFullDoc = /^\s*<!doctype|^\s*<html/i.test(opts.code);
    const bridgeScript = `
<script>
(function() {
  const MODE = ${JSON.stringify(opts.mode)};
  const DURATION_MS = ${durationSeconds * 1000};
  const FPS = ${fps};
  const W = ${opts.width};
  const H = ${opts.height};
  function post(type, payload) {
    try { parent.postMessage({ source: 'tp-sandbox', type, ...payload }, '*'); } catch (e) {}
  }
  window.addEventListener('error', function(e) {
    post('ERROR', { message: e.message || 'Runtime error in HTML snippet.' });
  });
  async function runCapture() {
    if (MODE === 'preview') return;
    await new Promise(function(r) { setTimeout(r, 120); });
    const canvas = document.querySelector('canvas');
    if (canvas) {
      if (MODE === 'png') {
        try {
          post('PNG_RESULT', { dataUrl: canvas.toDataURL('image/png') });
        } catch (err) {
          post('ERROR', { message: 'Could not read canvas pixels: ' + (err && err.message || err) });
        }
        return;
      }
      if (MODE === 'webm') {
        if (!canvas.captureStream || typeof MediaRecorder === 'undefined') {
          post('ERROR', { message: 'MediaRecorder/captureStream is unavailable in this browser.' });
          return;
        }
        try {
          const stream = canvas.captureStream(FPS);
          const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
            .find(function(m) { return MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m); }) || 'video/webm';
          const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3500000 });
          const chunks = [];
          rec.ondataavailable = function(e) { if (e.data && e.data.size > 0) chunks.push(e.data); };
          rec.onstop = async function() {
            const blob = new Blob(chunks, { type: mime });
            const buf = await blob.arrayBuffer();
            post('WEBM_RESULT', { buffer: buf, mimeType: mime, durationSeconds: DURATION_MS / 1000 });
          };
          rec.start(200);
          const started = performance.now();
          const tick = setInterval(function() {
            const elapsed = performance.now() - started;
            post('FRAME_PROGRESS', { progress: Math.min(1, elapsed / DURATION_MS) });
            if (elapsed >= DURATION_MS) {
              clearInterval(tick);
              if (rec.state !== 'inactive') rec.stop();
            }
          }, 150);
        } catch (err) {
          post('ERROR', { message: 'Video capture failed: ' + (err && err.message || err) });
        }
        return;
      }
    }
    const svg = document.querySelector('svg');
    if (svg && MODE === 'png') {
      const xml = new XMLSerializer().serializeToString(svg);
      post('SVG_FALLBACK', { svg: xml });
      return;
    }
    post('UNSUPPORTED_DOM', {
      message: 'This HTML/CSS card has no <canvas> to record directly. Use Download HTML/SVG or wrap your drawing in <canvas>.'
    });
  }
  if (document.readyState === 'complete') runCapture();
  else window.addEventListener('load', runCapture);
})();
</script>`;

    if (isFullDoc) {
      if (/<\/body>/i.test(safeCodeForInline)) {
        return safeCodeForInline.replace(/<\/body>/i, `${bridgeScript}\n</body>`);
      }
      return `${safeCodeForInline}\n${bridgeScript}`;
    }

    return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    overflow: hidden; background: #0A0F16; color: #F8FAFC;
    font-family: system-ui, -apple-system, sans-serif;
    display: flex; align-items: center; justify-content: center;
  }
</style>
</head>
<body>
${safeCodeForInline}
${bridgeScript}
</body>
</html>`;
  }

  // SVG inside sandboxed preview iframe
  if (opts.format === 'svg') {
    return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: #070B11; display: flex; align-items: center; justify-content: center; overflow: hidden;
  }
  svg { max-width: 100%; max-height: 100%; width: auto; height: auto; display: block; }
</style>
</head>
<body>
${safeCodeForInline}
</body>
</html>`;
  }

  // Canvas 2D / p5 / WebGL inside sandboxed iframe with guarded animation loop & 30fps recorder
  const threeCdn =
    opts.format === 'webgl' && /\bTHREE\./.test(opts.code)
      ? '<script src="https://unpkg.com/three@0.170.0/build/three.min.js" crossorigin="anonymous"></script>'
      : '';

  const guardedUserCode = injectLoopGuard(safeCodeForInline);

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: #070B11; display: flex; align-items: center; justify-content: center; overflow: hidden;
  }
  canvas { max-width: 100%; max-height: 100%; width: auto; height: auto; display: block; background: #0A0F16; }
</style>
${threeCdn}
</head>
<body>
<canvas id="tp-canvas" width="${opts.width}" height="${opts.height}"></canvas>
${opts.format === 'p5' ? `<script>${P5_SHIM_JS}</script>` : ''}
<script>
(function() {
  const MODE = ${JSON.stringify(opts.mode)};
  const W = ${opts.width};
  const H = ${opts.height};
  const FPS = ${fps};
  const DURATION_MS = ${durationSeconds * 1000};
  const MAX_FRAMES = ${maxFrames};
  const canvas = document.getElementById('tp-canvas');
  const isRawWebgl = ${opts.format === 'webgl' && !/\bTHREE\./.test(opts.code)};
  const gl = isRawWebgl ? (canvas.getContext('webgl2', { preserveDrawingBuffer: true }) || canvas.getContext('webgl', { preserveDrawingBuffer: true })) : null;
  const ctx = ${opts.format === 'webgl'} ? null : canvas.getContext('2d');

  // Guard animation frame count so bad loops can never freeze the tab
  const _origRAF = window.requestAnimationFrame.bind(window);
  let _rafCount = 0;
  let _stopped = false;
  window.requestAnimationFrame = function(cb) {
    if (_stopped || _rafCount > MAX_FRAMES + 90) return 0;
    _rafCount++;
    return _origRAF(cb);
  };

  function post(type, payload) {
    try { parent.postMessage({ source: 'tp-sandbox', type, ...payload }, '*'); } catch (e) {}
  }

  window.addEventListener('error', function(e) {
    _stopped = true;
    post('ERROR', { message: e.message || 'Script error' });
  });

  // Expose common globals for Canvas 2D / WebGL snippets
  window.canvas = canvas;
  window.ctx = ctx;
  window.gl = gl;
  window.width = W;
  window.height = H;

  // Also ensure WebGLRenderer uses preserveDrawingBuffer when Three.js is present
  if (window.THREE && window.THREE.WebGLRenderer) {
    const _OrigRenderer = window.THREE.WebGLRenderer;
    window.THREE.WebGLRenderer = function(params) {
      return new _OrigRenderer(Object.assign({ canvas: canvas, preserveDrawingBuffer: true, antialias: true }, params || {}));
    };
    window.THREE.WebGLRenderer.prototype = _OrigRenderer.prototype;
  }

  let recorder = null;
  let recChunks = [];
  let recMime = 'video/webm';

  function startRecording() {
    if (MODE !== 'webm') return;
    if (!canvas.captureStream || typeof MediaRecorder === 'undefined') {
      post('ERROR', { message: 'MediaRecorder/captureStream is unavailable in this browser.' });
      _stopped = true;
      return;
    }
    try {
      const stream = canvas.captureStream(FPS);
      recMime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
        .find(function(m) { return MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m); }) || 'video/webm';
      recorder = new MediaRecorder(stream, { mimeType: recMime, videoBitsPerSecond: 3800000 });
      recorder.ondataavailable = function(e) { if (e.data && e.data.size > 0) recChunks.push(e.data); };
      recorder.onstop = async function() {
        const blob = new Blob(recChunks, { type: recMime });
        const buf = await blob.arrayBuffer();
        post('WEBM_RESULT', { buffer: buf, mimeType: recMime, durationSeconds: DURATION_MS / 1000 });
      };
      recorder.start(200);
    } catch (err) {
      post('ERROR', { message: 'MediaRecorder failed: ' + (err && err.message || err) });
      _stopped = true;
    }
  }

  function finishRecording() {
    _stopped = true;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
  }

  try {
    ${guardedUserCode}

    // If snippet defines setup()/draw() (p5 or Canvas convention), run it with capped loop
    if (typeof window.setup === 'function') {
      window.setup();
    }

    if (MODE === 'png') {
      if (typeof window.draw === 'function') {
        window.frameCount = 1;
        window.draw(ctx, W, H, 0, 0);
      }
      setTimeout(function() {
        try {
          post('PNG_RESULT', { dataUrl: canvas.toDataURL('image/png') });
        } catch (err) {
          post('ERROR', { message: 'Canvas export failed: ' + (err && err.message || err) });
        }
      }, 60);
    } else if (MODE === 'webm') {
      startRecording();
      const startTs = performance.now();
      let frame = 0;
      function step() {
        if (_stopped) return;
        const elapsed = performance.now() - startTs;
        const progress = Math.min(1, elapsed / DURATION_MS);
        window.frameCount = ++frame;
        if (typeof window.draw === 'function') {
          window.draw(ctx, W, H, elapsed / 1000, progress);
        }
        if (frame % 4 === 0 || progress >= 1) {
          post('FRAME_PROGRESS', { progress: progress });
        }
        if (elapsed >= DURATION_MS || frame >= MAX_FRAMES) {
          finishRecording();
          return;
        }
        setTimeout(step, Math.round(1000 / FPS));
      }
      step();
    } else {
      // Live preview mode
      const startTs = performance.now();
      let frame = 0;
      function loopPreview() {
        if (_stopped || frame > MAX_FRAMES * 6) return;
        const elapsed = (performance.now() - startTs) / 1000;
        window.frameCount = ++frame;
        if (typeof window.draw === 'function') {
          window.draw(ctx, W, H, elapsed, (elapsed % (DURATION_MS / 1000)) / (DURATION_MS / 1000));
          _origRAF(loopPreview);
        }
      }
      if (typeof window.draw === 'function') loopPreview();
    }
  } catch (err) {
    _stopped = true;
    post('ERROR', { message: err && err.message ? err.message : String(err) });
  }
})();
</script>
</body>
</html>`;
}

/**
 * Ensures an SVG snippet has valid xmlns and explicit width/height for Canvas rasterization.
 */
function normalizeSvgString(svgRaw: string, width: number, height: number): string {
  let svg = svgRaw.trim();
  const match = svg.match(/<svg[\s\S]*<\/svg>/i);
  if (match) svg = match[0];
  if (!/xmlns=/i.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!/\swidth=/i.test(svg.split('>')[0])) {
    svg = svg.replace(/<svg/i, `<svg width="${width}"`);
  }
  if (!/\sheight=/i.test(svg.split('>')[0])) {
    svg = svg.replace(/<svg/i, `<svg height="${height}"`);
  }
  return svg;
}

async function svgToImage(svgRaw: string, width: number, height: number): Promise<HTMLImageElement> {
  const svg = normalizeSvgString(svgRaw, width, height);
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not parse SVG markup into an image.'));
    };
    img.src = url;
  });
}

async function rasterizeSvgToPng(
  svgRaw: string,
  width: number,
  height: number
): Promise<string> {
  const img = await svgToImage(svgRaw, width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.fillStyle = '#070B11';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL('image/png');
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, b64] = dataUrl.split(',');
  const mime = header.match(/data:([^;]+)/)?.[1] || 'image/png';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export interface RenderedPngResult {
  blobUrl: string;
  dataUrl: string;
  format: CodeRenderFormat;
  width: number;
  height: number;
}

/**
 * Renders SVG, HTML/CSS card, Canvas 2D, p5, or WebGL snippet to a PNG
 * inside a strictly sandboxed iframe (sandbox="allow-scripts").
 */
export async function renderCodeToPng(opts: {
  code: string;
  aspectRatio: AspectRatio;
  format?: CodeRenderFormat;
  timeoutMs?: number;
}): Promise<RenderedPngResult> {
  const format = opts.format ?? detectCodeFormat(opts.code);
  const { width, height } = getCanvasDimensions(opts.aspectRatio);

  if (format === 'svg') {
    const dataUrl = await rasterizeSvgToPng(opts.code, width, height);
    const blobUrl = URL.createObjectURL(dataUrlToBlob(dataUrl));
    return { blobUrl, dataUrl, format, width, height };
  }

  const timeoutMs = opts.timeoutMs ?? 6000;
  const srcDoc = buildSandboxedSrcDoc({
    code: opts.code,
    format,
    width,
    height,
    mode: 'png',
    durationSeconds: 2,
  });

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.top = '-9999px';
    iframe.style.width = `${width}px`;
    iframe.style.height = `${height}px`;
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';

    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      iframe.remove();
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Code render timed out (6s safety cap).'));
    }, timeoutMs);

    const onMessage = async (event: MessageEvent) => {
      if (settled || event.source !== iframe.contentWindow) return;
      const msg = event.data as { source?: string; type?: string; dataUrl?: string; svg?: string; message?: string };
      if (!msg || msg.source !== 'tp-sandbox') return;

      if (msg.type === 'PNG_RESULT' && msg.dataUrl) {
        settled = true;
        cleanup();
        resolve(msg.dataUrl);
      } else if (msg.type === 'SVG_FALLBACK' && msg.svg) {
        try {
          const url = await rasterizeSvgToPng(msg.svg, width, height);
          settled = true;
          cleanup();
          resolve(url);
        } catch (err) {
          settled = true;
          cleanup();
          reject(err);
        }
      } else if (msg.type === 'UNSUPPORTED_DOM' || msg.type === 'ERROR') {
        settled = true;
        cleanup();
        reject(new Error(msg.message || 'Could not render this snippet to PNG.'));
      }
    };

    window.addEventListener('message', onMessage);
    iframe.srcdoc = srcDoc;
    document.body.appendChild(iframe);
  });

  const blobUrl = URL.createObjectURL(dataUrlToBlob(dataUrl));
  return { blobUrl, dataUrl, format, width, height };
}

export interface RecordedWebmResult {
  blobUrl: string;
  blob: Blob;
  mimeType: string;
  durationSeconds: number;
  format: CodeRenderFormat;
}

/**
 * Records an SVG snippet onto an offscreen 30fps canvas with subtle Ken Burns motion
 * so even static SVG cards export cleanly as playable WebM video.
 */
async function recordSvgToWebm(opts: {
  svgRaw: string;
  width: number;
  height: number;
  durationSeconds: number;
  fps: number;
  onProgress?: (progress: number) => void;
}): Promise<{ blob: Blob; mimeType: string }> {
  const img = await svgToImage(opts.svgRaw, opts.width, opts.height);
  const canvas = document.createElement('canvas');
  canvas.width = opts.width;
  canvas.height = opts.height;
  const ctx = canvas.getContext('2d');
  if (!ctx || !canvas.captureStream || typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder/captureStream is unavailable in this browser.');
  }

  const mime =
    ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) =>
      MediaRecorder.isTypeSupported(m)
    ) || 'video/webm';

  const stream = canvas.captureStream(opts.fps);
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3500000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const totalMs = opts.durationSeconds * 1000;
  return new Promise((resolve, reject) => {
    recorder.onerror = () => reject(new Error('MediaRecorder failed while recording SVG frames.'));
    recorder.onstop = () => resolve({ blob: new Blob(chunks, { type: mime }), mimeType: mime });

    recorder.start(200);
    const start = performance.now();

    const drawFrame = () => {
      const elapsed = performance.now() - start;
      const p = Math.min(1, elapsed / totalMs);
      const zoom = 1 + p * 0.08;

      ctx.fillStyle = '#070B11';
      ctx.fillRect(0, 0, opts.width, opts.height);
      ctx.save();
      ctx.translate(opts.width / 2, opts.height / 2);
      ctx.scale(zoom, zoom);
      ctx.drawImage(img, -opts.width / 2, -opts.height / 2, opts.width, opts.height);
      ctx.restore();

      opts.onProgress?.(p);

      if (elapsed >= totalMs) {
        if (recorder.state !== 'inactive') recorder.stop();
        return;
      }
      window.setTimeout(drawFrame, Math.round(1000 / opts.fps));
    };

    drawFrame();
  });
}

/**
 * Optionally mixes a base64 TTS voiceover track into a recorded WebM video Blob.
 */
async function muxAudioIntoWebm(
  videoBlob: Blob,
  audioBase64: string,
  audioMime: string
): Promise<Blob> {
  if (typeof MediaRecorder === 'undefined' || typeof AudioContext === 'undefined') {
    return videoBlob;
  }

  const videoUrl = URL.createObjectURL(videoBlob);
  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;

  let audioCtx: AudioContext | null = null;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Could not decode recorded clip.'));
    });

    const binary = atob(audioBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    audioCtx = new AudioContext();
    const audioBuf = await audioCtx.decodeAudioData(bytes.buffer.slice(0));

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 720;
    canvas.height = video.videoHeight || 1280;
    const ctx = canvas.getContext('2d');
    if (!ctx || !canvas.captureStream) return videoBlob;

    const canvasStream = canvas.captureStream(30);
    const dest = audioCtx.createMediaStreamDestination();
    const srcNode = audioCtx.createBufferSource();
    srcNode.buffer = audioBuf;
    srcNode.connect(dest);

    const combined = new MediaStream([
      ...canvasStream.getVideoTracks(),
      ...dest.stream.getAudioTracks(),
    ]);

    const mime =
      ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) =>
        MediaRecorder.isTypeSupported(m)
      ) || 'video/webm';

    const rec = new MediaRecorder(combined, { mimeType: mime, videoBitsPerSecond: 3800000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const done = new Promise<Blob>((resolve) => {
      rec.onstop = () => resolve(new Blob(chunks, { type: mime }));
    });

    rec.start(200);
    srcNode.start(0);
    await video.play();

    await new Promise<void>((resolve) => {
      const pump = () => {
        if (video.ended || video.paused) {
          resolve();
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        requestAnimationFrame(pump);
      };
      pump();
      video.onended = () => resolve();
    });

    try {
      srcNode.stop();
    } catch {
      // already stopped
    }
    if (rec.state !== 'inactive') rec.stop();
    return await done;
  } catch {
    // Gracefully return silent WebM if audio muxing fails
    return videoBlob;
  } finally {
    URL.revokeObjectURL(videoUrl);
    if (audioCtx) {
      void audioCtx.close();
    }
  }
}

/**
 * Records SVG, Canvas 2D, p5, WebGL, or canvas-backed HTML snippets at 30fps to WebM.
 */
export async function recordCodeToWebm(opts: {
  code: string;
  aspectRatio: AspectRatio;
  durationSeconds?: number;
  format?: CodeRenderFormat;
  audioBase64?: string;
  audioMimeType?: string;
  onProgress?: (progress: number) => void;
}): Promise<RecordedWebmResult> {
  const format = opts.format ?? detectCodeFormat(opts.code);
  const durationSeconds = Math.min(10, Math.max(1, opts.durationSeconds ?? 4));
  const fps = 30;
  const { width, height } = getCanvasDimensions(opts.aspectRatio);

  let videoBlob: Blob;
  let mimeType = 'video/webm';

  if (format === 'svg') {
    const out = await recordSvgToWebm({
      svgRaw: opts.code,
      width,
      height,
      durationSeconds,
      fps,
      onProgress: opts.onProgress,
    });
    videoBlob = out.blob;
    mimeType = out.mimeType;
  } else {
    const srcDoc = buildSandboxedSrcDoc({
      code: opts.code,
      format,
      width,
      height,
      mode: 'webm',
      durationSeconds,
      fps,
    });

    const out = await new Promise<{ blob: Blob; mimeType: string }>((resolve, reject) => {
      const iframe = document.createElement('iframe');
      iframe.setAttribute('sandbox', 'allow-scripts');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.style.position = 'fixed';
      iframe.style.left = '-9999px';
      iframe.style.top = '-9999px';
      iframe.style.width = `${width}px`;
      iframe.style.height = `${height}px`;
      iframe.style.opacity = '0';
      iframe.style.pointerEvents = 'none';

      let settled = false;
      const cleanup = () => {
        window.clearTimeout(timer);
        window.removeEventListener('message', onMessage);
        iframe.remove();
      };

      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Recording timed out (${durationSeconds + 6}s safety cap). Try Download HTML/SVG instead.`));
      }, (durationSeconds + 6) * 1000);

      const onMessage = (event: MessageEvent) => {
        if (settled || event.source !== iframe.contentWindow) return;
        const msg = event.data as {
          source?: string;
          type?: string;
          buffer?: ArrayBuffer;
          mimeType?: string;
          progress?: number;
          message?: string;
        };
        if (!msg || msg.source !== 'tp-sandbox') return;

        if (msg.type === 'FRAME_PROGRESS' && typeof msg.progress === 'number') {
          opts.onProgress?.(msg.progress);
        } else if (msg.type === 'WEBM_RESULT' && msg.buffer) {
          settled = true;
          cleanup();
          const mime = msg.mimeType || 'video/webm';
          resolve({ blob: new Blob([msg.buffer], { type: mime }), mimeType: mime });
        } else if (msg.type === 'UNSUPPORTED_DOM' || msg.type === 'ERROR') {
          settled = true;
          cleanup();
          reject(
            new Error(
              msg.message ||
                'Could not record this snippet directly. Use Download HTML/SVG or switch to Canvas 2D/SVG.'
            )
          );
        }
      };

      window.addEventListener('message', onMessage);
      iframe.srcdoc = srcDoc;
      document.body.appendChild(iframe);
    });

    videoBlob = out.blob;
    mimeType = out.mimeType;
  }

  if (opts.audioBase64) {
    videoBlob = await muxAudioIntoWebm(
      videoBlob,
      opts.audioBase64,
      opts.audioMimeType || 'audio/wav'
    );
  }

  const blobUrl = URL.createObjectURL(videoBlob);
  return {
    blobUrl,
    blob: videoBlob,
    mimeType,
    durationSeconds,
    format,
  };
}

export function downloadCodeFile(
  code: string,
  format: CodeRenderFormat,
  baseName = 'trendpulse-scene'
): void {
  const safeBase = baseName.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').slice(0, 48) || 'trendpulse-scene';
  const isSvg = format === 'svg';
  const fileName = `${safeBase}.${isSvg ? 'svg' : 'html'}`;
  const content = isSvg
    ? normalizeSvgString(code, 720, 1280)
    : buildSandboxedSrcDoc({
        code,
        format,
        width: 720,
        height: 1280,
        mode: 'preview',
        durationSeconds: 5,
      });

  const blob = new Blob([content], {
    type: isSvg ? 'image/svg+xml;charset=utf-8' : 'text/html;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const CODE_STARTER_TEMPLATES: Record<CodeRenderFormat, { label: string; code: string }> = {
  canvas2d: {
    label: 'Canvas 2D',
    code: `function draw(ctx, w, h, t) {
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#07131B');
  grad.addColorStop(1, '#102A3A');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Pulsing rings
  for (let i = 0; i < 6; i++) {
    const r = 90 + i * 52 + Math.sin(t * 3 + i) * 14;
    ctx.beginPath();
    ctx.arc(w / 2, h * 0.44, r, 0, Math.PI * 2);
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(16,185,129,0.45)' : 'rgba(245,158,11,0.35)';
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  // Stylized spotlight card
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 58px Impact, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('MATCHDAY CHAOS', w / 2, h * 0.76);
  ctx.fillStyle = '#34D399';
  ctx.font = '700 28px system-ui, sans-serif';
  ctx.fillText('Rendered live at 30fps', w / 2, h * 0.82);
}`,
  },
  svg: {
    label: 'SVG Vector',
    code: generateLocalFallbackCanvasCode({
      title: 'Viral Matchday Drama',
      caption: 'Wait until you see the locker room reaction',
      prompt: 'Dramatic editorial caricature card with emerald floodlights',
      aspectRatio: '9:16',
    }),
  },
  p5: {
    label: 'p5.js Loop',
    code: `function setup() {
  noStroke();
}

function draw() {
  background(8, 15, 24);
  const cx = width / 2;
  const cy = height * 0.45;
  for (let i = 0; i < 18; i++) {
    const a = i * (TWO_PI / 18) + frameCount * 0.04;
    const rad = 160 + sin(frameCount * 0.08 + i) * 45;
    fill(i % 2 === 0 ? 16 : 245, i % 2 === 0 ? 185 : 158, i % 2 === 0 ? 129 : 11, 210);
    circle(cx + cos(a) * rad, cy + sin(a) * rad, 36);
  }
  fill(255);
  textAlign(CENTER);
  textSize(48);
  text('TREND ALERT', cx, height * 0.78);
}`,
  },
  html: {
    label: 'HTML / CSS',
    code: `<div style="width:100%;height:100%;display:flex;flex-direction:column;justify-content:flex-end;padding:48px;background:linear-gradient(155deg,#07131B,#142D3C);color:#fff;font-family:system-ui,sans-serif;">
  <div style="display:inline-block;align-self:flex-start;background:#10B981;color:#05080D;padding:8px 18px;border-radius:999px;font-weight:800;font-size:18px;letter-spacing:1.2px;margin-bottom:20px;">BREAKING</div>
  <h1 style="font-size:62px;line-height:1;margin:0 0 16px;font-weight:900;">PURE HTML CARD</h1>
  <p style="font-size:28px;color:#FCD34D;margin:0;font-weight:700;">Download HTML or wrap inside &lt;canvas&gt; for WebM capture.</p>
</div>`,
  },
  webgl: {
    label: 'WebGL / 3D',
    code: `function draw(_, w, h, t) {
  if (!gl) return;
  const r = Math.abs(Math.sin(t * 0.9)) * 0.14;
  const g = 0.08 + Math.abs(Math.cos(t * 0.7)) * 0.25;
  const b = 0.16 + Math.abs(Math.sin(t * 0.5)) * 0.28;
  gl.viewport(0, 0, w, h);
  gl.clearColor(r, g, b, 1.0);
  gl.clear(gl.COLOR_BUFFER_BIT);
}`,
  },
};
