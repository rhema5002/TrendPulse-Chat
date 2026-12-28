import type { SfxBeat, SfxCue, SfxType } from '../types';

export interface SfxCatalogEntry {
  type: SfxType;
  label: string;
  shortNote: string;
  durationSeconds: number;
  defaultVolume: number;
}

export const SFX_CATALOG: SfxCatalogEntry[] = [
  {
    type: 'whistle_blow',
    label: 'Whistle Blow',
    shortNote: 'Sharp ref pea-whistle',
    durationSeconds: 0.72,
    defaultVolume: 0.55,
  },
  {
    type: 'crowd_cheer',
    label: 'Crowd Cheer',
    shortNote: 'Stadium roar swell',
    durationSeconds: 1.85,
    defaultVolume: 0.45,
  },
  {
    type: 'air_horn',
    label: 'Air Horn',
    shortNote: 'Viral hype brass horn',
    durationSeconds: 1.05,
    defaultVolume: 0.42,
  },
  {
    type: 'comedic_slip',
    label: 'Comedic Slip',
    shortNote: 'Cartoon slide & pop',
    durationSeconds: 0.65,
    defaultVolume: 0.55,
  },
  {
    type: 'record_scratch',
    label: 'Record Scratch',
    shortNote: 'Freeze-frame turntable rip',
    durationSeconds: 0.48,
    defaultVolume: 0.55,
  },
  {
    type: 'vine_boom',
    label: 'Bass Boom',
    shortNote: 'Dramatic punchline drop',
    durationSeconds: 0.95,
    defaultVolume: 0.65,
  },
  {
    type: 'camera_flash',
    label: 'Camera Flash',
    shortNote: 'Deadline-day shutter snap',
    durationSeconds: 0.42,
    defaultVolume: 0.55,
  },
];

export const SFX_MAP: Record<SfxType, SfxCatalogEntry> = SFX_CATALOG.reduce(
  (acc, item) => {
    acc[item.type] = item;
    return acc;
  },
  {} as Record<SfxType, SfxCatalogEntry>
);

export const SFX_BEAT_OPTIONS: Array<{ value: SfxBeat; label: string }> = [
  { value: 'intro', label: 'Intro (0s)' },
  { value: 'mid', label: 'Mid-beat' },
  { value: 'punchline', label: 'Punchline' },
];

export function getSfxOffsetMs(beat: SfxBeat, sceneDurationMs: number): number {
  if (beat === 'intro') return 60;
  if (beat === 'mid') return Math.max(400, Math.round(sceneDurationMs * 0.44));
  // punchline
  return Math.max(500, Math.round(sceneDurationMs - 1100));
}

function createNoiseBuffer(ctx: BaseAudioContext, durationSec: number): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  let lastOut = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    // Slight pink tilt for warmer stadium & air textures
    data[i] = (lastOut + 0.08 * white) / 1.08;
    lastOut = data[i];
    data[i] *= 2.4;
  }
  return buffer;
}

function scheduleSynthOnContext(
  ctx: BaseAudioContext,
  destination: AudioNode,
  type: SfxType,
  startTime: number,
  volume: number
) {
  const master = ctx.createGain();
  const safeVol = Math.min(1, Math.max(0.05, volume));
  master.gain.setValueAtTime(safeVol, startTime);
  master.connect(destination);

  switch (type) {
    case 'whistle_blow': {
      // Classic ref pea-whistle: dual high sine/triangle with 30Hz flutter + airy hiss
      const dur = 0.65;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const env = ctx.createGain();

      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(2820, startTime);
      osc1.frequency.linearRampToValueAtTime(2940, startTime + 0.08);
      osc1.frequency.setValueAtTime(2880, startTime + dur - 0.1);

      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(2915, startTime);

      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(32, startTime);
      lfoGain.gain.setValueAtTime(110, startTime);
      lfo.connect(lfoGain);
      lfoGain.connect(osc1.frequency);

      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(0.45, startTime + 0.03);
      env.gain.setValueAtTime(0.42, startTime + dur - 0.12);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

      osc1.connect(env);
      osc2.connect(env);
      env.connect(master);

      // Air breath layer
      const noise = ctx.createBufferSource();
      noise.buffer = createNoiseBuffer(ctx, dur);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3400, startTime);
      bp.Q.setValueAtTime(4, startTime);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, startTime);
      nGain.gain.linearRampToValueAtTime(0.28, startTime + 0.04);
      nGain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);
      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(master);

      osc1.start(startTime);
      osc2.start(startTime);
      lfo.start(startTime);
      noise.start(startTime);
      osc1.stop(startTime + dur + 0.04);
      osc2.stop(startTime + dur + 0.04);
      lfo.stop(startTime + dur + 0.04);
      noise.stop(startTime + dur + 0.04);
      break;
    }

    case 'crowd_cheer': {
      // Filtered stereo-like stadium roar swell
      const dur = 1.8;
      const noise = ctx.createBufferSource();
      noise.buffer = createNoiseBuffer(ctx, dur);

      const lp = ctx.createBiquadFilter();
      lp.type = 'bandpass';
      lp.frequency.setValueAtTime(680, startTime);
      lp.frequency.exponentialRampToValueAtTime(1450, startTime + 0.45);
      lp.frequency.exponentialRampToValueAtTime(860, startTime + dur);
      lp.Q.setValueAtTime(0.75, startTime);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.exponentialRampToValueAtTime(0.85, startTime + 0.25);
      env.gain.setValueAtTime(0.72, startTime + 0.9);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

      // Add high shimmer layer for stadium claps/cheers
      const noise2 = ctx.createBufferSource();
      noise2.buffer = createNoiseBuffer(ctx, dur);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1900, startTime);
      const n2Gain = ctx.createGain();
      n2Gain.gain.setValueAtTime(0.0001, startTime);
      n2Gain.gain.linearRampToValueAtTime(0.25, startTime + 0.35);
      n2Gain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

      noise.connect(lp);
      lp.connect(env);
      env.connect(master);

      noise2.connect(hp);
      hp.connect(n2Gain);
      n2Gain.connect(master);

      noise.start(startTime);
      noise2.start(startTime);
      noise.stop(startTime + dur + 0.05);
      noise2.stop(startTime + dur + 0.05);
      break;
    }

    case 'air_horn': {
      // Iconic triple-burst / bold stadium sawtooth horn chord
      const freqs = [392, 493.88, 587.33]; // punchy brassy triad
      const bursts = [
        { offset: 0, len: 0.16 },
        { offset: 0.2, len: 0.16 },
        { offset: 0.4, len: 0.56 },
      ];

      bursts.forEach((b) => {
        const t0 = startTime + b.offset;
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.linearRampToValueAtTime(0.32, t0 + 0.015);
        env.gain.setValueAtTime(0.28, t0 + b.len - 0.03);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + b.len);

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(2600, t0);
        filter.Q.setValueAtTime(2.5, t0);
        filter.connect(env);
        env.connect(master);

        freqs.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(f * (idx === 1 ? 1.008 : 1), t0);
          osc.frequency.linearRampToValueAtTime(f * 0.992, t0 + b.len);
          osc.connect(filter);
          osc.start(t0);
          osc.stop(t0 + b.len + 0.02);
        });
      });
      break;
    }

    case 'comedic_slip': {
      // Cartoon slide whistle up-then-down + light comedic pop
      const dur = 0.62;
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(340, startTime);
      osc.frequency.exponentialRampToValueAtTime(1680, startTime + 0.22);
      osc.frequency.exponentialRampToValueAtTime(240, startTime + 0.52);

      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(0.55, startTime + 0.03);
      env.gain.setValueAtTime(0.45, startTime + 0.4);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

      osc.connect(env);
      env.connect(master);
      osc.start(startTime);
      osc.stop(startTime + dur + 0.02);

      // Comedic pop thud at end
      const pop = ctx.createOscillator();
      const pEnv = ctx.createGain();
      pop.type = 'triangle';
      pop.frequency.setValueAtTime(260, startTime + 0.47);
      pop.frequency.exponentialRampToValueAtTime(65, startTime + 0.58);
      pEnv.gain.setValueAtTime(0.0001, startTime + 0.47);
      pEnv.gain.linearRampToValueAtTime(0.5, startTime + 0.485);
      pEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.6);
      pop.connect(pEnv);
      pEnv.connect(master);
      pop.start(startTime + 0.47);
      pop.stop(startTime + 0.62);
      break;
    }

    case 'record_scratch': {
      // Vinyl freeze-frame turntable zip
      const dur = 0.45;
      const noise = ctx.createBufferSource();
      noise.buffer = createNoiseBuffer(ctx, dur);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(7, startTime);
      bp.frequency.setValueAtTime(420, startTime);
      bp.frequency.exponentialRampToValueAtTime(2900, startTime + 0.12);
      bp.frequency.exponentialRampToValueAtTime(280, startTime + 0.28);
      bp.frequency.exponentialRampToValueAtTime(1700, startTime + 0.42);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(0.85, startTime + 0.02);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

      const chirp = ctx.createOscillator();
      chirp.type = 'sawtooth';
      chirp.frequency.setValueAtTime(300, startTime);
      chirp.frequency.exponentialRampToValueAtTime(1250, startTime + 0.11);
      chirp.frequency.exponentialRampToValueAtTime(160, startTime + 0.28);
      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.22, startTime);
      cGain.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

      noise.connect(bp);
      bp.connect(env);
      env.connect(master);
      chirp.connect(cGain);
      cGain.connect(master);

      noise.start(startTime);
      chirp.start(startTime);
      noise.stop(startTime + dur + 0.02);
      chirp.stop(startTime + dur + 0.02);
      break;
    }

    case 'vine_boom': {
      // Viral comedic sub-bass impact drop
      const dur = 0.92;
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(125, startTime);
      osc.frequency.exponentialRampToValueAtTime(38, startTime + 0.48);

      const punch = ctx.createOscillator();
      const pEnv = ctx.createGain();
      punch.type = 'triangle';
      punch.frequency.setValueAtTime(190, startTime);
      punch.frequency.exponentialRampToValueAtTime(52, startTime + 0.14);

      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(0.95, startTime + 0.015);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + dur);

      pEnv.gain.setValueAtTime(0.0001, startTime);
      pEnv.gain.linearRampToValueAtTime(0.55, startTime + 0.008);
      pEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.18);

      osc.connect(env);
      env.connect(master);
      punch.connect(pEnv);
      pEnv.connect(master);

      osc.start(startTime);
      punch.start(startTime);
      osc.stop(startTime + dur + 0.05);
      punch.stop(startTime + 0.22);
      break;
    }

    case 'camera_flash': {
      // Crisp shutter click + subtle flash charge ping
      const clickNoise = ctx.createBufferSource();
      clickNoise.buffer = createNoiseBuffer(ctx, 0.09);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(2100, startTime);
      const cEnv = ctx.createGain();
      cEnv.gain.setValueAtTime(0.9, startTime);
      cEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.08);
      clickNoise.connect(hp);
      hp.connect(cEnv);
      cEnv.connect(master);
      clickNoise.start(startTime);
      clickNoise.stop(startTime + 0.09);

      const ping = ctx.createOscillator();
      const pEnv = ctx.createGain();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(1600, startTime + 0.04);
      ping.frequency.exponentialRampToValueAtTime(2800, startTime + 0.36);
      pEnv.gain.setValueAtTime(0.0001, startTime + 0.04);
      pEnv.gain.linearRampToValueAtTime(0.14, startTime + 0.07);
      pEnv.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.38);
      ping.connect(pEnv);
      pEnv.connect(master);
      ping.start(startTime + 0.04);
      ping.stop(startTime + 0.4);
      break;
    }
  }
}

let sharedPreviewCtx: AudioContext | null = null;

function getPreviewAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedPreviewCtx || sharedPreviewCtx.state === 'closed') {
    sharedPreviewCtx = new Ctx();
  }
  return sharedPreviewCtx;
}

export async function playSfxNow(type: SfxType, volume?: number): Promise<void> {
  const ctx = getPreviewAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => {});
  }
  const entry = SFX_MAP[type] || SFX_CATALOG[0];
  scheduleSynthOnContext(ctx, ctx.destination, type, ctx.currentTime + 0.01, volume ?? entry.defaultVolume);
}

export async function renderSfxToAudioBuffer(
  type: SfxType,
  sampleRate = 44100,
  volume?: number
): Promise<AudioBuffer | null> {
  if (typeof OfflineAudioContext === 'undefined') return null;
  const entry = SFX_MAP[type] || SFX_CATALOG[0];
  const frameCount = Math.ceil((entry.durationSeconds + 0.1) * sampleRate);
  const offline = new OfflineAudioContext(1, frameCount, sampleRate);
  scheduleSynthOnContext(offline, offline.destination, type, 0.01, volume ?? entry.defaultVolume);
  return offline.startRendering();
}

export function createSfxCue(
  type: SfxType,
  beat: SfxBeat = 'punchline',
  reason?: string
): SfxCue {
  const entry = SFX_MAP[type] || SFX_CATALOG[0];
  return {
    id: `sfx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type: entry.type,
    label: entry.label,
    beat,
    volume: entry.defaultVolume,
    reason,
  };
}
