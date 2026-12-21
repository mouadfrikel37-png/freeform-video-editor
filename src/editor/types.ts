/** Normalised rectangle: every value is a 0..1 fraction of its parent. */
export type Rect = { x: number; y: number; w: number; h: number };
export type Fit = "fill" | "fit";
/**
 * A picture moved or resized by hand. x and y shift its centre, as fractions of the output's
 * width and height; scale multiplies the size Fill or Fit would give it. Shape-independent, so
 * changing the output shape never stretches the picture.
 */
export type Move = { x: number; y: number; scale: number };
/**
 * A position and size the picture has at one moment. `at` is seconds into the source file (for a
 * still image, seconds since the item began plus its `in`), so trimming or splitting an item
 * leaves its keyframes on the same pictures. Between two keyframes the picture glides.
 */
export type Keyframe = { at: number; move: Move };
export type AssetKind = "video" | "audio" | "image";
export type AspectId = "9:16" | "16:9" | "1:1" | "4:5";

export type Asset = {
  id: string;
  name: string;
  kind: AssetKind;
  size: number;
  lastModified: number;
  /** size + lastModified + name: identifies the same file again when relinking. */
  fingerprint: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  videoCodec: string | null;
  audioCodec: string | null;
  /** Problems found while probing, shown to the user as-is. */
  warnings: string[];
};

export type TimelineItem = {
  id: string;
  assetId: string;
  kind: AssetKind;
  trackId: string;
  /** Position on the timeline, seconds. */
  start: number;
  duration: number;
  /** Offset into the source file, seconds. */
  in: number;
  volume: number;
  muted: boolean;
  fit: Fit;
  /** Part of the source frame to show. */
  crop?: Rect;
  /** Where on the output canvas it goes. */
  dest?: Rect;
  /** Set when the picture was dragged or resized in the preview. */
  move?: Move;
  /** Movement over time, sorted by `at`. When present it replaces `move`. */
  keys?: Keyframe[];
};

export type Track = { id: string; kind: "video" | "audio"; name: string; muted: boolean };

/** One layer of a frozen clip. Order in the array is paint order (first = bottom). */
export type Layer = Omit<TimelineItem, "trackId">;

export type Composition = { aspect: AspectId; duration: number; layers: Layer[] };

export type Word = { text: string; start: number; end: number };
export type CaptionSegment = { id: string; start: number; end: number; text: string; words?: Word[] };

export type CaptionStyle = {
  font: string;
  /** Font size as a percentage of the output height. */
  size: number;
  weight: 400 | 600 | 700 | 800;
  color: string;
  outlineColor: string;
  outlineWidth: number;
  background: string;
  backgroundOpacity: number;
  align: "left" | "center" | "right";
  /** Vertical centre of the caption block, 0 (top) .. 1 (bottom). */
  position: number;
  /** Safe margin on each side, fraction of width. */
  margin: number;
  maxLines: number;
  highlightWord: boolean;
  highlightColor: string;
  uppercase: boolean;
};

export type ClipOrigin = "exact" | "fixed" | "batch" | "suggestion" | "gaming" | "podcast";
export type CaptionMode = "burn" | "sidecar" | "none";

export type Clip = {
  id: string;
  title: string;
  origin: ClipOrigin;
  createdAt: number;
  /** What the range was taken from. */
  sourceKind: "asset" | "timeline";
  sourceAssetId?: string;
  sourceLabel: string;
  sourceStart: number;
  sourceEnd: number;
  /** Frozen copy of everything visible and audible in the range. */
  composition: Composition;
  captions: CaptionSegment[];
  captionState: "none" | "generated" | "edited";
  captionLanguage?: string;
  captionStyle: CaptionStyle;
  captionMode: CaptionMode;
  /** Shown for suggestions only. */
  reason?: string;
  excerpt?: string;
  suggestionKind?: "heuristic";
  exported?: { at: number; fileName: string; width: number; height: number; duration: number; codec: string };
};

/** One part of a stacked layout. `move` is the picture dragged or resized by hand inside its part. */
export type GamingRegion = { crop: Rect; fit: Fit; move?: Move };
export type GamingLayout = { assetId: string | null; face: GamingRegion; game: GamingRegion; split: number };
/** The modes that stack two parts of one recording in a 9:16 frame. Each keeps its own layout and presets. */
export type StackMode = "gaming" | "podcast";
export type GamingPreset = { id: string; name: string; face: GamingRegion; game: GamingRegion; split: number };

export type Project = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  aspect: AspectId;
  /** How a source frame meets the output shape when cut straight from a file. */
  fit: Fit;
  /** Hand-set position and size per source file, used when cutting straight from that file. */
  framing?: Record<string, Move>;
  assets: Asset[];
  tracks: Track[];
  items: TimelineItem[];
  clips: Clip[];
  gaming: GamingLayout;
  gamingPresets: GamingPreset[];
  podcast: GamingLayout;
  podcastPresets: GamingPreset[];
  gallery: { selectedClipId: string | null; sort: "created" | "source" | "duration" };
};

export type ProjectSummary = Pick<Project, "id" | "name" | "createdAt" | "updatedAt"> & {
  assetCount: number;
  clipCount: number;
};

export const ASPECTS: Record<AspectId, { w: number; h: number; label: string }> = {
  "9:16": { w: 9, h: 16, label: "9:16 Vertical" },
  "16:9": { w: 16, h: 9, label: "16:9 Landscape" },
  "1:1": { w: 1, h: 1, label: "1:1 Square" },
  "4:5": { w: 4, h: 5, label: "4:5 Portrait" },
};

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  font: "Segoe UI, Arial, sans-serif",
  size: 4.2,
  weight: 800,
  color: "#ffffff",
  outlineColor: "#000000",
  outlineWidth: 6,
  background: "#000000",
  backgroundOpacity: 0,
  align: "center",
  position: 0.78,
  margin: 0.07,
  maxLines: 2,
  highlightWord: true,
  highlightColor: "#22d3ee",
  uppercase: false,
};

export const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
