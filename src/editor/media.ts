import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Input } from "mediabunny";
import { cacheGet, cacheSet, deleteHandle, getHandle, putHandle } from "./db";
import { uid, type Asset, type AssetKind } from "./types";

const files = new Map<string, File>();
const urls = new Map<string, string>();
const bitmaps = new Map<string, Promise<ImageBitmap>>();

export const fileFor = (assetId: string) => files.get(assetId);
export function urlFor(assetId: string): string | undefined {
  const f = files.get(assetId);
  if (!f) return undefined;
  let u = urls.get(assetId);
  // An object URL points at the file on disk; the browser reads it in pieces as playback needs them.
  if (!u) urls.set(assetId, (u = URL.createObjectURL(f)));
  return u;
}
export function bitmapFor(assetId: string): Promise<ImageBitmap> | undefined {
  const f = files.get(assetId);
  if (!f) return undefined;
  let b = bitmaps.get(assetId);
  if (!b) bitmaps.set(assetId, (b = createImageBitmap(f)));
  return b;
}
function attach(assetId: string, file: File) {
  const old = urls.get(assetId);
  if (old) URL.revokeObjectURL(old);
  urls.delete(assetId);
  bitmaps.delete(assetId);
  files.set(assetId, file);
}
export function detach(assetId: string) {
  const old = urls.get(assetId);
  if (old) URL.revokeObjectURL(old);
  urls.delete(assetId);
  bitmaps.delete(assetId);
  files.delete(assetId);
  void deleteHandle(assetId);
}

export const openInput = (file: File) => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
export const fingerprintOf = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;

const EXT: Record<string, AssetKind> = { mp4: "video", mov: "video", mkv: "video", webm: "video", m4v: "video", avi: "video", mp3: "audio", wav: "audio", m4a: "audio", aac: "audio", ogg: "audio", flac: "audio", opus: "audio", jpg: "image", jpeg: "image", png: "image", webp: "image", gif: "image" };
export const ACCEPT = Object.keys(EXT).map((e) => `.${e}`).join(",");

function kindOf(file: File): AssetKind | null {
  const top = file.type.split("/")[0];
  if (top === "video" || top === "audio" || top === "image") return top;
  return EXT[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

/** Can this browser's own player show the file? Decides whether the preview works, not whether export does. */
function canPlay(file: File, kind: "video" | "audio"): Promise<boolean> {
  return new Promise((resolve) => {
    const el = document.createElement(kind);
    const url = URL.createObjectURL(file);
    const done = (ok: boolean) => {
      clearTimeout(timer);
      el.removeAttribute("src");
      el.load();
      URL.revokeObjectURL(url);
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), 8000);
    el.preload = "metadata";
    el.onloadedmetadata = () => done(kind === "audio" || (el as HTMLVideoElement).videoWidth > 0);
    el.onerror = () => done(false);
    el.src = url;
  });
}

/** Reads a file's streams. Only the header and index are read, never the whole file, and nothing is decoded, so a file is listed at once. Throws a plain-language reason when unusable. */
export async function probeFile(file: File): Promise<Omit<Asset, "id">> {
  const kind = kindOf(file);
  if (!kind) throw new Error("This file type is not supported. Use MP4, MOV, MKV, WebM, MP3, WAV, JPG or PNG.");
  if (file.size === 0) throw new Error("The file is empty.");
  const base = { name: file.name, size: file.size, lastModified: file.lastModified, fingerprint: fingerprintOf(file) };
  if (kind === "image") {
    let bmp: ImageBitmap;
    try {
      bmp = await createImageBitmap(file);
    } catch {
      throw new Error("The image could not be decoded. It may be damaged.");
    }
    const out = { ...base, kind, duration: 5, width: bmp.width, height: bmp.height, fps: 0, hasAudio: false, videoCodec: null, audioCodec: null, warnings: [] };
    bmp.close();
    return out;
  }
  const input = openInput(file);
  try {
    if (!(await input.canRead())) throw new Error("The file could not be read as video or audio. It may be damaged or in an unsupported container.");
    const warnings: string[] = [];
    const v = await input.getPrimaryVideoTrack();
    const a = await input.getPrimaryAudioTrack();
    if (!v && !a) throw new Error("No video or audio stream was found in this file.");
    let width = 0;
    let height = 0;
    let fps = 0;
    let videoCodec: string | null = null;
    if (v) {
      width = await v.getDisplayWidth();
      height = await v.getDisplayHeight();
      videoCodec = await v.getCodec();
      fps = Math.round((await v.computePacketStats(120)).averagePacketRate * 1000) / 1000;
      if (!videoCodec) warnings.push("The video stream uses a codec this app does not recognise, so it cannot be exported.");
    }
    let audioCodec: string | null = null;
    let hasAudio = false;
    if (a) {
      audioCodec = await a.getCodec();
      hasAudio = !!audioCodec;
      if (!hasAudio) warnings.push("The audio stream cannot be decoded. The clip will be silent and captions cannot be generated.");
    }
    const extraAudio = (await input.getAudioTracks()).length - 1;
    if (extraAudio > 0) warnings.push(`${extraAudio} extra audio stream${extraAudio > 1 ? "s" : ""} ignored; only the first is used.`);
    const duration = await input.computeDuration();
    if (!(duration > 0)) throw new Error("The file reports no duration. It may be damaged or incomplete.");
    const realKind: AssetKind = v ? "video" : "audio";
    return { ...base, kind: realKind, duration: Math.round(duration * 1000) / 1000, width, height, fps, hasAudio, videoCodec, audioCodec, warnings };
  } finally {
    input.dispose();
  }
}

/** The slower checks, run after a file is already listed: can this computer decode it, and can the built-in player show it? */
export async function checkSupport(asset: Asset): Promise<{ warnings: string[]; hasAudio: boolean }> {
  const file = files.get(asset.id);
  if (!file || asset.kind === "image") return { warnings: [], hasAudio: asset.hasAudio };
  const warnings: string[] = [];
  let hasAudio = asset.hasAudio;
  const input = openInput(file);
  try {
    const v = await input.getPrimaryVideoTrack();
    if (v && asset.videoCodec && !(await v.canDecode())) warnings.push(`This computer cannot decode the video codec (${asset.videoCodec}), so it cannot be exported.`);
    const a = await input.getPrimaryAudioTrack();
    if (a && hasAudio && !(await a.canDecode())) {
      hasAudio = false;
      warnings.push(`The audio stream (${asset.audioCodec}) cannot be decoded. The clip will be silent and captions cannot be generated.`);
    }
  } finally {
    input.dispose();
  }
  if (!(await canPlay(file, asset.kind))) warnings.push("The built-in player cannot preview this file. Cutting and export still use the original.");
  return { warnings, hasAudio };
}

export type Picked = { file: File; handle?: FileSystemFileHandle };

type PickerWindow = Window & { showOpenFilePicker?: (o: object) => Promise<FileSystemFileHandle[]> };

/** Native file dialog. Returns handles where the browser allows them, so the project can reopen the files later. */
export async function pickFiles(multiple = true): Promise<Picked[]> {
  const w = window as PickerWindow;
  if (w.showOpenFilePicker) {
    try {
      const handles = await w.showOpenFilePicker({ multiple, types: [{ description: "Media", accept: { "video/*": [], "audio/*": [], "image/*": [] } }] });
      return Promise.all(handles.map(async (handle) => ({ file: await handle.getFile(), handle })));
    } catch (e) {
      if ((e as DOMException).name === "AbortError") return [];
      // Embedded previews are not allowed to open the picker; fall through to a plain file input.
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = multiple;
    input.accept = ACCEPT;
    input.onchange = () => resolve(Array.from(input.files ?? []).map((file) => ({ file })));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export async function pickedFromDrop(dt: DataTransfer): Promise<Picked[]> {
  const items = Array.from(dt.items).filter((i) => i.kind === "file");
  const out: Picked[] = [];
  await Promise.all(
    items.map(async (item) => {
      const file = item.getAsFile();
      const getHandle = (item as DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }).getAsFileSystemHandle;
      let handle: FileSystemFileHandle | undefined;
      try {
        const h = getHandle ? await getHandle.call(item) : null;
        if (h && h.kind === "file") handle = h as FileSystemFileHandle;
      } catch {
        /* no handle: the file works for this session only */
      }
      if (file) out.push(handle ? { file, handle } : { file });
    }),
  );
  return out;
}

export async function registerAsset(picked: Picked): Promise<Asset> {
  const probed = await probeFile(picked.file);
  const asset: Asset = { id: uid(), ...probed };
  attach(asset.id, picked.file);
  if (picked.handle) await putHandle(asset.id, picked.handle);
  return asset;
}

type Perm = { queryPermission?: (o: object) => Promise<PermissionState>; requestPermission?: (o: object) => Promise<PermissionState> };

/** Reconnects a reopened project's assets to their files. Returns ids that are missing or need the user's permission. */
export async function restoreAssets(assets: Asset[]): Promise<{ missing: string[]; needsPermission: string[] }> {
  const missing: string[] = [];
  const needsPermission: string[] = [];
  for (const asset of assets) {
    if (files.has(asset.id)) continue;
    const handle = await getHandle(asset.id);
    if (!handle) {
      missing.push(asset.id);
      continue;
    }
    try {
      const state = (await (handle as Perm).queryPermission?.({ mode: "read" })) ?? "granted";
      if (state !== "granted") {
        needsPermission.push(asset.id);
        continue;
      }
      attach(asset.id, await handle.getFile());
    } catch {
      missing.push(asset.id);
    }
  }
  return { missing, needsPermission };
}

/** Must run from a click: asks the browser to let the app read the file again. */
export async function grantAccess(assetId: string): Promise<boolean> {
  const handle = await getHandle(assetId);
  if (!handle) return false;
  try {
    if (((await (handle as Perm).requestPermission?.({ mode: "read" })) ?? "granted") !== "granted") return false;
    attach(assetId, await handle.getFile());
    return true;
  } catch {
    return false;
  }
}

/** Points an asset at a file the user picked again. Reports when it is not the same file, without refusing it. */
export async function relinkAsset(asset: Asset, picked: Picked): Promise<{ same: boolean; probed: Omit<Asset, "id"> }> {
  const probed = await probeFile(picked.file);
  attach(asset.id, picked.file);
  if (picked.handle) await putHandle(asset.id, picked.handle);
  return { same: probed.fingerprint === asset.fingerprint, probed };
}

export type Thumb = { t: number; url: string };
const thumbJobs = new Map<string, Promise<Thumb[]>>();

/** Small stills along a video, for the timeline and clip cards. Cached per file. */
export function thumbnails(asset: Asset, count = 24): Promise<Thumb[]> {
  const key = `thumbs:${asset.fingerprint}:${count}`;
  let job = thumbJobs.get(key);
  if (job) return job;
  job = (async () => {
    const cached = await cacheGet<Thumb[]>(key);
    if (cached) return cached;
    const file = files.get(asset.id);
    if (!file || asset.kind !== "video") return [];
    const input = openInput(file);
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) return [];
      const sink = new CanvasSink(track, { width: 160, height: Math.max(2, Math.round((160 * asset.height) / Math.max(1, asset.width) / 2) * 2), fit: "fill" });
      const times = Array.from({ length: count }, (_, i) => ((i + 0.5) / count) * asset.duration);
      const out: Thumb[] = [];
      let i = 0;
      for await (const c of sink.canvasesAtTimestamps(times)) {
        const t = times[i++] ?? 0;
        if (!c) continue;
        const canvas = c.canvas as HTMLCanvasElement | OffscreenCanvas;
        const url = "toDataURL" in canvas ? canvas.toDataURL("image/jpeg", 0.6) : await blobToDataUrl(await canvas.convertToBlob({ type: "image/jpeg", quality: 0.6 }));
        out.push({ t, url });
      }
      await cacheSet(key, out);
      return out;
    } finally {
      input.dispose();
    }
  })().catch(() => []);
  thumbJobs.set(key, job);
  return job;
}

const blobToDataUrl = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });

export async function frameAt(asset: Asset, t: number, width = 320): Promise<string | null> {
  const key = `frame:${asset.fingerprint}:${t.toFixed(2)}:${width}`;
  const cached = await cacheGet<string>(key);
  if (cached) return cached;
  const file = files.get(asset.id);
  if (!file) return null;
  if (asset.kind === "image") return urlFor(asset.id) ?? null;
  if (asset.kind !== "video") return null;
  const input = openInput(file);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return null;
    const sink = new CanvasSink(track, { width, height: Math.max(2, Math.round((width * asset.height) / Math.max(1, asset.width) / 2) * 2), fit: "fill" });
    const c = await sink.getCanvas(Math.min(t, Math.max(0, asset.duration - 0.05)));
    if (!c) return null;
    const canvas = c.canvas as HTMLCanvasElement | OffscreenCanvas;
    const url = "toDataURL" in canvas ? canvas.toDataURL("image/jpeg", 0.7) : await blobToDataUrl(await canvas.convertToBlob({ type: "image/jpeg", quality: 0.7 }));
    await cacheSet(key, url);
    return url;
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

/** Loudness of the whole file, one RMS value every STEP seconds. Drives waveforms, silence checks and highlight finding. */
export const ENV_STEP = 0.05;
export type Loudness = { step: number; values: Float32Array };
const envJobs = new Map<string, Promise<Loudness | null>>();
const envListeners = new Map<string, Set<(p: number) => void>>();

/** One analysis per file, however many places ask for it; every caller's progress callback is fed from that one run. */
export function loudness(asset: Asset, onProgress?: (p: number) => void, signal?: AbortSignal): Promise<Loudness | null> {
  const key = `env:${asset.fingerprint}`;
  const listeners = envListeners.get(key) ?? new Set();
  envListeners.set(key, listeners);
  if (onProgress) listeners.add(onProgress);
  const running = envJobs.get(key);
  if (running) return signal ? Promise.race([running, new Promise<never>((_, rej) => signal.addEventListener("abort", () => rej(new DOMException("Cancelled", "AbortError"))))]) : running;
  const job = (async () => {
    const cached = await cacheGet<Loudness>(key);
    if (cached) return cached;
    const file = files.get(asset.id);
    if (!file || !asset.hasAudio) return null;
    const input = openInput(file);
    try {
      const track = await input.getPrimaryAudioTrack();
      if (!track) return null;
      const n = Math.ceil(asset.duration / ENV_STEP) + 1;
      const sums = new Float64Array(n);
      const counts = new Uint32Array(n);
      let last = 0;
      for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) {
        const data = buffer.getChannelData(0);
        const rate = buffer.sampleRate;
        // Every 4th sample is plenty for a loudness curve and keeps a two-hour file fast.
        for (let i = 0; i < data.length; i += 4) {
          const bin = Math.floor((timestamp + i / rate) / ENV_STEP);
          if (bin < 0 || bin >= n) continue;
          const v = data[i] ?? 0;
          sums[bin] = (sums[bin] ?? 0) + v * v;
          counts[bin] = (counts[bin] ?? 0) + 1;
        }
        if (timestamp - last > 5) {
          last = timestamp;
          for (const l of listeners) l(Math.min(1, timestamp / asset.duration));
          await new Promise((r) => setTimeout(r));
        }
      }
      const values = new Float32Array(n);
      for (let i = 0; i < n; i++) values[i] = counts[i] ? Math.sqrt((sums[i] ?? 0) / (counts[i] ?? 1)) : 0;
      const out = { step: ENV_STEP, values };
      await cacheSet(key, out);
      return out;
    } finally {
      input.dispose();
    }
  })();
  envJobs.set(key, job);
  void job.then((r) => !r && envJobs.delete(key), () => envJobs.delete(key)).finally(() => envListeners.delete(key));
  return signal ? Promise.race([job, new Promise<never>((_, rej) => signal.addEventListener("abort", () => rej(new DOMException("Cancelled", "AbortError"))))]) : job;
}
