import type { AspectRatio, CaptionStyle, SkitData } from '../types';
import { BACKDROP_IMAGE_URL } from './chatConstants';
import { buildTimestampedFilename, downloadMedia } from './downloadMedia';
import { getSfxOffsetMs, renderSfxToAudioBuffer } from './sfxEngine';

export interface ExportedReelResult {
  blob: Blob;
  url: string;
  filename: string;
  mimeType: string;
}

export function base64ToBlob(base64: string, mimeType = 'audio/wav'): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'trendpulse-skit'
  );
}

export function downloadSkitScriptTxt(skit: SkitData) {
  const lines: string[] = [
    `TRENDPULSE CHAT — PRODUCTION SCRIPT`,
    `===================================`,
    `Title: ${skit.title}`,
    `Aspect Ratio: ${skit.aspectRatio}`,
    `Post Caption: ${skit.postCaption}`,
    `Hashtags: ${skit.hashtags.join(' ')}`,
    ``,
  ];

  skit.scenes.forEach((sc) => {
    lines.push(`--- SCENE ${sc.sceneNumber}: ${sc.title} (${sc.durationSeconds}s) ---`);
    lines.push(`ON-SCREEN CAPTION: ${sc.hookCaption}`);
    lines.push(`SPEAKER (${sc.voicePreset}): ${sc.speakerName}`);
    lines.push(`DIALOGUE: "${sc.dialogue}"`);
    lines.push(`SAFE IMAGE PROMPT: ${sc.safeImagePrompt}`);
    lines.push(`SAFE VIDEO PROMPT: ${sc.safeVideoPrompt}`);
    lines.push(`CAMERA: ${sc.cameraDirection}`);
    if (sc.sfxCues.length > 0) {
      lines.push(`SFX: ${sc.sfxCues.map((c) => `${c.label} @ ${c.beat}`).join(' | ')}`);
    }
    lines.push(``);
  });

  const filename = buildTimestampedFilename('script', 'txt', `${slugify(skit.title)}-script`);
  return downloadMedia(
    new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }),
    filename,
    'text/plain;charset=utf-8'
  );
}

function getDimensions(ratio: AspectRatio): { width: number; height: number } {
  if (ratio === '16:9') return { width: 1280, height: 720 };
  if (ratio === '1:1') return { width: 960, height: 960 };
  return { width: 720, height: 1280 };
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/);
  if (!words.length) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLVideoElement,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  scale = 1
) {
  if (!srcW || !srcH) return;
  const targetRatio = dstW / dstH;
  const srcRatio = srcW / srcH;
  let drawW = dstW;
  let drawH = dstH;
  if (srcRatio > targetRatio) {
    drawH = dstH * scale;
    drawW = drawH * srcRatio;
  } else {
    drawW = dstW * scale;
    drawH = drawW / srcRatio;
  }
  ctx.drawImage(source, (dstW - drawW) / 2, (dstH - drawH) / 2, drawW, drawH);
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function loadVideo(url: string): Promise<HTMLVideoElement | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    const done = (ok: boolean) => {
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onErr);
      resolve(ok ? video : null);
    };
    const onReady = () => done(true);
    const onErr = () => done(false);
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('error', onErr);
    video.src = url;
    video.load();
  });
}

export async function exportSkitWebm(
  skit: SkitData,
  captionStyle: CaptionStyle,
  onProgress: (percent: number, status: string) => void
): Promise<ExportedReelResult> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Video export is not supported in this browser. Try Chrome, Edge, or Firefox.');
  }

  const { width, height } = getDimensions(skit.aspectRatio);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to initialize canvas context.');

  onProgress(5, 'Preparing media...');
  const backdrop = await loadImage(BACKDROP_IMAGE_URL);

  const audioCtx = new AudioContext();
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }
  const dest = audioCtx.createMediaStreamDestination();
  const canvasStream = canvas.captureStream(30);
  const combined = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const mime =
    ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) =>
      MediaRecorder.isTypeSupported(m)
    ) || 'video/webm';

  const recorder = new MediaRecorder(combined, {
    mimeType: mime,
    videoBitsPerSecond: 3_500_000,
  });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };
  const stopped = new Promise<Blob>((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mime }));
  });
  recorder.start(120);

  try {
    for (let i = 0; i < skit.scenes.length; i++) {
      const sc = skit.scenes[i];
      onProgress(
        Math.round(10 + (i / skit.scenes.length) * 85),
        `Rendering scene ${sc.sceneNumber}/${skit.scenes.length}...`
      );

      let audioBuffer: AudioBuffer | null = null;
      if (sc.voiceover?.base64) {
        try {
          const blob = base64ToBlob(sc.voiceover.base64, sc.voiceover.mimeType || 'audio/wav');
          audioBuffer = await audioCtx.decodeAudioData((await blob.arrayBuffer()).slice(0));
        } catch {
          audioBuffer = null;
        }
      }

      const mediaVideo = sc.media?.url && sc.media.kind === 'video' ? await loadVideo(sc.media.url) : null;
      const mediaImg = sc.media?.url && sc.media.kind === 'image' ? await loadImage(sc.media.url) : null;

      const durationMs =
        Math.max(
          sc.durationSeconds || 4,
          audioBuffer ? audioBuffer.duration + 0.35 : 0,
          mediaVideo && Number.isFinite(mediaVideo.duration) ? Math.min(mediaVideo.duration, 10) : 0
        ) * 1000;

      if (mediaVideo) {
        mediaVideo.currentTime = 0;
        mediaVideo.loop = true;
        await mediaVideo.play().catch(() => {});
      }

      let voiceNode: AudioBufferSourceNode | null = null;
      if (audioBuffer) {
        voiceNode = audioCtx.createBufferSource();
        voiceNode.buffer = audioBuffer;
        voiceNode.connect(dest);
        voiceNode.start();
      }

      const sfxNodes: AudioBufferSourceNode[] = [];
      for (const cue of sc.sfxCues || []) {
        try {
          const sfxBuf = await renderSfxToAudioBuffer(cue.type, audioCtx.sampleRate, cue.volume);
          if (!sfxBuf) continue;
          const src = audioCtx.createBufferSource();
          src.buffer = sfxBuf;
          src.connect(dest);
          src.start(audioCtx.currentTime + getSfxOffsetMs(cue.beat, durationMs) / 1000);
          sfxNodes.push(src);
        } catch {
          // ignore
        }
      }

      const t0 = performance.now();
      await new Promise<void>((resolve) => {
        const tick = () => {
          const elapsed = performance.now() - t0;
          const prog = Math.min(1, elapsed / durationMs);

          ctx.fillStyle = '#0A0F16';
          ctx.fillRect(0, 0, width, height);

          if (mediaVideo && mediaVideo.readyState >= 2) {
            drawCover(ctx, mediaVideo, mediaVideo.videoWidth, mediaVideo.videoHeight, width, height, 1);
          } else if (mediaImg) {
            drawCover(
              ctx,
              mediaImg,
              mediaImg.naturalWidth,
              mediaImg.naturalHeight,
              width,
              height,
              1 + prog * 0.05
            );
          } else if (backdrop) {
            drawCover(
              ctx,
              backdrop,
              backdrop.naturalWidth,
              backdrop.naturalHeight,
              width,
              height,
              1 + prog * 0.04
            );
          }

          // Contrast scrim
          const scrim = ctx.createLinearGradient(0, height * 0.45, 0, height);
          scrim.addColorStop(0, 'rgba(0,0,0,0)');
          scrim.addColorStop(0.6, 'rgba(0,0,0,0.68)');
          scrim.addColorStop(1, 'rgba(0,0,0,0.9)');
          ctx.fillStyle = scrim;
          ctx.fillRect(0, height * 0.45, width, height * 0.55);

          // Top label
          ctx.font = '600 20px "IBM Plex Mono", monospace';
          ctx.fillStyle = 'rgba(241,245,249,0.85)';
          ctx.textAlign = 'left';
          ctx.fillText(`SCENE ${sc.sceneNumber}  ·  ${sc.title.toUpperCase()}`, 36, 44);

          const hook = sc.hookCaption || sc.title;
          const isWide = width > height;
          const fontSize = isWide ? 42 : 52;

          if (captionStyle === 'breaking_banner') {
            const barY = height - (isWide ? 190 : 320);
            ctx.fillStyle = '#F59E0B';
            ctx.fillRect(0, barY - 40, width, 40);
            ctx.font = '700 22px "Barlow Condensed", sans-serif';
            ctx.fillStyle = '#0A0F16';
            ctx.textAlign = 'left';
            ctx.fillText('TRENDPULSE BREAKING', 36, barY - 12);

            ctx.fillStyle = 'rgba(10,15,22,0.92)';
            ctx.fillRect(0, barY, width, isWide ? 110 : 160);
            ctx.font = `800 ${fontSize - 6}px "Barlow Condensed", sans-serif`;
            ctx.fillStyle = '#FFFFFF';
            const lines = wrapText(ctx, hook.toUpperCase(), width - 72).slice(0, 2);
            lines.forEach((line, idx) => {
              ctx.fillText(line, 36, barY + 46 + idx * (fontSize - 2));
            });
          } else {
            ctx.font = `800 ${fontSize}px "Barlow Condensed", sans-serif`;
            ctx.textAlign = 'center';
            const lines = wrapText(ctx, hook.toUpperCase(), width - 90).slice(0, 3);
            const startY = height - (isWide ? 150 : 270) - ((lines.length - 1) * (fontSize + 4)) / 2;
            lines.forEach((line, idx) => {
              const y = startY + idx * (fontSize + 4);
              ctx.lineWidth = 9;
              ctx.strokeStyle = '#000';
              ctx.lineJoin = 'round';
              ctx.strokeText(line, width / 2, y);
              ctx.fillStyle = captionStyle === 'yellow_pop' ? '#FACC15' : '#FFFFFF';
              ctx.fillText(line, width / 2, y);
            });
          }

          if (sc.dialogue) {
            ctx.font = `600 ${isWide ? 22 : 26}px "DM Sans", sans-serif`;
            ctx.textAlign = 'center';
            const subLines = wrapText(ctx, `${sc.speakerName}: "${sc.dialogue}"`, width - 90).slice(0, 2);
            const baseSubY = height - (isWide ? 64 : 130);
            subLines.forEach((line, idx) => {
              ctx.lineWidth = 5;
              ctx.strokeStyle = 'rgba(0,0,0,0.85)';
              ctx.strokeText(line, width / 2, baseSubY + idx * 32);
              ctx.fillStyle = '#E2E8F0';
              ctx.fillText(line, width / 2, baseSubY + idx * 32);
            });
          }

          if (elapsed < durationMs) {
            requestAnimationFrame(tick);
          } else {
            resolve();
          }
        };
        requestAnimationFrame(tick);
      });

      if (voiceNode) {
        try {
          voiceNode.stop();
        } catch {
          // ignore
        }
      }
      sfxNodes.forEach((n) => {
        try {
          n.stop();
        } catch {
          // ignore
        }
      });
      if (mediaVideo) {
        mediaVideo.pause();
        mediaVideo.src = '';
      }
    }
  } finally {
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    await audioCtx.close().catch(() => {});
  }
  const blob = await stopped;
  const filename = buildTimestampedFilename(
    'reel',
    'webm',
    `${slugify(skit.title)}-${skit.aspectRatio.replace(':', 'x')}`
  );
  const url = URL.createObjectURL(blob);
  onProgress(100, 'Export ready');
  return { blob, url, filename, mimeType: mime };
}
