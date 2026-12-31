/**
 * Self-contained TinyASR runtime for Phonica offline pronunciation mode
 * (Apache-2.0, dkaraush/tinyasr / TelegramMessenger/TinyASR).
 * Fetches shared ~900 KB WASM binaries from /ai/_shared/tinyasr/ (falling back to GitHub raw for local dev)
 * and ~31-37 MB INT4 Zipformer `.tzf.gz` models from Hugging Face with Cache API persistence.
 */

export const DEFAULT_WASM_BASE = '/ai/_shared/tinyasr/';
export const FALLBACK_WASM_BASE = 'https://raw.githubusercontent.com/dkaraush/tinyasr/HEAD/web/';
export const DEFAULT_MODEL_BASE = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/';
export const DEFAULT_CACHE_NAME = 'tinyasr-models-v1';

const LANG_TO_MODEL: Record<string, { file: string; code: string }> = {
  en: { file: 'en-ru-uk.tzf', code: 'en' },
  ru: { file: 'en-ru-uk.tzf', code: 'ru' },
  uk: { file: 'en-ru-uk.tzf', code: 'uk' },
  es: { file: 'en-es-it-pt.tzf', code: 'es' },
  it: { file: 'en-es-it-pt.tzf', code: 'it' },
  pt: { file: 'en-es-it-pt.tzf', code: 'pt' },
  fr: { file: 'fr-de.tzf', code: 'fr' },
  de: { file: 'fr-de.tzf', code: 'de' },
  zh: { file: 'zh.tzf', code: 'zh-Hans' },
  'zh-CN': { file: 'zh.tzf', code: 'zh-Hans' },
  'zh-TW': { file: 'zh.tzf', code: 'zh-Hant' },
  ja: { file: 'ja.tzf', code: 'ja' },
  ko: { file: 'ko.tzf', code: 'ko' },
  ar: { file: 'ar.tzf', code: 'ar' },
  nl: { file: 'nl-sv-no-da-is-af.tzf', code: 'nl' },
  sv: { file: 'nl-sv-no-da-is-af.tzf', code: 'sv' },
  is: { file: 'nl-sv-no-da-is-af.tzf', code: 'is' },
  hi: { file: 'hi-mr-ur.tzf', code: 'hi' },
  kn: { file: 'ta-te-kn-ml.tzf', code: 'kn' },
  el: { file: 'el.tzf', code: 'el' },
  pl: { file: 'pl-cs-sk.tzf', code: 'pl' },
  tr: { file: 'tr-az.tzf', code: 'tr' },
};

export function resolvePhonicaTinyAsr(langCode: string): { file: string; code: string } | null {
  if (!langCode) return null;
  if (LANG_TO_MODEL[langCode]) return LANG_TO_MODEL[langCode];
  const base = langCode.split('-')[0].toLowerCase();
  return LANG_TO_MODEL[base] || null;
}

export function supportsTinyAsr(langCode: string): boolean {
  return resolvePhonicaTinyAsr(langCode) !== null;
}

function wordsToText(words: Array<{ text?: string; join?: boolean }>): string {
  if (!Array.isArray(words) || words.length === 0) return '';
  let out = '';
  for (const w of words) {
    if (!w || !w.text) continue;
    if (w.text === '\n' || w.text === '\n\n') {
      out += w.text;
      continue;
    }
    const needsSpace = out.length > 0 && !out.endsWith('\n') && !w.join;
    out += (needsSpace ? ' ' : '') + w.text;
  }
  return out.trim();
}

async function gunzipBuffer(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

async function fetchCachedBuffer(url: string): Promise<ArrayBuffer> {
  let cache: Cache | null = null;
  if (typeof caches !== 'undefined') {
    try {
      cache = await caches.open(DEFAULT_CACHE_NAME);
      const hit = await cache.match(url);
      if (hit && hit.ok) return await hit.arrayBuffer();
    } catch {
      // Cache optional
    }
  }
  const res = await fetch(url, { mode: 'cors' });
  if (!res.ok) throw new Error(`Failed to fetch ${url} (HTTP ${res.status})`);
  const buf = await res.arrayBuffer();
  if (cache) {
    try {
      await cache.put(url, new Response(buf.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } }));
    } catch {
      // Ignore quota
    }
  }
  return buf;
}

async function fetchBestWasm(name: string): Promise<ArrayBuffer> {
  let lastErr: unknown = null;
  for (const base of [DEFAULT_WASM_BASE, FALLBACK_WASM_BASE]) {
    try {
      const relaxed = await fetchCachedBuffer(`${base}${name}-relaxed.wasm`);
      if (WebAssembly.validate(relaxed)) return relaxed;
    } catch (err) {
      lastErr = err;
    }
    try {
      return await fetchCachedBuffer(`${base}${name}.wasm`);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`Could not load ${name}.wasm`);
}

let exportsObj: Record<string, any> | null = null;
let memory: WebAssembly.Memory | null = null;
let vadBytes: Uint8Array | null = null;
let bootPromise: Promise<void> | null = null;
const loadedModels = new Map<string, number>();

const mem = () => new Uint8Array(memory!.buffer);
const readCstr = (ptr: number): string | null => {
  if (!ptr) return null;
  const m = mem();
  let end = ptr;
  while (m[end]) end++;
  return new TextDecoder().decode(m.slice(ptr, end));
};
const putBytes = (u8: Uint8Array): [number, number] => {
  const p = exportsObj!.tinyasr_alloc(u8.length);
  mem().set(u8, p);
  return [p, u8.length];
};
const putCstr = (s: string): [number, number] => putBytes(new TextEncoder().encode(s + '\0'));
const freePtr = ([p, n]: [number, number]) => exportsObj!.tinyasr_dealloc(p, n);

async function ensureBoot(): Promise<void> {
  if (exportsObj) return;
  if (bootPromise) return bootPromise;
  bootPromise = (async () => {
    const [wasmBuf, vadGz] = await Promise.all([
      fetchBestWasm('tinyasr'),
      fetchCachedBuffer(`${DEFAULT_MODEL_BASE}silero_vad.onnx.gz`),
    ]);
    vadBytes = new Uint8Array(await gunzipBuffer(vadGz));
    const mod = new WebAssembly.Module(wasmBuf);
    const inst = new WebAssembly.Instance(mod, {
      env: { now: () => performance.now() / 1000 },
    });
    exportsObj = inst.exports as Record<string, any>;
    memory = exportsObj.memory as WebAssembly.Memory;
  })().catch((err) => {
    bootPromise = null;
    throw err;
  });
  return bootPromise;
}

async function ensureModel(file: string): Promise<number> {
  if (loadedModels.has(file)) return loadedModels.get(file)!;
  const gz = await fetchCachedBuffer(`${DEFAULT_MODEL_BASE}${file}.gz`);
  const raw = new Uint8Array(await gunzipBuffer(gz));
  const a = putBytes(raw);
  const v = putBytes(vadBytes!);
  const errPtr = exportsObj!.tinyasr_alloc(256);
  mem()[errPtr] = 0;
  const mPtr = exportsObj!.tinyasr_load(a[0], a[1], v[0], v[1], errPtr, 256);
  freePtr(a);
  freePtr(v);
  const errMsg = readCstr(errPtr);
  exportsObj!.tinyasr_dealloc(errPtr, 256);
  if (!mPtr) throw new Error(errMsg || `Failed to load ${file}`);
  loadedModels.set(file, mPtr);
  return mPtr;
}

export async function transcribeWithTinyAsr(pcm16k: Float32Array, langCode: string): Promise<string> {
  const resolved = resolvePhonicaTinyAsr(langCode);
  if (!resolved) throw new Error(`TinyASR does not support ${langCode}`);
  await ensureBoot();
  const modelPtr = await ensureModel(resolved.file);

  const lPtr = putCstr(resolved.code);
  const errPtr = exportsObj!.tinyasr_alloc(512);
  mem()[errPtr] = 0;
  const fPtr = exportsObj!.tinyasr_file_new(modelPtr, lPtr[0], 1, errPtr, 512);
  const errMsg = readCstr(errPtr);
  freePtr(lPtr);
  exportsObj!.tinyasr_dealloc(errPtr, 512);
  if (!fPtr) throw new Error(errMsg || `Failed to start TinyASR for ${resolved.code}`);

  const words: Array<{ text?: string; join?: boolean }> = [];
  const drain = () => {
    for (let rPtr: number; (rPtr = exportsObj!.tinyasr_file_next(fPtr)); ) {
      const parsed = JSON.parse(readCstr(rPtr) || '[]');
      if (Array.isArray(parsed)) {
        for (const w of parsed) {
          if (w && w.text && w.text !== '\n' && w.text !== '\n\n') words.push(w);
        }
      }
    }
  };

  try {
    for (let off = 0; off < pcm16k.length; off += 80000) {
      const chunk = pcm16k.subarray(off, Math.min(off + 80000, pcm16k.length));
      const p = exportsObj!.tinyasr_alloc(chunk.length * 4);
      new Float32Array(memory!.buffer, p, chunk.length).set(chunk);
      try {
        exportsObj!.tinyasr_file_push(fPtr, p, chunk.length);
      } finally {
        exportsObj!.tinyasr_dealloc(p, chunk.length * 4);
      }
      drain();
    }
    exportsObj!.tinyasr_file_finish(fPtr);
    drain();
    return wordsToText(words);
  } finally {
    exportsObj!.tinyasr_file_free(fPtr);
  }
}

export const PHONICA_MIC_WORKLET = `
class PhonicaMicProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.r = sampleRate / 16000;
    this.t = 0;
    this.p = 0;
    this.q = 0;
    this.o = [];
  }
  process(inputs) {
    const c = inputs[0]?.[0];
    if (!c) return true;
    const r = this.r, n = c.length, x = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      const a = j > 0 ? c[j - 1] : this.p;
      const b = c[j];
      const d = j + 1 < n ? c[j + 1] : c[j];
      x[j] = r >= 2 ? (a + b + d) / 3 : b;
    }
    let t = this.t;
    while (t < n - 1) {
      const k = Math.floor(t), f = t - k, a = k < 0 ? this.q : x[k];
      this.o.push(a + (x[k + 1] - a) * f);
      t += r;
    }
    this.t = t - n;
    this.p = c[n - 1];
    this.q = x[n - 1];
    if (this.o.length >= 640) {
      const out = Float32Array.from(this.o);
      this.o = [];
      this.port.postMessage(out, [out.buffer]);
    }
    return true;
  }
}
registerProcessor("phonica-mic", PhonicaMicProcessor);
`;
