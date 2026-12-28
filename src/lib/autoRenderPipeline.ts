import type {
  AspectRatio,
  CodeRenderFormat,
  MediaSlotState,
  PromptCardData,
  SkitData,
  VoiceoverState,
  VoicePresetId,
} from '../types';
import {
  detectCodeFormat,
  generateLocalFallbackCanvasCode,
  renderCodeToPng,
} from './codeRenderer';
import { base64ToBlob } from './reelExporter';

function getAudioDuration(url: string): Promise<number | undefined> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.preload = 'metadata';
    const done = (val?: number) => {
      audio.removeEventListener('loadedmetadata', onLoad);
      audio.removeEventListener('error', onErr);
      resolve(val);
    };
    const onLoad = () => done(Number.isFinite(audio.duration) ? audio.duration : undefined);
    const onErr = () => done(undefined);
    audio.addEventListener('loadedmetadata', onLoad);
    audio.addEventListener('error', onErr);
    audio.src = url;
    window.setTimeout(() => done(undefined), 3000);
  });
}

export async function renderSceneVisualAsset({
  title,
  caption,
  safePrompt,
  aspectRatio,
}: {
  title: string;
  caption: string;
  safePrompt: string;
  aspectRatio: AspectRatio;
}): Promise<{ media: MediaSlotState; code: string; format: CodeRenderFormat }> {
  let code = '';
  let format: CodeRenderFormat = 'svg';

  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 9000);
    try {
      const resp = await fetch('/api/code-render/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          safePrompt,
          title,
          caption,
          aspectRatio,
        }),
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          ok?: boolean;
          code?: string;
          format?: CodeRenderFormat;
        };
        if (json.ok && json.code) {
          code = json.code;
          format = json.format || detectCodeFormat(json.code);
        }
      }
    } finally {
      window.clearTimeout(timeout);
    }
  } catch {
    // Fall back to deterministic local SVG/Canvas graphic below
  }

  if (!code) {
    code = generateLocalFallbackCanvasCode({
      title,
      caption,
      prompt: safePrompt,
      aspectRatio,
    });
    format = 'svg';
  }

  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'scene';

  try {
    const rendered = await renderCodeToPng({
      code,
      aspectRatio,
      format,
    });
    return {
      code,
      format: rendered.format,
      media: {
        url: rendered.blobUrl,
        mimeType: 'image/png',
        name: `${slug}-render.png`,
        kind: 'image',
        renderSource: 'code_fallback',
        codeFormat: rendered.format,
        sourceCode: code,
      },
    };
  } catch {
    const localCode = generateLocalFallbackCanvasCode({
      title,
      caption,
      prompt: safePrompt,
      aspectRatio,
    });
    const localRendered = await renderCodeToPng({
      code: localCode,
      aspectRatio,
      format: 'svg',
    });
    return {
      code: localCode,
      format: 'svg',
      media: {
        url: localRendered.blobUrl,
        mimeType: 'image/png',
        name: `${slug}-fallback.png`,
        kind: 'image',
        renderSource: 'code_fallback',
        codeFormat: 'svg',
        sourceCode: localCode,
      },
    };
  }
}

export async function generateSceneVoiceoverSafe({
  dialogue,
  speakerName,
  voicePreset,
}: {
  dialogue: string;
  speakerName: string;
  voicePreset: VoicePresetId;
}): Promise<VoiceoverState | null> {
  if (!dialogue.trim()) return null;

  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch('/api/tts/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ dialogue, speakerName, voicePreset }),
      });

      if (!res.ok) return null;

      const data = (await res.json()) as {
        audioBase64?: string;
        mimeType?: string;
        presetLabel?: string;
        voiceName?: string;
      };
      if (!data.audioBase64) return null;

      const mimeType = data.mimeType || 'audio/wav';
      const url = URL.createObjectURL(base64ToBlob(data.audioBase64, mimeType));
      const durationSeconds = await getAudioDuration(url);

      return {
        url,
        base64: data.audioBase64,
        mimeType,
        durationSeconds,
        voiceLabel: data.presetLabel || data.voiceName,
        loading: false,
      };
    } finally {
      window.clearTimeout(timeout);
    }
  } catch {
    return null;
  }
}

export function buildSkitFromPromptCard(card: PromptCardData): SkitData {
  const durationSeconds =
    card.voiceover?.durationSeconds && card.voiceover.durationSeconds > 1.5
      ? Math.min(8, Math.ceil(card.voiceover.durationSeconds + 0.5))
      : 4;

  return {
    title: card.title || 'TrendPulse Video',
    postCaption: card.displayCaption || card.dialogue || card.title,
    hashtags: ['#TrendPulse'],
    aspectRatio: card.aspectRatio,
    scenes: [
      {
        id: `${card.id}-sc1`,
        sceneNumber: 1,
        title: card.title || 'Main Scene',
        durationSeconds,
        hookCaption: card.displayCaption || card.title,
        speakerName: card.speakerName || 'Host',
        dialogue: card.dialogue || card.displayCaption || '',
        voicePreset: card.voicePreset || 'playful_creator',
        safeImagePrompt: card.safeImagePrompt,
        safeVideoPrompt: card.safeVideoPrompt,
        cameraDirection: card.cameraDirection,
        safetyNotes: card.safetyNotes,
        sfxCues: [],
        media: card.media,
        voiceover: card.voiceover,
      },
    ],
  };
}
