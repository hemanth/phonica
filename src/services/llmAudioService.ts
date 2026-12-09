import { DEFAULT_GEMINI_TTS_MODEL, GEMINI_TTS_FALLBACK_ORDER } from '../data/geminiVoices';

/**
 * LLM Audio Service
 * Generates and plays authentic native pronunciations powered by Gemini 3.8 Flash TTS & OpenAI Audio Speech
 * with fallback to direct fetch or browser synthesis.
 */

export interface LLMSpeechOptions {
  apiKey?: string;
  voice?: string;
  speed?: number;
  model?: string;
}

export class LLMAudioService {
  private static activeAudio: HTMLAudioElement | null = null;
  private static activeAudioCtx: AudioContext | null = null;
  private static activeSource: AudioBufferSourceNode | null = null;

  public static stop(): void {
    if (this.activeAudio) {
      try {
        this.activeAudio.pause();
        this.activeAudio.currentTime = 0;
      } catch (e) {
        console.warn('Error stopping audio', e);
      }
      this.activeAudio = null;
    }

    if (this.activeSource) {
      try {
        this.activeSource.stop();
        this.activeSource.disconnect();
      } catch (e) {}
      this.activeSource = null;
    }

    if (this.activeAudioCtx && this.activeAudioCtx.state !== 'closed') {
      try {
        this.activeAudioCtx.close();
      } catch (e) {}
      this.activeAudioCtx = null;
    }
  }

  /**
   * Generates authentic native speech using Gemini's latest Neural TTS models
   * (gemini-3.8-flash-tts / gemini-3.8-flash-lite-tts with fallbacks).
   * Handles both encoded container formats (audio/wav, audio/mpeg, audio/ogg)
   * and raw 16-bit linear PCM (audio/pcm, audio/L16).
   * @param text Target word or phrase to pronounce
   * @param apiKey Google Gemini API Key
   * @param voiceName Gemini prebuilt studio voice name (30 available voices)
   * @param languageName Name of the target language
   * @param preferredModel Optional preferred Gemini TTS model ID
   */
  public static async speakWithGemini(
    text: string,
    apiKey: string,
    voiceName = 'Puck',
    _languageName = 'English',
    preferredModel = DEFAULT_GEMINI_TTS_MODEL,
    playbackRate = 1.0
  ): Promise<void> {
    if (!apiKey) {
      throw new Error('No Gemini API key provided for speech generation');
    }

    this.stop();

    const orderedModels = Array.from(
      new Set([preferredModel || DEFAULT_GEMINI_TTS_MODEL, ...GEMINI_TTS_FALLBACK_ORDER])
    );
    let lastError: any = null;

    for (const model of orderedModels) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: text.trim()
                  }
                ]
              }
            ],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName
                  }
                }
              }
            }
          })
        });

        if (!res.ok) {
          lastError = new Error(`Gemini TTS (${model}) error (${res.status}): ${res.statusText}`);
          continue;
        }

        const data = await res.json();
        const inlineData = data.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data)?.inlineData;
        const base64Audio = inlineData?.data;
        const mimeType: string = (inlineData?.mimeType || '').toLowerCase();

        if (base64Audio) {
          await this.playGeminiInlineAudio(base64Audio, mimeType, playbackRate);
          return;
        }
      } catch (err) {
        lastError = err;
      }
    }

    throw lastError || new Error('Gemini TTS audio generation failed');
  }

  /**
   * Decodes base64 audio returned by Gemini TTS.
   * Gemini 3.8 Flash TTS returns container audio (audio/wav with RIFF header),
   * while legacy TTS models return raw 24kHz 16-bit PCM (audio/pcm or audio/L16).
   */
  public static async playGeminiInlineAudio(
    base64Data: string,
    mimeType = '',
    playbackRate = 1.0
  ): Promise<void> {
    const binary = atob(base64Data);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    const isRiffWav =
      bytes.byteLength >= 4 &&
      bytes[0] === 0x52 && // 'R'
      bytes[1] === 0x49 && // 'I'
      bytes[2] === 0x46 && // 'F'
      bytes[3] === 0x46;   // 'F'

    const normalizedMime = mimeType.toLowerCase();
    const isRawPcm =
      !isRiffWav &&
      (normalizedMime === '' ||
        normalizedMime.includes('audio/pcm') ||
        normalizedMime.includes('audio/l16'));

    if (isRawPcm) {
      const rateMatch = normalizedMime.match(/rate=(\d+)/);
      const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
      return this.playPcmBytes(bytes, Number.isFinite(sampleRate) ? sampleRate : 24000, playbackRate);
    }

    // Encoded container audio (audio/wav, audio/mpeg, audio/ogg, etc.)
    const resolvedMime = isRiffWav ? 'audio/wav' : (mimeType.split(';')[0] || 'audio/wav');
    try {
      const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      this.activeAudioCtx = audioCtx;
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }
      // Copy buffer so decodeAudioData gets an owned ArrayBuffer
      const arrayBuf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const audioBuffer = await audioCtx.decodeAudioData(arrayBuf);
      const source = audioCtx.createBufferSource();
      this.activeSource = source;
      source.buffer = audioBuffer;
      source.playbackRate.value = playbackRate;
      source.connect(audioCtx.destination);

      return await new Promise<void>((resolve) => {
        source.onended = () => {
          if (this.activeSource === source) {
            this.activeSource = null;
          }
          try {
            audioCtx.close();
          } catch (e) {}
          if (this.activeAudioCtx === audioCtx) {
            this.activeAudioCtx = null;
          }
          resolve();
        };
        source.start(0);
      });
    } catch (decodeErr) {
      console.warn('AudioContext.decodeAudioData failed, falling back to HTMLAudioElement', decodeErr);
      const blob = new Blob([bytes], { type: resolvedMime });
      const audioUrl = URL.createObjectURL(blob);
      const audio = new Audio(audioUrl);
      audio.playbackRate = playbackRate;
      this.activeAudio = audio;
      return new Promise<void>((resolve, reject) => {
        audio.onended = () => {
          URL.revokeObjectURL(audioUrl);
          if (this.activeAudio === audio) this.activeAudio = null;
          resolve();
        };
        audio.onerror = (e) => {
          URL.revokeObjectURL(audioUrl);
          if (this.activeAudio === audio) this.activeAudio = null;
          reject(new Error(`Encoded audio playback failed: ${e}`));
        };
        audio.play().catch((err) => {
          URL.revokeObjectURL(audioUrl);
          if (this.activeAudio === audio) this.activeAudio = null;
          reject(err);
        });
      });
    }
  }

  /**
   * Plays raw 16-bit linear PCM audio base64 data
   */
  public static async playPcmBase64(base64Data: string, sampleRate = 24000): Promise<void> {
    const binary = atob(base64Data);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return this.playPcmBytes(bytes, sampleRate);
  }

  private static async playPcmBytes(
    bytes: Uint8Array,
    sampleRate = 24000,
    playbackRate = 1.0
  ): Promise<void> {
    const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / (int16[i] < 0 ? 32768 : 32767);
    }

    const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)({
      sampleRate
    });
    this.activeAudioCtx = audioCtx;
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }

    const buffer = audioCtx.createBuffer(1, float32.length, sampleRate);
    buffer.copyToChannel(float32, 0);

    const source = audioCtx.createBufferSource();
    this.activeSource = source;
    source.buffer = buffer;
    source.playbackRate.value = playbackRate;
    source.connect(audioCtx.destination);

    return new Promise((resolve) => {
      source.onended = () => {
        if (this.activeSource === source) {
          this.activeSource = null;
        }
        try {
          audioCtx.close();
        } catch (e) {}
        if (this.activeAudioCtx === audioCtx) {
          this.activeAudioCtx = null;
        }
        resolve();
      };
      source.start(0);
    });
  }

  /**
   * Alias for speakWithLLM
   */
  public static async speakWithOpenAI(text: string, options: LLMSpeechOptions): Promise<void> {
    return this.speakWithLLM(text, options);
  }

  /**
   * Generates authentic native speech using OpenAI's Audio Speech model
   * @param text Target word or phrase to pronounce
   * @param options Configuration including API key, voice, and speed
   */
  public static async speakWithLLM(text: string, options: LLMSpeechOptions): Promise<void> {
    if (!options.apiKey) {
      throw new Error('No API key provided for LLM speech generation');
    }

    this.stop();

    const targetVoice = options.voice || 'alloy';
    const targetSpeed = options.speed || 1.0;
    const targetModel = options.model || 'tts-1';

    let audioBlob: Blob | null = null;

    // 1. First attempt: Use local server/Vite proxy
    try {
      const proxyRes = await fetch('/api/openai/speech', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          apiKey: options.apiKey,
          input: text,
          voice: targetVoice,
          speed: targetSpeed,
          model: targetModel
        })
      });

      if (proxyRes.ok) {
        audioBlob = await proxyRes.blob();
      } else {
        console.warn('Proxy /api/openai/speech returned status', proxyRes.status);
      }
    } catch (proxyErr) {
      console.warn('Proxy speech fetch error, attempting direct API call', proxyErr);
    }

    // 2. Second attempt: Direct OpenAI Audio Speech API
    if (!audioBlob) {
      const directRes = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${options.apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: targetModel,
          input: text,
          voice: targetVoice,
          speed: targetSpeed
        })
      });

      if (!directRes.ok) {
        const errDetail = await directRes.text();
        throw new Error(`OpenAI Speech generation failed: ${errDetail}`);
      }

      audioBlob = await directRes.blob();
    }

    // 3. Create audio playback
    const audioUrl = URL.createObjectURL(audioBlob);
    const audio = new Audio(audioUrl);
    this.activeAudio = audio;

    return new Promise((resolve, reject) => {
      audio.onended = () => {
        URL.revokeObjectURL(audioUrl);
        if (this.activeAudio === audio) {
          this.activeAudio = null;
        }
        resolve();
      };

      audio.onerror = (e) => {
        URL.revokeObjectURL(audioUrl);
        if (this.activeAudio === audio) {
          this.activeAudio = null;
        }
        reject(new Error(`Audio element playback failed: ${e}`));
      };

      audio.play().catch((err) => {
        URL.revokeObjectURL(audioUrl);
        if (this.activeAudio === audio) {
          this.activeAudio = null;
        }
        reject(err);
      });
    });
  }
}
