import { create } from "zustand";
import { getProject, putProject } from "./db";
import { detach, restoreAssets } from "./media";
import { DEFAULT_CAPTION_STYLE, uid, type Asset, type Clip, type Project, type TimelineItem, type Track } from "./types";
import { FULL } from "./composition";

export function newProject(name: string): Project {
  const now = Date.now();
  return {
    id: uid(),
    name,
    createdAt: now,
    updatedAt: now,
    aspect: "9:16",
    fit: "fill",
    assets: [],
    tracks: [
      { id: uid(), kind: "video", name: "V2", muted: false },
      { id: uid(), kind: "video", name: "V1", muted: false },
      { id: uid(), kind: "audio", name: "A1", muted: false },
    ],
    items: [],
    clips: [],
    gaming: { assetId: null, face: { crop: { x: 0.02, y: 0.62, w: 0.28, h: 0.36 }, fit: "fill" }, game: { crop: { ...FULL }, fit: "fill" }, split: 0.3 },
    gamingPresets: [],
    // Two speakers side by side in a wide shot: the left half goes on top, the right half below.
    podcast: { assetId: null, face: { crop: { x: 0, y: 0, w: 0.5, h: 1 }, fit: "fill" }, game: { crop: { x: 0.5, y: 0, w: 0.5, h: 1 }, fit: "fill" }, split: 0.5 },
    podcastPresets: [],
    gallery: { selectedClipId: null, sort: "created" },
  };
}

type Snapshot = { tracks: Track[]; items: TimelineItem[] };
export type SaveState = "saved" | "unsaved" | "saving" | "error";
export type RangeKey = "timeline" | string;

type State = {
  project: Project | null;
  status: "idle" | "loading" | "ready" | "notfound";
  missing: string[];
  needsPermission: string[];
  save: SaveState;
  past: Snapshot[];
  future: Snapshot[];
  selection: string[];
  /** What the editor preview shows: the timeline or one source file. */
  target: RangeKey;
  /** In/out marks per preview target, in that target's own time. */
  ranges: Record<RangeKey, { start: number; end: number }>;
  zoom: number;
  snapping: boolean;
  galleryScroll: number;
  /** Bumped whenever a file is connected or disconnected, so previews reload their sources. */
  filesVersion: number;
  /** Which source the Generate Clips and Find Best Clips dialogs start from. */
  dialog: { kind: "generate" | "find"; source: "timeline" | "gaming" | "podcast" | string } | null;
  openDialog: (d: State["dialog"]) => void;
  /** Set by the screen that owns a preview, so dialogs can start from the playhead. */
  getPlayhead: (() => number) | null;
  /** Moves the editor's playhead, when an editor preview is open. */
  seekPlayhead: ((t: number) => void) | null;
  /** Clip whose export window is open. */
  exporting: string | null;
  bumpFiles: () => void;
  open: (id: string) => Promise<void>;
  close: () => void;
  /** Changes the project. Pass history: true for timeline edits the user can undo. */
  mutate: (fn: (p: Project) => void, opts?: { history?: boolean; now?: boolean }) => void;
  /** Call once before a drag so the whole gesture is one undo step. */
  checkpoint: () => void;
  undo: () => void;
  redo: () => void;
  set: (s: Partial<Pick<State, "selection" | "target" | "zoom" | "snapping" | "galleryScroll" | "exporting">>) => void;
  setRange: (key: RangeKey, r: { start: number; end: number } | null) => void;
  refreshFiles: () => Promise<void>;
  removeAsset: (id: string) => void;
  flush: () => Promise<void>;
};

let timer: ReturnType<typeof setTimeout> | null = null;
const snap = (p: Project): Snapshot => structuredClone({ tracks: p.tracks, items: p.items });

export const useEditor = create<State>((set, get) => {
  const schedule = () => {
    set({ save: "unsaved" });
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void get().flush(), 250);
  };
  return {
    project: null,
    status: "idle",
    missing: [],
    needsPermission: [],
    save: "saved",
    past: [],
    future: [],
    selection: [],
    target: "timeline",
    ranges: {},
    zoom: 20,
    snapping: true,
    galleryScroll: 0,
    filesVersion: 0,
    dialog: null,
    getPlayhead: null,
    seekPlayhead: null,
    exporting: null,
    openDialog: (dialog) => set({ dialog }),
    bumpFiles: () => set({ filesVersion: get().filesVersion + 1 }),
    async open(id) {
      if (get().project?.id === id) return;
      await get().flush();
      set({ status: "loading", project: null, past: [], future: [], selection: [], target: "timeline", ranges: {}, galleryScroll: 0 });
      const project = await getProject(id);
      if (!project) return set({ status: "notfound" });
      // Projects saved before Podcast Mode existed get its default layout.
      project.podcast ??= newProject("").podcast;
      project.podcastPresets ??= [];
      const { missing, needsPermission } = await restoreAssets(project.assets);
      set({ project, status: "ready", missing, needsPermission, save: "saved" });
    },
    close() {
      void get().flush();
      set({ project: null, status: "idle" });
    },
    mutate(fn, opts) {
      const cur = get().project;
      if (!cur) return;
      const next = structuredClone(cur);
      fn(next);
      next.updatedAt = Date.now();
      if (opts?.history) set({ project: next, past: [...get().past.slice(-99), snap(cur)], future: [] });
      else set({ project: next });
      schedule();
      // Results the user must not lose (new clips, finished exports, captions) are written at once.
      if (opts?.now) void get().flush();
    },
    checkpoint() {
      const cur = get().project;
      if (cur) set({ past: [...get().past.slice(-99), snap(cur)], future: [] });
    },
    undo() {
      const { project, past, future } = get();
      const prev = past[past.length - 1];
      if (!project || !prev) return;
      set({ project: { ...project, ...structuredClone(prev), updatedAt: Date.now() }, past: past.slice(0, -1), future: [...future, snap(project)], selection: [] });
      schedule();
    },
    redo() {
      const { project, past, future } = get();
      const next = future[future.length - 1];
      if (!project || !next) return;
      set({ project: { ...project, ...structuredClone(next), updatedAt: Date.now() }, future: future.slice(0, -1), past: [...past, snap(project)], selection: [] });
      schedule();
    },
    set: (s) => set(s),
    setRange(key, r) {
      const ranges = { ...get().ranges };
      if (r) ranges[key] = r;
      else delete ranges[key];
      set({ ranges });
    },
    async refreshFiles() {
      const p = get().project;
      if (!p) return;
      set({ ...(await restoreAssets(p.assets)), filesVersion: get().filesVersion + 1 });
    },
    removeAsset(id) {
      get().mutate((p) => {
        p.assets = p.assets.filter((a) => a.id !== id);
        p.items = p.items.filter((i) => i.assetId !== id);
        if (p.framing) delete p.framing[id];
        if (p.gaming.assetId === id) p.gaming.assetId = null;
        if (p.podcast.assetId === id) p.podcast.assetId = null;
      }, { history: true });
      // Only the app's link to the file goes away. The file on disk is never touched.
      detach(id);
      set({ missing: get().missing.filter((m) => m !== id), needsPermission: get().needsPermission.filter((m) => m !== id), target: get().target === id ? "timeline" : get().target });
    },
    async flush() {
      if (timer) clearTimeout(timer);
      timer = null;
      const p = get().project;
      if (!p || get().save === "saved") return;
      set({ save: "saving" });
      try {
        await putProject(p);
        if (get().project === p) set({ save: "saved" });
      } catch {
        set({ save: "error" });
      }
    },
  };
});

export const assetMap = (p: Project | null) => new Map<string, Asset>((p?.assets ?? []).map((a) => [a.id, a]));

export function makeClip(partial: Pick<Clip, "origin" | "sourceKind" | "sourceLabel" | "sourceStart" | "sourceEnd" | "composition" | "title"> & Partial<Clip>): Clip {
  return { id: uid(), createdAt: Date.now(), captions: [], captionState: "none", captionStyle: { ...DEFAULT_CAPTION_STYLE }, captionMode: "burn", ...partial };
}

export const updateClip = (id: string, fn: (c: Clip) => void) =>
  useEditor.getState().mutate((p) => {
    const c = p.clips.find((x) => x.id === id);
    if (c) fn(c);
  }, { now: true });

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => void useEditor.getState().flush());
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && void useEditor.getState().flush());
}
