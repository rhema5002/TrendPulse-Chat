export type MediaDownloadKind = 'image' | 'video' | 'audio' | 'reel' | 'code' | 'script';

export interface DownloadMediaResult {
  ok: boolean;
  filename: string;
  method: 'blob' | 'anchor';
  message: string;
  isStandalonePwa: boolean;
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    nav.standalone === true
  );
}

function getDateStamp(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function slugifyFilename(value: string, fallback = 'trendpulse'): string {
  const cleaned = value
    .toLowerCase()
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return cleaned || fallback;
}

export function extensionFromMimeType(
  mimeType?: string,
  fallback: 'png' | 'jpg' | 'webp' | 'svg' | 'webm' | 'mp4' | 'wav' | 'mp3' | 'txt' | 'html' = 'png'
): string {
  if (!mimeType) return fallback;
  const lower = mimeType.toLowerCase();
  if (lower.includes('svg')) return 'svg';
  if (lower.includes('png')) return 'png';
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('mp4') || lower.includes('quicktime')) return 'mp4';
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('html')) return 'html';
  if (lower.includes('plain') || lower.includes('text')) return 'txt';
  return fallback;
}

export function buildTimestampedFilename(
  kind: MediaDownloadKind,
  ext: string,
  customBase?: string
): string {
  const cleanExt = ext.replace(/^\./, '').toLowerCase() || 'bin';
  const dateStamp = getDateStamp();
  const base = customBase
    ? `trendpulse-${slugifyFilename(customBase, kind)}`
    : `trendpulse-${kind}`;
  return `${base}-${dateStamp}.${cleanExt}`;
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Invalid data URL.');
  }
  const header = dataUrl.slice(5, commaIdx);
  const payload = dataUrl.slice(commaIdx + 1);
  const isBase64 = header.includes(';base64');
  const mimeType = header.split(';')[0] || 'application/octet-stream';

  if (isBase64) {
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  }

  return new Blob([decodeURIComponent(payload)], { type: mimeType });
}

export function svgStringToBlob(svgMarkup: string): Blob {
  const normalized = svgMarkup.trim().startsWith('<?xml')
    ? svgMarkup.trim()
    : `<?xml version="1.0" encoding="UTF-8"?>\n${svgMarkup.trim()}`;
  return new Blob([normalized], { type: 'image/svg+xml;charset=utf-8' });
}

function triggerAnchorDownload(href: string, filename: string, revokeAfterMs?: number) {
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  if (revokeAfterMs && href.startsWith('blob:')) {
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(href);
      } catch {
        // ignore
      }
    }, revokeAfterMs);
  }
}

/**
 * Bulletproof mobile-friendly download helper for Blob, ObjectURL, data: URLs,
 * raw inline <svg> markup, and remote URLs.
 */
export async function downloadMedia(
  source: string | Blob,
  filename: string,
  mimeTypeHint?: string
): Promise<DownloadMediaResult> {
  const standalone = isStandalonePwa();
  const safeName = filename.trim() || buildTimestampedFilename('image', 'png');

  try {
    let blob: Blob | null = null;

    if (source instanceof Blob) {
      blob = mimeTypeHint && !source.type ? new Blob([source], { type: mimeTypeHint }) : source;
    } else if (typeof source === 'string') {
      const trimmed = source.trim();
      if (!trimmed) {
        throw new Error('No media source available to download.');
      }

      if (trimmed.startsWith('<svg') || trimmed.startsWith('<?xml')) {
        blob = svgStringToBlob(trimmed);
      } else if (trimmed.startsWith('data:')) {
        blob = dataUrlToBlob(trimmed);
      } else if (trimmed.startsWith('blob:')) {
        try {
          const resp = await fetch(trimmed);
          if (resp.ok) {
            blob = await resp.blob();
          }
        } catch {
          // Fall back to direct blob URL anchor download below
        }
        if (!blob) {
          triggerAnchorDownload(trimmed, safeName);
          return {
            ok: true,
            filename: safeName,
            method: 'anchor',
            message: standalone
              ? `Saved ${safeName} (if blocked in app mode, open in browser).`
              : `Saved to Downloads: ${safeName}`,
            isStandalonePwa: standalone,
          };
        }
      } else {
        // Remote HTTP(S) URL: attempt fetch -> Blob so download attribute always fires cleanly
        try {
          const resp = await fetch(trimmed);
          if (resp.ok) {
            blob = await resp.blob();
          }
        } catch {
          // Fallback to direct anchor if CORS blocks fetch
        }
        if (!blob) {
          triggerAnchorDownload(trimmed, safeName);
          return {
            ok: true,
            filename: safeName,
            method: 'anchor',
            message: standalone
              ? `Opened ${safeName} (long-press to save if app mode restricts downloads).`
              : `Download started: ${safeName}`,
            isStandalonePwa: standalone,
          };
        }
      }
    }

    if (!blob) {
      throw new Error('Could not prepare file for download.');
    }

    const objectUrl = URL.createObjectURL(blob);
    triggerAnchorDownload(objectUrl, safeName, 12_000);

    return {
      ok: true,
      filename: safeName,
      method: 'blob',
      message: standalone
        ? `Saved to Downloads: ${safeName} (if blocked, open in browser).`
        : `Saved to Downloads: ${safeName}`,
      isStandalonePwa: standalone,
    };
  } catch (err) {
    return {
      ok: false,
      filename: safeName,
      method: 'anchor',
      message:
        err instanceof Error
          ? `${err.message} Try long-pressing the preview to save.`
          : 'Could not save file. Try long-pressing the preview or opening in browser.',
      isStandalonePwa: standalone,
    };
  }
}
