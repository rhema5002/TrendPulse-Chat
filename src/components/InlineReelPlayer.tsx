import {
  Download,
  FileText,
  Film,
  Loader2,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { BACKDROP_IMAGE_URL, CAPTION_STYLES } from '../lib/chatConstants';
import { downloadSkitScriptTxt, exportSkitWebm, type ExportedReelResult } from '../lib/reelExporter';
import { getSfxOffsetMs, playSfxNow } from '../lib/sfxEngine';
import type { CaptionStyle, SkitData, SkitScene } from '../types';
import { useMediaLightbox } from './MediaLightbox';

interface InlineReelPlayerProps {
  skit: SkitData;
}

function getSceneDurationMs(sc: SkitScene): number {
  if (sc.voiceover?.durationSeconds && sc.voiceover.durationSeconds > 0.5) {
    return (sc.voiceover.durationSeconds + 0.35) * 1000;
  }
  if (sc.media?.durationSeconds && sc.media.durationSeconds > 0.5) {
    return Math.min(sc.media.durationSeconds, 12) * 1000;
  }
  return Math.max(3, sc.durationSeconds || 5) * 1000;
}

export function InlineReelPlayer({ skit }: InlineReelPlayerProps) {
  const [sceneIdx, setSceneIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [sfxEnabled, setSfxEnabled] = useState(true);
  const [progress, setProgress] = useState(0);
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle>('yellow_pop');
  const [activeSfx, setActiveSfx] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportPct, setExportPct] = useState(0);
  const [exportLabel, setExportLabel] = useState('');
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportedReel, setExportedReel] = useState<ExportedReelResult | null>(null);
  const [backdropFailed, setBackdropFailed] = useState(false);

  const { openMedia, triggerDownload } = useMediaLightbox();
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const startRef = useRef<number>(0);

  const scenes = skit.scenes;
  const safeIdx = Math.min(Math.max(0, sceneIdx), Math.max(0, scenes.length - 1));
  const activeScene = scenes[safeIdx];

  useEffect(() => {
    const videoEl = videoRef.current;
    const audioEl = audioRef.current;
    if (!activeScene || !isPlaying) {
      videoEl?.pause();
      audioEl?.pause();
      setActiveSfx(null);
      return;
    }

    const durationMs = getSceneDurationMs(activeScene);
    startRef.current = performance.now();
    setProgress(0);

    if (videoEl && activeScene.media?.kind === 'video') {
      videoEl.currentTime = 0;
      videoEl.muted = Boolean(activeScene.voiceover?.url) || isMuted;
      videoEl.play().catch(() => {});
    }

    if (audioEl && activeScene.voiceover?.url) {
      audioEl.currentTime = 0;
      audioEl.muted = isMuted;
      audioEl.play().catch(() => {});
    }

    const sfxTimers: number[] = [];
    if (sfxEnabled && !isMuted && activeScene.sfxCues?.length) {
      activeScene.sfxCues.forEach((cue) => {
        const t = window.setTimeout(() => {
          playSfxNow(cue.type, cue.volume).catch(() => {});
          setActiveSfx(cue.label);
          window.setTimeout(() => {
            setActiveSfx((curr) => (curr === cue.label ? null : curr));
          }, 1000);
        }, getSfxOffsetMs(cue.beat, durationMs));
        sfxTimers.push(t);
      });
    }

    const interval = window.setInterval(() => {
      const elapsed = performance.now() - startRef.current;
      const pct = Math.min(100, (elapsed / durationMs) * 100);
      setProgress(pct);
      if (elapsed >= durationMs) {
        window.clearInterval(interval);
        if (safeIdx < scenes.length - 1) {
          setSceneIdx(safeIdx + 1);
        } else {
          setIsPlaying(false);
          setProgress(100);
        }
      }
    }, 60);

    return () => {
      window.clearInterval(interval);
      sfxTimers.forEach((id) => window.clearTimeout(id));
    };
  }, [activeScene?.id, isPlaying, safeIdx, scenes.length, sfxEnabled]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = isMuted;
    if (videoRef.current && activeScene) {
      videoRef.current.muted = Boolean(activeScene.voiceover?.url) || isMuted;
    }
  }, [isMuted, activeScene?.voiceover?.url]);

  const handleTogglePlay = () => {
    if (!isPlaying && safeIdx === scenes.length - 1 && progress >= 99) {
      setSceneIdx(0);
      setProgress(0);
    }
    setIsPlaying((prev) => !prev);
  };

  const handleExport = async () => {
    setIsPlaying(false);
    setExporting(true);
    setExportError(null);
    setExportPct(5);
    setExportLabel('Starting...');
    try {
      const result = await exportSkitWebm(skit, captionStyle, (pct, status) => {
        setExportPct(pct);
        setExportLabel(status);
      });
      setExportedReel(result);
      await triggerDownload(result.blob, result.filename, result.mimeType);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setTimeout(() => setExporting(false), 600);
    }
  };

  const aspectClass =
    skit.aspectRatio === '16:9'
      ? 'aspect-video max-w-[460px]'
      : skit.aspectRatio === '1:1'
      ? 'aspect-square max-w-[320px]'
      : 'aspect-[9/16] max-w-[260px]';

  return (
    <div className="mt-4 rounded-xl border border-[#243447] bg-[#0B1117] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-display text-lg font-bold tracking-wide text-white">
            Inline {skit.aspectRatio} Reel Preview
          </p>
          <p className="text-[11px] text-slate-400">
            Plays uploaded clips, voiceovers & captions back-to-back
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSfxEnabled((p) => !p)}
            className={`rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors ${
              sfxEnabled
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                : 'border-[#2A3B50] text-slate-500'
            }`}
          >
            {sfxEnabled ? 'SFX On' : 'SFX Off'}
          </button>
          <button
            type="button"
            onClick={() => setIsMuted((p) => !p)}
            aria-label={isMuted ? 'Unmute' : 'Mute'}
            className="rounded-md border border-[#2A3B50] p-1.5 text-slate-300 hover:text-white"
          >
            {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Caption style chips */}
      <div className="mb-3 flex flex-wrap gap-1">
        {CAPTION_STYLES.map((style) => (
          <button
            key={style.id}
            type="button"
            onClick={() => setCaptionStyle(style.id)}
            className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
              captionStyle === style.id
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-[#131C27] text-slate-400 hover:text-slate-200'
            }`}
          >
            {style.label}
          </button>
        ))}
      </div>

      {/* Stage */}
      <div className={`relative mx-auto w-full overflow-hidden rounded-2xl border border-[#2A3B50] bg-black ${aspectClass}`}>
        <div className="pointer-events-none absolute top-2.5 right-2.5 left-2.5 z-20 flex gap-1">
          {scenes.map((sc, i) => (
            <div key={sc.id} className="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
              <div
                className="h-full bg-emerald-400 transition-[width] duration-75"
                style={{ width: `${i < safeIdx ? 100 : i === safeIdx ? progress : 0}%` }}
              />
            </div>
          ))}
        </div>

        <audio ref={audioRef} src={activeScene?.voiceover?.url || undefined} preload="auto" />

        {activeScene?.media?.url && activeScene.media.kind === 'video' ? (
          <video
            ref={videoRef}
            key={activeScene.media.url}
            src={activeScene.media.url}
            loop
            playsInline
            muted={Boolean(activeScene.voiceover?.url) || isMuted}
            className="h-full w-full object-cover"
          />
        ) : activeScene?.media?.url && activeScene.media.kind === 'image' ? (
          <img
            src={activeScene.media.url}
            alt={`Scene ${activeScene.sceneNumber}`}
            referrerPolicy="no-referrer"
            className={`h-full w-full object-cover ${isPlaying ? 'animate-ken-burns' : ''}`}
          />
        ) : !backdropFailed ? (
          <img
            src={BACKDROP_IMAGE_URL}
            alt="Dark studio backdrop"
            referrerPolicy="no-referrer"
            onError={() => setBackdropFailed(true)}
            className={`h-full w-full object-cover ${isPlaying ? 'animate-ken-burns' : ''}`}
          />
        ) : (
          <div className="h-full w-full bg-gradient-to-b from-[#0E241E] to-[#080C12]" />
        )}

        {activeScene?.media?.url && (
          <button
            type="button"
            onClick={() => {
              if (!activeScene.media?.url) return;
              const ext = activeScene.media.kind === 'video' ? 'webm' : 'png';
              openMedia({
                kind: activeScene.media.kind === 'video' ? 'video' : 'image',
                url: activeScene.media.url,
                title: `Scene ${activeScene.sceneNumber}: ${activeScene.title}`,
                filename: `trendpulse-scene-${activeScene.sceneNumber}.${ext}`,
                mimeType: activeScene.media.mimeType,
              });
            }}
            title="Expand scene media full-screen"
            aria-label="Expand scene media"
            className="absolute top-11 right-2.5 z-30 inline-flex items-center gap-1 rounded-md border border-white/20 bg-black/70 px-2 py-1 text-[10px] font-medium text-slate-100 hover:border-emerald-400/70 hover:text-emerald-300"
          >
            <Maximize2 className="h-2.5 w-2.5" />
            Expand
          </button>
        )}

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/65 via-transparent to-black/85" />

        {activeScene && (
          <>
            <div className="pointer-events-none absolute top-6 right-3 left-3 z-20 flex justify-between font-mono text-[10px] text-slate-200/90">
              <span>SC {activeScene.sceneNumber}/{scenes.length}</span>
              <span className="truncate pl-2">{activeScene.title}</span>
            </div>

            {activeSfx && (
              <div className="pointer-events-none absolute top-12 left-1/2 z-30 -translate-x-1/2 rounded bg-emerald-500 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-950 whitespace-nowrap">
                SFX: {activeSfx}
              </div>
            )}

            <div className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex flex-col gap-2 px-3">
              {captionStyle === 'breaking_banner' ? (
                <div className="-mx-3">
                  <div className="bg-amber-500 px-3 py-0.5 font-display text-[11px] font-extrabold uppercase tracking-wider text-slate-950">
                    TrendPulse Breaking
                  </div>
                  <div className="bg-[#0A0F16]/90 px-3 py-2">
                    <p className="font-display text-base font-extrabold uppercase leading-tight text-white">
                      {activeScene.hookCaption || activeScene.title}
                    </p>
                  </div>
                </div>
              ) : (
                <p
                  className={`text-center font-display text-lg font-extrabold uppercase leading-tight tracking-wide caption-outline ${
                    captionStyle === 'yellow_pop' ? 'text-yellow-300' : 'text-white'
                  }`}
                >
                  {activeScene.hookCaption || activeScene.title}
                </p>
              )}

              {activeScene.dialogue && (
                <p className="text-center text-[11px] font-semibold leading-snug text-slate-100 caption-outline-sm">
                  <span className="text-emerald-300">{activeScene.speakerName}:</span> “{activeScene.dialogue}”
                </p>
              )}
            </div>
          </>
        )}
      </div>

      {/* Transport + Export Controls */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setSceneIdx(0);
              setProgress(0);
              setIsPlaying(true);
            }}
            aria-label="Restart"
            className="rounded-md border border-[#2A3B50] p-1.5 text-slate-300 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={safeIdx === 0}
            onClick={() => {
              setSceneIdx(Math.max(0, safeIdx - 1));
              setProgress(0);
            }}
            aria-label="Previous scene"
            className="rounded-md border border-[#2A3B50] p-1.5 text-slate-300 hover:text-white disabled:opacity-40"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleTogglePlay}
            className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {isPlaying ? 'Pause' : 'Play All'}
          </button>
          <button
            type="button"
            disabled={safeIdx >= scenes.length - 1}
            onClick={() => {
              setSceneIdx(Math.min(scenes.length - 1, safeIdx + 1));
              setProgress(0);
            }}
            aria-label="Next scene"
            className="rounded-md border border-[#2A3B50] p-1.5 text-slate-300 hover:text-white disabled:opacity-40"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              void downloadSkitScriptTxt(skit);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#2A3B50] bg-[#131C27] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500/60"
          >
            <FileText className="h-3.5 w-3.5" />
            Script .txt
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
          >
            {exporting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {exportLabel || `${exportPct}%`}
              </>
            ) : (
              <>
                <Download className="h-3.5 w-3.5" />
                Export .webm
              </>
            )}
          </button>
        </div>
      </div>

      {exporting && (
        <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[#16202C]">
          <div className="h-full bg-amber-500 transition-[width] duration-150" style={{ width: `${exportPct}%` }} />
        </div>
      )}
      {exportError && (
        <p className="mt-2 text-xs text-red-300">{exportError}</p>
      )}

      {exportedReel && (
        <div className="mt-3 rounded-xl border border-amber-500/35 bg-[#101720] p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-amber-300">Exported Reel Ready</p>
              <p className="truncate font-mono text-[10px] text-slate-400">{exportedReel.filename}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  openMedia({
                    kind: 'video',
                    url: exportedReel.url,
                    title: skit.title,
                    filename: exportedReel.filename,
                    mimeType: exportedReel.mimeType,
                  })
                }
                className="inline-flex items-center gap-1 rounded-md border border-[#2A3B50] bg-[#0B1117] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-emerald-500/60 hover:text-emerald-300"
              >
                <Maximize2 className="h-3 w-3" />
                Expand
              </button>
              <button
                type="button"
                onClick={() =>
                  void triggerDownload(
                    exportedReel.blob,
                    exportedReel.filename,
                    exportedReel.mimeType
                  )
                }
                className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400"
              >
                <Download className="h-3 w-3" />
                Download Video
              </button>
            </div>
          </div>
          <video
            src={exportedReel.url}
            controls
            playsInline
            className="mx-auto max-h-[320px] w-full rounded-lg bg-black object-contain"
          />
        </div>
      )}
    </div>
  );
}

export { Film };
