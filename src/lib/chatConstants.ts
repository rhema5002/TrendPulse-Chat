import type {
  AspectRatio,
  CaptionStyle,
  FreeGeneratorLink,
  TrendingQuickPick,
  VoicePresetId,
} from '../types';

export const BACKDROP_IMAGE_URL = '/src/assets/images/pitch_studio_backdrop_1798451784111.jpg';

export const NICHE_OPTIONS = [
  'All Trends',
  'Football',
  'Music',
  'Tech',
  'Movies',
  'Pop Culture',
  'News',
  'Naija Buzz',
] as const;

export const ASPECT_RATIO_OPTIONS: AspectRatio[] = ['9:16', '16:9', '1:1'];

export const SLASH_COMMANDS: Array<{
  command: '/trend' | '/image' | '/video' | '/skit';
  label: string;
  description: string;
  template: string;
}> = [
  {
    command: '/trend',
    label: 'Live Trends',
    description: 'Search current web buzz & pitch 3 video ideas',
    template: '/trend what is buzzing right now in ',
  },
  {
    command: '/image',
    label: 'Safe Image Prompt',
    description: 'Write a copyright-safe still frame prompt',
    template: '/image ',
  },
  {
    command: '/video',
    label: 'Safe Video Prompt',
    description: 'Write a motion-ready video prompt + voiceover',
    template: '/video ',
  },
  {
    command: '/skit',
    label: '4-Scene Skit',
    description: 'Generate a full multi-scene skit with SFX & preview',
    template: '/skit ',
  },
];

export type SlashAutocompleteId = '/trend' | '/image' | '/video' | '/skit' | '/code' | '/trim';

export const AUTOCOMPLETE_SLASH_COMMANDS: Array<{
  command: SlashAutocompleteId;
  label: string;
  description: string;
  template?: string;
  action: 'insert' | 'code_modal' | 'trim_panel';
}> = [
  {
    command: '/trend',
    label: 'Live Trends',
    description: 'Live Google Search & News RSS trends',
    template: '/trend ',
    action: 'insert',
  },
  {
    command: '/image',
    label: 'Scene Visual',
    description: 'Scene visual card + auto-render',
    template: '/image ',
    action: 'insert',
  },
  {
    command: '/video',
    label: 'Auto Video',
    description: 'Auto-render full playable .webm video reel',
    template: '/video ',
    action: 'insert',
  },
  {
    command: '/skit',
    label: 'Multi-Scene Skit',
    description: 'Multi-scene skit + auto-render .webm reel',
    template: '/skit ',
    action: 'insert',
  },
  {
    command: '/code',
    label: 'Paste Raw Code',
    description: 'Open raw SVG/Canvas/HTML code renderer',
    action: 'code_modal',
  },
  {
    command: '/trim',
    label: 'Format & Niche',
    description: 'Switch 9:16, 16:9, 1:1 or topic niche',
    action: 'trim_panel',
  },
];

export const TRENDING_QUICK_PICKS: TrendingQuickPick[] = [
  {
    id: 'football',
    category: 'Football',
    label: 'Football Transfer & Match Buzz',
    prompt: '/trend top football transfer rumors and viral match banter right now',
    niche: 'Football',
  },
  {
    id: 'music',
    category: 'Music',
    label: 'Music & Afrobeats Drops',
    prompt: '/trend biggest global music and Afrobeats news right now',
    niche: 'Music',
  },
  {
    id: 'tech',
    category: 'Tech',
    label: 'AI, Gadgets & Tech Drama',
    prompt: '/trend biggest tech and AI launches trending right now',
    niche: 'Tech',
  },
  {
    id: 'movies',
    category: 'Movies',
    label: 'Movies & Streaming Hits',
    prompt: '/trend biggest movie trailers and streaming shows trending right now',
    niche: 'Movies',
  },
  {
    id: 'naija-global',
    category: 'Global & Naija Buzz',
    label: 'Global & Naija Buzz',
    prompt: '/trend top trending pop culture and Nigeria news buzzing globally right now',
    niche: 'Naija Buzz',
  },
];

export const FREE_GENERATORS: FreeGeneratorLink[] = [
  {
    id: 'flow',
    name: 'Google Flow',
    url: 'https://labs.google/fx/tools/flow',
    tag: 'Video',
  },
  {
    id: 'whisk',
    name: 'Whisk',
    url: 'https://labs.google/fx/tools/whisk',
    tag: 'Image',
  },
  {
    id: 'pixverse',
    name: 'PixVerse',
    url: 'https://app.pixverse.ai/',
    tag: 'Video',
  },
  {
    id: 'dreamina',
    name: 'Dreamina',
    url: 'https://dreamina.capcut.com/',
    tag: 'Image / Video',
  },
  {
    id: 'kling',
    name: 'Kling',
    url: 'https://klingai.com/',
    tag: 'Video',
  },
];

export const VOICE_PRESETS: Array<{ id: VoicePresetId; label: string; voice: string }> = [
  { id: 'playful_creator', label: 'Playful Storyteller', voice: 'Puck' },
  { id: 'hype_reporter', label: 'Breaking News Host', voice: 'Kore' },
  { id: 'deadpan_commentator', label: 'Deadpan Analyst', voice: 'Charon' },
  { id: 'chaotic_fan', label: 'Chaotic Superfan', voice: 'Fenrir' },
  { id: 'smooth_exec', label: 'Smooth Narrator', voice: 'Zephyr' },
];

export const CAPTION_STYLES: Array<{ id: CaptionStyle; label: string }> = [
  { id: 'yellow_pop', label: 'Yellow Pop' },
  { id: 'classic', label: 'Classic White' },
  { id: 'breaking_banner', label: 'News Banner' },
];
