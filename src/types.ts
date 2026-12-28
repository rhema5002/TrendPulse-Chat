export type AspectRatio = '9:16' | '16:9' | '1:1';

export type ChatMode = 'trend' | 'image' | 'video' | 'skit' | 'chat';

export type CodeRenderFormat = 'svg' | 'html' | 'canvas2d' | 'p5' | 'webgl';

export type MediaRenderSource = 'upload' | 'code_fallback' | 'raw_code';

export type CaptionStyle = 'classic' | 'yellow_pop' | 'breaking_banner';

export type VoicePresetId =
  | 'hype_reporter'
  | 'deadpan_commentator'
  | 'playful_creator'
  | 'chaotic_fan'
  | 'smooth_exec';

export type SfxType =
  | 'whistle_blow'
  | 'crowd_cheer'
  | 'air_horn'
  | 'comedic_slip'
  | 'record_scratch'
  | 'vine_boom'
  | 'camera_flash';

export type SfxBeat = 'intro' | 'mid' | 'punchline';

export interface SfxCue {
  id: string;
  type: SfxType;
  label: string;
  beat: SfxBeat;
  volume: number;
  reason?: string;
}

export interface GroundedSource {
  url: string;
  title: string;
  domain: string;
}

export interface TrendConcept {
  id: string;
  title: string;
  angle: string;
  hookCaption: string;
  safeImagePrompt: string;
  safeVideoPrompt: string;
}

export interface MediaSlotState {
  url?: string;
  mimeType?: string;
  name?: string;
  kind?: 'video' | 'image';
  durationSeconds?: number;
  renderSource?: MediaRenderSource;
  codeFormat?: CodeRenderFormat;
  sourceCode?: string;
}

export interface VoiceoverState {
  url?: string;
  base64?: string;
  mimeType?: string;
  durationSeconds?: number;
  voiceLabel?: string;
  loading?: boolean;
  error?: string;
}

export interface PromptCardData {
  id: string;
  title: string;
  displayCaption: string;
  speakerName: string;
  dialogue: string;
  voicePreset: VoicePresetId;
  safeImagePrompt: string;
  safeVideoPrompt: string;
  cameraDirection: string;
  safetyNotes: string;
  aspectRatio: AspectRatio;
  media?: MediaSlotState;
  voiceover?: VoiceoverState;
  generatedCode?: string;
  codeFormat?: CodeRenderFormat;
  codeRendering?: boolean;
  codeError?: string;
}

export interface SkitScene {
  id: string;
  sceneNumber: number;
  title: string;
  durationSeconds: number;
  hookCaption: string;
  speakerName: string;
  dialogue: string;
  voicePreset: VoicePresetId;
  safeImagePrompt: string;
  safeVideoPrompt: string;
  cameraDirection: string;
  safetyNotes: string;
  sfxCues: SfxCue[];
  media?: MediaSlotState;
  voiceover?: VoiceoverState;
}

export interface SkitData {
  title: string;
  postCaption: string;
  hashtags: string[];
  aspectRatio: AspectRatio;
  scenes: SkitScene[];
}

export type AutoRenderVideoPhase =
  | 'rendering_scenes'
  | 'voicing'
  | 'building_video'
  | 'done'
  | 'error';

export interface AutoRenderVideoState {
  phase: AutoRenderVideoPhase;
  label: string;
  progress: number;
  videoUrl?: string;
  videoFilename?: string;
  videoMimeType?: string;
  usedBrowserVoiceFallback?: boolean;
  error?: string;
}

export interface ChatAttachment {
  id: string;
  kind: 'image' | 'video';
  name: string;
  mimeType: string;
  sizeBytes: number;
  url?: string;
  dataBase64?: string;
  keyframeImages?: Array<{ mimeType: string; dataBase64: string }>;
  note?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  mode?: ChatMode;
  aspectRatio?: AspectRatio;
  niche?: string;
  attachments?: ChatAttachment[];
  sources?: GroundedSource[];
  offlineTrendMode?: boolean;
  searchProvider?: 'google_search' | 'google_news_rss' | 'offline';
  fallbackReason?: string;
  concepts?: TrendConcept[];
  promptCard?: PromptCardData;
  skit?: SkitData;
  autoVideo?: AutoRenderVideoState;
  error?: string;
}

export interface ChatThread {
  id: string;
  title: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export interface TrendingQuickPick {
  id: string;
  category: string;
  label: string;
  prompt: string;
  niche: string;
}

export interface FreeGeneratorLink {
  id: string;
  name: string;
  url: string;
  tag: string;
}
