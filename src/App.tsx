import {
  Code2,
  Film,
  ImagePlus,
  Loader2,
  Mic,
  PanelLeft,
  Plus,
  Send,
  Square,
  TrendingUp,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChatMessageBubble } from './components/ChatMessageBubble';
import { ChatSidebar } from './components/ChatSidebar';
import { MediaLightboxProvider } from './components/MediaLightbox';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton';
import {
  RawCodeStudioModal,
  type RawCodeAttachPayload,
} from './components/RawCodeStudioModal';
import { useSpeechRecognition, useSpeechSynthesis } from './lib/browserSpeech';
import {
  buildSkitFromPromptCard,
  generateSceneVoiceoverSafe,
  renderSceneVisualAsset,
} from './lib/autoRenderPipeline';
import {
  ASPECT_RATIO_OPTIONS,
  AUTOCOMPLETE_SLASH_COMMANDS,
  NICHE_OPTIONS,
  SLASH_COMMANDS,
  TRENDING_QUICK_PICKS,
  type SlashAutocompleteId,
} from './lib/chatConstants';
import {
  detectCodeFormat,
  generateLocalFallbackCanvasCode,
  renderCodeToPng,
} from './lib/codeRenderer';
import { formatFileSize, prepareChatAttachment } from './lib/mediaAttachments';
import { base64ToBlob, exportSkitWebm } from './lib/reelExporter';
import type {
  AspectRatio,
  ChatAttachment,
  ChatMessage,
  ChatThread,
  CodeRenderFormat,
  PromptCardData,
  SkitData,
  TrendingQuickPick,
  VoicePresetId,
} from './types';

const THREADS_STORAGE_KEY = 'trendpulse_chat_threads_v1';
const AUTO_READ_STORAGE_KEY = 'trendpulse_auto_read_v1';
const TREND_CACHE_TTL_MS = 5000;

interface ChatApiResponse {
  error?: string;
  mode?: ChatMessage['mode'];
  text?: string;
  sources?: ChatMessage['sources'];
  offlineTrendMode?: boolean;
  searchProvider?: ChatMessage['searchProvider'];
  fallbackReason?: string;
  concepts?: ChatMessage['concepts'];
  promptCard?: PromptCardData;
  skit?: SkitData;
  aspectRatio?: AspectRatio;
}

function getMediaDuration(url: string, kind: 'audio' | 'video'): Promise<number | undefined> {
  return new Promise((resolve) => {
    const el = kind === 'audio' ? new Audio() : document.createElement('video');
    el.preload = 'metadata';
    const done = (val?: number) => {
      el.removeEventListener('loadedmetadata', onLoad);
      el.removeEventListener('error', onErr);
      resolve(val);
    };
    const onLoad = () => done(Number.isFinite(el.duration) ? el.duration : undefined);
    const onErr = () => done(undefined);
    el.addEventListener('loadedmetadata', onLoad);
    el.addEventListener('error', onErr);
    el.src = url;
  });
}

function slimThreadsForStorage(threads: ChatThread[]): ChatThread[] {
  return threads.slice(0, 20).map((t) => ({
    ...t,
    messages: t.messages.map((m) => ({
      id: m.id,
      role: m.role,
      text: m.text,
      createdAt: m.createdAt,
      mode: m.mode,
      aspectRatio: m.aspectRatio,
      niche: m.niche,
      sources: m.sources,
      offlineTrendMode: m.offlineTrendMode,
      searchProvider: m.searchProvider,
      fallbackReason: m.fallbackReason,
      concepts: m.concepts,
      error: m.error,
      attachments: m.attachments?.map((a) => ({
        id: a.id,
        kind: a.kind,
        name: a.name,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
        note: a.note,
      })),
      promptCard: m.promptCard
        ? {
            ...m.promptCard,
            media: undefined,
            voiceover: undefined,
            codeRendering: undefined,
          }
        : undefined,
      skit: m.skit
        ? {
            ...m.skit,
            scenes: m.skit.scenes.map((sc) => ({
              ...sc,
              media: undefined,
              voiceover: undefined,
            })),
          }
        : undefined,
    })),
  }));
}

export default function App() {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);

  const [input, setInput] = useState('');
  const [niche, setNiche] = useState<string>('All Trends');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('9:16');
  const [isSending, setIsSending] = useState(false);
  const [isSearchingWeb, setIsSearchingWeb] = useState(false);
  const [isForceOffline, setIsForceOffline] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashActiveIdx, setSlashActiveIdx] = useState(0);
  const [slashTrimOpen, setSlashTrimOpen] = useState(false);
  const [attachBusy, setAttachBusy] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [autoRead, setAutoRead] = useState(false);

  const [rawCodeModal, setRawCodeModal] = useState<{
    isOpen: boolean;
    targetMessageId?: string;
    initialCode?: string;
    initialTitle?: string;
    initialCaption?: string;
    initialAspectRatio: AspectRatio;
    audioBase64?: string;
    audioMimeType?: string;
  }>({
    isOpen: false,
    initialAspectRatio: '9:16',
  });

  const scrollEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);
  const slashPopoverRef = useRef<HTMLDivElement>(null);
  const composerPillRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const inFlightAbortRef = useRef<AbortController | null>(null);
  const inFlightThreadIdRef = useRef<string | null>(null);
  const hasHydratedRef = useRef(false);
  const autoReadRef = useRef(false);
  autoReadRef.current = autoRead;

  const speechSynth = useSpeechSynthesis();
  const speechRec = useSpeechRecognition({
    onFinalText: (chunk) => {
      setInput((prev) => (prev ? `${prev.trimEnd()} ${chunk}` : chunk));
    },
  });
  const activeTrendRequestRef = useRef<{
    text: string;
    niche: string;
    aspectRatio: AspectRatio;
    threadId: string;
  } | null>(null);
  const trendCacheRef = useRef<
    Map<string, { timestamp: number; data: ChatApiResponse }>
  >(new Map());

  // Restore sidebar state on narrow screens + saved chat threads
  useEffect(() => {
    if (window.innerWidth < 1024) {
      setSidebarOpen(false);
    }
    try {
      const savedAutoRead = localStorage.getItem(AUTO_READ_STORAGE_KEY);
      if (savedAutoRead === 'true') setAutoRead(true);
      const raw = localStorage.getItem(THREADS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ChatThread[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setThreads(parsed);
          setActiveThreadId(parsed[0].id);
        }
      }
    } catch {
      // ignore invalid saved state
    } finally {
      hasHydratedRef.current = true;
    }
    return () => {
      inFlightAbortRef.current?.abort();
      objectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  // Live elapsed timer inside the loading bubble
  useEffect(() => {
    if (!isSending) {
      setElapsedSeconds(0);
      return;
    }
    setElapsedSeconds(0);
    const interval = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isSending]);

  // Persist thread history (without binary blobs)
  useEffect(() => {
    if (!hasHydratedRef.current) return;
    try {
      localStorage.setItem(THREADS_STORAGE_KEY, JSON.stringify(slimThreadsForStorage(threads)));
    } catch {
      // ignore storage quota errors
    }
  }, [threads]);

  // Close composer '+' menu on outside click or Escape
  useEffect(() => {
    if (!attachMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target as Node)) {
        setAttachMenuOpen(false);
      }
    };
    const handleEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setAttachMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [attachMenuOpen]);

  const slashQueryMatch = input.match(/^\/([^\s]*)$/);
  const slashQuery = slashQueryMatch ? slashQueryMatch[1].toLowerCase() : '';
  const filteredSlashCommands = slashQueryMatch
    ? AUTOCOMPLETE_SLASH_COMMANDS.filter((cmd) => {
        if (!slashQuery) return true;
        return (
          cmd.command.slice(1).toLowerCase().includes(slashQuery) ||
          cmd.label.toLowerCase().includes(slashQuery) ||
          cmd.description.toLowerCase().includes(slashQuery)
        );
      })
    : [];
  const slashMenuOpen =
    Boolean(slashQueryMatch) && !slashDismissed && (filteredSlashCommands.length > 0 || slashTrimOpen);

  useEffect(() => {
    if (!slashMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const inPopover = slashPopoverRef.current?.contains(target);
      const inPill = composerPillRef.current?.contains(target);
      if (!inPopover && !inPill) {
        setSlashDismissed(true);
        setSlashTrimOpen(false);
      }
    };
    const handleEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSlashDismissed(true);
        setSlashTrimOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [slashMenuOpen]);

  const activeThread = threads.find((t) => t.id === activeThreadId) ?? null;
  const messages = activeThread?.messages ?? [];

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isSending]);

  const updateMessage = (
    threadId: string,
    messageId: string,
    updater: (msg: ChatMessage) => ChatMessage
  ) => {
    setThreads((prev) =>
      prev.map((thread) =>
        thread.id !== threadId
          ? thread
          : {
              ...thread,
              updatedAt: new Date().toISOString(),
              messages: thread.messages.map((m) => (m.id === messageId ? updater(m) : m)),
            }
      )
    );
  };

  const handleNewChat = () => {
    speechSynth.stop();
    speechRec.stop();
    setActiveThreadId(null);
    setInput('');
    if (window.innerWidth < 1024) setSidebarOpen(false);
    setTimeout(() => textareaRef.current?.focus(), 60);
  };

  const handleDeleteThread = (threadId: string) => {
    if (activeThreadId === threadId) {
      speechSynth.stop();
    }
    setThreads((prev) => {
      const next = prev.filter((t) => t.id !== threadId);
      if (activeThreadId === threadId) {
        setActiveThreadId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleRenderCodeFallback = async (
    threadId: string,
    messageId: string,
    card: PromptCardData
  ) => {
    updateMessage(threadId, messageId, (msg) =>
      msg.promptCard
        ? {
            ...msg,
            promptCard: { ...msg.promptCard, codeRendering: true, codeError: undefined },
          }
        : msg
    );

    let code = '';
    let format: CodeRenderFormat = 'svg';

    try {
      const resp = await fetch('/api/code-render/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          safePrompt: card.safeImagePrompt || card.safeVideoPrompt,
          title: card.title,
          caption: card.displayCaption,
          aspectRatio: card.aspectRatio,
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
    } catch {
      // Automatically fall back to deterministic local code generator below
    }

    if (!code) {
      code = generateLocalFallbackCanvasCode({
        title: card.title,
        caption: card.displayCaption || card.dialogue,
        prompt: card.safeImagePrompt || card.safeVideoPrompt,
        aspectRatio: card.aspectRatio,
      });
      format = 'svg';
    }

    try {
      const rendered = await renderCodeToPng({
        code,
        aspectRatio: card.aspectRatio,
        format,
      });
      objectUrlsRef.current.push(rendered.blobUrl);

      updateMessage(threadId, messageId, (msg) =>
        msg.promptCard
          ? {
              ...msg,
              promptCard: {
                ...msg.promptCard,
                codeRendering: false,
                codeError: undefined,
                generatedCode: code,
                codeFormat: rendered.format,
                media: {
                  url: rendered.blobUrl,
                  mimeType: 'image/png',
                  name: `${card.title.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'scene'}-fallback.png`,
                  kind: 'image',
                  renderSource: 'code_fallback',
                  codeFormat: rendered.format,
                  sourceCode: code,
                },
              },
            }
          : msg
      );
    } catch {
      // Second-tier local deterministic SVG fallback if AI-returned SVG had malformed markup
      try {
        const localCode = generateLocalFallbackCanvasCode({
          title: card.title,
          caption: card.displayCaption || card.dialogue,
          prompt: card.safeImagePrompt || card.safeVideoPrompt,
          aspectRatio: card.aspectRatio,
        });
        const localRendered = await renderCodeToPng({
          code: localCode,
          aspectRatio: card.aspectRatio,
          format: 'svg',
        });
        objectUrlsRef.current.push(localRendered.blobUrl);

        updateMessage(threadId, messageId, (msg) =>
          msg.promptCard
            ? {
                ...msg,
                promptCard: {
                  ...msg.promptCard,
                  codeRendering: false,
                  codeError: undefined,
                  generatedCode: localCode,
                  codeFormat: 'svg',
                  media: {
                    url: localRendered.blobUrl,
                    mimeType: 'image/png',
                    name: `${card.title.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'scene'}-fallback.png`,
                    kind: 'image',
                    renderSource: 'code_fallback',
                    codeFormat: 'svg',
                    sourceCode: localCode,
                  },
                },
              }
            : msg
        );
      } catch (err) {
        updateMessage(threadId, messageId, (msg) =>
          msg.promptCard
            ? {
                ...msg,
                promptCard: {
                  ...msg.promptCard,
                  codeRendering: false,
                  codeError:
                    err instanceof Error
                      ? err.message
                      : 'Code fallback rendering failed. Try Paste Raw Code.',
                },
              }
            : msg
        );
      }
    }
  };

  const handleAttachRawCodeMedia = (
    payload: RawCodeAttachPayload,
    targetMessageId?: string
  ) => {
    if (payload.media.url) {
      objectUrlsRef.current.push(payload.media.url);
    }

    if (targetMessageId && activeThreadId) {
      updateMessage(activeThreadId, targetMessageId, (msg) =>
        msg.promptCard
          ? {
              ...msg,
              promptCard: {
                ...msg.promptCard,
                generatedCode: payload.code,
                codeFormat: payload.format,
                codeError: undefined,
                aspectRatio: payload.aspectRatio,
                media: payload.media,
              },
            }
          : msg
      );
      return;
    }

    // Launched directly from composer -> append a new Scene Media Card in chat
    const nowIso = new Date().toISOString();
    const msgId = `msg-code-${Date.now()}`;
    const newAssistantMsg: ChatMessage = {
      id: msgId,
      role: 'assistant',
      text: `Rendered your ${payload.aspectRatio} **${payload.media.kind === 'video' ? 'WebM video' : 'PNG image'}** from raw ${payload.format.toUpperCase()} code inside a sandboxed runner.`,
      createdAt: nowIso,
      mode: payload.media.kind === 'video' ? 'video' : 'image',
      aspectRatio: payload.aspectRatio,
      niche,
      promptCard: {
        id: `card-code-${Date.now()}`,
        title: payload.title,
        displayCaption: payload.caption,
        speakerName: 'Host',
        dialogue: payload.caption || payload.title,
        voicePreset: 'playful_creator',
        safeImagePrompt: `Custom ${payload.format} graphic card: ${payload.title}`,
        safeVideoPrompt: `Animated ${payload.format} scene loop (${payload.aspectRatio})`,
        cameraDirection: `Rendered directly from ${payload.format.toUpperCase()} code.`,
        safetyNotes: 'Generated locally inside a sandboxed iframe.',
        aspectRatio: payload.aspectRatio,
        generatedCode: payload.code,
        codeFormat: payload.format,
        media: payload.media,
      },
    };

    if (!activeThreadId) {
      const newThreadId = `thread-${Date.now()}`;
      setThreads((prev) => [
        {
          id: newThreadId,
          title: payload.title || 'Raw Code Scene',
          updatedAt: nowIso,
          messages: [newAssistantMsg],
        },
        ...prev,
      ]);
      setActiveThreadId(newThreadId);
    } else {
      setThreads((prev) =>
        prev.map((t) =>
          t.id === activeThreadId
            ? { ...t, updatedAt: nowIso, messages: [...t.messages, newAssistantMsg] }
            : t
        )
      );
    }
  };

  const runAutoRenderSkitVideo = async (
    threadId: string,
    msgId: string,
    initialSkit: SkitData
  ) => {
    updateMessage(threadId, msgId, (msg) => ({
      ...msg,
      autoVideo: {
        phase: 'rendering_scenes',
        label: 'Rendering scenes...',
        progress: 12,
      },
    }));

    const scenesCopy = initialSkit.scenes.map((sc) => ({ ...sc }));

    // 1. Render scene visuals in parallel (updating each thumbnail as soon as it finishes)
    await Promise.all(
      scenesCopy.map(async (sc, idx) => {
        if (sc.media?.url) return;
        try {
          const asset = await renderSceneVisualAsset({
            title: sc.title,
            caption: sc.hookCaption || sc.dialogue,
            safePrompt: sc.safeImagePrompt || sc.safeVideoPrompt,
            aspectRatio: initialSkit.aspectRatio,
          });
          if (asset.media.url) objectUrlsRef.current.push(asset.media.url);
          scenesCopy[idx] = { ...scenesCopy[idx], media: asset.media };
          updateMessage(threadId, msgId, (msg) =>
            msg.skit
              ? {
                  ...msg,
                  skit: {
                    ...msg.skit,
                    scenes: msg.skit.scenes.map((item) =>
                      item.id === sc.id ? { ...item, media: asset.media } : item
                    ),
                  },
                }
              : msg
          );
        } catch {
          // Non-fatal: reel exporter falls back to studio backdrop
        }
      })
    );

    // 2. Generate voiceover audio (non-blocking fallback to silent timed beat)
    updateMessage(threadId, msgId, (msg) => ({
      ...msg,
      autoVideo: {
        phase: 'voicing',
        label: 'Voicing scenes...',
        progress: 45,
      },
    }));

    let anyVoiceFallback = false;
    await Promise.all(
      scenesCopy.map(async (sc, idx) => {
        if (sc.voiceover?.url) return;
        const vo = await generateSceneVoiceoverSafe({
          dialogue: sc.dialogue,
          speakerName: sc.speakerName,
          voicePreset: sc.voicePreset,
        });
        if (!vo) {
          anyVoiceFallback = true;
          return;
        }
        if (vo.url) objectUrlsRef.current.push(vo.url);
        scenesCopy[idx] = { ...scenesCopy[idx], voiceover: vo };
        updateMessage(threadId, msgId, (msg) =>
          msg.skit
            ? {
                ...msg,
                skit: {
                  ...msg.skit,
                  scenes: msg.skit.scenes.map((item) =>
                    item.id === sc.id ? { ...item, voiceover: vo } : item
                  ),
                },
              }
            : msg
        );
      })
    );

    // 3. Build playable .webm video via Canvas + MediaRecorder
    updateMessage(threadId, msgId, (msg) => ({
      ...msg,
      autoVideo: {
        phase: 'building_video',
        label: 'Building .webm...',
        progress: 65,
        usedBrowserVoiceFallback: anyVoiceFallback,
      },
    }));

    try {
      const updatedSkit: SkitData = { ...initialSkit, scenes: scenesCopy };
      const result = await exportSkitWebm(updatedSkit, 'yellow_pop', (pct, status) => {
        updateMessage(threadId, msgId, (msg) => ({
          ...msg,
          autoVideo: {
            phase: 'building_video',
            label: status || 'Building .webm...',
            progress: Math.min(99, 65 + Math.round((pct / 100) * 34)),
            usedBrowserVoiceFallback: anyVoiceFallback,
          },
        }));
      });
      objectUrlsRef.current.push(result.url);

      updateMessage(threadId, msgId, (msg) => ({
        ...msg,
        autoVideo: {
          phase: 'done',
          label: 'Video ready',
          progress: 100,
          videoUrl: result.url,
          videoFilename: result.filename,
          videoMimeType: result.mimeType,
          usedBrowserVoiceFallback: anyVoiceFallback,
        },
      }));
    } catch (err) {
      updateMessage(threadId, msgId, (msg) => ({
        ...msg,
        autoVideo: {
          phase: 'error',
          label: 'Render failed',
          progress: 0,
          usedBrowserVoiceFallback: anyVoiceFallback,
          error:
            err instanceof Error
              ? err.message
              : 'Could not auto-render .webm in this browser. Scene visuals are ready below.',
        },
      }));
    }
  };

  const runAutoRenderCardVideo = async (
    threadId: string,
    msgId: string,
    initialCard: PromptCardData
  ) => {
    updateMessage(threadId, msgId, (msg) => ({
      ...msg,
      autoVideo: {
        phase: 'rendering_scenes',
        label: 'Rendering scene visual...',
        progress: 18,
      },
    }));

    let workingCard: PromptCardData = { ...initialCard };

    // 1. Render visual PNG
    if (!workingCard.media?.url) {
      try {
        const asset = await renderSceneVisualAsset({
          title: workingCard.title,
          caption: workingCard.displayCaption || workingCard.dialogue,
          safePrompt: workingCard.safeImagePrompt || workingCard.safeVideoPrompt,
          aspectRatio: workingCard.aspectRatio,
        });
        if (asset.media.url) objectUrlsRef.current.push(asset.media.url);
        workingCard = {
          ...workingCard,
          media: asset.media,
          generatedCode: asset.code,
          codeFormat: asset.format,
        };
        updateMessage(threadId, msgId, (msg) =>
          msg.promptCard
            ? {
                ...msg,
                promptCard: {
                  ...msg.promptCard,
                  media: asset.media,
                  generatedCode: asset.code,
                  codeFormat: asset.format,
                  codeRendering: false,
                  codeError: undefined,
                },
              }
            : msg
        );
      } catch {
        // Non-fatal: exporter falls back to studio backdrop
      }
    }

    // 2. Generate voiceover safely (non-blocking fallback)
    updateMessage(threadId, msgId, (msg) => ({
      ...msg,
      autoVideo: {
        phase: 'voicing',
        label: 'Voicing...',
        progress: 48,
      },
    }));

    let usedVoiceFallback = false;
    const spoken = workingCard.dialogue || workingCard.displayCaption || workingCard.title;
    if (!workingCard.voiceover?.url && spoken.trim()) {
      const vo = await generateSceneVoiceoverSafe({
        dialogue: spoken,
        speakerName: workingCard.speakerName || 'Host',
        voicePreset: workingCard.voicePreset,
      });
      if (vo) {
        if (vo.url) objectUrlsRef.current.push(vo.url);
        workingCard = { ...workingCard, voiceover: vo };
        updateMessage(threadId, msgId, (msg) =>
          msg.promptCard
            ? { ...msg, promptCard: { ...msg.promptCard, voiceover: vo } }
            : msg
        );
      } else {
        usedVoiceFallback = true;
      }
    }

    // 3. Build playable .webm video clip
    updateMessage(threadId, msgId, (msg) => ({
      ...msg,
      autoVideo: {
        phase: 'building_video',
        label: 'Building .webm...',
        progress: 68,
        usedBrowserVoiceFallback: usedVoiceFallback,
      },
    }));

    try {
      const singleSkit = buildSkitFromPromptCard(workingCard);
      const result = await exportSkitWebm(singleSkit, 'yellow_pop', (pct, status) => {
        updateMessage(threadId, msgId, (msg) => ({
          ...msg,
          autoVideo: {
            phase: 'building_video',
            label: status || 'Building .webm...',
            progress: Math.min(99, 68 + Math.round((pct / 100) * 31)),
            usedBrowserVoiceFallback: usedVoiceFallback,
          },
        }));
      });
      objectUrlsRef.current.push(result.url);

      updateMessage(threadId, msgId, (msg) => ({
        ...msg,
        autoVideo: {
          phase: 'done',
          label: 'Video ready',
          progress: 100,
          videoUrl: result.url,
          videoFilename: result.filename,
          videoMimeType: result.mimeType,
          usedBrowserVoiceFallback: usedVoiceFallback,
        },
      }));
    } catch (err) {
      updateMessage(threadId, msgId, (msg) => ({
        ...msg,
        autoVideo: {
          phase: 'error',
          label: 'Render failed',
          progress: 0,
          usedBrowserVoiceFallback: usedVoiceFallback,
          error:
            err instanceof Error
              ? err.message
              : 'Could not auto-render .webm in this browser. Your rendered scene card is ready below.',
        },
      }));
    }
  };

  const appendAssistantMessage = (
    threadId: string,
    data: ChatApiResponse,
    chosenNiche: string,
    chosenAspectRatio: AspectRatio = aspectRatio,
    sourcePromptText = ''
  ) => {
    const msgId = `msg-a-${Date.now()}`;
    const assistantMsg: ChatMessage = {
      id: msgId,
      role: 'assistant',
      text: data.text || '',
      createdAt: new Date().toISOString(),
      mode: data.mode || 'chat',
      aspectRatio: data.aspectRatio || chosenAspectRatio,
      niche: chosenNiche,
      sources: data.sources,
      offlineTrendMode: data.offlineTrendMode,
      searchProvider: data.searchProvider,
      fallbackReason: data.fallbackReason,
      concepts: data.concepts,
      promptCard: data.promptCard,
      skit: data.skit,
    };

    setThreads((prev) =>
      prev.map((t) =>
        t.id === threadId
          ? { ...t, updatedAt: new Date().toISOString(), messages: [...t.messages, assistantMsg] }
          : t
      )
    );

    const lowerPrompt = sourcePromptText.trim().toLowerCase();
    const wantsAutoVideo =
      Boolean(data.skit) ||
      data.mode === 'video' ||
      lowerPrompt.startsWith('/video') ||
      lowerPrompt.startsWith('/skit') ||
      /\b(video|reel|clip|skit|animate|scene video)\b/.test(lowerPrompt);

    if (data.skit) {
      void runAutoRenderSkitVideo(threadId, msgId, data.skit);
    } else if (data.promptCard) {
      if (wantsAutoVideo) {
        void runAutoRenderCardVideo(threadId, msgId, data.promptCard);
      } else if (!data.promptCard.media?.url) {
        void handleRenderCodeFallback(threadId, msgId, data.promptCard);
      }
    }

    // Automatically read reply aloud if user opted into Auto-Read
    if (autoReadRef.current) {
      const readable = data.text || data.promptCard?.dialogue || data.promptCard?.displayCaption || '';
      if (readable.trim()) {
        speechSynth.speak(msgId, readable);
      }
    }
  };

  const handlePickFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setAttachMenuOpen(false);
    setAttachError(null);
    setAttachBusy(true);
    try {
      const remaining = Math.max(0, 4 - pendingAttachments.length);
      const picked = Array.from(files).slice(0, remaining);
      const prepared: ChatAttachment[] = [];
      for (const file of picked) {
        const att = await prepareChatAttachment(file);
        if (att.url) objectUrlsRef.current.push(att.url);
        prepared.push(att);
      }
      setPendingAttachments((prev) => [...prev, ...prepared].slice(0, 4));
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : 'Could not attach selected file.');
    } finally {
      setAttachBusy(false);
    }
  };

  const handleUpdateAttachmentNote = (id: string, note: string) => {
    setPendingAttachments((prev) => prev.map((a) => (a.id === id ? { ...a, note } : a)));
  };

  const handleRemovePendingAttachment = (id: string) => {
    setPendingAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const runChatRequest = async ({
    threadId,
    textToSend,
    chosenNiche,
    chosenAspectRatio,
    attachmentsToSend,
    willSearchWeb,
    forceOffline = false,
    existingHistory,
    bypassCache = false,
  }: {
    threadId: string;
    textToSend: string;
    chosenNiche: string;
    chosenAspectRatio: AspectRatio;
    attachmentsToSend: ChatAttachment[];
    willSearchWeb: boolean;
    forceOffline?: boolean;
    existingHistory: Array<{ role: string; text: string }>;
    bypassCache?: boolean;
  }) => {
    const hasAttachments = attachmentsToSend.length > 0;
    const normalizedQuery = textToSend.toLowerCase().replace(/\s+/g, ' ').trim();
    const cacheKey = `${chosenNiche}::${chosenAspectRatio}::${normalizedQuery}`;

    // 5-second client-side cache for identical text-only /trend queries (skipped on Redo / Edit)
    if (willSearchWeb && !forceOffline && !hasAttachments && !bypassCache) {
      const cached = trendCacheRef.current.get(cacheKey);
      if (cached && Date.now() - cached.timestamp < TREND_CACHE_TTL_MS) {
        appendAssistantMessage(threadId, cached.data, chosenNiche, chosenAspectRatio);
        return;
      }
    }

    const controller = new AbortController();
    inFlightAbortRef.current = controller;
    inFlightThreadIdRef.current = threadId;
    activeTrendRequestRef.current =
      willSearchWeb && !forceOffline
        ? { text: textToSend, niche: chosenNiche, aspectRatio: chosenAspectRatio, threadId }
        : null;

    setIsSearchingWeb(willSearchWeb);
    setIsForceOffline(forceOffline);
    setIsSending(true);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          message: textToSend,
          niche: chosenNiche,
          aspectRatio: chosenAspectRatio,
          enableSearch: willSearchWeb,
          forceOffline,
          history: existingHistory,
          attachments: attachmentsToSend.map((a) => ({
            kind: a.kind,
            name: a.name,
            mimeType: a.mimeType,
            dataBase64: a.dataBase64,
            keyframeImages: a.keyframeImages,
            note: a.note,
          })),
        }),
      });

      const data = (await res.json()) as ChatApiResponse;

      if (!res.ok) {
        throw new Error(data.error || `Request failed (HTTP ${res.status}).`);
      }

      if (controller.signal.aborted) return;

      if (willSearchWeb && !forceOffline) {
        trendCacheRef.current.set(cacheKey, { timestamp: Date.now(), data });
      }

      appendAssistantMessage(threadId, data, chosenNiche, chosenAspectRatio, textToSend);
    } catch (err) {
      // Ignore user-initiated aborts (Cancel or Use Offline Ideas)
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return;
      }
      const errorMsg: ChatMessage = {
        id: `msg-e-${Date.now()}`,
        role: 'assistant',
        text: '',
        error:
          err instanceof Error
            ? err.message
            : 'Network error occurred mid-request. Tap Retry / Redo to try again.',
        createdAt: new Date().toISOString(),
      };
      setThreads((prev) =>
        prev.map((t) =>
          t.id === threadId
            ? { ...t, updatedAt: new Date().toISOString(), messages: [...t.messages, errorMsg] }
            : t
        )
      );
    } finally {
      if (inFlightAbortRef.current === controller) {
        inFlightAbortRef.current = null;
        inFlightThreadIdRef.current = null;
        activeTrendRequestRef.current = null;
        setIsSending(false);
        setIsSearchingWeb(false);
        setIsForceOffline(false);
      }
    }
  };

  const sendMessage = async (
    overrideText?: string,
    overrideNiche?: string,
    enableSearch = false,
    forceOffline = false,
    reuseThreadId?: string
  ) => {
    const rawText = (overrideText ?? input).trim();
    const attachmentsToSend = !overrideText && !reuseThreadId ? pendingAttachments : [];
    const hasAttachments = attachmentsToSend.length > 0;
    const textToSend = rawText;

    if (!textToSend && !hasAttachments) return;
    if (isSending && !reuseThreadId) return;

    speechRec.stop();
    speechSynth.stop();

    const chosenNiche = overrideNiche ?? niche;
    const chosenAspectRatio = aspectRatio;
    const willSearchWeb =
      !hasAttachments && (enableSearch || textToSend.toLowerCase().startsWith('/trend'));
    const nowIso = new Date().toISOString();

    let threadId = reuseThreadId ?? activeThreadId;
    let existingHistory: Array<{ role: string; text: string }> = [];

    if (!reuseThreadId) {
      const userMsg: ChatMessage = {
        id: `msg-u-${Date.now()}`,
        role: 'user',
        text: textToSend,
        createdAt: nowIso,
        mode: willSearchWeb ? 'trend' : undefined,
        aspectRatio: chosenAspectRatio,
        niche: chosenNiche,
        attachments: hasAttachments ? attachmentsToSend : undefined,
      };

      const threadTitleSeed =
        textToSend.replace(/^\/\w+\s*/, '').slice(0, 40) ||
        attachmentsToSend[0]?.note?.slice(0, 40) ||
        attachmentsToSend[0]?.name?.slice(0, 40) ||
        'New Trend Chat';

      if (!threadId) {
        threadId = `thread-${Date.now()}`;
        const newThread: ChatThread = {
          id: threadId,
          title: threadTitleSeed,
          updatedAt: nowIso,
          messages: [userMsg],
        };
        setThreads((prev) => [newThread, ...prev]);
        setActiveThreadId(threadId);
      } else {
        const found = threads.find((t) => t.id === threadId);
        existingHistory = (found?.messages ?? []).slice(-6).map((m) => ({
          role: m.role,
          text: m.text,
        }));
        setThreads((prev) =>
          prev.map((t) =>
            t.id === threadId
              ? { ...t, updatedAt: nowIso, messages: [...t.messages, userMsg] }
              : t
          )
        );
      }

      if (!overrideText) {
        setInput('');
        setPendingAttachments([]);
        setAttachMenuOpen(false);
        setAttachError(null);
      }
      if (window.innerWidth < 1024) setSidebarOpen(false);
    } else {
      const found = threads.find((t) => t.id === threadId);
      existingHistory = (found?.messages ?? []).slice(-6).map((m) => ({
        role: m.role,
        text: m.text,
      }));
    }

    await runChatRequest({
      threadId: threadId!,
      textToSend,
      chosenNiche,
      chosenAspectRatio,
      attachmentsToSend,
      willSearchWeb,
      forceOffline,
      existingHistory,
    });
  };

  const handleRedo = (targetAssistantMsgId: string) => {
    if (!activeThreadId || isSending) return;
    const thread = threads.find((t) => t.id === activeThreadId);
    if (!thread) return;

    const targetIdx = thread.messages.findIndex((m) => m.id === targetAssistantMsgId);
    if (targetIdx === -1) return;

    // Walk backward to locate the exact user turn for this assistant reply / failed turn
    let userIdx = -1;
    for (let i = targetIdx - 1; i >= 0; i--) {
      if (thread.messages[i].role === 'user') {
        userIdx = i;
        break;
      }
    }
    if (userIdx === -1) return;

    const userMsg = thread.messages[userIdx];
    const slicedMessages = thread.messages.slice(0, userIdx + 1);
    const existingHistory = thread.messages.slice(0, userIdx).slice(-6).map((m) => ({
      role: m.role,
      text: m.text,
    }));
    const attachmentsToSend = userMsg.attachments ?? [];
    const chosenNiche = userMsg.niche ?? niche;
    const chosenAspectRatio = userMsg.aspectRatio ?? aspectRatio;
    const willSearchWeb =
      attachmentsToSend.length === 0 &&
      (userMsg.mode === 'trend' || userMsg.text.toLowerCase().startsWith('/trend'));

    speechRec.stop();
    speechSynth.stop();

    // Slice conversation back to that exact user turn (removes old reply & anything after)
    setThreads((prev) =>
      prev.map((t) =>
        t.id === thread.id
          ? { ...t, updatedAt: new Date().toISOString(), messages: slicedMessages }
          : t
      )
    );

    void runChatRequest({
      threadId: thread.id,
      textToSend: userMsg.text,
      chosenNiche,
      chosenAspectRatio,
      attachmentsToSend,
      willSearchWeb,
      existingHistory,
      bypassCache: true,
    });
  };

  const handleEditAndResend = (userMessageId: string, newText: string) => {
    if (!activeThreadId || isSending) return;
    const thread = threads.find((t) => t.id === activeThreadId);
    if (!thread) return;

    const userIdx = thread.messages.findIndex(
      (m) => m.id === userMessageId && m.role === 'user'
    );
    if (userIdx === -1) return;

    const originalMsg = thread.messages[userIdx];
    const attachmentsToSend = originalMsg.attachments ?? [];
    const trimmed = newText.trim();
    if (!trimmed && attachmentsToSend.length === 0) return;

    const chosenNiche = originalMsg.niche ?? niche;
    const chosenAspectRatio = originalMsg.aspectRatio ?? aspectRatio;
    const willSearchWeb =
      attachmentsToSend.length === 0 &&
      (originalMsg.mode === 'trend' || trimmed.toLowerCase().startsWith('/trend'));

    const updatedUserMsg: ChatMessage = {
      ...originalMsg,
      text: trimmed,
      mode: willSearchWeb ? 'trend' : undefined,
    };

    const slicedMessages = [...thread.messages.slice(0, userIdx), updatedUserMsg];
    const existingHistory = thread.messages.slice(0, userIdx).slice(-6).map((m) => ({
      role: m.role,
      text: m.text,
    }));

    speechRec.stop();
    speechSynth.stop();

    // Update user message in place and drop old reply + subsequent turns
    setThreads((prev) =>
      prev.map((t) =>
        t.id === thread.id
          ? { ...t, updatedAt: new Date().toISOString(), messages: slicedMessages }
          : t
      )
    );

    void runChatRequest({
      threadId: thread.id,
      textToSend: trimmed,
      chosenNiche,
      chosenAspectRatio,
      attachmentsToSend,
      willSearchWeb,
      existingHistory,
      bypassCache: true,
    });
  };

  const handleCancelRequest = () => {
    const canceledThreadId = inFlightThreadIdRef.current;
    inFlightAbortRef.current?.abort();
    inFlightAbortRef.current = null;
    inFlightThreadIdRef.current = null;
    activeTrendRequestRef.current = null;
    setIsSending(false);
    setIsSearchingWeb(false);
    setIsForceOffline(false);

    if (canceledThreadId) {
      const interruptedMsg: ChatMessage = {
        id: `msg-e-${Date.now()}`,
        role: 'assistant',
        text: '',
        error: 'Request canceled before completion. Tap Retry / Redo to try again.',
        createdAt: new Date().toISOString(),
      };
      setThreads((prev) =>
        prev.map((t) =>
          t.id === canceledThreadId
            ? { ...t, updatedAt: new Date().toISOString(), messages: [...t.messages, interruptedMsg] }
            : t
        )
      );
    }
  };

  const handleUseOfflineIdeas = () => {
    const req = activeTrendRequestRef.current;
    if (!req) return;
    inFlightAbortRef.current?.abort();
    inFlightAbortRef.current = null;
    inFlightThreadIdRef.current = null;
    activeTrendRequestRef.current = null;
    const thread = threads.find((t) => t.id === req.threadId);
    const existingHistory = (thread?.messages ?? [])
      .slice(0, -1)
      .slice(-6)
      .map((m) => ({ role: m.role, text: m.text }));
    void runChatRequest({
      threadId: req.threadId,
      textToSend: req.text,
      chosenNiche: req.niche,
      chosenAspectRatio: req.aspectRatio,
      attachmentsToSend: [],
      willSearchWeb: true,
      forceOffline: true,
      existingHistory,
      bypassCache: true,
    });
  };

  const handlePickTrend = (pick: TrendingQuickPick) => {
    if (isSending) return;
    setNiche(pick.niche);
    void sendMessage(pick.prompt, pick.niche, true);
  };

  const handleGenerateVoiceover = async ({
    messageId,
    sceneId,
    dialogue,
    speakerName,
    voicePreset,
  }: {
    messageId: string;
    sceneId?: string;
    dialogue: string;
    speakerName: string;
    voicePreset: VoicePresetId;
  }) => {
    if (!activeThreadId) return;
    const threadId = activeThreadId;

    const setVoiceState = (patch: Partial<NonNullable<PromptCardData['voiceover']>>) => {
      updateMessage(threadId, messageId, (msg) => {
        if (sceneId && msg.skit) {
          return {
            ...msg,
            skit: {
              ...msg.skit,
              scenes: msg.skit.scenes.map((sc) =>
                sc.id === sceneId
                  ? { ...sc, voiceover: { ...sc.voiceover, ...patch } }
                  : sc
              ),
            },
          };
        }
        if (msg.promptCard) {
          return {
            ...msg,
            promptCard: {
              ...msg.promptCard,
              voiceover: { ...msg.promptCard.voiceover, ...patch },
            },
          };
        }
        return msg;
      });
    };

    setVoiceState({ loading: true, error: undefined });

    try {
      const res = await fetch('/api/tts/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dialogue, speakerName, voicePreset }),
      });

      const data = (await res.json()) as {
        error?: string;
        audioBase64?: string;
        mimeType?: string;
        presetLabel?: string;
        voiceName?: string;
      };

      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || `Voiceover failed (HTTP ${res.status}).`);
      }

      const mimeType = data.mimeType || 'audio/wav';
      const url = URL.createObjectURL(base64ToBlob(data.audioBase64, mimeType));
      objectUrlsRef.current.push(url);
      const durationSeconds = await getMediaDuration(url, 'audio');

      setVoiceState({
        url,
        base64: data.audioBase64,
        mimeType,
        durationSeconds,
        voiceLabel: data.presetLabel || data.voiceName,
        loading: false,
        error: undefined,
      });
    } catch (err) {
      setVoiceState({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to generate voiceover.',
      });
    }
  };

  const handleChangeVoicePreset = (
    messageId: string,
    voicePreset: VoicePresetId,
    sceneId?: string
  ) => {
    if (!activeThreadId) return;
    updateMessage(activeThreadId, messageId, (msg) => {
      if (sceneId && msg.skit) {
        return {
          ...msg,
          skit: {
            ...msg.skit,
            scenes: msg.skit.scenes.map((sc) =>
              sc.id === sceneId ? { ...sc, voicePreset } : sc
            ),
          },
        };
      }
      if (msg.promptCard) {
        return { ...msg, promptCard: { ...msg.promptCard, voicePreset } };
      }
      return msg;
    });
  };

  const handleUploadMedia = async (messageId: string, file: File, sceneId?: string) => {
    if (!activeThreadId) return;
    const isVideo = file.type.startsWith('video/');
    const url = URL.createObjectURL(file);
    objectUrlsRef.current.push(url);
    const durationSeconds = isVideo ? await getMediaDuration(url, 'video') : undefined;
    const media = {
      url,
      mimeType: file.type,
      name: file.name,
      kind: (isVideo ? 'video' : 'image') as 'video' | 'image',
      durationSeconds,
    };

    updateMessage(activeThreadId, messageId, (msg) => {
      if (sceneId && msg.skit) {
        return {
          ...msg,
          skit: {
            ...msg.skit,
            scenes: msg.skit.scenes.map((sc) => (sc.id === sceneId ? { ...sc, media } : sc)),
          },
        };
      }
      if (msg.promptCard) {
        return { ...msg, promptCard: { ...msg.promptCard, media } };
      }
      return msg;
    });
  };

  const handleRemoveMedia = (messageId: string, sceneId?: string) => {
    if (!activeThreadId) return;
    updateMessage(activeThreadId, messageId, (msg) => {
      if (sceneId && msg.skit) {
        return {
          ...msg,
          skit: {
            ...msg.skit,
            scenes: msg.skit.scenes.map((sc) =>
              sc.id === sceneId ? { ...sc, media: undefined } : sc
            ),
          },
        };
      }
      if (msg.promptCard) {
        return { ...msg, promptCard: { ...msg.promptCard, media: undefined } };
      }
      return msg;
    });
  };

  const handleSelectSlashCommand = (cmdId: SlashAutocompleteId) => {
    const item = AUTOCOMPLETE_SLASH_COMMANDS.find((c) => c.command === cmdId);
    if (!item) return;

    if (item.action === 'code_modal') {
      setInput('');
      setSlashDismissed(false);
      setSlashTrimOpen(false);
      setRawCodeModal({
        isOpen: true,
        targetMessageId: undefined,
        initialCode: undefined,
        initialTitle: 'Custom Code Scene',
        initialCaption: '',
        initialAspectRatio: aspectRatio,
      });
      return;
    }

    if (item.action === 'trim_panel') {
      setSlashTrimOpen(true);
      setSlashDismissed(false);
      textareaRef.current?.focus();
      return;
    }

    setInput(item.template || `${item.command} `);
    setSlashDismissed(false);
    setSlashTrimOpen(false);
    setSlashActiveIdx(0);
    textareaRef.current?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashMenuOpen && filteredSlashCommands.length > 0 && !slashTrimOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashActiveIdx((prev) => (prev + 1) % filteredSlashCommands.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashActiveIdx(
          (prev) => (prev - 1 + filteredSlashCommands.length) % filteredSlashCommands.length
        );
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        const picked =
          filteredSlashCommands[Math.min(slashActiveIdx, filteredSlashCommands.length - 1)];
        if (picked) handleSelectSlashCommand(picked.command);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSlashDismissed(true);
        setSlashTrimOpen(false);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isSending) void sendMessage();
    }
  };

  const applySlashCommand = (template: string) => {
    setInput(template);
    setAttachMenuOpen(false);
    setSlashDismissed(false);
    setSlashTrimOpen(false);
    textareaRef.current?.focus();
  };

  const hasNonDefaultFormat = aspectRatio !== '9:16';
  const hasNonDefaultNiche = niche !== 'All Trends';

  const handleToggleAutoRead = () => {
    setAutoRead((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(AUTO_READ_STORAGE_KEY, String(next));
      } catch {
        // ignore
      }
      if (!next) speechSynth.stop();
      return next;
    });
  };

  return (
    <MediaLightboxProvider>
      <div className="flex h-dvh w-full overflow-hidden bg-[#0A0F16] text-slate-100">
      {/* Slim Collapsible Left Sidebar */}
      <ChatSidebar
        threads={threads}
        activeThreadId={activeThreadId}
        isOpen={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        onNewChat={handleNewChat}
        onSelectThread={(id) => {
          speechSynth.stop();
          setActiveThreadId(id);
          if (window.innerWidth < 1024) setSidebarOpen(false);
        }}
        onDeleteThread={handleDeleteThread}
        onPickTrend={handlePickTrend}
        isSending={isSending}
      />

      {/* Main Pure Chatbot Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Minimal Clean Top Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#1E2C3C] bg-[#0A0F16] px-4 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen((prev) => !prev)}
              aria-label={sidebarOpen ? 'Collapse sidebar' : 'Open sidebar'}
              className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-[#141E2B] hover:text-white"
            >
              <PanelLeft className="h-4 w-4" />
            </button>
            <span className="truncate font-display text-xl font-extrabold tracking-wide text-white whitespace-nowrap">
              TrendPulse <span className="text-emerald-400">Chat</span>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden text-xs text-slate-400 md:inline">
              {niche} · <span className="font-mono">{aspectRatio}</span>
            </span>
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={handleNewChat}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#263649] bg-[#121B26] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-emerald-500/60 hover:text-emerald-300 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              New Chat
            </button>
          </div>
        </header>
        <OfflineBanner />

        {/* Scrollable Chat Thread */}
        <main className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
          <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5">
            {messages.length === 0 ? (
              <div className="flex min-h-[55vh] flex-col items-center justify-center text-center">
                <p className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                  <TrendingUp className="h-3.5 w-3.5" />
                  Live Google Search Trends · Free-Tier Voiceovers · Safe Prompts
                </p>
                <h1 className="mt-3 max-w-xl font-display text-4xl font-extrabold leading-[1.05] tracking-wide text-white text-balance sm:text-5xl">
                  What’s buzzing right now?
                </h1>
                <p className="mt-3 max-w-lg text-sm leading-relaxed text-slate-400">
                  Pull live trends across Football, Music, Tech, Movies, and Global & Naija Buzz. Copy safe prompts to free video generators, drop downloads right inside chat, and export your 9:16 reel.
                </p>

                <div className="mt-7 grid w-full max-w-2xl grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {TRENDING_QUICK_PICKS.map((pick) => (
                    <button
                      key={pick.id}
                      type="button"
                      disabled={isSending}
                      onClick={() => handlePickTrend(pick)}
                      className="flex flex-col items-start rounded-xl border border-[#223041] bg-[#101720] p-3.5 text-left transition-colors hover:border-emerald-500/60 hover:bg-[#141F2C] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="text-[11px] font-medium text-emerald-400">
                        {pick.category}
                      </span>
                      <span className="mt-1 text-xs font-semibold text-slate-100">
                        {pick.label}
                      </span>
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={() =>
                      sendMessage(
                        '/skit Dictator Mbappé & Michael Oliseh arguing over transfer free-kicks and smoky jollof rice',
                        'Football'
                      )
                    }
                    className="flex flex-col items-start rounded-xl border border-amber-500/35 bg-[#101720] p-3.5 text-left transition-colors hover:border-amber-400/70 hover:bg-[#1A2029] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="text-[11px] font-medium text-amber-400">
                      Instant 4-Scene Skit
                    </span>
                    <span className="mt-1 text-xs font-semibold text-slate-100">
                      Mbappé & Oliseh Banter Skit
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              messages.map((msg, idx) => {
                const hasPrecedingUser =
                  msg.role === 'assistant' &&
                  messages.slice(0, idx).some((prev) => prev.role === 'user');
                return (
                  <ChatMessageBubble
                    key={msg.id}
                    message={msg}
                    onQuickPrompt={(p) => void sendMessage(p)}
                    onGenerateVoiceover={(params) => void handleGenerateVoiceover(params)}
                    onChangeVoicePreset={handleChangeVoicePreset}
                    onUploadMedia={(id, file, sceneId) => void handleUploadMedia(id, file, sceneId)}
                    onRemoveMedia={handleRemoveMedia}
                    onRenderCodeFallback={(msgId, card) => {
                      if (activeThreadId) {
                        void handleRenderCodeFallback(activeThreadId, msgId, card);
                      }
                    }}
                    onOpenRawCodeModal={(msgId, card) =>
                      setRawCodeModal({
                        isOpen: true,
                        targetMessageId: msgId,
                        initialCode: card.generatedCode || card.media?.sourceCode,
                        initialTitle: card.title,
                        initialCaption: card.displayCaption || card.dialogue,
                        initialAspectRatio: card.aspectRatio,
                        audioBase64: card.voiceover?.base64,
                        audioMimeType: card.voiceover?.mimeType,
                      })
                    }
                    onRedo={handleRedo}
                    onEditAndResend={handleEditAndResend}
                    isSending={isSending}
                    canRedo={hasPrecedingUser}
                    readAloud={speechSynth}
                  />
                );
              })
            )}

            {isSending && (
              <div className="flex justify-start">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl rounded-bl-sm border border-[#223041] bg-[#121B26] px-4 py-3 text-xs text-slate-300">
                  <div className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                    <span>
                      {isSearchingWeb
                        ? isForceOffline
                          ? 'Generating offline trend ideas...'
                          : 'Searching live web & crafting your reply...'
                        : 'Crafting your reply...'}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      {elapsedSeconds}s
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {isSearchingWeb && !isForceOffline && (
                      <button
                        type="button"
                        onClick={handleUseOfflineIdeas}
                        className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 transition-colors hover:border-amber-400/70 hover:bg-amber-500/20"
                      >
                        <WifiOff className="h-3 w-3" />
                        Use Offline Ideas
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleCancelRequest}
                      className="inline-flex items-center gap-1 rounded-md border border-[#2A3B50] bg-[#0B1117] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-red-500/50 hover:text-red-300"
                    >
                      <X className="h-3 w-3" />
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>
        </main>

        {/* Sticky Bottom Chat Composer — Minimal Single-Pill Design */}
        <footer className="shrink-0 border-t border-[#1E2C3C] bg-[#0A0F16] px-3 py-2.5 sm:px-6 sm:py-3">
          <div className="mx-auto w-full max-w-[820px] space-y-2">
            {/* Tiny dismissible pills shown ONLY when non-default format/niche/voice options are active */}
            {(hasNonDefaultFormat || hasNonDefaultNiche || autoRead) && (
              <div className="flex flex-wrap items-center gap-1.5 px-1">
                {hasNonDefaultNiche && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                    {niche}
                    <button
                      type="button"
                      onClick={() => setNiche('All Trends')}
                      aria-label={`Clear ${niche} niche`}
                      className="rounded-full p-0.5 text-emerald-300/80 transition-colors hover:bg-emerald-500/20 hover:text-white"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                )}
                {hasNonDefaultFormat && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-amber-300">
                    {aspectRatio}
                    <button
                      type="button"
                      onClick={() => setAspectRatio('9:16')}
                      aria-label={`Reset aspect ratio from ${aspectRatio} to 9:16`}
                      className="rounded-full p-0.5 text-amber-300/80 transition-colors hover:bg-amber-500/20 hover:text-white"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                )}
                {autoRead && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/35 bg-sky-500/10 px-2.5 py-0.5 text-[11px] font-medium text-sky-300">
                    <Volume2 className="h-2.5 w-2.5" />
                    Auto-Read
                    <button
                      type="button"
                      onClick={handleToggleAutoRead}
                      aria-label="Turn off Auto-Read"
                      className="rounded-full p-0.5 text-sky-300/80 transition-colors hover:bg-sky-500/20 hover:text-white"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                )}
              </div>
            )}

            {/* Live voice listening bar + inline error notice */}
            {speechRec.isListening && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center justify-between gap-2 rounded-2xl border border-rose-500/40 bg-rose-950/35 px-3 py-2 text-xs text-rose-100"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-rose-400 animate-pulse" />
                  <span className="truncate">
                    {speechRec.interimText ? speechRec.interimText : 'Listening… speak your prompt'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={speechRec.stop}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-500/90 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-400"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  Stop
                </button>
              </div>
            )}
            {speechRec.error && (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-950/30 px-3 py-1.5 text-[11px] text-amber-200"
              >
                <span>{speechRec.error}</span>
                <button
                  type="button"
                  onClick={speechRec.clearError}
                  aria-label="Dismiss voice notice"
                  className="rounded p-0.5 text-amber-300/80 hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            {/* Pending attachment chips with optional per-attachment note */}
            {(pendingAttachments.length > 0 || attachBusy || attachError) && (
              <div className="flex flex-wrap items-stretch gap-2">
                {pendingAttachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex min-w-[210px] max-w-[300px] flex-1 items-start gap-2 rounded-xl border border-[#243447] bg-[#101720] p-2 sm:flex-none"
                  >
                    <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-[#070B11]">
                      {att.kind === 'video' ? (
                        <video
                          src={att.url}
                          muted
                          playsInline
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <img
                          src={att.url}
                          alt={att.name}
                          className="h-full w-full object-cover"
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-1">
                        <span className="truncate text-[11px] font-medium text-slate-200">
                          {att.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemovePendingAttachment(att.id)}
                          aria-label={`Remove ${att.name}`}
                          className="rounded p-0.5 text-slate-500 hover:bg-red-500/20 hover:text-red-300"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                      <p className="text-[10px] text-slate-500">
                        {formatFileSize(att.sizeBytes)}
                        {att.keyframeImages ? ' · 4 keyframes sampled' : ''}
                      </p>
                      <input
                        type="text"
                        value={att.note || ''}
                        onChange={(e) => handleUpdateAttachmentNote(att.id, e.target.value)}
                        placeholder="Optional note (e.g. Explain this clip)"
                        className="w-full rounded border border-[#223041] bg-[#0A0F16] px-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                  </div>
                ))}
                {attachBusy && (
                  <div className="inline-flex items-center gap-2 rounded-xl border border-[#243447] bg-[#101720] px-3 py-2 text-xs text-slate-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                    Preparing attachment...
                  </div>
                )}
                {attachError && (
                  <p role="alert" className="self-center text-xs text-red-300">
                    {attachError}
                  </p>
                )}
              </div>
            )}

            {/* Single compact pill: [ + ] [ Short placeholder input ] [ Mic ] [ Send ] */}
            <div
              ref={composerPillRef}
              className="relative flex items-center gap-1.5 rounded-3xl border border-[#263649] bg-[#101720] px-2 py-1.5 transition-colors focus-within:border-emerald-500/80 sm:gap-2"
            >
              {/* Slash Command Autocomplete Popover Above Composer */}
              {slashMenuOpen && (
                <div
                  ref={slashPopoverRef}
                  role="listbox"
                  aria-label="Slash commands"
                  className="absolute right-0 bottom-14 left-0 z-40 overflow-hidden rounded-2xl border border-[#2A3B50] bg-[#0D141D] p-2 shadow-2xl"
                >
                  {slashTrimOpen ? (
                    <div className="space-y-2.5 p-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-emerald-300">
                          /trim — Aspect Ratio & Niche
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSlashTrimOpen(false);
                            setInput('');
                            textareaRef.current?.focus();
                          }}
                          className="rounded-md px-2 py-0.5 text-[10px] font-medium text-slate-400 hover:bg-[#172331] hover:text-white"
                        >
                          Done
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {ASPECT_RATIO_OPTIONS.map((ratio) => (
                          <button
                            key={ratio}
                            type="button"
                            onClick={() => setAspectRatio(ratio)}
                            className={`rounded-lg border py-1.5 font-mono text-xs font-semibold transition-colors ${
                              aspectRatio === ratio
                                ? 'border-emerald-500 bg-emerald-500 text-slate-950'
                                : 'border-[#243447] bg-[#101720] text-slate-300 hover:border-emerald-500/50'
                            }`}
                          >
                            {ratio}
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {NICHE_OPTIONS.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setNiche(opt)}
                            className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                              niche === opt
                                ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                                : 'border-[#243447] bg-[#101720] text-slate-300 hover:border-emerald-500/50'
                            }`}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-0.5">
                      {filteredSlashCommands.map((cmd, idx) => {
                        const isActive = idx === Math.min(slashActiveIdx, filteredSlashCommands.length - 1);
                        return (
                          <button
                            key={cmd.command}
                            type="button"
                            role="option"
                            aria-selected={isActive}
                            onMouseEnter={() => setSlashActiveIdx(idx)}
                            onClick={() => handleSelectSlashCommand(cmd.command)}
                            className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
                              isActive
                                ? 'bg-emerald-500/15 text-white'
                                : 'text-slate-200 hover:bg-[#172331]'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span className="shrink-0 font-mono text-xs font-semibold text-emerald-400">
                                {cmd.command}
                              </span>
                              <span className="truncate text-xs text-slate-300">
                                {cmd.description}
                              </span>
                            </div>
                            <span className="hidden shrink-0 text-[10px] font-medium text-slate-500 sm:inline">
                              {cmd.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
              {/* Hidden file pickers */}
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => {
                  void handlePickFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <input
                ref={videoInputRef}
                type="file"
                accept="video/*"
                onChange={(e) => {
                  void handlePickFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />

              {/* + Unified Tools & Attachment Popover */}
              <div ref={attachMenuRef} className="relative shrink-0 self-end">
                <button
                  type="button"
                  disabled={isSending || attachBusy}
                  onClick={() => setAttachMenuOpen((prev) => !prev)}
                  aria-label="Open attachments, modes, and format menu"
                  aria-expanded={attachMenuOpen}
                  title="Attach, Quick Modes & Format"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#263649] bg-[#141E2B] text-slate-200 transition-colors hover:border-emerald-500/60 hover:text-emerald-300 disabled:opacity-50"
                >
                  <Plus
                    className={`h-4 w-4 transition-transform duration-150 ${attachMenuOpen ? 'rotate-45 text-emerald-300' : ''}`}
                  />
                </button>

                {attachMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Composer options"
                    className="absolute bottom-12 left-0 z-40 w-[276px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-[#2A3B50] bg-[#0D141D] p-2 shadow-2xl"
                  >
                    {/* Section A: Attach Media */}
                    <div className="space-y-0.5 pb-2">
                      <div className="flex items-center justify-between px-2.5 pb-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Attach Media
                        </span>
                        {pendingAttachments.length >= 4 && (
                          <span className="text-[10px] text-amber-300">4/4 max</span>
                        )}
                      </div>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={pendingAttachments.length >= 4}
                        onClick={() => imageInputRef.current?.click()}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-[#172331] hover:text-emerald-300 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <ImagePlus className="h-4 w-4 shrink-0 text-emerald-400" />
                        Upload Photo
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={pendingAttachments.length >= 4}
                        onClick={() => videoInputRef.current?.click()}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-[#172331] hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <Film className="h-4 w-4 shrink-0 text-amber-400" />
                        Upload Video
                      </button>
                    </div>

                    <div className="my-1 border-t border-[#1E2C3C]" />

                    {/* Section B: Quick Modes */}
                    <div className="space-y-0.5 py-1.5">
                      <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Quick Modes
                      </p>
                      <div className="grid grid-cols-2 gap-1 px-1">
                        {SLASH_COMMANDS.map((cmd) => (
                          <button
                            key={cmd.command}
                            type="button"
                            role="menuitem"
                            onClick={() => applySlashCommand(cmd.template)}
                            title={cmd.description}
                            className="flex flex-col items-start rounded-xl border border-[#1E2C3C] bg-[#101720] px-2.5 py-1.5 text-left transition-colors hover:border-emerald-500/50 hover:bg-[#162230]"
                          >
                            <span className="font-mono text-[11px] font-semibold text-emerald-300">
                              {cmd.command}
                            </span>
                            <span className="truncate text-[10px] text-slate-400">
                              {cmd.command === '/trend' ? 'Live Search' : cmd.label.replace('Safe ', '')}
                            </span>
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          setRawCodeModal({
                            isOpen: true,
                            targetMessageId: undefined,
                            initialCode: undefined,
                            initialTitle: 'Custom Code Scene',
                            initialCaption: '',
                            initialAspectRatio: aspectRatio,
                          });
                        }}
                        className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-amber-300 transition-colors hover:bg-amber-500/10"
                      >
                        <Code2 className="h-4 w-4 shrink-0 text-amber-400" />
                        Paste Raw Code
                      </button>
                    </div>

                    <div className="my-1 border-t border-[#1E2C3C]" />

                    {/* Section C: Format & Niche */}
                    <div className="space-y-2.5 px-2 pt-1.5 pb-1">
                      <p className="px-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Format & Niche
                      </p>
                      <div className="space-y-1">
                        <span className="block px-0.5 text-[10px] text-slate-500">Aspect Ratio</span>
                        <div className="grid grid-cols-3 gap-1 rounded-xl border border-[#223041] bg-[#0A0F16] p-1">
                          {ASPECT_RATIO_OPTIONS.map((ratio) => (
                            <button
                              key={ratio}
                              type="button"
                              onClick={() => setAspectRatio(ratio)}
                              className={`rounded-lg py-1 font-mono text-[11px] font-semibold transition-colors ${
                                aspectRatio === ratio
                                  ? 'bg-emerald-500 text-slate-950'
                                  : 'text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              {ratio}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="composer-niche-select"
                          className="block px-0.5 text-[10px] text-slate-500"
                        >
                          Topic Niche
                        </label>
                        <select
                          id="composer-niche-select"
                          aria-label="Topic niche"
                          value={niche}
                          onChange={(e) => setNiche(e.target.value)}
                          className="w-full rounded-xl border border-[#243447] bg-[#0A0F16] px-2.5 py-2 text-xs font-medium text-slate-200 focus:border-emerald-500 focus:outline-none"
                        >
                          {NICHE_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={autoRead}
                        onClick={handleToggleAutoRead}
                        className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#1E2C3C] bg-[#0A0F16] px-2.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-emerald-500/45"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Volume2 className={`h-3.5 w-3.5 ${autoRead ? 'text-emerald-400' : 'text-slate-400'}`} />
                          Auto-Read Replies
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            autoRead
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-[#16212E] text-slate-400'
                          }`}
                        >
                          {autoRead ? 'On' : 'Off'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setInput(nextVal);
                  setSlashDismissed(false);
                  setSlashActiveIdx(0);
                  if (!nextVal.startsWith('/')) {
                    setSlashTrimOpen(false);
                  }
                }}
                onKeyDown={handleKeyDown}
                placeholder="Ask anything or /trend..."
                className={`min-h-[36px] min-w-0 flex-1 resize-none bg-transparent px-1.5 py-2 text-sm text-slate-100 placeholder:truncate placeholder:whitespace-nowrap placeholder:text-slate-500 focus:outline-none ${
                  input ? 'max-h-32 overflow-y-auto' : 'truncate whitespace-nowrap overflow-hidden'
                }`}
              />

              {/* Mic Input Button (Web Speech API) */}
              <button
                type="button"
                disabled={isSending}
                onClick={speechRec.toggle}
                aria-label={speechRec.isListening ? 'Stop voice input' : 'Start voice input'}
                title={
                  speechRec.isListening
                    ? 'Stop listening'
                    : speechRec.isSupported
                    ? 'Dictate prompt with mic'
                    : 'Voice input unavailable in this browser'
                }
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center self-end rounded-full border transition-colors disabled:opacity-50 ${
                  speechRec.isListening
                    ? 'border-rose-500/70 bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                    : 'border-[#263649] bg-[#141E2B] text-slate-300 hover:border-emerald-500/60 hover:text-emerald-300'
                }`}
              >
                {speechRec.isListening ? (
                  <Square className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                disabled={(!input.trim() && pendingAttachments.length === 0) || isSending || attachBusy}
                onClick={() => void sendMessage()}
                aria-label="Send message"
                className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 self-end rounded-full bg-emerald-500 px-3.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-emerald-900/40 disabled:text-emerald-200/40"
              >
                {isSending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">Send</span>
              </button>
            </div>
          </div>
        </footer>
      </div>

      <RawCodeStudioModal
        isOpen={rawCodeModal.isOpen}
        onClose={() => setRawCodeModal((prev) => ({ ...prev, isOpen: false }))}
        initialCode={rawCodeModal.initialCode}
        initialTitle={rawCodeModal.initialTitle}
        initialCaption={rawCodeModal.initialCaption}
        initialAspectRatio={rawCodeModal.initialAspectRatio}
        targetMessageId={rawCodeModal.targetMessageId}
        audioBase64={rawCodeModal.audioBase64}
        audioMimeType={rawCodeModal.audioMimeType}
        onAttachMedia={handleAttachRawCodeMedia}
      />
      </div>
    </MediaLightboxProvider>
  );
}
