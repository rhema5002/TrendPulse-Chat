import type { ChatAttachment } from '../types';

const MAX_IMAGE_DIM = 1280;
const MAX_DIRECT_VIDEO_BYTES = 10 * 1024 * 1024; // 10 MB sent inline; larger clips auto-sample 4 keyframes
const MAX_HARD_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB safety cap

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(blob);
  });
}

async function compressImageToBase64(
  file: File
): Promise<{ dataBase64: string; mimeType: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file.'));
      el.src = url;
    });

    let { width, height } = img;
    if (width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM) {
      const scale = MAX_IMAGE_DIM / Math.max(width, height);
      width = Math.round(width * scale);
      height = Math.round(height * scale);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      const fallback = await blobToBase64(file);
      return { dataBase64: fallback, mimeType: file.type || 'image/jpeg' };
    }
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    const comma = dataUrl.indexOf(',');
    return {
      dataBase64: comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl,
      mimeType: 'image/jpeg',
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function extractVideoKeyframes(
  file: File,
  count = 4
): Promise<Array<{ mimeType: string; dataBase64: string }>> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error('Timed out reading video metadata.')),
        6000
      );
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Could not read video metadata.'));
      };
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    const maxW = 720;
    const vw = video.videoWidth || 720;
    const vh = video.videoHeight || 1280;
    const scale = vw > maxW ? maxW / vw : 1;
    const cw = Math.round(vw * scale);
    const ch = Math.round(vh * scale);

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];

    const frames: Array<{ mimeType: string; dataBase64: string }> = [];
    for (let i = 0; i < count; i++) {
      const t = Math.min(duration * 0.96, (duration * (i + 0.5)) / count);
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        }, 3000);
        const onSeeked = () => {
          window.clearTimeout(timer);
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        video.addEventListener('seeked', onSeeked);
        video.currentTime = t;
      });
      ctx.drawImage(video, 0, 0, cw, ch);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
      const comma = dataUrl.indexOf(',');
      frames.push({
        mimeType: 'image/jpeg',
        dataBase64: comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl,
      });
    }
    return frames;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

export async function prepareChatAttachment(file: File): Promise<ChatAttachment> {
  const lowerName = (file.name || '').toLowerCase();
  const isVideo =
    file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv|3gp)$/.test(lowerName);
  const isImage =
    file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/.test(lowerName);
  if (!isVideo && !isImage) {
    throw new Error('Please choose an image or video file.');
  }

  const previewUrl = URL.createObjectURL(file);
  const base: ChatAttachment = {
    id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind: isVideo ? 'video' : 'image',
    name: file.name || (isVideo ? 'video.mp4' : 'image.jpg'),
    mimeType: file.type || (isVideo ? 'video/mp4' : 'image/jpeg'),
    sizeBytes: file.size,
    url: previewUrl,
    note: '',
  };

  if (isImage) {
    const compressed = await compressImageToBase64(file);
    return {
      ...base,
      mimeType: compressed.mimeType,
      dataBase64: compressed.dataBase64,
    };
  }

  if (file.size > MAX_HARD_VIDEO_BYTES) {
    URL.revokeObjectURL(previewUrl);
    throw new Error('Video is larger than 50 MB. Please trim or pick a shorter clip.');
  }

  if (file.size <= MAX_DIRECT_VIDEO_BYTES) {
    const dataBase64 = await blobToBase64(file);
    return {
      ...base,
      dataBase64,
    };
  }

  // Larger video (>10MB): automatically sample 4 keyframes so Gemini analyzes smoothly
  const keyframes = await extractVideoKeyframes(file, 4);
  if (keyframes.length === 0) {
    URL.revokeObjectURL(previewUrl);
    throw new Error('Could not extract frames from this video. Try a smaller MP4 clip.');
  }
  return {
    ...base,
    keyframeImages: keyframes,
  };
}
