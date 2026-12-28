import {
  CheckCircle2,
  Download,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  X,
  AlertCircle,
} from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type TouchEvent,
  type WheelEvent,
} from 'react';
import {
  buildTimestampedFilename,
  downloadMedia,
  extensionFromMimeType,
} from '../lib/downloadMedia';

export interface LightboxMediaItem {
  kind: 'image' | 'video';
  url: string;
  title?: string;
  filename?: string;
  mimeType?: string;
  svgSource?: string;
}

interface ToastState {
  id: number;
  ok: boolean;
  message: string;
}

interface MediaLightboxContextValue {
  openMedia: (item: LightboxMediaItem) => void;
  closeMedia: () => void;
  triggerDownload: (
    source: string | Blob,
    filename: string,
    mimeTypeHint?: string
  ) => Promise<void>;
}

const MediaLightboxContext = createContext<MediaLightboxContextValue | null>(null);

export function useMediaLightbox(): MediaLightboxContextValue {
  const ctx = useContext(MediaLightboxContext);
  if (!ctx) {
    throw new Error('useMediaLightbox must be used inside MediaLightboxProvider');
  }
  return ctx;
}

function getTouchDistance(touches: React.TouchList): number {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.hypot(dx, dy);
}

export function MediaLightboxProvider({ children }: { children: ReactNode }) {
  const [activeItem, setActiveItem] = useState<LightboxMediaItem | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDownloading, setIsDownloading] = useState(false);

  const toastTimerRef = useRef<number | null>(null);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const showToast = useCallback((ok: boolean, message: string) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), ok, message });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, ok ? 3200 : 5000);
  }, []);

  const closeMedia = useCallback(() => {
    setActiveItem(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const openMedia = useCallback((item: LightboxMediaItem) => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setActiveItem(item);
  }, []);

  const triggerDownload = useCallback(
    async (source: string | Blob, filename: string, mimeTypeHint?: string) => {
      setIsDownloading(true);
      try {
        const res = await downloadMedia(source, filename, mimeTypeHint);
        showToast(res.ok, res.message);
      } finally {
        setIsDownloading(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (!activeItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeMedia();
      } else if (activeItem.kind === 'image') {
        if (e.key === '+' || e.key === '=') {
          setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)));
        } else if (e.key === '-') {
          setZoom((z) => {
            const next = Math.max(1, +(z - 0.25).toFixed(2));
            if (next === 1) setPan({ x: 0, y: 0 });
            return next;
          });
        } else if (e.key === '0') {
          setZoom(1);
          setPan({ x: 0, y: 0 });
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [activeItem, closeMedia]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const handleResetZoom = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (!activeItem || activeItem.kind !== 'image') return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.2 : -0.2;
    setZoom((prev) => {
      const next = Math.min(4, Math.max(1, +(prev + delta).toFixed(2)));
      if (next === 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (!activeItem || activeItem.kind !== 'image') return;
    if (e.touches.length === 2) {
      pinchStartRef.current = {
        dist: getTouchDistance(e.touches),
        zoom,
      };
      dragStartRef.current = null;
    } else if (e.touches.length === 1 && zoom > 1) {
      dragStartRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        panX: pan.x,
        panY: pan.y,
      };
    }
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (!activeItem || activeItem.kind !== 'image') return;
    if (e.touches.length === 2 && pinchStartRef.current) {
      const ratio = getTouchDistance(e.touches) / pinchStartRef.current.dist;
      const next = Math.min(4, Math.max(1, +(pinchStartRef.current.zoom * ratio).toFixed(2)));
      setZoom(next);
      if (next === 1) setPan({ x: 0, y: 0 });
    } else if (e.touches.length === 1 && dragStartRef.current && zoom > 1) {
      setPan({
        x: dragStartRef.current.panX + (e.touches[0].clientX - dragStartRef.current.x),
        y: dragStartRef.current.panY + (e.touches[0].clientY - dragStartRef.current.y),
      });
    }
  };

  const handleTouchEnd = () => {
    pinchStartRef.current = null;
    dragStartRef.current = null;
  };

  const activeFilename = activeItem
    ? activeItem.filename ||
      buildTimestampedFilename(
        activeItem.kind === 'video' ? 'video' : 'image',
        extensionFromMimeType(activeItem.mimeType, activeItem.kind === 'video' ? 'webm' : 'png'),
        activeItem.title
      )
    : '';

  const handleDownloadActive = () => {
    if (!activeItem) return;
    const source = activeItem.url || activeItem.svgSource;
    if (!source) return;
    void triggerDownload(source, activeFilename, activeItem.mimeType);
  };

  return (
    <MediaLightboxContext.Provider value={{ openMedia, closeMedia, triggerDownload }}>
      {children}

      {/* Full-Screen Media Lightbox */}
      {activeItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeItem.title || 'Media viewer'}
          onClick={closeMedia}
          className="fixed inset-0 z-[80] flex flex-col bg-black/95 backdrop-blur-sm"
        >
          {/* Top Bar */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-[#0A0F16]/90 px-4 py-3"
          >
            <div className="flex min-w-0 items-center gap-2">
              <Maximize2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">
                  {activeItem.title || (activeItem.kind === 'video' ? 'Video Preview' : 'Image Preview')}
                </p>
                <p className="truncate font-mono text-[10px] text-slate-400">
                  {activeFilename}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={isDownloading}
                onClick={handleDownloadActive}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-60 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                {activeItem.kind === 'video' ? 'Download Video' : 'Download Image'}
              </button>
              <button
                type="button"
                onClick={closeMedia}
                aria-label="Close media viewer"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-slate-200 transition-colors hover:bg-white/15 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Main Stage */}
          <div
            onClick={closeMedia}
            onWheel={handleWheel}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4 select-none"
          >
            {activeItem.kind === 'video' ? (
              <video
                src={activeItem.url}
                controls
                autoPlay
                playsInline
                onClick={(e) => e.stopPropagation()}
                className="max-h-full max-w-full rounded-xl border border-white/10 bg-black shadow-2xl"
              />
            ) : (
              <img
                src={activeItem.url}
                alt={activeItem.title || 'Full-screen media preview'}
                referrerPolicy="no-referrer"
                draggable={false}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (zoom > 1) {
                    handleResetZoom();
                  } else {
                    setZoom(2);
                  }
                }}
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                }}
                className="max-h-full max-w-full cursor-zoom-in rounded-lg object-contain transition-transform duration-150"
              />
            )}
          </div>

          {/* Bottom Controls */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex shrink-0 flex-wrap items-center justify-center gap-2 border-t border-white/10 bg-[#0A0F16]/90 px-4 py-2.5 text-xs text-slate-300"
          >
            {activeItem.kind === 'image' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const next = Math.max(1, +(zoom - 0.5).toFixed(2));
                    setZoom(next);
                    if (next === 1) setPan({ x: 0, y: 0 });
                  }}
                  disabled={zoom <= 1}
                  aria-label="Zoom out"
                  className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2.5 py-1 hover:bg-white/15 disabled:opacity-40"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleResetZoom}
                  className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2.5 py-1 font-mono text-[11px] hover:bg-white/15"
                >
                  <RotateCcw className="h-3 w-3" />
                  {Math.round(zoom * 100)}% · Fit
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(4, +(z + 0.5).toFixed(2)))}
                  disabled={zoom >= 4}
                  aria-label="Zoom in"
                  className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2.5 py-1 hover:bg-white/15 disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <span className="ml-2 hidden text-[11px] text-slate-400 sm:inline">
                  Pinch, scroll, or double-tap to zoom
                </span>
              </>
            ) : (
              <span className="text-[11px] text-slate-400">
                Inline mobile playback enabled · Use Download Video to save locally
              </span>
            )}
          </div>
        </div>
      )}

      {/* Brief Download Confirmation Toast */}
      {toast && (
        <div
          role={toast.ok ? 'status' : 'alert'}
          aria-live="polite"
          className={`fixed bottom-20 left-1/2 z-[90] flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium shadow-2xl ${
            toast.ok
              ? 'border-emerald-500/45 bg-[#0D1A16]/95 text-emerald-100'
              : 'border-amber-500/50 bg-[#1F170A]/95 text-amber-100'
          }`}
        >
          {toast.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
          )}
          <span className="truncate">{toast.message}</span>
        </div>
      )}
    </MediaLightboxContext.Provider>
  );
}
