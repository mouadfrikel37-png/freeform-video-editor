import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { Film, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { CompositionView, type MoveEditing } from "@/components/editor/CompositionView";
import { Inspector } from "@/components/editor/Inspector";
import { MediaBin } from "@/components/editor/MediaBin";
import { Timeline } from "@/components/editor/Timeline";
import { Transport } from "@/components/editor/Transport";
import { compositionFromAsset, compositionFromTimeline, setMoveAt, timelineDuration } from "@/editor/composition";
import { useAssets, usePlayback } from "@/editor/hooks";
import { useEditor } from "@/editor/store";
import { ms } from "@/editor/time";
import { duplicateItems, splitItems } from "@/editor/timeline";
import { ASPECTS, type AspectId } from "@/editor/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/project/$projectId/")({ component: EditorPage });

function EditorPage() {
  const project = useEditor((s) => s.project);
  const target = useEditor((s) => s.target);
  const ranges = useEditor((s) => s.ranges);
  const filesVersion = useEditor((s) => s.filesVersion);
  const assets = useAssets();
  const asset = target !== "timeline" ? assets.get(target) : undefined;
  const key = asset ? asset.id : "timeline";
  const playback = usePlayback(key);
  const total = project ? timelineDuration(project.items) : 0;
  const { mutate, set, setRange, openDialog, undo, redo } = useEditor.getState();

  const comp = useMemo(() => {
    if (!project) return null;
    if (asset) {
      // A fixed layer id keeps the player in place while the picture is dragged.
      const c = compositionFromAsset(asset, 0, asset.duration, project.aspect, project.fit, project.framing?.[asset.id]);
      return { ...c, layers: c.layers.map((l) => ({ ...l, id: asset.id })) };
    }
    return compositionFromTimeline(project.items, project.tracks, 0, total, project.aspect, true);
  }, [project?.items, project?.tracks, project?.aspect, project?.fit, project?.framing, asset, total]); // eslint-disable-line react-hooks/exhaustive-deps
  const selection = useEditor((s) => s.selection);
  /** Dragging or resizing the picture in the preview: a source file keeps its framing for the clips cut from it, a timeline item keeps its own. */
  const moving: MoveEditing = asset
    ? {
        onChange: (_id, move) =>
          mutate((p) => {
            const f = (p.framing ??= {});
            if (move) f[asset.id] = move;
            else delete f[asset.id];
          }),
      }
    : {
        selected: selection.length === 1 ? (selection[0] ?? null) : null,
        onSelect: (id) => set({ selection: id ? [id] : [] }),
        onBegin: () => useEditor.getState().checkpoint(),
        onChange: (id, move) =>
          mutate((p) => {
            const i = p.items.find((x) => x.id === id);
            if (!i) return;
            if (move) setMoveAt(i, playback.time, move);
            else (delete i.move, delete i.keys);
          }),
      };
  const duration = comp?.duration ?? 0;
  const range = ranges[key] ?? null;
  const fps = asset?.fps || 30;

  useEffect(() => {
    useEditor.setState({ getPlayhead: () => playback.time, seekPlayhead: (t) => playback.seek(t) });
    return () => useEditor.setState({ getPlayhead: null, seekPlayhead: null });
  }, [playback]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable], [role=dialog], [role=slider], [role=tab], [role=combobox]")) return;
      const s = useEditor.getState();
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const frame = 1 / fps;
      if (e.key === " ") playback.toggle();
      else if (mod && k === "z") (e.shiftKey ? redo : undo)();
      else if (mod && k === "y") redo();
      else if (mod && k === "d") s.selection.length && mutate((p) => void duplicateItems(p, s.selection), { history: true });
      else if (mod) return;
      else if (e.key === "ArrowLeft") playback.seek(playback.time - (e.shiftKey ? 1 : frame));
      else if (e.key === "ArrowRight") playback.seek(playback.time + (e.shiftKey ? 1 : frame));
      else if (e.key === "Home") playback.seek(0);
      else if (e.key === "End") playback.seek(duration);
      else if (k === "s" && s.target === "timeline") {
        const ids = s.selection.length ? s.selection : (s.project?.items ?? []).filter((i) => playback.time > i.start && playback.time < i.start + i.duration).map((i) => i.id);
        mutate((p) => void splitItems(p, ids, playback.time), { history: true });
      } else if ((e.key === "Delete" || e.key === "Backspace") && s.selection.length) {
        mutate((p) => void (p.items = p.items.filter((i) => !s.selection.includes(i.id))), { history: true });
        set({ selection: [] });
      } else if (k === "i" && duration) setRange(key, { start: ms(Math.min(playback.time, (range?.end ?? duration) - 0.05)), end: range?.end ?? ms(duration) });
      else if (k === "o" && duration) setRange(key, { start: range?.start ?? 0, end: ms(Math.max(playback.time, (range?.start ?? 0) + 0.05)) });
      else if (e.key === "+" || e.key === "=") set({ zoom: Math.min(400, s.zoom * 1.4) });
      else if (e.key === "-") set({ zoom: Math.max(0.5, s.zoom / 1.4) });
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playback, key, duration, range, fps]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!project || !comp) return null;
  const tabCls = "rounded-sm px-2 py-1 text-xs text-muted-foreground hover:text-foreground aria-selected:bg-secondary aria-selected:text-foreground";
  return (
    <ResizablePanelGroup orientation="vertical">
      <ResizablePanel defaultSize="60%" minSize="30%">
        <ResizablePanelGroup orientation="horizontal">
          <ResizablePanel defaultSize="20%" minSize="12%" collapsible>
            <MediaBin />
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel defaultSize="58%" minSize="30%">
            <section aria-label="Preview" className="flex h-full flex-col bg-canvas">
              <div className="flex h-9 shrink-0 items-center gap-2 border-b bg-panel px-2">
                <div role="tablist" aria-label="Preview source" className="flex min-w-0 items-center gap-1">
                  <button role="tab" aria-selected={!asset} className={tabCls} onClick={() => set({ target: "timeline" })}>
                    Timeline
                  </button>
                  {asset && (
                    <button role="tab" aria-selected className={cn(tabCls, "max-w-56 truncate")}>
                      Source · {asset.name}
                    </button>
                  )}
                </div>
                <div className="ml-auto flex items-center gap-2">
                  {asset && asset.kind !== "image" && (
                    <Button size="sm" variant="secondary" className="h-7" onClick={() => openDialog({ kind: "find", source: asset.id })}>
                      <Sparkles /> Find Best Clips
                    </Button>
                  )}
                  <ToggleGroup type="single" size="sm" value={project.fit} onValueChange={(v) => v && mutate((p) => void (p.fit = v as "fill" | "fit"))} aria-label="How the source fills the frame" className="h-7">
                    <ToggleGroupItem value="fill" className="h-7 px-2 text-xs">
                      Fill
                    </ToggleGroupItem>
                    <ToggleGroupItem value="fit" className="h-7 px-2 text-xs">
                      Fit
                    </ToggleGroupItem>
                  </ToggleGroup>
                  <Select value={project.aspect} onValueChange={(v) => mutate((p) => void (p.aspect = v as AspectId))}>
                    <SelectTrigger aria-label="Aspect ratio" className="h-7 w-36 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(ASPECTS) as AspectId[]).map((a) => (
                        <SelectItem key={a} value={a}>
                          {ASPECTS[a].label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3">
                {duration > 0 ? (
                  <CompositionView comp={comp} assets={assets} playback={playback} filesVersion={filesVersion} moving={moving} />
                ) : (
                  <div className="flex max-w-sm flex-col items-center gap-2 text-center text-muted-foreground">
                    <Film className="size-8" />
                    <p className="text-sm text-foreground">{project.assets.length ? "The timeline is empty" : "Import a recording to begin"}</p>
                    <p className="text-xs">{project.assets.length ? "Click a file in the media list to preview it and mark a range, or add it to the timeline to edit." : "Use Import in the media list, or drop a file onto it. Then mark a range and press Generate Clips."}</p>
                  </div>
                )}
              </div>
              {duration > 0 && <Transport className="shrink-0 border-t bg-panel px-3 py-1.5" playback={playback} duration={duration} fps={fps} range={range ?? (asset ? { start: 0, end: duration } : null)} onRange={(r) => setRange(key, r)} />}
            </section>
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel defaultSize="22%" minSize="14%" collapsible>
            <Inspector />
          </ResizablePanel>
        </ResizablePanelGroup>
      </ResizablePanel>
      <ResizableHandle />
      <ResizablePanel defaultSize="40%" minSize="18%">
        <Timeline playback={playback} duration={total} />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
