import { shiftKeys } from "./composition";
import { ms } from "./time";
import { uid, type Asset, type Project, type TimelineItem } from "./types";

const end = (i: TimelineItem) => i.start + i.duration;
export const trackKindFor = (kind: Asset["kind"]) => (kind === "audio" ? "audio" : "video");

/** First free start at or after `start` on a track for something `duration` long. */
export function freeStart(items: TimelineItem[], trackId: string, start: number, duration: number, ignore: string[] = []): number {
  const others = items.filter((i) => i.trackId === trackId && !ignore.includes(i.id)).sort((a, b) => a.start - b.start);
  let s = Math.max(0, start);
  for (let n = 0; n < others.length + 1; n++) {
    const hit = others.find((o) => s < end(o) - 1e-4 && s + duration > o.start + 1e-4);
    if (!hit) break;
    s = end(hit);
  }
  return ms(s);
}

export function addAssetToTimeline(p: Project, asset: Asset, at?: number, trackId?: string): TimelineItem | null {
  const kind = trackKindFor(asset.kind);
  const candidates = p.tracks.filter((t) => t.kind === kind);
  // Main video goes on the lowest video track; overlays are dragged up to a higher one.
  const track = p.tracks.find((t) => t.id === trackId && t.kind === kind) ?? candidates[candidates.length - 1];
  if (!track) return null;
  const onTrack = p.items.filter((i) => i.trackId === track.id);
  const start = freeStart(p.items, track.id, at ?? onTrack.reduce((m, i) => Math.max(m, end(i)), 0), asset.duration);
  const item: TimelineItem = { id: uid(), assetId: asset.id, kind: asset.kind, trackId: track.id, start, duration: asset.duration, in: 0, volume: 1, muted: false, fit: p.fit };
  p.items.push(item);
  return item;
}

/** Cuts every given item that the time passes through into two. Returns the new right-hand ids. */
export function splitItems(p: Project, ids: string[], t: number): string[] {
  const made: string[] = [];
  for (const item of [...p.items]) {
    if (!ids.includes(item.id) || t <= item.start + 0.02 || t >= end(item) - 0.02) continue;
    const left = ms(t - item.start);
    const right: TimelineItem = { ...structuredClone(item), id: uid(), start: ms(t), duration: ms(item.duration - left), in: item.kind === "image" ? item.in : ms(item.in + left) };
    if (right.kind === "image" && right.keys) right.keys = shiftKeys(right.keys, -left);
    item.duration = left;
    p.items.push(right);
    made.push(right.id);
  }
  return made;
}

export function duplicateItems(p: Project, ids: string[]): string[] {
  const made: string[] = [];
  for (const item of p.items.filter((i) => ids.includes(i.id))) {
    const copy: TimelineItem = { ...structuredClone(item), id: uid() };
    copy.start = freeStart(p.items, item.trackId, end(item), item.duration);
    p.items.push(copy);
    made.push(copy.id);
  }
  return made;
}

/** Nearest snap point within `reach` seconds, or the time unchanged. */
export function snapTime(t: number, points: number[], reach: number): number {
  let best = t;
  let d = reach;
  for (const p of points) {
    const dist = Math.abs(p - t);
    if (dist < d) {
      d = dist;
      best = p;
    }
  }
  return best;
}

export const neighbours = (items: TimelineItem[], item: TimelineItem) => {
  const same = items.filter((i) => i.trackId === item.trackId && i.id !== item.id);
  const prev = same.filter((i) => end(i) <= item.start + 1e-4).reduce((m, i) => Math.max(m, end(i)), 0);
  const next = same.filter((i) => i.start >= end(item) - 1e-4).reduce((m, i) => Math.min(m, i.start), Infinity);
  return { prev, next };
};
