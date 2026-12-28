import {
  Code2,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Play,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ASPECT_RATIO_OPTIONS } from '../lib/chatConstants';
import {
  buildSandboxedSrcDoc,
  CODE_FORMAT_LABELS,
  CODE_STARTER_TEMPLATES,
  detectCodeFormat,
  getCanvasDimensions,
  recordCodeToWebm,
  renderCodeToPng,
} from '../lib/codeRenderer';
import { buildTimestampedFilename } from '../lib/downloadMedia';
import type { AspectRatio, CodeRenderFormat, MediaSlotState } from '../types';
import { useMediaLightbox } from './MediaLightbox';

export interface RawCodeAttachPayload {
  title: string;
  caption: string;
  code: string;
  format: CodeRenderFormat;
  aspectRatio: AspectRatio;
  media: MediaSlotState;
}

interface RawCodeStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialCode?: string;
  initialTitle?: string;
  initialCaption?: string;
  initialAspectRatio: AspectRatio;
  targetMessageId?: string;
  audioBase64?: string;
  audioMimeType?: string;
  onAttachMedia: (payload: RawCodeAttachPayload, targetMessageId?: string) => void;
}

export function RawCodeStudioModal({
  isOpen,
  onClose,
  initialCode,
  initialTitle = 'Custom Code Scene',
  initialCaption = '',
  initialAspectRatio,
  targetMessageId,
  audioBase64,
  audioMimeType,
  onAttachMedia,
}: RawCodeStudioModalProps) {
  const [code, setCode] = useState(initialCode || CODE_STARTER_TEMPLATES.canvas2d.code);
  const [title, setTitle] = useState(initialTitle);
  const [caption, setCaption] = useState(initialCaption);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(initialAspectRatio);
  const [durationSeconds, setDurationSeconds] = useState(4);
  const [includeAudio, setIncludeAudio] = useState(Boolean(audioBase64));
  const [previewKey, setPreviewKey] = useState(1);

  const [isRenderingPng, setIsRenderingPng] = useState(false);
  const [isRecordingWebm, setIsRecordingWebm] = useState(false);
  const [recordProgress, setRecordProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const { openMedia, triggerDownload } = useMediaLightbox();
  const [lastOutput, setLastOutput] = useState<{
    kind: 'image' | 'video';
    url: string;
    mimeType: string;
    durationSeconds?: number;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setCode(initialCode || CODE_STARTER_TEMPLATES.canvas2d.code);
    setTitle(initialTitle || 'Custom Code Scene');
    setCaption(initialCaption || '');
    setAspectRatio(initialAspectRatio);
    setIncludeAudio(Boolean(audioBase64));
    setErrorMsg(null);
    setLastOutput(null);
    setRecordProgress(0);
    setPreviewKey((k) => k + 1);
  }, [isOpen, initialCode, initialTitle, initialCaption, initialAspectRatio, audioBase64]);

  const detectedFormat = useMemo(() => detectCodeFormat(code), [code]);
  const dims = useMemo(() => getCanvasDimensions(aspectRatio), [aspectRatio]);
  const previewSrcDoc = useMemo(
    () =>
      buildSandboxedSrcDoc({
        code,
        format: detectedFormat,
        width: dims.width,
        height: dims.height,
        mode: 'preview',
        durationSeconds,
      }),
    [code, detectedFormat, dims.width, dims.height, durationSeconds]
  );

  if (!isOpen) return null;

  const isBusy = isRenderingPng || isRecordingWebm;

  const handleDownloadRawCode = () => {
    const ext = detectedFormat === 'svg' ? 'svg' : 'html';
    const mime =
      detectedFormat === 'svg' ? 'image/svg+xml;charset=utf-8' : 'text/html;charset=utf-8';
    const content =
      detectedFormat === 'svg'
        ? code
        : buildSandboxedSrcDoc({
            code,
            format: detectedFormat,
            width: dims.width,
            height: dims.height,
            mode: 'preview',
            durationSeconds,
          });
    void triggerDownload(content, buildTimestampedFilename('code', ext, title), mime);
  };

  const getOutputFilename = () => {
    if (!lastOutput) return '';
    return buildTimestampedFilename(
      lastOutput.kind === 'video' ? 'video' : 'image',
      lastOutput.kind === 'video' ? 'webm' : 'png',
      title
    );
  };

  const handleRenderPng = async () => {
    if (!code.trim() || isBusy) return;
    setErrorMsg(null);
    setIsRenderingPng(true);
    try {
      const result = await renderCodeToPng({
        code,
        aspectRatio,
        format: detectedFormat,
      });
      setLastOutput({
        kind: 'image',
        url: result.blobUrl,
        mimeType: 'image/png',
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not render PNG. You can still use Download HTML/SVG below.'
      );
    } finally {
      setIsRenderingPng(false);
    }
  };

  const handleRecordWebm = async () => {
    if (!code.trim() || isBusy) return;
    setErrorMsg(null);
    setRecordProgress(0);
    setIsRecordingWebm(true);
    try {
      const result = await recordCodeToWebm({
        code,
        aspectRatio,
        durationSeconds,
        format: detectedFormat,
        audioBase64: includeAudio ? audioBase64 : undefined,
        audioMimeType: includeAudio ? audioMimeType : undefined,
        onProgress: (p) => setRecordProgress(p),
      });
      setLastOutput({
        kind: 'video',
        url: result.blobUrl,
        mimeType: result.mimeType,
        durationSeconds: result.durationSeconds,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not record WebM video directly. Use Download HTML/SVG or wrap your drawing in <canvas>.'
      );
    } finally {
      setIsRecordingWebm(false);
    }
  };

  const handleAttach = () => {
    if (!lastOutput) return;
    onAttachMedia(
      {
        title: title.trim() || 'Custom Code Scene',
        caption: caption.trim() || title.trim() || 'Rendered from raw code',
        code,
        format: detectedFormat,
        aspectRatio,
        media: {
          url: lastOutput.url,
          mimeType: lastOutput.mimeType,
          name: `${title.trim() || 'code-scene'}.${lastOutput.kind === 'video' ? 'webm' : 'png'}`,
          kind: lastOutput.kind,
          durationSeconds: lastOutput.durationSeconds,
          renderSource: 'raw_code',
          codeFormat: detectedFormat,
          sourceCode: code,
        },
      },
      targetMessageId
    );
    onClose();
  };

  const aspectBoxClass =
    aspectRatio === '16:9'
      ? 'aspect-video w-full'
      : aspectRatio === '1:1'
      ? 'aspect-square w-full max-w-[300px]'
      : 'aspect-[9/16] w-full max-w-[230px]';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Raw Code to Image and Video Converter"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[92vh] w-full max-w-[960px] flex-col overflow-hidden rounded-2xl border border-[#243447] bg-[#0D141D] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#1E2C3C] px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Code2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <h2 className="truncate font-display text-xl font-bold tracking-wide text-white">
              Raw Code → Image / Video
            </h2>
            <span className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-300">
              {CODE_FORMAT_LABELS[detectedFormat]}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close raw code converter"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-[#16202C] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-5 lg:grid-cols-[1fr_320px]">
          {/* Left: Editor & Controls */}
          <div className="flex min-w-0 flex-col gap-3">
            {/* Title + Caption */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Scene title..."
                className="rounded-lg border border-[#243447] bg-[#0A0F16] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
              <input
                type="text"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Optional caption / voiceover line..."
                className="rounded-lg border border-[#243447] bg-[#0A0F16] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            {/* Template chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-medium text-slate-400">Load template:</span>
              {(Object.keys(CODE_STARTER_TEMPLATES) as CodeRenderFormat[]).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => {
                    setCode(CODE_STARTER_TEMPLATES[fmt].code);
                    setErrorMsg(null);
                    setPreviewKey((k) => k + 1);
                  }}
                  className={`rounded-md border px-2.5 py-1 font-mono text-[10px] font-medium transition-colors ${
                    detectedFormat === fmt
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                      : 'border-[#243447] bg-[#101720] text-slate-300 hover:border-emerald-500/40'
                  }`}
                >
                  {CODE_STARTER_TEMPLATES[fmt].label}
                </button>
              ))}
            </div>

            {/* Code textarea */}
            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              rows={12}
              placeholder="Paste SVG, HTML/CSS card, Canvas 2D, p5.js draw loop, or Three.js/WebGL snippet..."
              className="min-h-[240px] flex-1 resize-none rounded-xl border border-[#243447] bg-[#070B11] p-3 font-mono text-xs leading-relaxed text-emerald-100 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
            />

            {/* Aspect ratio, duration & sandbox notice */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center rounded-md border border-[#243447] bg-[#0A0F16] p-0.5">
                  {ASPECT_RATIO_OPTIONS.map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => {
                        setAspectRatio(ratio);
                        setPreviewKey((k) => k + 1);
                      }}
                      className={`rounded px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                        aspectRatio === ratio
                          ? 'bg-emerald-500 text-slate-950'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {ratio}
                    </button>
                  ))}
                </div>

                <select
                  aria-label="Video recording duration"
                  value={durationSeconds}
                  onChange={(e) => setDurationSeconds(Number(e.target.value))}
                  className="rounded-md border border-[#243447] bg-[#0A0F16] px-2 py-1 font-mono text-[11px] text-slate-200 focus:border-emerald-500 focus:outline-none"
                >
                  <option value={3}>3s WebM (30fps)</option>
                  <option value={4}>4s WebM (30fps)</option>
                  <option value={5}>5s WebM (30fps)</option>
                  <option value={8}>8s WebM (30fps)</option>
                </select>

                {audioBase64 && (
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
                    <input
                      type="checkbox"
                      checked={includeAudio}
                      onChange={(e) => setIncludeAudio(e.target.checked)}
                      className="rounded border-[#243447] accent-emerald-500"
                    />
                    Include voiceover
                  </label>
                )}
              </div>

              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                Sandboxed iframe · capped loops
              </span>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200"
              >
                <span>{errorMsg}</span>
                <button
                  type="button"
                  onClick={handleDownloadRawCode}
                  className="inline-flex items-center gap-1 rounded bg-amber-500 px-2 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-400"
                >
                  <Download className="h-3 w-3" />
                  Download {detectedFormat === 'svg' ? 'SVG' : 'HTML'}
                </button>
              </div>
            )}

            {/* Primary conversion buttons */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={!code.trim() || isBusy}
                onClick={() => void handleRenderPng()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
              >
                {isRenderingPng ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ImageIcon className="h-3.5 w-3.5" />
                )}
                Render Image (PNG)
              </button>

              <button
                type="button"
                disabled={!code.trim() || isBusy}
                onClick={() => void handleRecordWebm()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50"
              >
                {isRecordingWebm ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Film className="h-3.5 w-3.5" />
                )}
                {isRecordingWebm
                  ? `Recording ${Math.round(recordProgress * 100)}%`
                  : 'Record Video (WebM)'}
              </button>

              <button
                type="button"
                onClick={() => setPreviewKey((k) => k + 1)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#2A3B50] bg-[#101720] px-3 py-2 text-xs font-medium text-slate-200 hover:border-emerald-500/50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Reload Preview
              </button>

              <button
                type="button"
                onClick={handleDownloadRawCode}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#2A3B50] bg-[#101720] px-3 py-2 text-xs font-medium text-slate-200 hover:border-emerald-500/50"
              >
                <Download className="h-3.5 w-3.5" />
                Download {detectedFormat === 'svg' ? 'SVG' : 'HTML'}
              </button>
            </div>
          </div>

          {/* Right: Live sandboxed preview & exported output */}
          <div className="flex flex-col items-center gap-3">
            <div className="w-full text-center text-[11px] font-medium text-slate-400">
              {lastOutput
                ? lastOutput.kind === 'video'
                  ? 'Recorded WebM Output'
                  : 'Rendered PNG Snapshot'
                : 'Live Sandboxed Preview'}
            </div>

            <div
              className={`relative overflow-hidden rounded-xl border border-[#243447] bg-[#070B11] ${aspectBoxClass}`}
            >
              {lastOutput ? (
                lastOutput.kind === 'video' ? (
                  <video
                    src={lastOutput.url}
                    controls
                    autoPlay
                    loop
                    playsInline
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <img
                    src={lastOutput.url}
                    alt="Rendered PNG output"
                    onClick={() =>
                      openMedia({
                        kind: 'image',
                        url: lastOutput.url,
                        title: title || 'Rendered PNG Snapshot',
                        filename: getOutputFilename(),
                        mimeType: lastOutput.mimeType,
                      })
                    }
                    title="Click to view full-screen"
                    className="h-full w-full cursor-zoom-in object-contain"
                  />
                )
              ) : (
                <iframe
                  key={previewKey}
                  title="Sandboxed code preview"
                  sandbox="allow-scripts"
                  srcDoc={previewSrcDoc}
                  className="h-full w-full border-0 bg-[#070B11]"
                />
              )}
            </div>

            {lastOutput && (
              <div className="flex w-full flex-col gap-2">
                <button
                  type="button"
                  onClick={handleAttach}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  <Play className="h-3.5 w-3.5" />
                  {targetMessageId ? 'Attach to Scene Card' : 'Post Scene Card to Chat'}
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      openMedia({
                        kind: lastOutput.kind,
                        url: lastOutput.url,
                        title: title || 'Raw Code Render',
                        filename: getOutputFilename(),
                        mimeType: lastOutput.mimeType,
                      })
                    }
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#2A3B50] bg-[#101720] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500/60"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    {lastOutput.kind === 'video' ? 'Expand' : 'Preview'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void triggerDownload(
                        lastOutput.url,
                        getOutputFilename(),
                        lastOutput.mimeType
                      )
                    }
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download {lastOutput.kind === 'video' ? 'WebM' : 'PNG'}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setLastOutput(null)}
                  className="w-full rounded-lg border border-[#2A3B50] bg-[#101720] px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white"
                >
                  Back to Live Preview
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
