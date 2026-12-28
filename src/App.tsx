import {
  Code2,
  Film,
  ImagePlus,
  Loader2,
  PanelLeft,
  Plus,
  Send,
  TrendingUp,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ChatMessageBubble } from './components/ChatMessageBubble';
import { ChatSidebar } from './components/ChatSidebar';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton';
import {
  RawCodeStudioModal,
  type RawCodeAttachPayload,
} from './components/RawCodeStudioModal';
import {
  ASPECT_RATIO_OPTIONS,
  NICHE_OPTIONS,
  SLASH_COMMANDS,
  TRENDING_QUICK_PICKS,
} from './lib/chatConstants';
import {
  detectCodeFormat,
  generateLocalFallbackCanvasCode,
  renderCodeToPng,
} from './lib/codeRenderer';
import { formatFileSize, prepareChatAttachment } from './lib/mediaAttachments';
import { base64ToBlob } from './lib/reelExporter';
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
const TREND_CACHE_TTL_MS = 5000;

interface ChatApiResponse {
  error?: string;
  mode?: ChatMessage['mode'];
  text?: string;
  sources?: ChatMessage['sources'];
  offlineTrendMode?: boolean;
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
  const [attachBusy, setAttachBusy] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);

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
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const inFlightAbortRef = useRef<AbortController | null>(null);
  const hasHydratedRef = useRef(false);
  const activeTrendRequestRef = useRef<{
    text: string;
    niche: string;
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
    setActiveThreadId(null);
    setInput('');
    if (window.innerWidth < 1024) setSidebarOpen(false);
    setTimeout(() => textareaRef.current?.focus(), 60);
  };

  const handleDeleteThread = (threadId: string) => {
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

  const appendAssistantMessage = (threadId: string, data: ChatApiResponse, chosenNiche: string) => {
    const msgId = `msg-a-${Date.now()}`;
    const assistantMsg: ChatMessage = {
      id: msgId,
      role: 'assistant',
      text: data.text || '',
      createdAt: new Date().toISOString(),
      mode: data.mode || 'chat',
      aspectRatio: data.aspectRatio || aspectRatio,
      niche: chosenNiche,
      sources: data.sources,
      offlineTrendMode: data.offlineTrendMode,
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

    // Automatically render via Code Canvas Fallback when a Scene Media Card has no AI image
    if (data.promptCard && !data.promptCard.media?.url) {
      void handleRenderCodeFallback(threadId, msgId, data.promptCard);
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

    const chosenNiche = overrideNiche ?? niche;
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
        aspectRatio,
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

    // 5-second client-side cache for identical text-only /trend queries
    const normalizedQuery = textToSend.toLowerCase().replace(/\s+/g, ' ').trim();
    const cacheKey = `${chosenNiche}::${aspectRatio}::${normalizedQuery}`;
    if (willSearchWeb && !forceOffline && !hasAttachments) {
      const cached = trendCacheRef.current.get(cacheKey);
      if (cached && Date.now() - cached.timestamp < TREND_CACHE_TTL_MS) {
        appendAssistantMessage(threadId!, cached.data, chosenNiche);
        return;
      }
    }

    const controller = new AbortController();
    inFlightAbortRef.current = controller;
    activeTrendRequestRef.current =
      willSearchWeb && !forceOffline && threadId
        ? { text: textToSend, niche: chosenNiche, threadId }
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
          aspectRatio,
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

      appendAssistantMessage(threadId!, data, chosenNiche);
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
        error: err instanceof Error ? err.message : 'Something went wrong. Please retry.',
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
        activeTrendRequestRef.current = null;
        setIsSending(false);
        setIsSearchingWeb(false);
        setIsForceOffline(false);
      }
    }
  };

  const handleCancelRequest = () => {
    inFlightAbortRef.current?.abort();
    inFlightAbortRef.current = null;
    activeTrendRequestRef.current = null;
    setIsSending(false);
    setIsSearchingWeb(false);
    setIsForceOffline(false);
  };

  const handleUseOfflineIdeas = () => {
    const req = activeTrendRequestRef.current;
    if (!req) return;
    inFlightAbortRef.current?.abort();
    inFlightAbortRef.current = null;
    activeTrendRequestRef.current = null;
    void sendMessage(req.text, req.niche, true, true, req.threadId);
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

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isSending) void sendMessage();
    }
  };

  const applySlashCommand = (template: string) => {
    setInput(template);
    textareaRef.current?.focus();
  };

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#0A0F16] text-slate-100">
      {/* Slim Collapsible Left Sidebar */}
      <ChatSidebar
        threads={threads}
        activeThreadId={activeThreadId}
        isOpen={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        onNewChat={handleNewChat}
        onSelectThread={(id) => {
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
              messages.map((msg) => (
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
                />
              ))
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

        {/* Sticky Bottom Chat Composer */}
        <footer className="shrink-0 border-t border-[#1E2C3C] bg-[#0A0F16] px-4 py-3 sm:px-6">
          <div className="mx-auto w-full max-w-[880px] space-y-2.5">
            {/* Quick slash commands + Niche selector + Aspect Ratio toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {SLASH_COMMANDS.map((cmd) => (
                  <button
                    key={cmd.command}
                    type="button"
                    onClick={() => applySlashCommand(cmd.template)}
                    title={cmd.description}
                    className="rounded-md border border-[#243447] bg-[#101720] px-2.5 py-1 font-mono text-[11px] font-medium text-emerald-300 transition-colors hover:border-emerald-500/60 hover:bg-[#152230]"
                  >
                    {cmd.command}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setRawCodeModal({
                      isOpen: true,
                      targetMessageId: undefined,
                      initialCode: undefined,
                      initialTitle: 'Custom Code Scene',
                      initialCaption: '',
                      initialAspectRatio: aspectRatio,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-300 transition-colors hover:border-amber-400/70 hover:bg-amber-500/20"
                >
                  <Code2 className="h-3 w-3" />
                  Paste Raw Code
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Topic niche"
                  value={niche}
                  onChange={(e) => setNiche(e.target.value)}
                  className="rounded-md border border-[#243447] bg-[#101720] px-2.5 py-1 text-xs font-medium text-slate-200 focus:border-emerald-500 focus:outline-none"
                >
                  {NICHE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>

                <div className="flex items-center rounded-md border border-[#243447] bg-[#101720] p-0.5">
                  {ASPECT_RATIO_OPTIONS.map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => setAspectRatio(ratio)}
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
              </div>
            </div>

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

            {/* Composer Box */}
            <div className="relative flex items-end gap-2 rounded-xl border border-[#263649] bg-[#101720] p-2 focus-within:border-emerald-500">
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

              {/* + Attachment Button & Popover */}
              <div className="relative shrink-0">
                <button
                  type="button"
                  disabled={isSending || attachBusy || pendingAttachments.length >= 4}
                  onClick={() => setAttachMenuOpen((prev) => !prev)}
                  aria-label="Attach image or video"
                  title="Attach photo or video"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#263649] bg-[#141E2B] text-slate-200 transition-colors hover:border-emerald-500/60 hover:text-emerald-300 disabled:opacity-50"
                >
                  <Plus className={`h-4 w-4 transition-transform ${attachMenuOpen ? 'rotate-45' : ''}`} />
                </button>
                {attachMenuOpen && (
                  <div
                    role="menu"
                    className="absolute bottom-12 left-0 z-30 w-52 overflow-hidden rounded-xl border border-[#2A3B50] bg-[#0D141D] p-1.5 shadow-2xl"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => imageInputRef.current?.click()}
                      className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-[#172331] hover:text-emerald-300"
                    >
                      <ImagePlus className="h-4 w-4 text-emerald-400" />
                      Attach Photo (image)
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => videoInputRef.current?.click()}
                      className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-[#172331] hover:text-amber-300"
                    >
                      <Film className="h-4 w-4 text-amber-400" />
                      Attach Video (clip)
                    </button>
                  </div>
                )}
              </div>

              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  pendingAttachments.length > 0
                    ? 'Ask about your attached media (e.g. Explain this clip, Make a 9:16 parody)...'
                    : "Ask what's trending, or try /trend football, /image, /video, /skit..."
                }
                className="max-h-32 min-h-[38px] flex-1 resize-none bg-transparent px-2 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={(!input.trim() && pendingAttachments.length === 0) || isSending || attachBusy}
                onClick={() => void sendMessage()}
                aria-label="Send message"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-emerald-900/40 disabled:text-emerald-200/40"
              >
                {isSending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Send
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
  );
}
