import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Captions, CheckCircle2, Copy, Download, Film, Info, Pause, Pencil, Play, Scissors, Sparkles, Trash2, Volume2, X } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CompositionView } from "@/components/editor/CompositionView";
import { ProgressBar } from "@/components/editor/ProgressBar";
import { useModelStatus } from "@/components/editor/SetupPanels";
import { cancelCaptions, generateCaptions, useCaptionJobs } from "@/editor/captionJobs";
import { useAssets, useFrame, usePlayback } from "@/editor/hooks";
import { usePlaying } from "@/editor/playback";
import { useEditor } from "@/editor/store";
import { formatDuration, formatTime } from "@/editor/time";
import { LANGUAGES, MODELS } from "@/editor/transcribe";
import { ASPECTS, uid, type Asset, type Clip } from "@/editor/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/project/$projectId/clips/")({ component: ClipsPage });

const ORIGIN: Record<Clip["origin"], string> = { exact: "Exact range", fixed: "Fixed duration", batch: "Batch split", suggestion: "Suggestion", gaming: "Gaming layout", podcast: "Podcast layout" };

function Cover({ clip, assets }: { clip: Clip; assets: Map<string, Asset> }) {
  const layer = [...clip.composition.layers].reverse().find((l) => l.kind !== "audio");
  const asset = layer ? assets.get(layer.assetId) : undefined;
  const url = useFrame(asset, layer ? layer.in + Math.min(1, layer.duration / 2) : 0, 320);
  return url ? <img src={url} alt="" className="size-full object-cover" draggable={false} /> : <Film className="size-6 text-muted-foreground" />;
}

function Player({ clip, assets }: { clip: Clip; assets: Map<string, Asset> }) {
  const playback = usePlayback(clip.id);
  const playing = usePlaying(playback);
  const filesVersion = useEditor((s) => s.filesVersion);
  return (
    <>
      <CompositionView comp={clip.composition} assets={assets} playback={playback} filesVersion={filesVersion} captions={clip.captionMode === "burn" && clip.captions.length ? { segments: clip.captions, style: clip.captionStyle } : undefined} className="!h-full ring-0" />
      <button type="button" aria-label={playing ? "Pause clip" : "Play clip"} onClick={(e) => (e.stopPropagation(), playback.toggle())} className="absolute inset-0 flex items-center justify-center">
        <span className={cn("flex size-10 items-center justify-center rounded-full bg-black/60 text-white transition-opacity", playing && "opacity-0 hover:opacity-100 focus-visible:opacity-100")}>{playing ? <Pause className="size-4" /> : <Play className="size-4" />}</span>
      </button>
    </>
  );
}

function Actions({ clip, projectId, onDelete }: { clip: Clip; projectId: string; onDelete: () => void }) {
  const job = useCaptionJobs((s) => s.job);
  const notice = useCaptionJobs((s) => s.notices[clip.id]);
  const { status, refresh } = useModelStatus();
  const [modelId, setModelId] = useState("base");
  const [language, setLanguage] = useState(clip.captionLanguage ?? "auto");
  const [confirm, setConfirm] = useState(false);
  const model = MODELS.find((m) => m.id === modelId) ?? MODELS[0];
  const mine = job?.clipId === clip.id;
  const has = clip.captionState !== "none";
  const go = () => model && void generateCaptions(clip.id, model, language).then(refresh);
  return (
    <div className="space-y-2 rounded-b-md border-x border-b border-primary bg-card p-2.5" onClick={(e) => e.stopPropagation()}>
      {mine && job ? (
        <div className="space-y-1.5" role="status">
          <p className="text-xs">{job.label}</p>
          <div className="flex items-center gap-2">
            <ProgressBar value={job.value} label="Caption generation" className="flex-1" />
            <Button size="sm" variant="secondary" className="h-6 px-2 text-xs" onClick={cancelCaptions}>
              <X /> Cancel
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" className="h-7" variant={has ? "secondary" : "default"} disabled={!!job} onClick={() => (clip.captionState === "edited" ? setConfirm(true) : go())}>
              <Captions /> {has ? "Regenerate" : "Generate Captions"}
            </Button>
            {has && (
              <Button size="sm" className="h-7" asChild>
                <Link to="/project/$projectId/clips/$clipId" params={{ projectId, clipId: clip.id }}>
                  <Pencil /> Edit Captions
                </Link>
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <Select value={modelId} onValueChange={setModelId}>
              <SelectTrigger aria-label="Speech model" className="h-7 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MODELS.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label} · {status[m.id] ? "ready" : `${m.sizeMb} MB download`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={language} onValueChange={setLanguage}>
              <SelectTrigger aria-label="Spoken language" className="h-7 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LANGUAGES.map(([c, l]) => (
                  <SelectItem key={c} value={c}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {job && !mine && <p className="text-xs text-muted-foreground">Another clip is being captioned. This one can start when it finishes.</p>}
        </>
      )}
      {notice && (
        <p role={notice.kind === "error" ? "alert" : "status"} className={cn("flex items-start gap-1.5 rounded-sm border p-1.5 text-xs", notice.kind === "error" ? "border-destructive/50 bg-destructive/10" : "bg-muted")}>
          {notice.kind === "error" ? <AlertCircle className="mt-px size-3.5 shrink-0 text-destructive" /> : <Info className="mt-px size-3.5 shrink-0" />}
          <span className="min-w-0 flex-1">{notice.text}</span>
          {!has && (
            <Link to="/project/$projectId/clips/$clipId" params={{ projectId, clipId: clip.id }} className="shrink-0 text-primary underline">
              Type captions
            </Link>
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5 border-t pt-2">
        <Button size="sm" variant="secondary" className="h-7" asChild>
          <Link to="/project/$projectId/clips/$clipId" params={{ projectId, clipId: clip.id }}>
            <Scissors /> Edit clip
          </Link>
        </Button>
        <Button size="sm" variant="secondary" className="h-7" onClick={() => useEditor.getState().set({ exporting: clip.id })}>
          <Download /> Export
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7"
          onClick={() =>
            useEditor.getState().mutate((p) => {
              const { exported: _e, ...rest } = structuredClone(clip);
              p.clips.push({ ...rest, id: uid(), createdAt: Date.now(), title: `${clip.title} copy` });
            })
          }
        >
          <Copy /> Duplicate
        </Button>
        <Button size="sm" variant="ghost" className="ml-auto h-7" onClick={onDelete} aria-label="Delete clip">
          <Trash2 />
        </Button>
      </div>
      {clip.exported && (
        <p className="text-xs text-muted-foreground">
          Exported {new Date(clip.exported.at).toLocaleString()} as <span className="text-foreground">{clip.exported.fileName}</span> · {clip.exported.width} × {clip.exported.height} · {clip.exported.codec}. It is in the folder you chose, or in your downloads.
        </p>
      )}
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace your edited captions?</AlertDialogTitle>
            <AlertDialogDescription>You changed these captions by hand. Generating again replaces them with a fresh transcript of this clip. Other clips are not affected.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep my edits</AlertDialogCancel>
            <AlertDialogAction onClick={go}>Replace</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ClipsPage() {
  const { projectId } = Route.useParams();
  const project = useEditor((s) => s.project);
  const job = useCaptionJobs((s) => s.job);
  const assets = useAssets();
  const scroller = useRef<HTMLDivElement>(null);
  const [removing, setRemoving] = useState<Clip | null>(null);
  const { mutate, openDialog } = useEditor.getState();
  const sort = project?.gallery.sort ?? "created";
  const selected = project?.gallery.selectedClipId ?? null;
  const clips = useMemo(() => {
    const list = [...(project?.clips ?? [])];
    if (sort === "source") list.sort((a, b) => a.sourceLabel.localeCompare(b.sourceLabel) || a.sourceStart - b.sourceStart);
    else if (sort === "duration") list.sort((a, b) => a.composition.duration - b.composition.duration);
    else list.sort((a, b) => a.createdAt - b.createdAt);
    return list;
  }, [project?.clips, sort]);

  // Come back to exactly where the user left the gallery.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = useEditor.getState().galleryScroll;
    return () => useEditor.getState().set({ galleryScroll: el?.scrollTop ?? 0 });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, [role=dialog], [role=combobox]")) return;
      const i = clips.findIndex((c) => c.id === selected);
      const next = e.key === "ArrowRight" ? clips[i + 1] : e.key === "ArrowLeft" ? clips[i - 1] : undefined;
      if (next) {
        e.preventDefault();
        mutate((p) => void (p.gallery.selectedClipId = next.id));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clips, selected, mutate]);

  if (!project) return null;
  const firstSource = project.assets.find((a) => a.kind !== "image");
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-panel px-3">
        <h1 className="text-sm font-semibold">Generated clips</h1>
        <span className="text-xs text-muted-foreground">
          {clips.length} clip{clips.length === 1 ? "" : "s"} · {clips.filter((c) => c.exported).length} exported
        </span>
        <div className="ml-auto flex items-center gap-2">
          {firstSource && (
            <Button size="sm" variant="secondary" className="h-7" onClick={() => openDialog({ kind: "find", source: firstSource.id })}>
              <Sparkles /> Find Best Clips
            </Button>
          )}
          <Select value={sort} onValueChange={(v) => mutate((p) => void (p.gallery.sort = v as typeof sort))}>
            <SelectTrigger aria-label="Sort clips" className="h-7 w-44 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="created">Order created</SelectItem>
              <SelectItem value="source">Position in source</SelectItem>
              <SelectItem value="duration">Shortest first</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto p-4">
        {clips.length === 0 ? (
          <div className="mx-auto mt-16 flex max-w-sm flex-col items-center gap-2 text-center text-muted-foreground">
            <Scissors className="size-8" />
            <p className="text-sm text-foreground">No clips yet</p>
            <p className="text-xs">Mark a range in the editor and press Generate Clips, or let the app suggest the best moments. Clips appear here, ready to caption and export.</p>
            <Button asChild size="sm" className="mt-2">
              <Link to="/project/$projectId" params={{ projectId }}>
                Go to the editor
              </Link>
            </Button>
          </div>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(15.5rem,1fr))] items-start gap-4">
            {clips.map((clip) => {
              const on = clip.id === selected;
              const a = ASPECTS[clip.composition.aspect];
              const offline = clip.composition.layers.some((l) => !assets.has(l.assetId));
              return (
                <li key={clip.id}>
                  <div role="button" tabIndex={0} aria-pressed={on} aria-label={`Select ${clip.title}`} onClick={() => !on && mutate((p) => void (p.gallery.selectedClipId = clip.id))} onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && mutate((p) => void (p.gallery.selectedClipId = clip.id))} className={cn("cursor-pointer overflow-hidden rounded-md border bg-card text-left", on ? "rounded-b-none border-primary" : "hover:border-muted-foreground")}>
                    <div className="relative flex h-56 items-center justify-center bg-canvas">
                      {on && !offline ? (
                        <Player clip={clip} assets={assets} />
                      ) : (
                        <div className="h-full overflow-hidden" style={{ aspectRatio: `${a.w} / ${a.h}` }}>
                          <div className="flex size-full items-center justify-center">
                            <Cover clip={clip} assets={assets} />
                          </div>
                        </div>
                      )}
                      <span className="timecode pointer-events-none absolute bottom-1.5 right-1.5 rounded-sm bg-black/70 px-1.5 py-0.5 text-[11px] text-white">{formatDuration(clip.composition.duration)}</span>
                      {offline && <span className="absolute left-1.5 top-1.5 rounded-sm bg-warning px-1.5 py-0.5 text-[11px] text-black">Source removed</span>}
                    </div>
                    <div className="space-y-1 p-2.5">
                      {on ? (
                        <input
                          aria-label="Clip title"
                          defaultValue={clip.title}
                          key={clip.title}
                          onClick={(e) => e.stopPropagation()}
                          onBlur={(e) => {
                            const v = e.target.value.trim();
                            if (v && v !== clip.title) mutate((p) => void ((p.clips.find((c) => c.id === clip.id) ?? clip).title = v));
                          }}
                          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                          className="w-full rounded-sm border border-transparent bg-transparent text-sm font-medium hover:border-border focus:border-ring"
                        />
                      ) : (
                        <p className="truncate text-sm font-medium">{clip.title}</p>
                      )}
                      <p className="timecode truncate text-xs text-muted-foreground">
                        {formatTime(clip.sourceStart, true)} – {formatTime(clip.sourceEnd, true)} · {clip.sourceLabel}
                      </p>
                      <div className="flex flex-wrap gap-1 text-[11px]">
                        <span className="rounded-sm bg-muted px-1.5 py-0.5">{ORIGIN[clip.origin]}</span>
                        <span className="rounded-sm bg-muted px-1.5 py-0.5">{clip.composition.aspect}</span>
                        <span className={cn("flex items-center gap-1 rounded-sm px-1.5 py-0.5", clip.captionState === "none" ? "bg-muted text-muted-foreground" : "bg-primary/15 text-primary")}>
                          <Captions className="size-3" />
                          {job?.clipId === clip.id ? "Captioning…" : clip.captionState === "none" ? "No captions" : clip.captionState === "edited" ? "Captions edited" : "Captioned"}
                        </span>
                        <span className={cn("flex items-center gap-1 rounded-sm px-1.5 py-0.5", clip.exported ? "bg-success/15 text-success" : "bg-muted text-muted-foreground")}>
                          {clip.exported ? <CheckCircle2 className="size-3" /> : <Volume2 className="hidden" />}
                          {clip.exported ? "Exported" : "Not exported"}
                        </span>
                      </div>
                      {clip.reason && (
                        <p className="pt-1 text-xs text-muted-foreground">
                          <span className="text-foreground">Why (rule-based): </span>
                          {clip.reason}
                        </p>
                      )}
                      {clip.excerpt && <p className="line-clamp-3 border-l-2 pl-2 text-xs italic text-muted-foreground">“{clip.excerpt}”</p>}
                    </div>
                  </div>
                  {on && <Actions clip={clip} projectId={projectId} onDelete={() => setRemoving(clip)} />}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{removing?.title}”?</AlertDialogTitle>
            <AlertDialogDescription>The clip and its captions are removed from the project. The source video and any file you already exported are not touched.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const id = removing?.id;
                mutate((p) => {
                  p.clips = p.clips.filter((c) => c.id !== id);
                  if (p.gallery.selectedClipId === id) p.gallery.selectedClipId = null;
                });
                setRemoving(null);
              }}
            >
              Delete clip
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
