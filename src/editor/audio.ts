import { AudioBufferSink, type Input, type WrappedAudioBuffer } from "mediabunny";
import { fileFor, openInput } from "./media";
import type { Asset, Layer } from "./types";

const abort = () => new DOMException("Cancelled", "AbortError");

/**
 * Mixes every audible layer into consecutive chunks, reading each source from disk as it goes
 * so memory stays flat whatever the clip length. Each layer's audio is added exactly once.
 */
export async function* mixAudio(
  layers: Layer[],
  assets: Map<string, Asset>,
  duration: number,
  sampleRate: number,
  channels: number,
  chunkSeconds = 10,
  signal?: AbortSignal,
): AsyncGenerator<AudioBuffer, void, unknown> {
  type State = { layer: Layer; input: Input; it: AsyncGenerator<WrappedAudioBuffer, void, unknown>; pending: WrappedAudioBuffer[]; done: boolean };
  const states: State[] = [];
  try {
    for (const layer of layers) {
      if (layer.kind === "image" || layer.muted || layer.volume <= 0) continue;
      const asset = assets.get(layer.assetId);
      const file = fileFor(layer.assetId);
      if (!asset?.hasAudio || !file) continue;
      const input = openInput(file);
      const track = await input.getPrimaryAudioTrack();
      if (!track) {
        input.dispose();
        continue;
      }
      states.push({ layer, input, it: new AudioBufferSink(track).buffers(layer.in, layer.in + layer.duration), pending: [], done: false });
    }
    for (let c0 = 0; c0 < duration - 1e-6; c0 += chunkSeconds) {
      if (signal?.aborted) throw abort();
      const c1 = Math.min(duration, c0 + chunkSeconds);
      const ctx = new OfflineAudioContext(channels, Math.max(1, Math.round((c1 - c0) * sampleRate)), sampleRate);
      for (const s of states) {
        const { layer } = s;
        const toTimeline = (b: WrappedAudioBuffer) => layer.start + (b.timestamp - layer.in);
        while (!s.done) {
          const lastPending = s.pending[s.pending.length - 1];
          if (lastPending && toTimeline(lastPending) >= c1) break;
          const next = await s.it.next();
          if (next.done) s.done = true;
          else s.pending.push(next.value);
        }
        const gain = ctx.createGain();
        gain.gain.value = layer.volume;
        gain.connect(ctx.destination);
        for (const b of s.pending) {
          const tl = toTimeline(b);
          const from = Math.max(tl, layer.start, c0);
          const to = Math.min(tl + b.duration, layer.start + layer.duration, c1);
          if (to - from <= 1e-6) continue;
          const src = ctx.createBufferSource();
          src.buffer = b.buffer;
          src.connect(gain);
          src.start(from - c0, from - tl, to - from);
        }
        s.pending = s.pending.filter((b) => toTimeline(b) + b.duration > c1);
      }
      yield await ctx.startRendering();
    }
  } finally {
    for (const s of states) {
      void s.it.return();
      s.input.dispose();
    }
  }
}

/** True when at least one layer can actually produce sound. */
export const hasAudibleAudio = (layers: Layer[], assets: Map<string, Asset>) =>
  layers.some((l) => l.kind !== "image" && !l.muted && l.volume > 0 && assets.get(l.assetId)?.hasAudio);

export const rms = (data: Float32Array) => {
  let s = 0;
  for (let i = 0; i < data.length; i += 4) s += (data[i] ?? 0) ** 2;
  return Math.sqrt(s / Math.max(1, data.length / 4));
};
