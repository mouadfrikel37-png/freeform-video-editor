import { ASPECTS, uid, type AspectId, type Asset, type Composition, type Fit, type GamingLayout, type Keyframe, type Layer, type Move, type Rect, type TimelineItem, type Track } from "./types";
import { ms } from "./time";

export const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };

export type Placement = { sx: number; sy: number; sw: number; sh: number; dx: number; dy: number; dw: number; dh: number };

/**
 * Where a source frame lands on the output, in pixels. Preview and export both use this,
 * so they cannot disagree. The picture is never stretched: "fill" trims the crop to the
 * target's shape, "fit" shrinks the target to the crop's shape.
 */
export function placeLayer(srcW: number, srcH: number, outW: number, outH: number, fit: Fit, crop: Rect = FULL, dest: Rect = FULL, move?: Move): Placement {
  if (move) {
    // The moved picture, cut off at the edges of its window and of the output.
    const b = pictureBox(srcW, srcH, outW, outH, fit, crop, dest, move);
    const x0 = Math.max(b.x, 0, dest.x * outW);
    const x1 = Math.min(b.x + b.w, outW, (dest.x + dest.w) * outW);
    const y0 = Math.max(b.y, 0, dest.y * outH);
    const y1 = Math.min(b.y + b.h, outH, (dest.y + dest.h) * outH);
    if (x1 <= x0 || y1 <= y0) return { sx: 0, sy: 0, sw: 1, sh: 1, dx: 0, dy: 0, dw: 0, dh: 0 };
    return { sx: crop.x * srcW + (x0 - b.x) / b.k, sy: crop.y * srcH + (y0 - b.y) / b.k, sw: (x1 - x0) / b.k, sh: (y1 - y0) / b.k, dx: x0, dy: y0, dw: x1 - x0, dh: y1 - y0 };
  }
  let sx = crop.x * srcW;
  let sy = crop.y * srcH;
  let sw = Math.max(1, crop.w * srcW);
  let sh = Math.max(1, crop.h * srcH);
  let dx = dest.x * outW;
  let dy = dest.y * outH;
  let dw = Math.max(1, dest.w * outW);
  let dh = Math.max(1, dest.h * outH);
  const srcAspect = sw / sh;
  const dstAspect = dw / dh;
  if (fit === "fill") {
    if (srcAspect > dstAspect) {
      const w = sh * dstAspect;
      sx += (sw - w) / 2;
      sw = w;
    } else {
      const h = sw / dstAspect;
      sy += (sh - h) / 2;
      sh = h;
    }
  } else if (srcAspect > dstAspect) {
    const h = dw / srcAspect;
    dy += (dh - h) / 2;
    dh = h;
  } else {
    const w = dh * srcAspect;
    dx += (dw - w) / 2;
    dw = w;
  }
  return { sx, sy, sw, sh, dx, dy, dw, dh };
}

/**
 * Where the whole (cropped) picture sits on the output before anything is cut off, and its
 * output-pixels-per-source-pixel scale `k`. With "fill" this is larger than the window.
 */
export function pictureBox(srcW: number, srcH: number, outW: number, outH: number, fit: Fit, crop: Rect = FULL, dest: Rect = FULL, move?: Move): { x: number; y: number; w: number; h: number; k: number } {
  const p = placeLayer(srcW, srcH, outW, outH, fit, crop, dest);
  let k = p.dw / p.sw;
  let w = Math.max(1, crop.w * srcW) * k;
  let h = Math.max(1, crop.h * srcH) * k;
  let x = p.dx - (p.sx - crop.x * srcW) * k;
  let y = p.dy - (p.sy - crop.y * srcH) * k;
  if (move) {
    const cx = x + w / 2 + move.x * outW;
    const cy = y + h / 2 + move.y * outH;
    k *= move.scale;
    w *= move.scale;
    h *= move.scale;
    x = cx - w / 2;
    y = cy - h / 2;
  }
  return { x, y, w, h, k };
}

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 8;

/**
 * Tidies a hand-made move: size stays within limits, the picture's centre stays on the output so
 * it can always be grabbed again, and (when asked) the centre snaps to the middle of the output.
 * `cx` and `cy` are where Fill or Fit puts the centre, as fractions of the output.
 */
export function settleMove(m: Move, cx: number, cy: number, snap = false, near = 0.015): { move: Move; snapX: boolean; snapY: boolean } {
  const r = (n: number) => Math.round(n * 10000) / 10000;
  const axis = (shift: number, c: number) => {
    const at = c + shift;
    if (snap && Math.abs(at - 0.5) < near) return { v: 0.5 - c, snapped: true };
    return { v: Math.min(1, Math.max(0, at)) - c, snapped: false };
  };
  const x = axis(m.x, cx);
  const y = axis(m.y, cy);
  return { move: { x: r(x.v), y: r(y.v), scale: r(Math.min(MAX_SCALE, Math.max(MIN_SCALE, m.scale))) }, snapX: x.snapped, snapY: y.snapped };
}

type Timed = Pick<Layer, "start" | "in" | "move" | "keys">;
const keyTime = (l: Pick<Layer, "start" | "in">, t: number) => ms(l.in + (t - l.start));

/**
 * Where a layer's picture is at time `t` (the clip's own clock). Without keyframes that is its
 * fixed `move`. With them it holds the first one before it, the last one after it, and glides in
 * a straight line between two neighbours. Preview and export both ask this.
 */
export function moveAt(l: Timed, t: number): Move | undefined {
  const keys = l.keys;
  const first = keys?.[0];
  const last = keys?.[keys.length - 1];
  if (!keys || !first || !last) return l.move;
  const at = l.in + (t - l.start);
  if (at <= first.at) return first.move;
  if (at >= last.at) return last.move;
  const i = keys.findIndex((k) => k.at > at);
  const a = keys[i - 1] ?? first;
  const b = keys[i] ?? last;
  const f = (at - a.at) / (b.at - a.at || 1);
  const mix = (p: number, q: number) => p + (q - p) * f;
  return { x: mix(a.move.x, b.move.x), y: mix(a.move.y, b.move.y), scale: mix(a.move.scale, b.move.scale) };
}

/** Keyframes with one set at `at`: it replaces a keyframe closer than `near` seconds, else it is added in order. */
export function withKey(keys: Keyframe[], at: number, move: Move, near = 0.04): Keyframe[] {
  return [...keys.filter((k) => Math.abs(k.at - at) >= near), { at: ms(at), move }].sort((a, b) => a.at - b.at);
}

/** Moves every keyframe by `d` seconds. Used where a still image is cut at its front, since its `in` does not change. */
export const shiftKeys = (keys: Keyframe[], d: number): Keyframe[] => keys.map((k) => ({ ...k, at: ms(k.at + d) }));

/** A hand-made move at time `t`: a layer with keyframes gets one there, any other layer just takes the new place. */
export function setMoveAt(l: Timed, t: number, move: Move): void {
  if (l.keys?.length) l.keys = withKey(l.keys, keyTime(l, t), move);
  else l.move = move;
}

/** Adds a keyframe at `t` holding the picture where it is right now. */
export function addKeyAt(l: Timed, t: number): void {
  l.keys = withKey(l.keys ?? [], keyTime(l, t), moveAt(l, t) ?? { x: 0, y: 0, scale: 1 });
}

/** The clip-clock time of a keyframe. */
export const keyClock = (l: Pick<Layer, "start" | "in">, k: Keyframe) => ms(l.start + (k.at - l.in));

/** Output pixel size for an aspect at a given short-side resolution (720 -> 720x1280 for 9:16). Always even. */
export function outputSize(aspect: AspectId, shortSide: number): { width: number; height: number } {
  const a = ASPECTS[aspect];
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  if (a.w >= a.h) return { width: even((shortSide * a.w) / a.h), height: even(shortSide) };
  return { width: even(shortSide), height: even((shortSide * a.h) / a.w) };
}

/** One clip cut straight from a source file. */
export function compositionFromAsset(asset: Asset, start: number, end: number, aspect: AspectId, fit: Fit = "fill", move?: Move): Composition {
  const layer: Layer = {
    id: uid(),
    assetId: asset.id,
    kind: asset.kind,
    start: 0,
    duration: ms(end - start),
    in: ms(start),
    volume: 1,
    muted: false,
    fit,
    ...(move ? { move } : {}),
  };
  return { aspect, duration: ms(end - start), layers: [layer] };
}

/**
 * Freezes what the timeline shows and plays in [start, end) into a clip, rebased to zero.
 * Later timeline edits do not reach it. Lower tracks in the list paint first. The live timeline
 * preview passes keepIds so each layer keeps its item's id and can be edited in place.
 */
export function compositionFromTimeline(items: TimelineItem[], tracks: Track[], start: number, end: number, aspect: AspectId, keepIds = false): Composition {
  const order = new Map(tracks.map((t, i) => [t.id, i]));
  const mutedTracks = new Set(tracks.filter((t) => t.muted).map((t) => t.id));
  const layers: Layer[] = [];
  const sorted = [...items].sort((a, b) => (order.get(b.trackId) ?? 0) - (order.get(a.trackId) ?? 0));
  for (const item of sorted) {
    const a = Math.max(item.start, start);
    const b = Math.min(item.start + item.duration, end);
    if (b - a <= 0.0005) continue;
    const { trackId, ...rest } = item;
    layers.push({
      ...rest,
      id: keepIds ? item.id : uid(),
      start: ms(a - start),
      duration: ms(b - a),
      in: ms(item.in + (a - item.start)),
      muted: item.muted || mutedTracks.has(trackId),
    });
  }
  return { aspect, duration: ms(end - start), layers };
}

/** Webcam on top, gameplay below, both cut from the same recording. Audio is taken once, from the gameplay layer. */
export function compositionFromGaming(asset: Asset, layout: GamingLayout, start: number, end: number): Composition {
  const duration = ms(end - start);
  const base = { assetId: asset.id, kind: "video" as const, start: 0, duration, in: ms(start), volume: 1 };
  return {
    aspect: "9:16",
    duration,
    layers: [
      { ...base, id: uid(), muted: false, fit: layout.game.fit, crop: layout.game.crop, dest: { x: 0, y: layout.split, w: 1, h: 1 - layout.split }, ...(layout.game.move ? { move: layout.game.move } : {}) },
      { ...base, id: uid(), muted: true, fit: layout.face.fit, crop: layout.face.crop, dest: { x: 0, y: 0, w: 1, h: layout.split }, ...(layout.face.move ? { move: layout.face.move } : {}) },
    ],
  };
}

export const timelineDuration = (items: TimelineItem[]) => items.reduce((m, i) => Math.max(m, i.start + i.duration), 0);

export const layersAt = (c: Composition, t: number) => c.layers.filter((l) => t >= l.start && t < l.start + l.duration);

export const audibleLayers = (c: Composition) => c.layers.filter((l) => l.kind !== "image" && !l.muted && l.volume > 0);

export const clampRect = (r: Rect): Rect => {
  const w = Math.min(1, Math.max(0.05, r.w));
  const h = Math.min(1, Math.max(0.05, r.h));
  return { w, h, x: Math.min(1 - w, Math.max(0, r.x)), y: Math.min(1 - h, Math.max(0, r.y)) };
};

/**
 * Moves a clip's in and out points, in the clip's own time (0 = current start). Clips cut from a
 * single source may grow past their current ends; clips frozen from the timeline can only shrink.
 */
export function retime(c: Composition, from: number, to: number): Composition {
  const duration = ms(to - from);
  const spanning = c.layers.every((l) => l.start === 0 && Math.abs(l.duration - c.duration) < 0.002 && l.kind !== "image");
  if (spanning) return { ...c, duration, layers: c.layers.map((l) => ({ ...l, in: ms(l.in + from), duration })) };
  const layers: Layer[] = [];
  for (const l of c.layers) {
    const a = Math.max(l.start, from);
    const b = Math.min(l.start + l.duration, to);
    if (b - a <= 0.0005) continue;
    layers.push({ ...l, start: ms(a - from), duration: ms(b - a), in: l.kind === "image" ? l.in : ms(l.in + (a - l.start)), ...(l.kind === "image" && l.keys ? { keys: shiftKeys(l.keys, l.start - a) } : {}) });
  }
  return { ...c, duration, layers };
}

export const canGrow = (c: Composition) => c.layers.every((l) => l.start === 0 && Math.abs(l.duration - c.duration) < 0.002 && l.kind !== "image");
