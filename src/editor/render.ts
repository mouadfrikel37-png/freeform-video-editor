import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH, QUALITY_LOW, QUALITY_MEDIUM, QUALITY_VERY_HIGH, StreamTarget, VideoSampleSink, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, type Input, type StreamTargetChunk, type VideoSample } from "mediabunny";
import { hasAudibleAudio, mixAudio } from "./audio";
import { drawCaptions } from "./captions";
import { moveAt, placeLayer } from "./composition";
import { bitmapFor, fileFor, openInput } from "./media";
import { frameCount } from "./time";
import { ASPECTS, type Asset, type CaptionSegment, type CaptionStyle, type Composition, type Layer } from "./types";

export type QualityId = "low" | "medium" | "high" | "max";
export type ExportSettings = {
  width: number;
  height: number;
  fps: number;
  quality: QualityId;
  /** Overrides quality when set, in megabits per second. */
  bitrateMbps?: number;
  captions?: { segments: CaptionSegment[]; style: CaptionStyle };
};
export type ExportResult = { blob: Blob | null; videoCodec: string; audioCodec: string | null; frames: number; hardware: boolean };

const QUALITY = { low: QUALITY_LOW, medium: QUALITY_MEDIUM, high: QUALITY_HIGH, max: QUALITY_VERY_HIGH };
const abortError = () => new DOMException("Cancelled", "AbortError");

/** Largest output this clip can fill without enlarging its sharpest video or image layer. */
export function sourceSize(c: Composition, assets: Map<string, Asset>): { width: number; height: number } | null {
  const a = ASPECTS[c.aspect];
  let best = 0;
  for (const l of c.layers) {
    const asset = assets.get(l.assetId);
    if (!asset || l.kind === "audio" || !asset.width) continue;
    const p = placeLayer(asset.width, asset.height, a.w, a.h, l.fit, l.crop, l.dest, moveAt(l, l.start));
    if (!p.dw || !p.dh) continue;
    best = Math.max(best, Math.min(p.sw / p.dw, p.sh / p.dh));
  }
  if (!best) return null;
  const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);
  return { width: even(a.w * best), height: even(a.h * best) };
}

export function sourceFps(c: Composition, assets: Map<string, Asset>): number {
  const fps = c.layers.map((l) => assets.get(l.assetId)?.fps ?? 0).find((f) => f > 0) ?? 30;
  return Math.min(60, Math.max(1, Math.round(fps * 100) / 100));
}

/** Asks the machine whether a hardware H.264 encoder exists for this size; export falls back to software otherwise. */
export async function hardwareEncoderAvailable(width: number, height: number): Promise<boolean> {
  if (typeof VideoEncoder === "undefined") return false;
  try {
    const r = await VideoEncoder.isConfigSupported({ codec: "avc1.640028", width, height, bitrate: 6_000_000, framerate: 30, hardwareAcceleration: "prefer-hardware" });
    return !!r.supported;
  } catch {
    return false;
  }
}

export async function pickCodecs(width: number, height: number) {
  const format = new Mp4OutputFormat();
  const video = await getFirstEncodableVideoCodec(format.getSupportedVideoCodecs(), { width, height });
  const audio = await getFirstEncodableAudioCodec(format.getSupportedAudioCodecs(), { numberOfChannels: 2, sampleRate: 48000 });
  return { video, audio };
}

type Reader = { layer: Layer; input: Input; frames: AsyncGenerator<VideoSample | null, void, unknown> };

/**
 * Renders a clip to MP4 from the original files. Each output frame is painted with the same
 * placement and caption code the preview uses, at the exact source timestamps, so cuts land on
 * the requested boundary rather than the nearest keyframe and variable-frame-rate footage keeps
 * its timing. Writes straight to `writable` when given, otherwise builds the file in memory.
 */
export async function renderComposition(
  comp: Composition,
  assets: Map<string, Asset>,
  settings: ExportSettings,
  writable: WritableStream<StreamTargetChunk> | null,
  onProgress: (p: number) => void,
  signal: AbortSignal,
): Promise<ExportResult> {
  const { width: W, height: H, fps } = settings;
  for (const l of comp.layers) if (!fileFor(l.assetId)) throw new Error(`"${assets.get(l.assetId)?.name ?? "A source file"}" is missing. Relink it, then export again.`);
  const codecs = await pickCodecs(W, H);
  if (!codecs.video) throw new Error(`This computer has no video encoder for ${W} × ${H}. Try a smaller size.`);
  const wantAudio = hasAudibleAudio(comp.layers, assets);
  if (wantAudio && !codecs.audio) throw new Error("This computer has no audio encoder available, so the clip cannot be exported with sound.");
  const hardware = codecs.video === "avc" && (await hardwareEncoderAvailable(W, H));

  const target = writable ? new StreamTarget(writable, { chunked: true }) : new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: writable ? false : "in-memory" }), target });
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Could not create a drawing surface for export.");
  const bitrate = settings.bitrateMbps ? Math.round(settings.bitrateMbps * 1_000_000) : QUALITY[settings.quality];
  const videoSource = new CanvasSource(canvas, { codec: codecs.video, bitrate, keyFrameInterval: 2, hardwareAcceleration: hardware ? "prefer-hardware" : "no-preference" });
  output.addVideoTrack(videoSource, { frameRate: fps });
  const audioSource = wantAudio && codecs.audio ? new AudioBufferSource({ codec: codecs.audio, bitrate: QUALITY_HIGH }) : null;
  if (audioSource) output.addAudioTrack(audioSource);

  const total = frameCount(comp.duration, fps);
  const frameTime = (i: number) => i / fps;
  const active = (l: Layer, t: number) => t >= l.start - 1e-9 && t < l.start + l.duration - 1e-9;
  const readers: Reader[] = [];
  const images = new Map<string, ImageBitmap>();
  const audio = audioSource ? mixAudio(comp.layers, assets, total / fps, 48000, 2, 5, signal) : null;
  let audioTime = 0;
  let finished = false;
  try {
    for (const layer of comp.layers) {
      if (layer.kind === "image") {
        const bmp = await bitmapFor(layer.assetId);
        if (bmp) images.set(layer.id, bmp);
      } else if (layer.kind === "video") {
        const file = fileFor(layer.assetId);
        if (!file) continue;
        const input = openInput(file);
        const track = await input.getPrimaryVideoTrack();
        if (!track || !(await track.canDecode())) {
          input.dispose();
          throw new Error(`"${assets.get(layer.assetId)?.name ?? "A source"}" uses a video codec this computer cannot decode.`);
        }
        const stamps = function* () {
          for (let i = 0; i < total; i++) if (active(layer, frameTime(i))) yield layer.in + (frameTime(i) - layer.start);
        };
        readers.push({ layer, input, frames: new VideoSampleSink(track).samplesAtTimestamps(stamps()) });
      }
    }
    await output.start();
    for (let i = 0; i < total; i++) {
      if (signal.aborted) throw abortError();
      const t = frameTime(i);
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, W, H);
      for (const layer of comp.layers) {
        if (!active(layer, t)) continue;
        if (layer.kind === "image") {
          const bmp = images.get(layer.id);
          if (!bmp) continue;
          const p = placeLayer(bmp.width, bmp.height, W, H, layer.fit, layer.crop, layer.dest, moveAt(layer, t));
          if (p.dw > 0 && p.dh > 0) ctx.drawImage(bmp, p.sx, p.sy, p.sw, p.sh, p.dx, p.dy, p.dw, p.dh);
        } else if (layer.kind === "video") {
          const reader = readers.find((r) => r.layer === layer);
          const next = reader ? await reader.frames.next() : null;
          const sample = next && !next.done ? next.value : null;
          if (!sample) continue;
          const p = placeLayer(sample.displayWidth, sample.displayHeight, W, H, layer.fit, layer.crop, layer.dest, moveAt(layer, t));
          if (p.dw > 0 && p.dh > 0) sample.draw(ctx, p.sx, p.sy, p.sw, p.sh, p.dx, p.dy, p.dw, p.dh);
          sample.close();
        }
      }
      if (settings.captions) drawCaptions(ctx, W, H, settings.captions.segments, settings.captions.style, t);
      await videoSource.add(t, 1 / fps);
      // Keep sound a little ahead of picture so the file stays interleaved.
      while (audio && audioSource && audioTime < t + 1) {
        const chunk = await audio.next();
        if (chunk.done) {
          audioTime = Infinity;
          break;
        }
        await audioSource.add(chunk.value);
        audioTime += chunk.value.duration;
      }
      if (i % 5 === 0) onProgress((i + 1) / total);
    }
    while (audio && audioSource && audioTime < Infinity) {
      const chunk = await audio.next();
      if (chunk.done) break;
      await audioSource.add(chunk.value);
    }
    await output.finalize();
    finished = true;
    onProgress(1);
    const buffer = target instanceof BufferTarget ? target.buffer : null;
    return { blob: buffer ? new Blob([buffer], { type: "video/mp4" }) : null, videoCodec: codecs.video, audioCodec: audioSource ? codecs.audio : null, frames: total, hardware };
  } finally {
    for (const r of readers) {
      void r.frames.return();
      r.input.dispose();
    }
    void audio?.return();
    if (!finished) await output.cancel().catch(() => undefined);
  }
}

/** Opens the finished file again and checks it really is the video that was asked for. */
export async function verifyExport(file: Blob, expected: { width: number; height: number; duration: number; fps: number; audio: boolean }): Promise<{ duration: number; width: number; height: number; hasAudio: boolean }> {
  const input = openInput(file as File);
  try {
    if (!(await input.canRead())) throw new Error("The exported file could not be read back.");
    const v = await input.getPrimaryVideoTrack();
    if (!v) throw new Error("The exported file has no video stream.");
    const width = await v.getDisplayWidth();
    const height = await v.getDisplayHeight();
    const duration = await v.computeDuration();
    const hasAudio = !!(await input.getPrimaryAudioTrack());
    if (width !== expected.width || height !== expected.height) throw new Error(`The exported file is ${width} × ${height}, not ${expected.width} × ${expected.height}.`);
    if (Math.abs(duration - expected.duration) > 1 / expected.fps + 0.001) throw new Error(`The exported file is ${duration.toFixed(3)} s long, expected ${expected.duration.toFixed(3)} s.`);
    if (expected.audio && !hasAudio) throw new Error("The exported file is missing its audio.");
    return { duration, width, height, hasAudio };
  } finally {
    input.dispose();
  }
}
