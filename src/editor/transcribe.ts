import { hasAudibleAudio, mixAudio, rms } from "./audio";
import { cacheGet, cacheSet } from "./db";
import type { Asset, Composition, Word } from "./types";

export type ModelInfo = { id: string; repo: string; label: string; sizeMb: number; note: string };

/** Whisper speech models, run on this computer. Sizes are the download sizes of the files used. */
export const MODELS: ModelInfo[] = [
  { id: "tiny", repo: "onnx-community/whisper-tiny_timestamped", label: "Tiny", sizeMb: 45, note: "Fastest, least accurate" },
  { id: "base", repo: "onnx-community/whisper-base_timestamped", label: "Base", sizeMb: 80, note: "Good balance for most clips" },
  { id: "small", repo: "onnx-community/whisper-small_timestamped", label: "Small", sizeMb: 250, note: "Most accurate, slowest" },
];
export const MODEL_CACHE = "transformers-cache";

export const LANGUAGES: [string, string][] = [["auto", "Detect automatically"], ["en", "English"], ["es", "Spanish"], ["fr", "French"], ["de", "German"], ["it", "Italian"], ["pt", "Portuguese"], ["nl", "Dutch"], ["ru", "Russian"], ["uk", "Ukrainian"], ["pl", "Polish"], ["tr", "Turkish"], ["ar", "Arabic"], ["hi", "Hindi"], ["id", "Indonesian"], ["ja", "Japanese"], ["ko", "Korean"], ["zh", "Chinese"], ["vi", "Vietnamese"], ["sv", "Swedish"]];

export async function modelDownloaded(m: ModelInfo): Promise<boolean> {
  if (typeof caches === "undefined") return false;
  try {
    const keys = await (await caches.open(MODEL_CACHE)).keys();
    const own = keys.filter((k) => k.url.includes(m.repo));
    return own.some((k) => k.url.includes("encoder_model")) && own.some((k) => k.url.includes("decoder_model"));
  } catch {
    return false;
  }
}

export async function deleteModel(m: ModelInfo) {
  const cache = await caches.open(MODEL_CACHE);
  for (const k of await cache.keys()) if (k.url.includes(m.repo)) await cache.delete(k);
}

export type TranscribeProgress = { phase: "download"; loaded: number; total: number } | { phase: "transcribe"; done: number; total: number };

let worker: Worker | null = null;
const getWorker = () => (worker ??= new Worker(new URL("./whisper.worker.ts", import.meta.url), { type: "module" }));
/** Stops the model at once. The next run starts a fresh worker. */
export function stopWorker() {
  worker?.terminate();
  worker = null;
}

type Chunk = { text: string; timestamp: [number, number | null] };

function runWindow(model: ModelInfo, audio: Float32Array, language: string | null, onProgress: (p: TranscribeProgress) => void, signal: AbortSignal): Promise<Chunk[]> {
  return new Promise((resolve, reject) => {
    const w = getWorker();
    const cleanup = () => {
      w.removeEventListener("message", onMessage);
      w.removeEventListener("error", onError);
      signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      stopWorker();
      reject(new DOMException("Cancelled", "AbortError"));
    };
    const onError = (e: ErrorEvent) => {
      cleanup();
      stopWorker();
      reject(new Error(e.message || "The speech model stopped unexpectedly."));
    };
    const onMessage = (e: MessageEvent) => {
      const m = e.data as { type: string; loaded: number; total: number; chunks: Chunk[]; message: string };
      if (m.type === "download") onProgress({ phase: "download", loaded: m.loaded, total: m.total });
      else if (m.type === "result") {
        cleanup();
        resolve(m.chunks);
      } else if (m.type === "error") {
        cleanup();
        reject(new Error(/fetch|network|Failed to load/i.test(m.message) ? `The speech model could not be downloaded (${m.message}). Connect to the internet once to download it.` : m.message));
      }
    };
    if (signal.aborted) return onAbort();
    w.addEventListener("message", onMessage);
    w.addEventListener("error", onError);
    signal.addEventListener("abort", onAbort);
    w.postMessage({ type: "run", id: 0, model: model.repo, audio, language }, [audio.buffer]);
  });
}

export type TranscribeResult = { words: Word[]; silent: boolean; reason?: string };
const RATE = 16000;
const WINDOW = 28;
const SILENCE = 0.003;

/**
 * Transcribes exactly what a composition makes audible, with word times starting at zero.
 * Audio is fed in ~28 s windows cut at the quietest nearby moment; windows with no sound are
 * skipped, so silence never turns into made-up words.
 */
export async function transcribeComposition(comp: Composition, assets: Map<string, Asset>, model: ModelInfo, language: string, onProgress: (p: TranscribeProgress) => void, signal: AbortSignal): Promise<TranscribeResult> {
  if (!hasAudibleAudio(comp.layers, assets)) return { words: [], silent: true, reason: "This clip has no audio track, so there is no speech to transcribe." };
  const words: Word[] = [];
  let carry = new Float32Array(0);
  let carryStart = 0;
  let heard = false;
  const lang = language === "auto" ? null : language;
  const flush = async (samples: Float32Array, start: number) => {
    if (rms(samples) < SILENCE) return;
    heard = true;
    // Measured before the samples are handed to the worker, which takes ownership of them.
    const len = samples.length / RATE;
    const chunks = await runWindow(model, samples, lang, onProgress, signal);
    for (const c of chunks) {
      const text = c.text.trim();
      const [a, b] = c.timestamp;
      if (!text || !Number.isFinite(a)) continue;
      const s = Math.min(len, Math.max(0, a));
      const e = Math.min(len, Math.max(s + 0.05, b ?? s + 0.3));
      words.push({ text, start: Math.round((start + s) * 1000) / 1000, end: Math.round((start + e) * 1000) / 1000 });
    }
  };
  onProgress({ phase: "transcribe", done: 0, total: comp.duration });
  for await (const buf of mixAudio(comp.layers, assets, comp.duration, RATE, 1, 10, signal)) {
    const data = buf.getChannelData(0);
    const joined = new Float32Array(carry.length + data.length);
    joined.set(carry);
    joined.set(data, carry.length);
    carry = joined;
    while (carry.length >= (WINDOW + 4) * RATE) {
      // Cut at the quietest 0.2 s between 24 s and 28 s, so a word is not sliced in half.
      let cut = WINDOW * RATE;
      let low = Infinity;
      const hop = RATE / 5;
      for (let p = (WINDOW - 4) * RATE; p <= WINDOW * RATE; p += hop) {
        const v = rms(carry.subarray(p, p + hop));
        if (v < low) {
          low = v;
          cut = p + hop / 2;
        }
      }
      const head = carry.slice(0, cut);
      const start = carryStart;
      carry = carry.slice(cut);
      carryStart += cut / RATE;
      await flush(head, start);
      onProgress({ phase: "transcribe", done: carryStart, total: comp.duration });
    }
  }
  if (carry.length > RATE * 0.2) await flush(carry, carryStart);
  onProgress({ phase: "transcribe", done: comp.duration, total: comp.duration });
  if (!heard) return { words: [], silent: true, reason: "This clip is silent, so there is no speech to transcribe." };
  if (!words.length) return { words: [], silent: true, reason: "No speech was recognised in this clip." };
  return { words, silent: false };
}

/** Private transcript of a source file, kept for highlight finding and reused for captions. Never shown as captions by itself. */
export type SourceTranscript = { model: string; language: string; start: number; end: number; words: Word[] };
const tKey = (asset: Asset) => `transcript:${asset.fingerprint}`;

export async function cachedTranscripts(asset: Asset): Promise<SourceTranscript[]> {
  return (await cacheGet<SourceTranscript[]>(tKey(asset))) ?? [];
}
export async function saveTranscript(asset: Asset, t: SourceTranscript) {
  const all = (await cachedTranscripts(asset)).filter((x) => !(x.model === t.model && x.language === t.language && x.start >= t.start && x.end <= t.end));
  await cacheSet(tKey(asset), [...all, t]);
}
/** Words already transcribed for [start, end) of a source with this model, rebased to zero, or null. */
export async function reuseTranscript(asset: Asset, start: number, end: number, model: string, language: string): Promise<Word[] | null> {
  const hit = (await cachedTranscripts(asset)).find((t) => t.model === model && t.language === language && t.start <= start + 1e-3 && t.end >= end - 1e-3);
  if (!hit) return null;
  return hit.words.filter((w) => w.start >= start && w.end <= end).map((w) => ({ text: w.text, start: Math.round((w.start - start) * 1000) / 1000, end: Math.round((w.end - start) * 1000) / 1000 }));
}

/** Downloads a model into the browser's cache on this computer so later runs work offline. */
export function downloadModel(model: ModelInfo, onProgress: (loaded: number, total: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const w = getWorker();
    const done = (err?: Error) => {
      w.removeEventListener("message", onMessage);
      signal.removeEventListener("abort", onAbort);
      if (err) reject(err);
      else resolve();
    };
    const onAbort = () => {
      stopWorker();
      done(new DOMException("Cancelled", "AbortError"));
    };
    const onMessage = (e: MessageEvent) => {
      const m = e.data as { type: string; loaded: number; total: number; message: string };
      if (m.type === "download") onProgress(m.loaded, m.total);
      else if (m.type === "ready") done();
      else if (m.type === "error") done(new Error(`The model could not be downloaded: ${m.message}`));
    };
    w.addEventListener("message", onMessage);
    signal.addEventListener("abort", onAbort);
    w.postMessage({ type: "load", model: model.repo });
  });
}

/**
 * Offline setup: copies model files the user already has into the same cache a download fills.
 * Expects the folder laid out like the model's repository (config.json, tokenizer files, onnx/…).
 */
export async function importModelFiles(model: ModelInfo, files: File[]): Promise<number> {
  const cache = await caches.open(MODEL_CACHE);
  let n = 0;
  for (const f of files) {
    const rel = (f.webkitRelativePath || f.name).split("/");
    const path = rel.length > 1 ? rel.slice(1).join("/") : rel.join("/");
    if (!/\.(json|onnx|txt|onnx_data)$/.test(path)) continue;
    await cache.put(`https://huggingface.co/${model.repo}/resolve/main/${path}`, new Response(f, { headers: { "content-length": String(f.size), "content-type": path.endsWith(".json") ? "application/json" : "application/octet-stream" } }));
    n++;
  }
  return n;
}
