import { compositionFromAsset, compositionFromGaming, compositionFromTimeline, timelineDuration } from "./composition";
import { makeClip } from "./store";
import { formatTime } from "./time";
import type { Asset, Clip, ClipOrigin, Composition, Project, StackMode } from "./types";

export const isStackMode = (k: unknown): k is StackMode => k === "gaming" || k === "podcast";
const STACK_LABEL: Record<StackMode, string> = { gaming: "Gaming layout", podcast: "Podcast layout" };

/** "timeline", "gaming", "podcast", or an asset id. */
export type SourceKey = string;

export type SourceInfo = { key: SourceKey; label: string; duration: number; asset?: Asset; rangeKey: string; kind: "timeline" | "asset" | StackMode };

export function sourceInfo(p: Project, key: SourceKey): SourceInfo | null {
  if (key === "timeline") {
    const duration = timelineDuration(p.items);
    return duration > 0 ? { key, label: "Edited timeline", duration, rangeKey: "timeline", kind: "timeline" } : null;
  }
  const asset = p.assets.find((a) => a.id === (isStackMode(key) ? p[key].assetId : key));
  if (!asset || asset.kind === "image") return null;
  if (isStackMode(key)) return { key, label: `${STACK_LABEL[key]} · ${asset.name}`, duration: asset.duration, asset, rangeKey: asset.id, kind: key };
  return { key, label: asset.name, duration: asset.duration, asset, rangeKey: asset.id, kind: "asset" };
}

export function sourceList(p: Project, include?: SourceKey): SourceInfo[] {
  const keys = [...(isStackMode(include) ? [include] : []), "timeline", ...p.assets.map((a) => a.id)];
  return keys.map((k) => sourceInfo(p, k)).filter((s): s is SourceInfo => !!s);
}

export function buildComposition(p: Project, src: SourceInfo, start: number, end: number): Composition {
  if (src.kind === "timeline") return compositionFromTimeline(p.items, p.tracks, start, end, p.aspect);
  if (isStackMode(src.kind) && src.asset) return compositionFromGaming(src.asset, p[src.kind], start, end);
  if (!src.asset) throw new Error("Source file not found.");
  return compositionFromAsset(src.asset, start, end, p.aspect, p.fit, p.framing?.[src.asset.id]);
}

export function buildClip(p: Project, src: SourceInfo, start: number, end: number, origin: ClipOrigin, extra: Partial<Clip> = {}): Clip {
  return makeClip({
    origin: isStackMode(src.kind) && origin !== "suggestion" ? src.kind : origin,
    sourceKind: src.kind === "timeline" ? "timeline" : "asset",
    ...(src.asset ? { sourceAssetId: src.asset.id } : {}),
    sourceLabel: src.label,
    sourceStart: start,
    sourceEnd: end,
    composition: buildComposition(p, src, start, end),
    title: `${src.kind === "timeline" ? "Timeline" : (src.asset?.name.replace(/\.[^.]+$/, "") ?? "Clip")} ${formatTime(start)}–${formatTime(end)}`,
    ...extra,
  });
}
