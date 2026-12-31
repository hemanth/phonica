export interface GeminiModelOption {
  id: string;
  label: string;
  shortLabel: string;
  badge: string;
}

export interface GeminiVoiceOption {
  name: string;
  style: string;
}

export const DEFAULT_GEMINI_LIVE_MODEL = 'models/gemini-4-live';
export const DEFAULT_GEMINI_TTS_MODEL = 'gemini-3.8-flash-tts';

export const GEMINI_LIVE_MODELS: GeminiModelOption[] = [
  { id: 'models/gemini-4-live', label: 'Gemini 4 Live (Flagship)', shortLabel: 'Gemini 4 Live', badge: 'Flagship' },
  { id: 'models/gemini-3.8-live', label: 'Gemini 3.8 Live', shortLabel: 'Gemini 3.8 Live', badge: 'Stable' },
  { id: 'models/gemini-3.1-flash-live-preview', label: 'Gemini 3.1 Flash Live (Preview)', shortLabel: 'Gemini 3.1 Live', badge: 'Preview' },
  { id: 'models/gemini-2.5-flash-native-audio-latest', label: 'Gemini 2.5 Flash Native Audio (Legacy)', shortLabel: 'Gemini 2.5 Live', badge: 'Legacy' },
];

export const GEMINI_TTS_MODELS: GeminiModelOption[] = [
  { id: 'gemini-3.8-flash-tts', label: 'Gemini 3.8 Flash TTS (Studio)', shortLabel: '3.8 Flash TTS', badge: 'Studio' },
  { id: 'gemini-3.8-flash-lite-tts', label: 'Gemini 3.8 Flash Lite TTS (Fast)', shortLabel: '3.8 Lite TTS', badge: 'Fast' },
  { id: 'gemini-3.1-flash-tts-preview', label: 'Gemini 3.1 Flash TTS (Preview)', shortLabel: '3.1 Flash TTS', badge: 'Preview' },
  { id: 'gemini-2.5-flash-preview-tts', label: 'Gemini 2.5 Flash TTS (Legacy)', shortLabel: '2.5 Flash TTS', badge: 'Legacy' },
];

export const GEMINI_TTS_FALLBACK_ORDER: string[] = GEMINI_TTS_MODELS.map((m) => m.id);

export const GEMINI_VOICES: GeminiVoiceOption[] = [
  { name: 'Puck', style: 'Upbeat & Spirited' },
  { name: 'Kore', style: 'Firm & Natural' },
  { name: 'Charon', style: 'Informative & Deep' },
  { name: 'Fenrir', style: 'Excitable & Bold' },
  { name: 'Aoede', style: 'Breezy & Melodic' },
  { name: 'Zephyr', style: 'Bright & Crisp' },
  { name: 'Leda', style: 'Youthful & Clear' },
  { name: 'Orus', style: 'Firm & Steady' },
  { name: 'Achernar', style: 'Soft & Gentle' },
  { name: 'Achird', style: 'Friendly & Warm' },
  { name: 'Algenib', style: 'Gravelly & Rich' },
  { name: 'Algieba', style: 'Smooth & Polished' },
  { name: 'Alnilam', style: 'Firm & Direct' },
  { name: 'Autonoe', style: 'Bright & Lively' },
  { name: 'Callirrhoe', style: 'Easy-going' },
  { name: 'Despina', style: 'Smooth & Even' },
  { name: 'Enceladus', style: 'Breathy & Calm' },
  { name: 'Erinome', style: 'Clear & Precise' },
  { name: 'Gacrux', style: 'Mature & Grounded' },
  { name: 'Iapetus', style: 'Clear & Crisp' },
  { name: 'Laomedeia', style: 'Upbeat & Energetic' },
  { name: 'Pulcherrima', style: 'Forward & Expressive' },
  { name: 'Rasalgethi', style: 'Informative' },
  { name: 'Sadachbia', style: 'Lively & Articulated' },
  { name: 'Sadaltager', style: 'Knowledgeable' },
  { name: 'Schedar', style: 'Even & Balanced' },
  { name: 'Sulafat', style: 'Warm & Engaging' },
  { name: 'Umbriel', style: 'Easy-going & Calm' },
  { name: 'Vindemiatrix', style: 'Gentle & Measured' },
  { name: 'Zubenelgenubi', style: 'Casual & Conversational' },
];

const VALID_LIVE_MODELS = new Set(GEMINI_LIVE_MODELS.map((m) => m.id));
const VALID_TTS_MODELS = new Set(GEMINI_TTS_MODELS.map((m) => m.id));

export function normalizeGeminiLiveModel(id?: string | null): string {
  const trimmed = (id || '').trim();
  return trimmed && VALID_LIVE_MODELS.has(trimmed) ? trimmed : DEFAULT_GEMINI_LIVE_MODEL;
}

export function normalizeGeminiTtsModel(id?: string | null): string {
  const trimmed = (id || '').trim();
  return trimmed && VALID_TTS_MODELS.has(trimmed) ? trimmed : DEFAULT_GEMINI_TTS_MODEL;
}

export function getGeminiLiveModelShortLabel(id?: string | null): string {
  const found = GEMINI_LIVE_MODELS.find((m) => m.id === id);
  return found ? found.shortLabel : 'Gemini 4 Live';
}

export function getGeminiTtsModelShortLabel(id?: string | null): string {
  const found = GEMINI_TTS_MODELS.find((m) => m.id === id);
  return found ? found.shortLabel : '3.8 Flash TTS';
}
