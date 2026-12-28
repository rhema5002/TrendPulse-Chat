import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Mic,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Video,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { SpeechSynthesisController } from '../lib/browserSpeech';
import { FREE_GENERATORS, VOICE_PRESETS } from '../lib/chatConstants';
import { buildTimestampedFilename, extensionFromMimeType } from '../lib/downloadMedia';
import { base64ToBlob } from '../lib/reelExporter';
import { playSfxNow } from '../lib/sfxEngine';
import type {
  ChatMessage,
  MediaSlotState,
  PromptCardData,
  SkitScene,
  TrendConcept,
  VoicePresetId,
} from '../types';
import { InlineReelPlayer } from './InlineReelPlayer';
import { useMediaLightbox } from './MediaLightbox';

interface ChatMessageBubbleProps {
  message: ChatMessage;
  onQuickPrompt: (prompt: string) => void;
  onGenerateVoiceover: (params: {
    messageId: string;
    sceneId?: string;
    dialogue: string;
    speakerName: string;
    voicePreset: VoicePresetId;
  }) => void;
  onChangeVoicePreset: (messageId: string, voicePreset: VoicePresetId, sceneId?: string) => void;
  onUploadMedia: (messageId: string, file: File, sceneId?: string) => void;
  onRemoveMedia: (messageId: string, sceneId?: string) => void;
  onRenderCodeFallback?: (messageId: string, card: PromptCardData) => void;
  onOpenRawCodeModal?: (messageId: string, card: PromptCardData) => void;
  onRedo?: (messageId: string) => void;
  onEditAndResend?: (messageId: string, newText: string) => void;
  isSending?: boolean;
  canRedo?: boolean;
  readAloud?: SpeechSynthesisController;
}

function ReadAloudControls({
  id,
  text,
  readAloud,
  compact = false,
}: {
  id: string;
  text: string;
  readAloud?: SpeechSynthesisController;
  compact?: boolean;
}) {
  if (!readAloud || !text.trim()) return null;
  const isActive = readAloud.activeId === id && readAloud.isSpeaking;
  const hasError = readAloud.errorId === id && Boolean(readAloud.error);

  return (
    <div className="inline-flex flex-wrap items-center gap-1">
      {isActive ? (
        <>
          <button
            type="button"
            onClick={() => (readAloud.isPaused ? readAloud.resume() : readAloud.pause())}
            title={readAloud.isPaused ? 'Resume reading' : 'Pause reading'}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25"
          >
            {readAloud.isPaused ? <Play className="h-2.5 w-2.5" /> : <Pause className="h-2.5 w-2.5" />}
            {readAloud.isPaused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            onClick={readAloud.stop}
            title="Stop reading"
            aria-label="Stop reading aloud"
            className="inline-flex items-center gap-1 rounded-md border border-[#2A3B50] bg-[#0B1117] px-2 py-0.5 text-[10px] font-medium text-slate-300 transition-colors hover:border-red-500/50 hover:text-red-300"
          >
            <Square className="h-2.5 w-2.5 fill-current" />
            Stop
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => readAloud.speak(id, text)}
          title={readAloud.isSupported ? 'Read aloud with browser voice' : 'Browser TTS unavailable'}
          aria-label="Read aloud"
          className={`inline-flex items-center gap-1 rounded-md border border-[#263649] bg-[#0B1117] font-medium text-slate-300 transition-colors hover:border-emerald-500/50 hover:text-emerald-300 whitespace-nowrap ${
            compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'
          }`}
        >
          <Volume2 className="h-3 w-3 text-emerald-400" />
          Read Aloud
        </button>
      )}
      {hasError && (
        <span className="text-[10px] text-amber-300">{readAloud.error}</span>
      )}
    </div>
  );
}

function CopyButton({
  text,
  label,
  variant = 'emerald',
  className = '',
}: {
  text: string;
  label: string;
  variant?: 'emerald' | 'amber' | 'subtle';
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const el = document.createElement('textarea');
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const styles =
    copied
      ? 'bg-emerald-500 text-slate-950 border-emerald-500'
      : variant === 'amber'
      ? 'bg-amber-500 text-slate-950 border-amber-500 hover:bg-amber-400'
      : variant === 'subtle'
      ? 'bg-[#16212E] text-slate-200 border-[#2A3B50] hover:border-emerald-500/60 hover:text-emerald-300'
      : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/25';

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${styles} ${className}`}
    >
      {copied ? <Check className="h-3 w-3 shrink-0" /> : <Copy className="h-3 w-3 shrink-0" />}
      <span className="truncate">{copied ? 'Copied' : label}</span>
    </button>
  );
}

function SafeFormattedText({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1.5 text-sm leading-relaxed text-slate-200">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;

        // Render clean headings / bold markdown segments safely without innerHTML
        const isBullet = /^[-*•]\s+/.test(trimmed);
        const content = isBullet ? trimmed.replace(/^[-*•]\s+/, '') : trimmed;
        const segments = content.split(/(\*\*[^*]+\*\*)/g);

        const rendered = segments.map((seg, si) => {
          if (seg.startsWith('**') && seg.endsWith('**')) {
            return (
              <strong key={si} className="font-semibold text-white">
                {seg.slice(2, -2)}
              </strong>
            );
          }
          return <span key={si}>{seg}</span>;
        });

        if (trimmed.startsWith('### ')) {
          return (
            <h4 key={i} className="pt-1 font-display text-lg font-bold tracking-wide text-white">
              {trimmed.slice(4)}
            </h4>
          );
        }
        if (isBullet) {
          return (
            <div key={i} className="flex gap-2 pl-1">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
              <p className="flex-1">{rendered}</p>
            </div>
          );
        }
        return <p key={i}>{rendered}</p>;
      })}
    </div>
  );
}

function VoiceoverAudioBar({
  url,
  base64,
  mimeType,
  label,
}: {
  url: string;
  base64?: string;
  mimeType?: string;
  label?: string;
}) {
  const { triggerDownload } = useMediaLightbox();
  const ext = extensionFromMimeType(mimeType, 'wav');
  const filename = buildTimestampedFilename('audio', ext, label || 'voiceover');

  const handleDownload = () => {
    const source = base64 ? base64ToBlob(base64, mimeType || 'audio/wav') : url;
    void triggerDownload(source, filename, mimeType || 'audio/wav');
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <audio controls src={url} className="h-8 min-w-[180px] flex-1" preload="metadata" />
      <button
        type="button"
        onClick={handleDownload}
        title={`Download voiceover (.${ext})`}
        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#2A3B50] bg-[#101720] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition-colors hover:border-emerald-500/60 hover:text-emerald-300 whitespace-nowrap"
      >
        <Download className="h-3 w-3 text-emerald-400" />
        .{ext}
      </button>
    </div>
  );
}

function AutoVideoPlayerCard({
  message,
  canRedo,
  isSending,
  onRedo,
  readAloud,
}: {
  message: ChatMessage;
  canRedo?: boolean;
  isSending?: boolean;
  onRedo?: (messageId: string) => void;
  readAloud?: SpeechSynthesisController;
}) {
  const { openMedia, triggerDownload } = useMediaLightbox();
  const auto = message.autoVideo;
  if (!auto) return null;

  const isBusy =
    auto.phase === 'rendering_scenes' ||
    auto.phase === 'voicing' ||
    auto.phase === 'building_video';
  const title = message.skit?.title || message.promptCard?.title || 'TrendPulse Video';
  const filename =
    auto.videoFilename || buildTimestampedFilename('video', 'webm', title);
  const spokenText = message.skit
    ? message.skit.scenes.map((s) => `${s.speakerName}: ${s.dialogue}`).join('. ')
    : message.promptCard?.dialogue || message.promptCard?.displayCaption || '';

  return (
    <div className="mt-3 rounded-xl border border-emerald-500/35 bg-[#0A1118] p-3">
      {isBusy && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold text-emerald-300">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {auto.label}
            </span>
            <span className="font-mono text-[11px] font-semibold text-slate-300 tabular-nums">
              {Math.round(auto.progress)}%
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#16212E]">
            <div
              className="h-full bg-emerald-400 transition-[width] duration-200"
              style={{ width: `${Math.min(100, Math.max(4, auto.progress))}%` }}
            />
          </div>
        </div>
      )}

      {auto.phase === 'done' && auto.videoUrl && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Film className="h-4 w-4 shrink-0 text-emerald-400" />
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-white">
                  Auto-Rendered Video Ready
                </p>
                <p className="truncate font-mono text-[10px] text-slate-400">
                  {filename}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  openMedia({
                    kind: 'video',
                    url: auto.videoUrl!,
                    title,
                    filename,
                    mimeType: auto.videoMimeType || 'video/webm',
                  })
                }
                className="inline-flex items-center gap-1 rounded-md border border-[#2A3B50] bg-[#101720] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-emerald-500/60 hover:text-emerald-300"
              >
                <Maximize2 className="h-3 w-3" />
                Expand
              </button>
              <button
                type="button"
                onClick={() =>
                  void triggerDownload(
                    auto.videoUrl!,
                    filename,
                    auto.videoMimeType || 'video/webm'
                  )
                }
                className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400"
              >
                <Download className="h-3 w-3" />
                Download Video
              </button>
              {canRedo && onRedo && (
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => onRedo(message.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-45"
                >
                  <RotateCcw className="h-3 w-3" />
                  Re-tweak / Redo
                </button>
              )}
            </div>
          </div>

          <video
            src={auto.videoUrl}
            controls
            playsInline
            className="mx-auto max-h-[420px] w-full rounded-lg border border-[#1E2C3C] bg-black object-contain"
          />

          {auto.usedBrowserVoiceFallback && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
              <span>Server TTS unavailable — rendered with timed beat so it never blocks.</span>
              {spokenText && (
                <ReadAloudControls
                  id={`auto-vo-${message.id}`}
                  text={spokenText}
                  readAloud={readAloud}
                  compact
                />
              )}
            </div>
          )}
        </div>
      )}

      {auto.phase === 'error' && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
          <span>{auto.error || 'Auto-video rendering was skipped on this browser.'}</span>
          {canRedo && onRedo && (
            <button
              type="button"
              disabled={isSending}
              onClick={() => onRedo(message.id)}
              className="inline-flex items-center gap-1 rounded-md border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/25 disabled:opacity-45"
            >
              <RotateCcw className="h-3 w-3" />
              Re-tweak / Redo
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function MediaUploadSlot({
  media,
  title,
  aspectRatio,
  isRendering,
  onUpload,
  onRemove,
}: {
  media?: MediaSlotState;
  title?: string;
  aspectRatio: string;
  isRendering?: boolean;
  onUpload: (file: File) => void;
  onRemove: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const { openMedia, triggerDownload } = useMediaLightbox();

  const aspectCls =
    aspectRatio === '16:9'
      ? 'aspect-video w-full sm:w-[210px]'
      : aspectRatio === '1:1'
      ? 'aspect-square w-[148px]'
      : 'aspect-[9/16] w-[144px]';

  const slotFilename = media
    ? buildTimestampedFilename(
        media.kind === 'video' ? 'video' : 'image',
        extensionFromMimeType(media.mimeType, media.kind === 'video' ? 'webm' : 'png'),
        title || media.name
      )
    : '';

  const handleOpenPreview = () => {
    if (!media?.url) return;
    openMedia({
      kind: media.kind === 'video' ? 'video' : 'image',
      url: media.url,
      title: title || media.name || 'Scene Media',
      filename: slotFilename,
      mimeType: media.mimeType,
      svgSource: media.codeFormat === 'svg' ? media.sourceCode : undefined,
    });
  };

  const handleDownloadMedia = () => {
    if (!media?.url) return;
    void triggerDownload(media.url, slotFilename, media.mimeType);
  };

  return (
    <div className="shrink-0 space-y-1.5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer.files?.[0];
          if (f && (f.type.startsWith('video/') || f.type.startsWith('image/'))) onUpload(f);
        }}
        onClick={() => !media?.url && !isRendering && inputRef.current?.click()}
        className={`relative overflow-hidden rounded-lg border border-dashed transition-colors ${aspectCls} ${
          dragging
            ? 'border-emerald-400 bg-emerald-500/10'
            : media?.url
            ? 'border-[#2B3D52] bg-black'
            : 'cursor-pointer border-[#31465E] bg-[#0B1117] hover:border-emerald-500/60'
        }`}
      >
        {isRendering ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 bg-[#070B11] p-2 text-center">
            <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
            <span className="text-[11px] font-medium text-amber-200">
              Rendering Code Card...
            </span>
          </div>
        ) : media?.url ? (
          <>
            {media.kind === 'video' ? (
              <video src={media.url} controls playsInline muted className="h-full w-full object-cover" />
            ) : (
              <img
                src={media.url}
                alt={media.name || title || 'Rendered scene'}
                referrerPolicy="no-referrer"
                onClick={(e) => {
                  e.stopPropagation();
                  handleOpenPreview();
                }}
                title="Click to view full-screen"
                className="h-full w-full cursor-zoom-in object-cover"
              />
            )}
            <div className="absolute top-1.5 right-1.5 flex gap-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  inputRef.current?.click();
                }}
                title="Replace media"
                className="rounded bg-black/80 p-1 text-slate-200 hover:bg-emerald-500 hover:text-slate-950"
              >
                <Upload className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove();
                }}
                title="Remove media"
                className="rounded bg-black/80 p-1 text-slate-200 hover:bg-red-500 hover:text-white"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center p-2 text-center">
            <Upload className="mb-1.5 h-4 w-4 text-emerald-400" />
            <span className="text-[11px] font-semibold text-slate-200">Upload Image / Clip</span>
            <span className="mt-0.5 text-[10px] text-slate-500">Drop MP4 or PNG</span>
          </div>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime,image/png,image/jpeg,image/webp"
          onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])}
          className="hidden"
        />
      </div>

      {/* Consistent Preview / Expand & Download actions for EVERY media slot */}
      {media?.url && !isRendering && (
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={handleOpenPreview}
            title={media.kind === 'video' ? 'Expand video full-screen' : 'Preview image full-screen'}
            className="inline-flex items-center justify-center gap-1 rounded border border-[#2A3B50] bg-[#101720] px-1.5 py-1 text-[10px] font-medium text-slate-200 transition-colors hover:border-emerald-500/60 hover:text-emerald-300"
          >
            <Maximize2 className="h-2.5 w-2.5 shrink-0" />
            {media.kind === 'video' ? 'Expand' : 'Preview'}
          </button>
          <button
            type="button"
            onClick={handleDownloadMedia}
            title={media.kind === 'video' ? 'Download video' : 'Download image'}
            className="inline-flex items-center justify-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-1 text-[10px] font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25"
          >
            <Download className="h-2.5 w-2.5 shrink-0" />
            Download
          </button>
        </div>
      )}

      {media?.renderSource === 'code_fallback' && (
        <div className="inline-flex w-full items-center justify-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
          <Code2 className="h-2.5 w-2.5 shrink-0" />
          <span className="truncate">Rendered via Code Fallback</span>
        </div>
      )}
      {media?.renderSource === 'raw_code' && (
        <div className="inline-flex w-full items-center justify-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
          <Code2 className="h-2.5 w-2.5 shrink-0" />
          <span className="truncate">Raw Code Render</span>
        </div>
      )}
    </div>
  );
}

function FreeGeneratorsRow() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[11px]">
      <span className="text-slate-500">Open free generator:</span>
      {FREE_GENERATORS.map((g) => (
        <a
          key={g.id}
          href={g.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-medium text-slate-300 transition-colors hover:text-emerald-300 whitespace-nowrap"
        >
          {g.name}
          <ExternalLink className="h-2.5 w-2.5 text-slate-500" />
        </a>
      ))}
    </div>
  );
}

function SinglePromptCard({
  card,
  messageId,
  onGenerateVoiceover,
  onChangeVoicePreset,
  onUploadMedia,
  onRemoveMedia,
  onRenderCodeFallback,
  onOpenRawCodeModal,
  readAloud,
}: {
  card: PromptCardData;
  messageId: string;
  onGenerateVoiceover: ChatMessageBubbleProps['onGenerateVoiceover'];
  onChangeVoicePreset: ChatMessageBubbleProps['onChangeVoicePreset'];
  onUploadMedia: ChatMessageBubbleProps['onUploadMedia'];
  onRemoveMedia: ChatMessageBubbleProps['onRemoveMedia'];
  onRenderCodeFallback?: ChatMessageBubbleProps['onRenderCodeFallback'];
  onOpenRawCodeModal?: ChatMessageBubbleProps['onOpenRawCodeModal'];
  readAloud?: SpeechSynthesisController;
}) {
  const [voiceLine, setVoiceLine] = useState(
    card.dialogue || card.displayCaption || card.title || 'Check out this viral scene!'
  );

  return (
    <div className="mt-3 rounded-xl border border-[#243447] bg-[#0B1117] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#1E2C3C]">
        <div>
          <h4 className="font-display text-lg font-bold tracking-wide text-white">{card.title}</h4>
          {card.displayCaption && (
            <p className="text-xs font-medium text-amber-300">{card.displayCaption}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ReadAloudControls
            id={`card-${card.id}`}
            text={`${card.title}. ${card.displayCaption || ''}. ${voiceLine}`}
            readAloud={readAloud}
            compact
          />
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400">
            <ShieldCheck className="h-3.5 w-3.5" />
            Safe Visual Prompt · {card.aspectRatio}
          </span>
        </div>
      </div>

      <div className="mt-3 flex flex-col gap-3 sm:flex-row">
        <MediaUploadSlot
          media={card.media}
          title={card.title}
          aspectRatio={card.aspectRatio}
          isRendering={card.codeRendering}
          onUpload={(f) => onUploadMedia(messageId, f)}
          onRemove={() => onRemoveMedia(messageId)}
        />

        <div className="flex min-w-0 flex-1 flex-col gap-3">
          {/* Prompt copy & code-render actions */}
          <div className="flex flex-wrap items-center gap-2">
            <CopyButton
              text={`${card.safeImagePrompt}\n\nAspect Ratio: ${card.aspectRatio}`}
              label="Copy Image Prompt"
              variant="emerald"
            />
            <CopyButton
              text={`${card.safeVideoPrompt}\n\nCamera: ${card.cameraDirection}\nAspect Ratio: ${card.aspectRatio}`}
              label="Copy Video Prompt"
              variant="amber"
            />
            {onRenderCodeFallback && (
              <button
                type="button"
                disabled={card.codeRendering}
                onClick={() => onRenderCodeFallback(messageId, card)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#2A3B50] bg-[#16212E] px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 transition-colors hover:border-amber-500/60 hover:text-amber-300 disabled:opacity-50 whitespace-nowrap"
              >
                {card.codeRendering ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Code2 className="h-3 w-3 text-amber-400" />
                )}
                {card.media?.renderSource === 'code_fallback' ? 'Re-render Code' : 'Render via Code'}
              </button>
            )}
            {onOpenRawCodeModal && (
              <button
                type="button"
                onClick={() => onOpenRawCodeModal(messageId, card)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#2A3B50] bg-[#16212E] px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 transition-colors hover:border-emerald-500/60 whitespace-nowrap"
              >
                <Code2 className="h-3 w-3" />
                Paste Raw Code
              </button>
            )}
          </div>

          {card.codeError && (
            <p className="text-[11px] text-amber-300">{card.codeError}</p>
          )}

          <div className="space-y-2 text-[11px]">
            <div className="rounded-lg border border-[#1E2C3C] bg-[#101720] p-2.5">
              <p className="mb-1 inline-flex items-center gap-1 font-medium text-emerald-400">
                <ImageIcon className="h-3 w-3" />
                Image Prompt
              </p>
              <p className="font-mono leading-relaxed text-slate-200">{card.safeImagePrompt}</p>
            </div>
            <div className="rounded-lg border border-[#1E2C3C] bg-[#101720] p-2.5">
              <p className="mb-1 inline-flex items-center gap-1 font-medium text-amber-300">
                <Video className="h-3 w-3" />
                Video Motion Prompt
              </p>
              <p className="font-mono leading-relaxed text-slate-200">{card.safeVideoPrompt}</p>
            </div>
          </div>

          {card.safetyNotes && (
            <p className="text-[11px] text-slate-400">
              <strong className="text-slate-300">Safety rewrite:</strong> {card.safetyNotes}
            </p>
          )}

          <FreeGeneratorsRow />

          {/* Voiceover section (always visible on every Scene Media Card) */}
          <div className="space-y-2 border-t border-[#1E2C3C] pt-2.5">
            <label className="block text-[11px] font-medium text-slate-400">
              Voiceover line ({card.speakerName || 'Host'})
            </label>
            <input
              type="text"
              value={voiceLine}
              onChange={(e) => setVoiceLine(e.target.value)}
              placeholder="Enter spoken line for voiceover..."
              className="w-full rounded-md border border-[#263649] bg-[#101720] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Voice preset"
                value={card.voicePreset}
                onChange={(e) => onChangeVoicePreset(messageId, e.target.value as VoicePresetId)}
                className="rounded-md border border-[#263649] bg-[#101720] px-2.5 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                {VOICE_PRESETS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} ({v.voice})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={card.voiceover?.loading || !voiceLine.trim()}
                onClick={() =>
                  onGenerateVoiceover({
                    messageId,
                    dialogue: voiceLine.trim(),
                    speakerName: card.speakerName || 'Host',
                    voicePreset: card.voicePreset,
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                {card.voiceover?.loading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Mic className="h-3.5 w-3.5" />
                )}
                {card.voiceover?.url ? 'Regenerate Voiceover' : 'Generate Voiceover'}
              </button>
            </div>
            {card.voiceover?.error && (
              <p className="text-xs text-red-300">{card.voiceover.error}</p>
            )}
            {card.voiceover?.url && (
              <VoiceoverAudioBar
                url={card.voiceover.url}
                base64={card.voiceover.base64}
                mimeType={card.voiceover.mimeType}
                label={card.title}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function CompactSceneMediaStrip({
  media,
  title,
  onUpload,
  onRemove,
}: {
  media?: MediaSlotState;
  title: string;
  onUpload: (file: File) => void;
  onRemove: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const { openMedia, triggerDownload } = useMediaLightbox();

  const isVideo = media?.kind === 'video';
  const filename = media
    ? buildTimestampedFilename(
        isVideo ? 'video' : 'image',
        extensionFromMimeType(media.mimeType, isVideo ? 'webm' : 'png'),
        title || media.name
      )
    : '';

  const handlePreview = () => {
    if (!media?.url) return;
    openMedia({
      kind: isVideo ? 'video' : 'image',
      url: media.url,
      title: media.name || title,
      filename,
      mimeType: media.mimeType,
      svgSource: media.codeFormat === 'svg' ? media.sourceCode : undefined,
    });
  };

  const handleDownload = () => {
    if (!media?.url) return;
    void triggerDownload(media.url, filename, media.mimeType);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const f = e.dataTransfer.files?.[0];
        if (f && (f.type.startsWith('video/') || f.type.startsWith('image/'))) onUpload(f);
      }}
      onClick={() => !media?.url && inputRef.current?.click()}
      className={`rounded-lg border transition-colors ${
        dragging
          ? 'border-emerald-400 bg-emerald-500/10'
          : media?.url
          ? 'border-[#243447] bg-[#101720] p-1.5'
          : 'cursor-pointer border-dashed border-[#31465E] bg-[#0F1620] px-2.5 py-2 hover:border-emerald-500/60'
      }`}
    >
      {media?.url ? (
        <div className="flex flex-wrap items-center gap-2">
          {/* Compact clickable thumbnail */}
          {isVideo ? (
            <video
              src={media.url}
              controls
              playsInline
              muted
              className="h-12 w-20 shrink-0 rounded bg-black object-cover"
            />
          ) : (
            <img
              src={media.url}
              alt={media.name || title}
              referrerPolicy="no-referrer"
              onClick={(e) => {
                e.stopPropagation();
                handlePreview();
              }}
              title="Tap to view full-screen"
              className="h-12 w-12 shrink-0 cursor-zoom-in rounded border border-[#2B3D52] bg-black object-cover"
            />
          )}

          {/* Meta + compact per-scene Preview / Download actions */}
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-1.5">
            <div className="min-w-0">
              <p className="max-w-[160px] truncate text-[11px] font-medium text-slate-200 sm:max-w-[220px]">
                {media.name || (isVideo ? 'Scene clip' : 'Scene image')}
              </p>
              {media.renderSource === 'code_fallback' && (
                <span className="inline-flex items-center gap-1 text-[10px] text-amber-300">
                  <Code2 className="h-2.5 w-2.5 shrink-0" />
                  Code Fallback
                </span>
              )}
              {media.renderSource === 'raw_code' && (
                <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300">
                  <Code2 className="h-2.5 w-2.5 shrink-0" />
                  Raw Code
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={handlePreview}
                title={isVideo ? 'Preview video full-screen' : 'Preview image full-screen'}
                className="inline-flex items-center gap-1 rounded border border-[#2A3B50] bg-[#0B1117] px-2 py-1 text-[10px] font-medium text-slate-200 transition-colors hover:border-emerald-500/60 hover:text-emerald-300 whitespace-nowrap"
              >
                <Maximize2 className="h-2.5 w-2.5 shrink-0" />
                Preview
              </button>
              <button
                type="button"
                onClick={handleDownload}
                title={isVideo ? 'Download video' : 'Download image'}
                className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[10px] font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 whitespace-nowrap"
              >
                <Download className="h-2.5 w-2.5 shrink-0" />
                {isVideo ? 'Download Video' : 'Download Image'}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  inputRef.current?.click();
                }}
                title="Replace media"
                aria-label="Replace scene media"
                className="rounded border border-[#2A3B50] bg-[#0B1117] p-1 text-slate-300 hover:border-emerald-500/60 hover:text-emerald-300"
              >
                <Upload className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove();
                }}
                title="Remove media"
                aria-label="Remove scene media"
                className="rounded border border-[#2A3B50] bg-[#0B1117] p-1 text-slate-400 hover:border-red-500/60 hover:text-red-300"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-emerald-500/15 text-emerald-400">
              <Upload className="h-3.5 w-3.5" />
            </span>
            <span className="truncate text-[11px] font-semibold text-slate-200">
              Upload Image / Clip
            </span>
          </div>
          <span className="shrink-0 font-mono text-[10px] text-slate-500">MP4 · PNG · SVG</span>
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,image/png,image/jpeg,image/webp,image/svg+xml"
        onChange={(e) => {
          if (e.target.files?.[0]) onUpload(e.target.files[0]);
          e.target.value = '';
        }}
        className="hidden"
      />
    </div>
  );
}

function SkitSceneRow({
  scene,
  aspectRatio,
  messageId,
  onGenerateVoiceover,
  onChangeVoicePreset,
  onUploadMedia,
  onRemoveMedia,
}: {
  scene: SkitScene;
  aspectRatio: string;
  messageId: string;
  onGenerateVoiceover: ChatMessageBubbleProps['onGenerateVoiceover'];
  onChangeVoicePreset: ChatMessageBubbleProps['onChangeVoicePreset'];
  onUploadMedia: ChatMessageBubbleProps['onUploadMedia'];
  onRemoveMedia: ChatMessageBubbleProps['onRemoveMedia'];
}) {
  const isSecondaryScene = scene.sceneNumber > 1;

  return (
    <div className="rounded-xl border border-[#223041] bg-[#0B1117] p-2.5 sm:p-3">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 font-mono text-xs font-semibold text-emerald-400 tabular-nums">
            0{scene.sceneNumber}
          </span>
          <h5 className="truncate font-display text-base font-bold tracking-wide text-white sm:text-lg">
            {scene.title}
          </h5>
        </div>
        <span className="shrink-0 font-mono text-[10px] text-slate-500 tabular-nums">
          {scene.durationSeconds}s
        </span>
      </div>

      {/* Side-by-side Prompt Copy buttons on ONE row */}
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <CopyButton
          text={`${scene.safeImagePrompt}\n\nAspect Ratio: ${aspectRatio}`}
          label="Copy Image Prompt"
          variant="subtle"
          className="w-full px-2 py-1 text-[10px] sm:text-[11px]"
        />
        <CopyButton
          text={`${scene.safeVideoPrompt}\n\nCamera: ${scene.cameraDirection}\nAspect Ratio: ${aspectRatio}`}
          label="Copy Video Prompt"
          variant="amber"
          className="w-full px-2 py-1 text-[10px] sm:text-[11px]"
        />
      </div>

      {/* Compact Horizontal Upload / Preview / Download Strip */}
      <div className="mt-2">
        <CompactSceneMediaStrip
          media={scene.media}
          title={`scene-${scene.sceneNumber}-${scene.title}`}
          onUpload={(f) => onUploadMedia(messageId, f, scene.id)}
          onRemove={() => onRemoveMedia(messageId, scene.id)}
        />
      </div>

      {/* Tight Hook & Dialogue */}
      <div className="mt-2 space-y-1">
        <p className="text-[11px] font-semibold leading-snug text-amber-300">{scene.hookCaption}</p>
        <p className="text-xs leading-snug text-slate-200">
          <span className="font-semibold text-emerald-300">{scene.speakerName}:</span> “{scene.dialogue}”
        </p>
      </div>

      {/* Tight single row: SFX cue(s) + Voice preset + Voiceover button */}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {scene.sfxCues?.map((cue) => (
          <button
            key={cue.id}
            type="button"
            onClick={() => playSfxNow(cue.type, cue.volume)}
            title={`Play SFX (${cue.beat})`}
            className="inline-flex items-center gap-1 rounded-md border border-[#243447] bg-[#141E2B] px-2 py-1 text-[10px] font-medium text-slate-200 transition-colors hover:border-emerald-500/50 hover:text-emerald-300 whitespace-nowrap"
          >
            <Volume2 className="h-2.5 w-2.5 text-emerald-400" />
            <span className="max-w-[96px] truncate">{cue.label}</span>
          </button>
        ))}

        <select
          aria-label={`Voice preset scene ${scene.sceneNumber}`}
          value={scene.voicePreset}
          onChange={(e) =>
            onChangeVoicePreset(messageId, e.target.value as VoicePresetId, scene.id)
          }
          className="min-w-0 flex-1 rounded-md border border-[#263649] bg-[#101720] px-2 py-1 text-[11px] text-slate-100 focus:border-emerald-500 focus:outline-none sm:flex-none"
        >
          {VOICE_PRESETS.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          disabled={scene.voiceover?.loading}
          onClick={() =>
            onGenerateVoiceover({
              messageId,
              sceneId: scene.id,
              dialogue: scene.dialogue,
              speakerName: scene.speakerName,
              voicePreset: scene.voicePreset,
            })
          }
          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 whitespace-nowrap"
        >
          {scene.voiceover?.loading ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Mic className="h-3 w-3" />
          )}
          {scene.voiceover?.url ? 'Re-voice' : 'Voiceover'}
        </button>
      </div>

      {/* Collapsible prompt details (expanded on Scene 1, collapsed on secondary scenes) */}
      <details className="mt-2 group" open={!isSecondaryScene}>
        <summary className="cursor-pointer select-none text-[10px] font-medium text-slate-400 transition-colors hover:text-emerald-300">
          Scene prompt & camera details
        </summary>
        <p className="mt-1 rounded-md bg-[#101720] px-2.5 py-1.5 font-mono text-[10px] leading-relaxed text-slate-300">
          {scene.safeVideoPrompt}
        </p>
      </details>

      {scene.voiceover?.error && (
        <p className="mt-1.5 text-[11px] text-red-300">{scene.voiceover.error}</p>
      )}
      {scene.voiceover?.url && (
        <div className="mt-1.5">
          <VoiceoverAudioBar
            url={scene.voiceover.url}
            base64={scene.voiceover.base64}
            mimeType={scene.voiceover.mimeType}
            label={`scene-${scene.sceneNumber}-${scene.title}`}
          />
        </div>
      )}
    </div>
  );
}

export function ChatMessageBubble({
  message,
  onQuickPrompt,
  onGenerateVoiceover,
  onChangeVoicePreset,
  onUploadMedia,
  onRemoveMedia,
  onRenderCodeFallback,
  onOpenRawCodeModal,
  onRedo,
  onEditAndResend,
  isSending = false,
  canRedo = false,
  readAloud,
}: ChatMessageBubbleProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draftText, setDraftText] = useState(message.text);
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);
  const { openMedia, triggerDownload } = useMediaLightbox();

  useEffect(() => {
    if (isEditing) {
      setDraftText(message.text);
      setTimeout(() => {
        const el = editTextareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      }, 0);
    }
  }, [isEditing, message.text]);

  if (message.role === 'user') {
    const hasAttachments = Boolean(message.attachments && message.attachments.length > 0);
    const trimmedDraft = draftText.trim();
    const canSave = (trimmedDraft.length > 0 || hasAttachments) && !isSending;

    const handleSubmitEdit = () => {
      if (!canSave || !onEditAndResend) return;
      setIsEditing(false);
      onEditAndResend(message.id, trimmedDraft);
    };

    const handleEditKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsEditing(false);
        setDraftText(message.text);
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSubmitEdit();
      }
    };

    return (
      <div className="flex justify-end">
        <div
          className={`rounded-2xl rounded-br-sm border border-emerald-500/30 bg-emerald-500/15 px-4 py-2.5 text-sm leading-relaxed text-emerald-50 ${
            isEditing ? 'w-full max-w-[820px] sm:max-w-[80%]' : 'max-w-[85%] sm:max-w-[75%]'
          }`}
        >
          {message.attachments && message.attachments.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {message.attachments.map((att) => {
                const attFilename = buildTimestampedFilename(
                  att.kind === 'video' ? 'video' : 'image',
                  extensionFromMimeType(att.mimeType, att.kind === 'video' ? 'webm' : 'png'),
                  att.name
                );
                return (
                  <div
                    key={att.id}
                    className="overflow-hidden rounded-lg border border-emerald-500/30 bg-[#0A0F16] p-1.5"
                  >
                    {att.url ? (
                      att.kind === 'video' ? (
                        <video
                          src={att.url}
                          controls
                          playsInline
                          muted
                          className="h-28 max-w-[210px] rounded object-cover"
                        />
                      ) : (
                        <img
                          src={att.url}
                          alt={att.name}
                          onClick={() =>
                            openMedia({
                              kind: 'image',
                              url: att.url!,
                              title: att.name,
                              filename: attFilename,
                              mimeType: att.mimeType,
                            })
                          }
                          title="Click to view full-screen"
                          className="h-28 max-w-[210px] cursor-zoom-in rounded object-cover"
                        />
                      )
                    ) : (
                      <div className="flex h-16 w-28 items-center justify-center rounded bg-[#121B26] px-2 text-center text-[10px] text-slate-400">
                        {att.name}
                      </div>
                    )}
                    <p className="mt-1 max-w-[210px] truncate text-[10px] font-medium text-emerald-200/90">
                      {att.name}
                    </p>
                    {att.note && (
                      <p className="max-w-[210px] text-[10px] leading-snug text-amber-300">
                        “{att.note}”
                      </p>
                    )}
                    {att.url && (
                      <div className="mt-1.5 flex gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            openMedia({
                              kind: att.kind === 'video' ? 'video' : 'image',
                              url: att.url!,
                              title: att.name,
                              filename: attFilename,
                              mimeType: att.mimeType,
                            })
                          }
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-[#2A3B50] bg-[#121B26] px-1.5 py-0.5 text-[10px] font-medium text-slate-200 hover:border-emerald-500/60 hover:text-emerald-300"
                        >
                          <Maximize2 className="h-2.5 w-2.5" />
                          {att.kind === 'video' ? 'Expand' : 'Preview'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void triggerDownload(att.url!, attFilename, att.mimeType)}
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                        >
                          <Download className="h-2.5 w-2.5" />
                          Download
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {isEditing ? (
            <div className="space-y-2">
              <textarea
                ref={editTextareaRef}
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                onKeyDown={handleEditKeyDown}
                rows={Math.min(8, Math.max(2, draftText.split('\n').length))}
                placeholder={hasAttachments ? 'Add a note about your attachment...' : 'Edit your message...'}
                aria-label="Edit message text"
                className="w-full resize-y rounded-xl border border-emerald-500/45 bg-[#0A0F16] px-3 py-2 text-sm leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] text-emerald-200/70">
                  {hasAttachments
                    ? 'Attached media will be kept · Replaces replies below'
                    : 'Replaces replies below'}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditing(false);
                      setDraftText(message.text);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#2A3B50] bg-[#0B1117] px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition-colors hover:border-slate-500 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!canSave}
                    onClick={handleSubmitEdit}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Check className="h-3 w-3" />
                    Save & Resend
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {message.text && <p className="whitespace-pre-wrap">{message.text}</p>}
              <div className="mt-1.5 flex items-center justify-end gap-2 text-[10px] text-emerald-300/80">
                {message.niche && <span>{message.niche}</span>}
                {message.aspectRatio && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{message.aspectRatio}</span>
                  </>
                )}
                {onEditAndResend && (
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={() => setIsEditing(true)}
                    title="Edit and resend this message"
                    aria-label="Edit message"
                    className="ml-1 inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-[#0A0F16]/60 px-2 py-0.5 text-[10px] font-medium text-emerald-200 transition-colors hover:border-emerald-400/70 hover:bg-emerald-500/20 hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Pencil className="h-2.5 w-2.5" />
                    Edit
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start">
      <div className="w-full max-w-[820px] rounded-2xl rounded-bl-sm border border-[#223041] bg-[#121B26] px-4 py-3.5 sm:px-5 sm:py-4">
        {/* Quiet top label + Read Aloud */}
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <span className="font-display text-sm font-bold tracking-wide text-emerald-400">
            TrendPulse
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {!message.error && message.text && (
              <ReadAloudControls
                id={message.id}
                text={message.text}
                readAloud={readAloud}
                compact
              />
            )}
            {message.mode === 'trend' && message.offlineTrendMode ? (
              <span
                title={message.fallbackReason}
                className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300"
              >
                <WifiOff className="h-3 w-3" />
                Offline Trend Mode
              </span>
            ) : (
              <span title={message.fallbackReason} className="font-mono text-[10px] text-slate-500">
                {message.error
                  ? 'Interrupted'
                  : message.mode === 'trend'
                  ? message.searchProvider === 'google_news_rss'
                    ? 'Live News RSS'
                    : 'Live Google Search'
                  : message.mode === 'skit'
                  ? 'Multi-Scene Skit'
                  : message.mode === 'image' || message.mode === 'video'
                  ? 'Scene Media Card'
                  : 'Chat'}
              </span>
            )}
          </div>
        </div>

        {message.error ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-500/40 bg-red-950/35 px-3.5 py-2.5 text-xs leading-relaxed text-red-200"
          >
            <span className="min-w-0 flex-1">{message.error}</span>
            {canRedo && onRedo && (
              <button
                type="button"
                disabled={isSending}
                onClick={() => onRedo(message.id)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-red-400/50 bg-red-500/20 px-3 py-1.5 text-[11px] font-semibold text-red-100 transition-colors hover:bg-red-500/35 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RotateCcw className="h-3 w-3" />
                Retry / Redo
              </button>
            )}
          </div>
        ) : (
          <SafeFormattedText text={message.text} />
        )}

        {/* Grounded Search Source Chips */}
        {message.sources && message.sources.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[#1E2C3C] pt-3">
            <span className="mr-1 text-[11px] font-medium text-slate-400">Sources:</span>
            {message.sources.map((src) => (
              <a
                key={src.url}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex max-w-[220px] items-center gap-1 rounded-md border border-[#25364A] bg-[#0B1117] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-emerald-500/60 hover:text-emerald-300"
              >
                <span className="truncate">{src.title}</span>
                <ExternalLink className="h-2.5 w-2.5 shrink-0 text-slate-500" />
              </a>
            ))}
          </div>
        )}

        {/* Live Trend Video Concepts */}
        {message.concepts && message.concepts.length > 0 && (
          <div className="mt-4 space-y-2.5 border-t border-[#1E2C3C] pt-3.5">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              {message.offlineTrendMode
                ? 'Video concepts from built-in trend knowledge'
                : 'Video concepts pitched from live trends'}
            </p>
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
              {message.concepts.map((concept: TrendConcept) => (
                <div
                  key={concept.id}
                  className="flex flex-col justify-between gap-2.5 rounded-xl border border-[#233244] bg-[#0B1117] p-3"
                >
                  <div>
                    <h4 className="font-display text-base font-bold leading-snug text-white">
                      {concept.title}
                    </h4>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                      {concept.angle}
                    </p>
                    <p className="mt-1.5 text-[11px] font-medium text-amber-300">
                      “{concept.hookCaption}”
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        onQuickPrompt(`/skit ${concept.title} — ${concept.angle}`)
                      }
                      className="rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400"
                    >
                      Write Skit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onQuickPrompt(`/video ${concept.title} — ${concept.angle}`)
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-amber-500/50 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
                    >
                      <Film className="h-3 w-3" />
                      Video
                    </button>
                    <CopyButton text={concept.safeImagePrompt} label="Image" variant="subtle" />
                  </div>
                </div>
              ))}
            </div>
            <FreeGeneratorsRow />
          </div>
        )}

        {/* Auto-Rendered Playable Video / Live Progress Pill */}
        {message.autoVideo && (
          <AutoVideoPlayerCard
            message={message}
            canRedo={canRedo}
            isSending={isSending}
            onRedo={onRedo}
            readAloud={readAloud}
          />
        )}

        {/* Single Prompt Card (/image or /video) */}
        {message.promptCard && (
          <SinglePromptCard
            card={message.promptCard}
            messageId={message.id}
            onGenerateVoiceover={onGenerateVoiceover}
            onChangeVoicePreset={onChangeVoicePreset}
            onUploadMedia={onUploadMedia}
            onRemoveMedia={onRemoveMedia}
            onRenderCodeFallback={onRenderCodeFallback}
            onOpenRawCodeModal={onOpenRawCodeModal}
            readAloud={readAloud}
          />
        )}

        {/* Multi-scene Skit Card + Inline Video Preview */}
        {message.skit && (
          <div className="mt-4 space-y-3 border-t border-[#1E2C3C] pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="font-display text-2xl font-extrabold tracking-wide text-white">
                  {message.skit.title}
                </h4>
                <p className="text-xs text-slate-400">
                  {message.skit.postCaption}{' '}
                  <span className="text-emerald-400">{message.skit.hashtags.join(' ')}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  message.skit?.scenes.forEach((sc) => {
                    if (!sc.voiceover?.url && !sc.voiceover?.loading) {
                      onGenerateVoiceover({
                        messageId: message.id,
                        sceneId: sc.id,
                        dialogue: sc.dialogue,
                        speakerName: sc.speakerName,
                        voicePreset: sc.voicePreset,
                      });
                    }
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                <Mic className="h-3.5 w-3.5" />
                Voice All Scenes
              </button>
            </div>

            <div className="flex flex-col gap-2.5">
              {message.skit.scenes.map((scene) => (
                <SkitSceneRow
                  key={scene.id}
                  scene={scene}
                  aspectRatio={message.skit!.aspectRatio}
                  messageId={message.id}
                  onGenerateVoiceover={onGenerateVoiceover}
                  onChangeVoicePreset={onChangeVoicePreset}
                  onUploadMedia={onUploadMedia}
                  onRemoveMedia={onRemoveMedia}
                />
              ))}
            </div>

            <FreeGeneratorsRow />

            <InlineReelPlayer skit={message.skit} />
          </div>
        )}

        {/* Bottom action row: in-place Redo / Regenerate */}
        {!message.error && canRedo && onRedo && (
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#1E2C3C] pt-2.5">
            <button
              type="button"
              disabled={isSending}
              onClick={() => onRedo(message.id)}
              title="Regenerate this reply in place (no duplicate messages)"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#263649] bg-[#0B1117] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-emerald-500/60 hover:text-emerald-300 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RotateCcw className="h-3 w-3 text-emerald-400" />
              Redo
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
