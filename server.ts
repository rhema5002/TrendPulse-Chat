import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Free-tier primary client for chat, Google Search grounding, parody translation, and scripts
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for free-tier Gemini 3.8 TTS audio generation
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const MODEL_TIMEOUT_MS = 8000;
const SEARCH_TIMEOUT_MS = 16000;

// Highest-quota free-tier Flash chain with automatic fallback on 429/503
const TEXT_MODEL_CHAIN = [
  'gemini-3.5-flash-lite',
  'gemini-helium',
];

// Fast chain for RSS live-trend synthesis, offline fallback & concept cards
const FAST_TREND_CHAIN = [
  'gemini-3.5-flash-lite',
  'gemini-helium',
];

// Single Search-grounded model tried ONCE for /trend before RSS backup -> Offline Trend Mode
const TREND_SEARCH_MODEL = 'gemini-2.5-flash-lite';

// Free-tier TTS chain with default single-speaker model first
const TTS_MODEL_CHAIN = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
];

type ModelRequestOptions = {
  signal: AbortSignal;
  timeout_ms: number;
  retries: { strategy: 'none' };
};

interface VoicePresetConfig {
  id: string;
  label: string;
  voiceName: string;
  styleInstruction: string;
}

const VOICE_PRESETS: Record<string, VoicePresetConfig> = {
  hype_reporter: {
    id: 'hype_reporter',
    label: 'Breaking News Host',
    voiceName: 'Kore',
    styleInstruction:
      'Energetic viral news host delivering a breaking trend with crisp pacing, curiosity, and natural comedic timing.',
  },
  deadpan_commentator: {
    id: 'deadpan_commentator',
    label: 'Deadpan Analyst',
    voiceName: 'Charon',
    styleInstruction:
      'Serious, calm, authoritative broadcaster treating absurd pop-culture and football drama like a major world summit.',
  },
  playful_creator: {
    id: 'playful_creator',
    label: 'Playful Storyteller',
    voiceName: 'Puck',
    styleInstruction:
      'Relaxed, witty young TikTok creator with smirking charisma, punchy rhythm, and warm conversational energy.',
  },
  chaotic_fan: {
    id: 'chaotic_fan',
    label: 'Chaotic Superfan',
    voiceName: 'Fenrir',
    styleInstruction:
      'Passionate, dramatic reaction voice escalating into playful disbelief and theatrical emphasis.',
  },
  smooth_exec: {
    id: 'smooth_exec',
    label: 'Smooth Narrator',
    voiceName: 'Zephyr',
    styleInstruction:
      'Silky, composed documentary narrator bringing sly humor to viral internet moments and celebrity news.',
  },
};

const VALID_PRESET_IDS = Object.keys(VOICE_PRESETS);

const SFX_LABELS: Record<string, string> = {
  whistle_blow: 'Whistle Blow',
  crowd_cheer: 'Crowd Cheer',
  air_horn: 'Air Horn',
  comedic_slip: 'Comedic Slip',
  record_scratch: 'Record Scratch',
  vine_boom: 'Bass Boom',
  camera_flash: 'Camera Flash',
};

const SFX_VOLUMES: Record<string, number> = {
  whistle_blow: 0.55,
  crowd_cheer: 0.45,
  air_horn: 0.42,
  comedic_slip: 0.55,
  record_scratch: 0.55,
  vine_boom: 0.65,
  camera_flash: 0.55,
};

const VALID_SFX_BEATS = ['intro', 'mid', 'punchline'];

function isRateLimitError(err: unknown): boolean {
  const raw = err as { status?: number; code?: number; message?: string };
  const msg = raw?.message || String(err || '');
  const code = typeof raw?.status === 'number' ? raw.status : typeof raw?.code === 'number' ? raw.code : 0;
  return (
    code === 429 ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.toLowerCase().includes('rate limit') ||
    msg.toLowerCase().includes('quota')
  );
}

function isModelUnavailableError(err: unknown): boolean {
  const raw = err as { status?: number; code?: number; message?: string };
  const msg = raw?.message || String(err || '');
  const code = typeof raw?.status === 'number' ? raw.status : typeof raw?.code === 'number' ? raw.code : 0;
  return code === 404 || msg.includes('NOT_FOUND') || msg.toLowerCase().includes('model not found');
}

function isTransientServerError(err: unknown): boolean {
  const raw = err as { status?: number; code?: number; message?: string };
  const msg = raw?.message || String(err || '');
  const code = typeof raw?.status === 'number' ? raw.status : typeof raw?.code === 'number' ? raw.code : 0;
  return (
    code === 500 ||
    code === 503 ||
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('ECONNRESET')
  );
}

function isTimeoutOrAbortError(err: unknown): boolean {
  const raw = err as { name?: string; message?: string; code?: string };
  const name = (raw?.name || '').toLowerCase();
  const msg = (raw?.message || String(err || '')).toLowerCase();
  return (
    name === 'aborterror' ||
    name === 'timeouterror' ||
    name === 'continuationinterruptederror' ||
    raw?.code === 'ETIMEDOUT' ||
    msg.includes('abort') ||
    msg.includes('timed out') ||
    msg.includes('timeout')
  );
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err as { status?: number; code?: number; message?: string };
  const msg = raw?.message || String(err || 'Unknown server error');
  const statusCode =
    typeof raw?.status === 'number'
      ? raw.status
      : typeof raw?.code === 'number'
      ? raw.code
      : 500;

  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 503,
      message: 'GEMINI_API_KEY is not configured. Please check Settings > Secrets.',
    };
  }
  if (statusCode === 403 || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'API key was rejected by Gemini. Verify your key in Settings > Secrets.',
    };
  }
  if (isTimeoutOrAbortError(err)) {
    return {
      status: 504,
      message: 'The model timed out before responding. Please retry or use a shorter prompt.',
    };
  }
  if (isRateLimitError(err)) {
    return {
      status: 429,
      message:
        'Free-tier rate limit reached across all Flash models. Wait 10–15 seconds and retry, or check your key quota in Settings > Secrets.',
    };
  }
  if (statusCode === 404 || msg.includes('NOT_FOUND')) {
    return {
      status: 404,
      message: `Gemini endpoint returned 404: ${msg}`,
    };
  }
  return {
    status: statusCode >= 400 && statusCode < 600 ? statusCode : 500,
    message: msg,
  };
}

function parseJsonSafe(rawText: string): unknown {
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced =
      trimmed.match(/```json\s*([\s\S]*?)\s*```/) || trimmed.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
    if (fenced) {
      return JSON.parse(fenced[1]);
    }
    throw new Error('Model returned malformed JSON.');
  }
}

function sanitizeSpeakerLabel(raw: string): string {
  const cleaned = (raw || 'Host')
    .replace(/[^a-zA-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Host';
  return cleaned.split(' ').slice(0, 2).join(' ');
}

function extractGroundedSources(interaction: { steps?: Array<Record<string, unknown>> }) {
  const seen = new Set<string>();
  const sources: Array<{ url: string; title: string; domain: string }> = [];

  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const block of step.content as Array<Record<string, unknown>>) {
        if (block.type === 'text' && Array.isArray(block.annotations)) {
          for (const ann of block.annotations as Array<Record<string, unknown>>) {
            if (ann.type === 'url_citation' && typeof ann.url === 'string' && ann.url.startsWith('http')) {
              const url = ann.url;
              if (seen.has(url)) continue;
              seen.add(url);
              let domain = 'web';
              try {
                domain = new URL(url).hostname.replace(/^www\./, '');
              } catch {
                // keep default
              }
              sources.push({
                url,
                title: typeof ann.title === 'string' && ann.title.trim() ? ann.title.trim() : domain,
                domain,
              });
            }
          }
        }
      }
    }
  }
  return sources.slice(0, 8);
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

function summarizeFallbackReason(err: unknown): string {
  if (!err) return 'Unknown error';
  const raw = err as { status?: number; code?: number; message?: string };
  const status =
    typeof raw?.status === 'number'
      ? raw.status
      : typeof raw?.code === 'number'
      ? raw.code
      : 0;
  const msg = String(raw?.message || err).replace(/\s+/g, ' ').trim();
  if (isTimeoutOrAbortError(err)) return `Timed out after ${Math.round(SEARCH_TIMEOUT_MS / 1000)}s`;
  if (isRateLimitError(err)) return '429 rate limit / quota exceeded on Gemini Search';
  if (isModelUnavailableError(err)) return `404 model unavailable (${TREND_SEARCH_MODEL})`;
  if (status === 503) return '503 Gemini Search temporarily unavailable';
  if (status) return `HTTP ${status}: ${msg.slice(0, 120)}`;
  return msg.slice(0, 140) || 'Gemini Search failed';
}

function buildRssSearchQuery(rawQuery: string, niche: string): string {
  const cleaned = rawQuery
    .replace(/^\/trend\b/i, '')
    .replace(/\b(what(?:'s| is) (?:buzzing|trending)(?: right now)?(?: in)?|top trending|latest|right now)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const nicheHint =
    niche && niche !== 'All Trends' && !cleaned.toLowerCase().includes(niche.toLowerCase())
      ? niche
      : '';
  const combined = [cleaned, nicheHint].filter(Boolean).join(' ').trim();
  if (combined) return combined.slice(0, 120);
  if (niche && niche !== 'All Trends') return `${niche} trending news`;
  return 'breaking viral news entertainment sports tech';
}

async function fetchGoogleNewsRss(
  query: string,
  niche: string,
  parentSignal?: AbortSignal
): Promise<{
  headlines: Array<{ title: string; source: string; pubDate: string; url: string }>;
  sources: Array<{ url: string; title: string; domain: string }>;
}> {
  const searchTerm = buildRssSearchQuery(query, niche);
  const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(searchTerm)}&hl=en-US&gl=US&ceid=US:en`;

  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    const resp = await fetch(rssUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'TrendPulseChat/1.0 (+https://news.google.com)',
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9',
      },
    });
    if (!resp.ok) {
      throw new Error(`Google News RSS HTTP ${resp.status}`);
    }
    const xml = await resp.text();

    const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
    const seen = new Set<string>();
    const headlines: Array<{ title: string; source: string; pubDate: string; url: string }> = [];
    const sources: Array<{ url: string; title: string; domain: string }> = [];

    let match: RegExpExecArray | null;
    while ((match = itemRegex.exec(xml)) !== null && headlines.length < 6) {
      const block = match[1];
      const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
      const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/i);
      const pubDateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
      const sourceMatch = block.match(/<source(?:\s+url="([^"]*)")?>([\s\S]*?)<\/source>/i);

      const rawUrl = linkMatch ? decodeXmlEntities(linkMatch[1]) : '';
      if (!/^https?:\/\//i.test(rawUrl) || seen.has(rawUrl)) continue;
      seen.add(rawUrl);

      let title = titleMatch ? decodeXmlEntities(titleMatch[1]) : '';
      const sourceName = sourceMatch ? decodeXmlEntities(sourceMatch[2]) : '';
      const sourceUrl = sourceMatch?.[1] ? decodeXmlEntities(sourceMatch[1]) : '';
      if (sourceName && title.endsWith(` - ${sourceName}`)) {
        title = title.slice(0, -(sourceName.length + 3)).trim();
      }
      if (!title) continue;

      let domain = sourceName || 'news.google.com';
      try {
        domain = new URL(/^https?:\/\//i.test(sourceUrl) ? sourceUrl : rawUrl).hostname.replace(
          /^www\./,
          ''
        );
      } catch {
        // keep default
      }

      const pubDate = pubDateMatch ? decodeXmlEntities(pubDateMatch[1]) : '';
      headlines.push({
        title,
        source: sourceName || domain,
        pubDate,
        url: rawUrl,
      });
      sources.push({
        url: rawUrl,
        title: sourceName ? `${sourceName}: ${title}`.slice(0, 80) : title.slice(0, 80),
        domain,
      });
    }

    return { headlines, sources };
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

function isSceneOrPromptDescription(trimmed: string): boolean {
  // Explicit visual/scene/prompt keywords (no slash command required)
  const scenePromptKeywords =
    /\b(scene|image prompt|video prompt|visual prompt|safe prompt|prompt:|generate an image|generate a video|generate a scene|create a scene|make a scene|give me a scene|build a scene|write a prompt|rewrite this prompt|turn this into|draw\b|sketch\b|illustrate|depict|render\b|picture of|photo of|portrait of|frame of|still of|clip of|reel of|reel prompt|animate\b|thumbnail|poster|storyboard frame|b-roll|visual for|visual of|shot of|close[\s-]?up|wide shot|medium shot|low[\s-]?angle|high[\s-]?angle|over[\s-]?the[\s-]?shoulder|tracking shot|dolly|panning|zoom in|handheld camera|camera angle|camera moves?|lighting|neon glow|golden hour|dramatic shadows|depth of field|bokeh|volumetric|3d stylized|caricature|claymation|comic book|editorial 3d|anime style|pixar|cyberpunk|photorealistic|hyper[\s-]?realistic|ultra[\s-]?detailed|8k|4k|aspect ratio|--ar\b|9:16|16:9|1:1|voiceover|kling|pixverse|dreamina|whisk|google flow)\b/i;

  if (scenePromptKeywords.test(trimmed)) {
    return true;
  }

  // Pasted descriptive prompt heuristic: rich visual paragraph with multiple comma-separated descriptors
  // that isn't a general factual question (e.g. "who won...", "explain...", "how do I...")
  const commaCount = (trimmed.match(/,/g) || []).length;
  const isGeneralQuestion =
    /^(who|what|when|where|why|how|can you explain|tell me about|help me understand|hey|hi|hello)\b/i.test(
      trimmed
    ) && trimmed.endsWith('?');

  if (!isGeneralQuestion && trimmed.length >= 65 && commaCount >= 2) {
    return true;
  }

  return false;
}

function detectIntent(
  message: string,
  enableSearch?: boolean
): { mode: 'trend' | 'image' | 'video' | 'skit' | 'chat'; query: string } {
  const trimmed = message.trim();
  const lower = trimmed.toLowerCase();

  if (lower.startsWith('/trend')) {
    return { mode: 'trend', query: trimmed.slice(6).trim() || 'top viral trends right now' };
  }
  if (enableSearch === true) {
    return { mode: 'trend', query: trimmed };
  }
  if (lower.startsWith('/image')) {
    return { mode: 'image', query: trimmed.slice(6).trim() };
  }
  if (lower.startsWith('/video')) {
    return { mode: 'video', query: trimmed.slice(6).trim() };
  }
  if (lower.startsWith('/skit')) {
    return { mode: 'skit', query: trimmed.slice(5).trim() };
  }

  // Multi-scene skit scripts (never burns Google Search quota)
  if (/\b(write a skit|make a skit|multi-scene|3-scene|4-scene|5-scene|full skit|storyboard)\b/i.test(trimmed)) {
    return { mode: 'skit', query: trimmed };
  }

  // Always route scene requests, image/video prompt requests, or pasted prompt descriptions to Scene Media Card
  if (isSceneOrPromptDescription(trimmed)) {
    const prefersVideo =
      /\b(video|animate|motion|reel|clip|camera|panning|dolly|zoom|tracking|handheld|kling|pixverse|flow)\b/i.test(
        trimmed
      );
    return { mode: prefersVideo ? 'video' : 'image', query: trimmed };
  }

  return { mode: 'chat', query: trimmed };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs a single model attempt bounded by an 8-second AbortController timeout
 * with SDK retries disabled so stalled calls never hang.
 */
async function withAbortTimeout<T>(
  runner: (requestOptions: ModelRequestOptions) => Promise<T>,
  timeoutMs = MODEL_TIMEOUT_MS,
  parentSignal?: AbortSignal
): Promise<T> {
  if (parentSignal?.aborted) {
    const abortErr = new Error('Client cancelled request.');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => controller.abort();
  if (parentSignal) {
    parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const requestOptions: ModelRequestOptions = {
    signal: controller.signal,
    timeout_ms: timeoutMs,
    retries: { strategy: 'none' },
  };

  try {
    return await Promise.race([
      runner(requestOptions),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener(
          'abort',
          () => {
            const err = new Error(
              timedOut
                ? `Model request timed out after ${Math.round(timeoutMs / 1000)}s.`
                : 'Client cancelled request.'
            );
            err.name = timedOut ? 'TimeoutError' : 'AbortError';
            reject(err);
          },
          { once: true }
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (parentSignal) {
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  }
}

/**
 * Exponential backoff retry on 429 rate-limit errors, 8s AbortController timeout
 * per attempt, plus automatic fallback across the model chain on 429/404/503/timeout.
 */
async function callWithBackoffAndFallback<T>(
  models: string[],
  runner: (model: string, requestOptions: ModelRequestOptions) => Promise<T>,
  backoffDelaysMs: number[] = [3000, 6000],
  timeoutMs = MODEL_TIMEOUT_MS,
  parentSignal?: AbortSignal
): Promise<T> {
  let lastError: unknown;

  for (let mIdx = 0; mIdx < models.length; mIdx++) {
    const model = models[mIdx];

    for (let attempt = 0; attempt <= backoffDelaysMs.length; attempt++) {
      if (parentSignal?.aborted) {
        const abortErr = new Error('Client cancelled request.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      try {
        return await withAbortTimeout(
          (requestOptions) => runner(model, requestOptions),
          timeoutMs,
          parentSignal
        );
      } catch (err) {
        lastError = err;

        // Immediately stop if the browser cancelled the request
        if (parentSignal?.aborted) {
          throw err;
        }

        // If this model isn't available (404) or timed out, skip straight to fallback model
        if (isModelUnavailableError(err) || isTimeoutOrAbortError(err)) {
          break;
        }

        // Non-rate-limit, non-transient errors fail immediately
        const rateLimited = isRateLimitError(err);
        const transient = isTransientServerError(err);
        if (!rateLimited && !transient) {
          throw err;
        }

        // For 429 errors: wait configured backoff before retrying this model
        if (attempt < backoffDelaysMs.length) {
          const waitMs = rateLimited ? backoffDelaysMs[attempt] : 800 * (attempt + 1);
          await sleep(waitMs);
          continue;
        }
        // Exhausted retries on this model — move to next model in fallback chain
      }
    }
  }

  throw lastError;
}

const SAFE_LAYER_RULES = [
  'PARODY & SAFETY SEPARATION RULE (CRITICAL):',
  '- In chat text, display captions, titles, and spoken dialogue: KEEP exact real public figure names, musicians, footballers, tech founders, movies, clubs, brands, and Nigerian/global slang as accurately spelled by the user.',
  '- In safeImagePrompt and safeVideoPrompt: STRICTLY ZERO real public figure names, celebrities, politicians, athletes, official club names, trademarked brand names, logos, or copyrighted movie/character names. Convert every real person or brand into a vivid, copyright-safe stylized caricature / editorial 3D / comic description (hairstyle, build, facial expression, generic unbranded colors/attire, distinctive props, lighting, camera framing).',
  '- Every safeImagePrompt and safeVideoPrompt must be copy-paste ready for free browser generators (Google Flow, Whisk, PixVerse, Dreamina, Kling).',
].join('\n');

const app = express();
app.use(express.json({ limit: '25mb' }));

const MULTIMODAL_TIMEOUT_MS = 16000;

interface IncomingAttachment {
  kind?: 'image' | 'video';
  name?: string;
  mimeType?: string;
  dataBase64?: string;
  keyframeImages?: Array<{ mimeType?: string; dataBase64?: string }>;
  note?: string;
}

type MultimodalBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mime_type: string; data: string }
  | { type: 'video'; mime_type: string; data: string };

function buildMultimodalInput(
  textPrompt: string,
  attachments: IncomingAttachment[]
): string | MultimodalBlock[] {
  if (!attachments.length) return textPrompt;

  const blocks: MultimodalBlock[] = [];
  attachments.slice(0, 4).forEach((att, idx) => {
    const label = att.name ? String(att.name).slice(0, 80) : `attachment-${idx + 1}`;
    const note = att.note ? String(att.note).trim().slice(0, 260) : '';

    if (att.kind === 'image' && att.dataBase64) {
      blocks.push({
        type: 'image',
        mime_type: att.mimeType || 'image/jpeg',
        data: att.dataBase64,
      });
      blocks.push({
        type: 'text',
        text: note
          ? `[Attached image "${label}"] User note: ${note}`
          : `[Attached image "${label}"]`,
      });
    } else if (att.kind === 'video' && att.dataBase64) {
      blocks.push({
        type: 'video',
        mime_type: att.mimeType || 'video/mp4',
        data: att.dataBase64,
      });
      blocks.push({
        type: 'text',
        text: note
          ? `[Attached video "${label}"] User note: ${note}`
          : `[Attached video "${label}"]`,
      });
    } else if (att.kind === 'video' && Array.isArray(att.keyframeImages) && att.keyframeImages.length > 0) {
      att.keyframeImages.slice(0, 4).forEach((kf) => {
        if (kf?.dataBase64) {
          blocks.push({
            type: 'image',
            mime_type: kf.mimeType || 'image/jpeg',
            data: kf.dataBase64,
          });
        }
      });
      blocks.push({
        type: 'text',
        text: note
          ? `[Sampled keyframes from video "${label}"] User note: ${note}`
          : `[Sampled keyframes from video "${label}"]`,
      });
    }
  });

  if (blocks.length === 0) return textPrompt;
  blocks.push({ type: 'text', text: textPrompt });
  return blocks;
}

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.post('/api/chat', async (req: Request, res: Response) => {
  const reqAbort = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      reqAbort.abort();
    }
  });

  try {
    const {
      message = '',
      niche = 'All Trends',
      aspectRatio = '9:16',
      history = [],
      enableSearch = false,
      forceOffline = false,
      attachments = [],
    } = req.body ?? {};

    const validAttachments: IncomingAttachment[] = Array.isArray(attachments)
      ? attachments.filter(
          (a) =>
            a &&
            (Boolean(a.dataBase64) ||
              (Array.isArray(a.keyframeImages) && a.keyframeImages.length > 0))
        )
      : [];
    const hasAttachments = validAttachments.length > 0;
    const rawMessage = typeof message === 'string' ? message.trim() : '';

    if (!rawMessage && !hasAttachments) {
      res.status(400).json({ error: 'Please enter a message or attach an image/video.' });
      return;
    }

    const attachmentNotesCombined = validAttachments
      .map((a) => (a.note ? String(a.note).trim() : ''))
      .filter(Boolean)
      .join(' ');
    const effectiveMessage =
      rawMessage ||
      attachmentNotesCombined ||
      'Analyze and explain this attached media, and suggest viral content ideas or a 9:16 scene.';
    const activeTimeoutMs = hasAttachments ? MULTIMODAL_TIMEOUT_MS : MODEL_TIMEOUT_MS;

    const { mode, query } = detectIntent(effectiveMessage, Boolean(enableSearch));
    const safeRatio = ['9:16', '16:9', '1:1'].includes(String(aspectRatio))
      ? String(aspectRatio)
      : '9:16';

    const compactHistory = Array.isArray(history)
      ? history
          .slice(-6)
          .map((h: { role?: string; text?: string }) =>
            `${h.role === 'user' ? 'User' : 'Assistant'}: ${String(h.text || '').slice(0, 300)}`
          )
          .join('\n')
      : '';

    // ─── MODE 1: /trend LIVE SEARCH (16s Gemini Search -> Google News RSS backup -> Offline Trend Mode) ───
    if (mode === 'trend') {
      let summaryText = '';
      let sources: Array<{ url: string; title: string; domain: string }> = [];
      let offlineTrendMode = Boolean(forceOffline);
      let searchProvider: 'google_search' | 'google_news_rss' | 'offline' = offlineTrendMode
        ? 'offline'
        : 'google_search';
      let fallbackReason: string | undefined = forceOffline
        ? 'User switched to Offline Trend Mode'
        : undefined;
      let needsRssBackup = false;

      if (!offlineTrendMode) {
        try {
          // Try Google Search grounding ONCE on TREND_SEARCH_MODEL with a 16s timeout
          const searchInteraction = await withAbortTimeout(
            (requestOptions) =>
              ai.interactions.create(
                {
                  model: TREND_SEARCH_MODEL,
                  system_instruction: [
                    'You are TrendPulse Chat, a sharp, upbeat live-culture and viral content assistant.',
                    'Use Google Search to ground your answer in real, current trending stories right now.',
                    'Keep exact names, spelling, clubs, artists, movies, or tech brands accurate.',
                    'Format clearly in concise markdown-style bullet points (no raw HTML) covering 3–4 standout live stories, why each is buzzing online, and any standout Nigerian/global angle when relevant.',
                  ].join('\n'),
                  input: `Niche focus: ${niche}\nUser request: ${query}\nGive a crisp, engaging live trend briefing grounded in current web search results.`,
                  tools: [{ type: 'google_search' }],
                  store: false,
                },
                requestOptions
              ),
            SEARCH_TIMEOUT_MS,
            reqAbort.signal
          );

          summaryText =
            searchInteraction.output_text?.trim() || 'Here are the latest trending moments I found.';
          sources = extractGroundedSources(
            searchInteraction as unknown as { steps?: Array<Record<string, unknown>> }
          );
          searchProvider = 'google_search';
        } catch (searchErr) {
          if (reqAbort.signal.aborted) {
            return;
          }
          console.error('[Trend Search Fallback]', searchErr);
          fallbackReason = summarizeFallbackReason(searchErr);

          if (
            isTimeoutOrAbortError(searchErr) ||
            isRateLimitError(searchErr) ||
            isModelUnavailableError(searchErr) ||
            isTransientServerError(searchErr)
          ) {
            needsRssBackup = true;
          } else {
            throw searchErr;
          }
        }
      }

      // Backup: Fetch real current headlines & links from free Google News RSS before going offline
      if (needsRssBackup && !offlineTrendMode) {
        try {
          const rss = await fetchGoogleNewsRss(query, niche, reqAbort.signal);
          if (reqAbort.signal.aborted) return;

          if (rss.headlines.length > 0) {
            const headlineLines = rss.headlines
              .map(
                (h, idx) =>
                  `${idx + 1}. "${h.title}" — ${h.source}${h.pubDate ? ` (${h.pubDate})` : ''} [Link: ${h.url}]`
              )
              .join('\n');

            try {
              const rssSummaryInteraction = await callWithBackoffAndFallback(
                FAST_TREND_CHAIN,
                (model, requestOptions) =>
                  ai.interactions.create(
                    {
                      model,
                      system_instruction: [
                        'You are TrendPulse Chat, a sharp, upbeat live-culture and viral content assistant.',
                        'Summarize the provided real, current Google News RSS headlines into a punchy live trend briefing.',
                        'Keep exact names, spelling, clubs, artists, movies, and tech brands accurate.',
                        'Format clearly in concise markdown-style bullet points (no raw HTML) covering 3–5 standout stories, why each is buzzing, and any standout Nigerian/global angle when relevant. Do not invent facts outside the headlines.',
                      ].join('\n'),
                      input: `Niche focus: ${niche}\nUser request: ${query}\n\nLive Google News RSS headlines:\n${headlineLines}`,
                      store: false,
                    },
                    requestOptions
                  ),
                [],
                MODEL_TIMEOUT_MS,
                reqAbort.signal
              );
              summaryText =
                rssSummaryInteraction.output_text?.trim() ||
                rss.headlines
                  .slice(0, 4)
                  .map((h) => `- **${h.title}** (${h.source})`)
                  .join('\n');
            } catch {
              summaryText = [
                'Here are the latest live headlines from Google News:',
                ...rss.headlines.slice(0, 5).map((h) => `- **${h.title}** (${h.source})`),
              ].join('\n');
            }

            sources = rss.sources;
            offlineTrendMode = false;
            searchProvider = 'google_news_rss';
            fallbackReason = `${fallbackReason} — served live Google News RSS headlines`;
          } else {
            offlineTrendMode = true;
            searchProvider = 'offline';
            fallbackReason = `${fallbackReason}; Google News RSS returned 0 headlines`;
          }
        } catch (rssErr) {
          if (reqAbort.signal.aborted) return;
          console.error('[Trend RSS Fallback]', rssErr);
          offlineTrendMode = true;
          searchProvider = 'offline';
          fallbackReason = `${fallbackReason}; RSS backup failed`;
        }
      }

      if (offlineTrendMode) {
        const offlineInteraction = await callWithBackoffAndFallback(
          FAST_TREND_CHAIN,
          (model, requestOptions) =>
            ai.interactions.create(
              {
                model,
                system_instruction: [
                  'You are TrendPulse Chat. Live Google Search is unavailable or skipped right now, so generate fresh, culturally relevant evergreen & recurring viral topic ideas using your built-in knowledge.',
                  'Keep exact names, spelling, clubs, artists, tech themes, and Nigerian/global angles accurate.',
                  'Format clearly in concise markdown-style bullet points (no raw HTML) covering 3–4 punchy viral banter or commentary topics.',
                ].join('\n'),
                input: `Niche focus: ${niche}\nTopic request: ${query}\nPitch 3–4 high-engagement viral ideas creators can post right now.`,
                store: false,
              },
              requestOptions
            ),
          [],
          MODEL_TIMEOUT_MS,
          reqAbort.signal
        );
        summaryText =
          offlineInteraction.output_text?.trim() ||
          'Live search timed out or hit a free-tier limit, so here are fresh viral ideas you can shoot right now.';
        sources = [];
        searchProvider = 'offline';
      }

      if (reqAbort.signal.aborted) {
        return;
      }

      // Step 2: Generate 3 actionable video concepts quickly (single fast attempt, 8s timeout, no sleep)
      let concepts: Array<{
        id: string;
        title: string;
        angle: string;
        hookCaption: string;
        safeImagePrompt: string;
        safeVideoPrompt: string;
      }> = [];

      try {
        const conceptResp = await callWithBackoffAndFallback(
          FAST_TREND_CHAIN,
          (model, requestOptions) =>
            ai.interactions.create(
              {
                model,
                system_instruction: [
                  'Turn the provided trend briefing into 3 punchy, scroll-stopping short-form video concepts tailored to the requested aspect ratio.',
                  SAFE_LAYER_RULES,
                  'Return valid JSON matching the schema.',
                ].join('\n'),
                input: [
                  `Niche: ${niche} | Aspect ratio: ${safeRatio}`,
                  `Trend notes:\n${summaryText}`,
                ].join('\n\n'),
                store: false,
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                  schema: {
                    type: 'object',
                    properties: {
                      concepts: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            title: { type: 'string' },
                            angle: { type: 'string', description: '1-sentence viral comedy/editorial hook.' },
                            hookCaption: { type: 'string', description: 'Bold on-screen caption keeping real names.' },
                            safeImagePrompt: { type: 'string', description: 'Copyright-safe still image prompt.' },
                            safeVideoPrompt: { type: 'string', description: 'Copyright-safe motion video prompt.' },
                          },
                          required: ['title', 'angle', 'hookCaption', 'safeImagePrompt', 'safeVideoPrompt'],
                        },
                      },
                    },
                    required: ['concepts'],
                  },
                },
              },
              requestOptions
            ),
          [],
          MODEL_TIMEOUT_MS,
          reqAbort.signal
        );

        const parsed = parseJsonSafe(conceptResp.output_text || '{}') as {
          concepts?: Array<{
            title: string;
            angle: string;
            hookCaption: string;
            safeImagePrompt: string;
            safeVideoPrompt: string;
          }>;
        };

        concepts = (parsed.concepts || []).slice(0, 3).map((c, idx) => ({
          id: `concept-${Date.now()}-${idx + 1}`,
          title: c.title,
          angle: c.angle,
          hookCaption: c.hookCaption,
          safeImagePrompt: c.safeImagePrompt,
          safeVideoPrompt: c.safeVideoPrompt,
        }));
      } catch {
        concepts = [];
      }

      if (reqAbort.signal.aborted) {
        return;
      }

      res.json({
        mode: 'trend',
        text: summaryText,
        sources,
        concepts,
        offlineTrendMode,
        searchProvider,
        ...(fallbackReason ? { fallbackReason } : {}),
        aspectRatio: safeRatio,
      });
      return;
    }

    // ─── MODE 2: MULTI-SCENE SKIT WITH PARODY SAFE PROMPTS & SFX ───
    if (mode === 'skit') {
      const requestedCount = /5[\s-]?scene/i.test(query)
        ? 5
        : /3[\s-]?scene/i.test(query)
        ? 3
        : 4;

      const interaction = await callWithBackoffAndFallback(
        TEXT_MODEL_CHAIN,
        (model, requestOptions) =>
          ai.interactions.create(
            {
              model,
              system_instruction: [
                'You are TrendPulse Chat, writing viral short-form comedy and commentary skits across Football, Music, Tech, Movies, Pop Culture, and Global/Naija Buzz.',
                SAFE_LAYER_RULES,
                'Keep dialogue tight and spoken-friendly (10–22 words per scene, 4–6 seconds).',
                'Also choose 1–2 contextual comedic sound effects per scene ONLY from: whistle_blow, crowd_cheer, air_horn, comedic_slip, record_scratch, vine_boom, camera_flash, timed at intro, mid, or punchline.',
                'Return valid JSON matching the schema.',
              ].join('\n'),
              input: buildMultimodalInput(
                [
                  compactHistory ? `Recent chat context:\n${compactHistory}\n` : '',
                  `Niche: ${niche} | Aspect ratio: ${safeRatio} | Scene count: ${requestedCount}`,
                  `Request: ${query || 'Write a hilarious trending skit'}`,
                ]
                  .filter(Boolean)
                  .join('\n'),
                validAttachments
              ),
              store: false,
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: {
                  type: 'object',
                  properties: {
                    introText: { type: 'string', description: 'Short friendly conversational intro (1-2 sentences).' },
                    skitTitle: { type: 'string' },
                    postCaption: { type: 'string' },
                    hashtags: { type: 'array', items: { type: 'string' } },
                    scenes: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          sceneNumber: { type: 'integer' },
                          title: { type: 'string' },
                          durationSeconds: { type: 'integer' },
                          hookCaption: { type: 'string' },
                          speakerName: { type: 'string' },
                          dialogue: { type: 'string' },
                          voicePreset: { type: 'string', enum: VALID_PRESET_IDS },
                          safeImagePrompt: { type: 'string' },
                          safeVideoPrompt: { type: 'string' },
                          cameraDirection: { type: 'string' },
                          safetyNotes: { type: 'string' },
                          sfxCues: {
                            type: 'array',
                            items: {
                              type: 'object',
                              properties: {
                                type: { type: 'string', enum: Object.keys(SFX_LABELS) },
                                beat: { type: 'string', enum: VALID_SFX_BEATS },
                                reason: { type: 'string' },
                              },
                              required: ['type', 'beat', 'reason'],
                            },
                          },
                        },
                        required: [
                          'sceneNumber',
                          'title',
                          'durationSeconds',
                          'hookCaption',
                          'speakerName',
                          'dialogue',
                          'voicePreset',
                          'safeImagePrompt',
                          'safeVideoPrompt',
                          'cameraDirection',
                          'safetyNotes',
                          'sfxCues',
                        ],
                      },
                    },
                  },
                  required: ['introText', 'skitTitle', 'postCaption', 'hashtags', 'scenes'],
                },
              },
            },
            requestOptions
          ),
        [3000, 6000],
        activeTimeoutMs,
        reqAbort.signal
      );

      const parsed = parseJsonSafe(interaction.output_text || '{}') as {
        introText?: string;
        skitTitle?: string;
        postCaption?: string;
        hashtags?: string[];
        scenes?: Array<{
          sceneNumber: number;
          title: string;
          durationSeconds: number;
          hookCaption: string;
          speakerName: string;
          dialogue: string;
          voicePreset: string;
          safeImagePrompt: string;
          safeVideoPrompt: string;
          cameraDirection: string;
          safetyNotes: string;
          sfxCues?: Array<{ type: string; beat: string; reason?: string }>;
        }>;
      };

      const scenes = (parsed.scenes || []).slice(0, requestedCount).map((s, idx) => ({
        id: `sc-${Date.now()}-${idx + 1}`,
        sceneNumber: idx + 1,
        title: s.title || `Scene ${idx + 1}`,
        durationSeconds: Math.min(8, Math.max(3, Number(s.durationSeconds) || 5)),
        hookCaption: s.hookCaption || '',
        speakerName: s.speakerName || 'Host',
        dialogue: s.dialogue || '',
        voicePreset: VALID_PRESET_IDS.includes(s.voicePreset) ? s.voicePreset : 'playful_creator',
        safeImagePrompt: s.safeImagePrompt || '',
        safeVideoPrompt: s.safeVideoPrompt || '',
        cameraDirection: s.cameraDirection || `Dynamic ${safeRatio} handheld shot.`,
        safetyNotes: s.safetyNotes || 'Rewritten into copyright-safe stylized caricature.',
        sfxCues: (Array.isArray(s.sfxCues) ? s.sfxCues : [])
          .filter((c) => c && c.type in SFX_LABELS)
          .slice(0, 2)
          .map((c, cIdx) => ({
            id: `sfx-${Date.now()}-${idx + 1}-${cIdx + 1}`,
            type: c.type,
            label: SFX_LABELS[c.type],
            beat: VALID_SFX_BEATS.includes(c.beat) ? c.beat : 'punchline',
            volume: SFX_VOLUMES[c.type] ?? 0.55,
            reason: c.reason || 'Comedic timing beat',
          })),
      }));

      res.json({
        mode: 'skit',
        text: parsed.introText || `Here is your ${scenes.length}-scene ${safeRatio} skit with copyright-safe visual prompts and voiceover lines ready to go.`,
        aspectRatio: safeRatio,
        skit: {
          title: parsed.skitTitle || 'TrendPulse Skit',
          postCaption: parsed.postCaption || '',
          hashtags: Array.isArray(parsed.hashtags) ? parsed.hashtags : ['#TrendPulse'],
          aspectRatio: safeRatio,
          scenes,
        },
      });
      return;
    }

    // ─── MODE 3: SINGLE SAFE IMAGE / VIDEO PROMPT CARD ───
    if (mode === 'image' || mode === 'video') {
      const interaction = await callWithBackoffAndFallback(
        TEXT_MODEL_CHAIN,
        (model, requestOptions) =>
          ai.interactions.create(
            {
              model,
              system_instruction: [
                'You are TrendPulse Chat, an expert creative director and Parody Visual Safety Translator.',
                'Whether the user asks for a new scene, asks for an image/video prompt, or pastes an existing prompt description, polish and split it into a complete Scene Media Card.',
                SAFE_LAYER_RULES,
                'ALWAYS include a punchy, spoken-friendly 1-line dialogue/voiceover script (8–20 words) so the user can generate TTS audio immediately.',
                'Return valid JSON matching the schema.',
              ].join('\n'),
              input: buildMultimodalInput(
                [
                  compactHistory ? `Recent context:\n${compactHistory}\n` : '',
                  `Mode: /${mode} | Niche: ${niche} | Aspect ratio: ${safeRatio}`,
                  `Prompt or scene description: ${query || 'A viral stylized scene based on current trends'}`,
                ]
                  .filter(Boolean)
                  .join('\n'),
                validAttachments
              ),
              store: false,
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: {
                  type: 'object',
                  properties: {
                    replyText: { type: 'string', description: 'Short helpful intro (1-2 sentences).' },
                    title: { type: 'string' },
                    displayCaption: { type: 'string', description: 'Bold caption keeping accurate real names.' },
                    speakerName: { type: 'string' },
                    dialogue: { type: 'string', description: 'Required 1-line punchy spoken voiceover line (8-20 words).' },
                    voicePreset: { type: 'string', enum: VALID_PRESET_IDS },
                    safeImagePrompt: {
                      type: 'string',
                      description: `Rich copyright-safe ${safeRatio} still image prompt for Google Flow / Whisk / Dreamina.`,
                    },
                    safeVideoPrompt: {
                      type: 'string',
                      description: `Rich copyright-safe ${safeRatio} video motion prompt for PixVerse / Kling / Flow.`,
                    },
                    cameraDirection: { type: 'string' },
                    safetyNotes: { type: 'string' },
                  },
                  required: [
                    'replyText',
                    'title',
                    'displayCaption',
                    'speakerName',
                    'dialogue',
                    'voicePreset',
                    'safeImagePrompt',
                    'safeVideoPrompt',
                    'cameraDirection',
                    'safetyNotes',
                  ],
                },
              },
            },
            requestOptions
          ),
        [3000, 6000],
        activeTimeoutMs,
        reqAbort.signal
      );

      const parsed = parseJsonSafe(interaction.output_text || '{}') as {
        replyText?: string;
        title?: string;
        displayCaption?: string;
        speakerName?: string;
        dialogue?: string;
        voicePreset?: string;
        safeImagePrompt?: string;
        safeVideoPrompt?: string;
        cameraDirection?: string;
        safetyNotes?: string;
      };

      const fallbackTitle = parsed.title?.trim() || 'Scene Media Card';
      const fallbackCaption = parsed.displayCaption?.trim() || fallbackTitle;
      const fallbackDialogue =
        parsed.dialogue?.trim() || fallbackCaption || 'Watch how this moment plays out.';
      const fallbackPrompt = parsed.safeImagePrompt?.trim() || parsed.safeVideoPrompt?.trim() || '';

      res.json({
        mode,
        text:
          parsed.replyText ||
          `I turned that into an interactive ${safeRatio} Scene Media Card below—copy either safe prompt, upload your generated image/clip, and generate the voiceover right inside the card.`,
        aspectRatio: safeRatio,
        promptCard: {
          id: `card-${Date.now()}`,
          title: fallbackTitle,
          displayCaption: fallbackCaption,
          speakerName: parsed.speakerName?.trim() || 'Host',
          dialogue: fallbackDialogue,
          voicePreset: VALID_PRESET_IDS.includes(parsed.voicePreset || '')
            ? parsed.voicePreset
            : 'playful_creator',
          safeImagePrompt:
            fallbackPrompt ||
            `Stylized editorial 3D scene illustration, dramatic lighting, crisp ${safeRatio} framing, zero logos or real-world trademarks.`,
          safeVideoPrompt:
            parsed.safeVideoPrompt?.trim() ||
            `Smooth ${safeRatio} push-in camera motion, expressive character gesture, dynamic atmospheric lighting, zero logos or trademarks.`,
          cameraDirection: parsed.cameraDirection || `Clean ${safeRatio} vertical push-in shot.`,
          safetyNotes: parsed.safetyNotes || 'Rewritten into copyright-safe stylized caricature.',
          aspectRatio: safeRatio,
        },
      });
      return;
    }

    // ─── MODE 4: NATURAL CONVERSATIONAL CHAT (NO Google Search — avoids 429 limits!) ───
    const chatInteraction = await callWithBackoffAndFallback(
      TEXT_MODEL_CHAIN,
      (model, requestOptions) =>
        ai.interactions.create(
          {
            model,
            system_instruction: [
              'You are TrendPulse Chat, a crisp, witty, dark-mode creative assistant for viral short-form creators covering Football, Music, Tech, Movies, Pop Culture, and Global & Nigerian buzz.',
              'Answer naturally and concisely using your built-in knowledge.',
              'Remind the user they can type `/trend` (or tap a Trending Topic card) for live Google Search grounding, or `/image`, `/video`, or `/skit` for copy-ready copyright-safe prompts and free Gemini voiceovers.',
            ].join('\n'),
            input: buildMultimodalInput(
              [
                compactHistory ? `Previous conversation:\n${compactHistory}\n` : '',
                `Active niche: ${niche} | Aspect ratio: ${safeRatio}`,
                `User: ${query}`,
              ]
                .filter(Boolean)
                .join('\n'),
              validAttachments
            ),
            store: false,
          },
          requestOptions
        ),
      [3000, 6000],
      activeTimeoutMs,
      reqAbort.signal
    );

    if (reqAbort.signal.aborted) {
      return;
    }

    res.json({
      mode: 'chat',
      text:
        chatInteraction.output_text?.trim() ||
        'Tell me a trend or topic and I will help you shape it into a viral clip!',
      sources: [],
      aspectRatio: safeRatio,
    });
  } catch (err) {
    if (reqAbort.signal.aborted) {
      return;
    }
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/tts/generate', async (req: Request, res: Response) => {
  try {
    const { dialogue, speakerName = 'Host', voicePreset = 'playful_creator' } = req.body ?? {};
    if (typeof dialogue !== 'string' || !dialogue.trim()) {
      res.status(400).json({ error: 'Dialogue text is required to generate a voiceover.' });
      return;
    }

    const preset = VOICE_PRESETS[String(voicePreset)] || VOICE_PRESETS.playful_creator;
    const safeSpeaker = sanitizeSpeakerLabel(String(speakerName));
    const cleanedLine = dialogue.trim().slice(0, 600);

    let usedModel = TTS_MODEL_CHAIN[0];
    const interaction = await callWithBackoffAndFallback(
      TTS_MODEL_CHAIN,
      (model, requestOptions) => {
        usedModel = model;
        return audioAi.interactions.create(
          {
            model,
            input: [
              {
                type: 'text',
                text: cleanedLine,
                annotations: [
                  {
                    type: 'speech_metadata',
                    style: `${preset.styleInstruction}${safeSpeaker !== 'Host' ? ` Speaking as ${safeSpeaker}.` : ''}`,
                  },
                ],
              },
            ],
            response_format: { type: 'audio' },
            generation_config: {
              speech_config: [
                {
                  language: 'en-US',
                  voice: preset.voiceName,
                },
              ],
            },
            store: false,
          },
          requestOptions
        );
      },
      [2000, 4000],
      12000
    );

    let audioData = interaction.output_audio?.data;
    let mimeType = interaction.output_audio?.mime_type || 'audio/wav';

    if (!audioData && Array.isArray(interaction.steps)) {
      for (const step of interaction.steps) {
        if (step.type === 'model_output' && Array.isArray(step.content)) {
          for (const block of step.content) {
            if (block.type === 'audio' && 'data' in block && block.data) {
              audioData = block.data;
              if ('mime_type' in block && block.mime_type) {
                mimeType = block.mime_type;
              }
            }
          }
        }
      }
    }

    if (!audioData) {
      throw new Error(`No audio data returned from ${usedModel}.`);
    }

    res.json({
      audioBase64: audioData,
      mimeType,
      voiceName: preset.voiceName,
      presetId: preset.id,
      presetLabel: preset.label,
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// ─── CODE-TO-IMAGE FALLBACK GENERATOR (Self-contained SVG / Canvas 2D) ───
app.post('/api/code-render/generate', async (req: Request, res: Response) => {
  const reqAbort = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      reqAbort.abort();
    }
  });

  try {
    if (!process.env.GEMINI_API_KEY) {
      res.json({ ok: false, fallbackToLocal: true, reason: 'No API key configured.' });
      return;
    }

    const {
      safePrompt = '',
      title = 'TrendPulse Scene',
      caption = '',
      aspectRatio = '9:16',
    } = req.body ?? {};

    const safeRatio = ['9:16', '16:9', '1:1'].includes(String(aspectRatio))
      ? String(aspectRatio)
      : '9:16';
    const dims =
      safeRatio === '16:9'
        ? { width: 1280, height: 720 }
        : safeRatio === '1:1'
        ? { width: 960, height: 960 }
        : { width: 720, height: 1280 };

    const interaction = await callWithBackoffAndFallback(
      FAST_TREND_CHAIN,
      (model, requestOptions) =>
        ai.interactions.create(
          {
            model,
            system_instruction: [
              'You are a creative vector illustrator and motion graphics designer.',
              `Generate a single self-contained SVG graphic card (viewBox="0 0 ${dims.width} ${dims.height}" width="${dims.width}" height="${dims.height}") depicting the provided copyright-safe scene prompt as a bold, stylized editorial caricature or poster card.`,
              'RULES:',
              '- Output ONLY valid JSON matching the schema with format "svg" and the complete <svg>...</svg> string in `code`.',
              '- Do NOT include external URLs, external fonts, <image> tags, <script> tags, or trademarked logos.',
              '- Use rich linear/radial gradients, dramatic lighting rays, crisp layered geometric shapes, stylized expressive character silhouettes matching the scene description, and bold readable headline typography at the bottom.',
              '- Keep the color palette cohesive and cinematic (deep slate/navy backgrounds with vivid emerald, amber, or cyan highlights).',
            ].join('\n'),
            input: [
              `Title: ${String(title).slice(0, 80)}`,
              `Caption: ${String(caption).slice(0, 120)}`,
              `Aspect Ratio: ${safeRatio} (${dims.width}x${dims.height})`,
              `Safe visual prompt: ${String(safePrompt).slice(0, 700)}`,
            ].join('\n'),
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  format: { type: 'string', enum: ['svg'] },
                  code: { type: 'string' },
                },
                required: ['format', 'code'],
              },
            },
          },
          requestOptions
        ),
      [],
      MODEL_TIMEOUT_MS,
      reqAbort.signal
    );

    if (reqAbort.signal.aborted) return;

    const parsed = parseJsonSafe(interaction.output_text || '{}') as {
      format?: string;
      code?: string;
    };
    const svgCode = (parsed.code || '').trim();
    if (!svgCode.includes('<svg') || !svgCode.includes('</svg>')) {
      res.json({ ok: false, fallbackToLocal: true, reason: 'Model did not return valid SVG markup.' });
      return;
    }

    res.json({ ok: true, format: 'svg', code: svgCode });
  } catch (err) {
    if (reqAbort.signal.aborted) return;
    res.json({
      ok: false,
      fallbackToLocal: true,
      reason: formatGeminiError(err).message,
    });
  }
});

async function startServer() {
  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TrendPulse Chat server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
