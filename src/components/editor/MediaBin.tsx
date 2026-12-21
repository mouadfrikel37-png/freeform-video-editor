import { useState } from "react";
import { AlertTriangle, FileAudio, FileImage, FileVideo, Loader2, Plus, Trash2, Unplug, Upload } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { importPicked, relink } from "@/editor/actions";
import { useFrame } from "@/editor/hooks";
import { pickFiles, pickedFromDrop } from "@/editor/media";
import { useEditor } from "@/editor/store";
import { formatTime } from "@/editor/time";
import { addAssetToTimeline } from "@/editor/timeline";
import type { Asset, AssetKind } from "@/editor/types";
import { cn } from "@/lib/utils";
import { IconButton, Tip } from "./Transport";

const ICON = { video: FileVideo, audio: FileAudio, image: FileImage };
const size = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`);

function Row({ asset, offline, active, onRemove }: { asset: Asset; offline: boolean; active: boolean; onRemove: () => void }) {
  const frame = useFrame(asset.kind === "audio" ? undefined : asset, Math.min(asset.duration / 2, 1), 160);
  const Icon = ICON[asset.kind];
  const { set, mutate } = useEditor.getState();
  return (
    <li
      draggable={!offline}
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-trimline-asset", asset.id);
        e.dataTransfer.effectAllowed = "copy";
      }}
      className={cn("group flex items-center gap-2 rounded-sm border border-transparent p-1.5 hover:bg-secondary", active && "border-primary bg-secondary")}
    >
      <button type="button" onClick={() => set({ target: asset.id, selection: [] })} onDoubleClick={() => !offline && mutate((p) => void addAssetToTimeline(p, asset), { history: true })} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-pressed={active} aria-label={`Preview ${asset.name}`}>
        <span className="relative flex h-9 w-14 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-canvas">
          {frame ? <img src={frame} alt="" className="size-full object-cover" /> : <Icon className="size-4 text-muted-foreground" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs">{asset.name}</span>
          <span className="timecode block text-[11px] text-muted-foreground">
            {asset.kind === "image" ? `${asset.width}×${asset.height}` : formatTime(asset.duration)} · {size(asset.size)}
          </span>
        </span>
      </button>
      {offline ? (
        <Tip label="File is offline. Click to relink.">
          <Button size="icon" variant="ghost" className="size-6 text-warning" aria-label={`Relink ${asset.name}`} onClick={() => void relink(asset)}>
            <Unplug />
          </Button>
        </Tip>
      ) : asset.warnings.length > 0 ? (
        <Tip label={asset.warnings.join(" ")}>
          <span tabIndex={0} aria-label={`Warnings for ${asset.name}: ${asset.warnings.join(" ")}`}>
            <AlertTriangle className="size-3.5 text-warning" />
          </span>
        </Tip>
      ) : null}
      <IconButton label="Add to timeline" className="size-6 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100" disabled={offline} onClick={() => mutate((p) => void addAssetToTimeline(p, asset), { history: true })}>
        <Plus />
      </IconButton>
      <IconButton label="Remove from project" className="size-6 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100" onClick={onRemove}>
        <Trash2 />
      </IconButton>
    </li>
  );
}

export function MediaBin() {
  const project = useEditor((s) => s.project);
  const missing = useEditor((s) => s.missing);
  const needs = useEditor((s) => s.needsPermission);
  const target = useEditor((s) => s.target);
  const [filter, setFilter] = useState<"all" | AssetKind>("all");
  const [busy, setBusy] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const [removing, setRemoving] = useState<Asset | null>(null);
  if (!project) return null;
  const run = async (picked: Awaited<ReturnType<typeof pickFiles>>) => {
    const added = await importPicked(picked, setBusy);
    const first = added[0];
    if (first && useEditor.getState().target === "timeline" && !project.items.length) useEditor.getState().set({ target: first.id });
  };
  const shown = project.assets.filter((a) => filter === "all" || a.kind === filter);
  const usedItems = removing ? project.items.filter((i) => i.assetId === removing.id).length : 0;
  const usedClips = removing ? project.clips.filter((c) => c.composition.layers.some((l) => l.assetId === removing.id)).length : 0;
  return (
    <section
      aria-label="Media"
      className={cn("flex h-full flex-col bg-panel", over && "ring-2 ring-inset ring-primary")}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={async (e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(false);
        void run(await pickedFromDrop(e.dataTransfer));
      }}
    >
      <div className="flex items-center gap-2 border-b p-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Media</h2>
        <Button size="sm" variant="secondary" className="ml-auto h-7" onClick={async () => void run(await pickFiles())}>
          <Upload /> Import
        </Button>
      </div>
      <div role="tablist" aria-label="Filter media" className="flex gap-1 border-b p-1.5">
        {(["all", "video", "audio", "image"] as const).map((f) => (
          <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)} className={cn("rounded-sm px-2 py-1 text-xs capitalize text-muted-foreground hover:text-foreground", filter === f && "bg-secondary text-foreground")}>
            {f}
          </button>
        ))}
      </div>
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5">
        {shown.map((a) => (
          <Row key={a.id} asset={a} offline={missing.includes(a.id) || needs.includes(a.id)} active={target === a.id} onRemove={() => setRemoving(a)} />
        ))}
        {busy.map((n, i) => (
          <li key={`${n}-${i}`} className="flex items-center gap-2 p-1.5" role="status" aria-label={`Reading ${n}`}>
            <span className="flex h-9 w-14 shrink-0 items-center justify-center rounded-sm bg-canvas">
              <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs">{n}</span>
              <span className="block text-[11px] text-muted-foreground">Reading…</span>
            </span>
          </li>
        ))}
        {project.assets.length === 0 && busy.length === 0 && (
          <li className="flex flex-col items-center gap-2 px-3 py-8 text-center text-muted-foreground">
            <Upload className="size-6" />
            <p>Drop a video here, or use Import.</p>
            <p className="text-xs">MP4, MOV, MKV, WebM, MP3, WAV, JPG, PNG. Files are read from where they are and never changed.</p>
          </li>
        )}
        {project.assets.length > 0 && shown.length === 0 && <li className="p-3 text-center text-xs text-muted-foreground">No {filter} files in this project.</li>}
      </ul>
      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove “{removing?.name}” from the project?</AlertDialogTitle>
            <AlertDialogDescription>
              {usedItems + usedClips > 0 ? `It is used by ${usedItems} timeline item${usedItems === 1 ? "" : "s"} and ${usedClips} clip${usedClips === 1 ? "" : "s"}. The timeline items are removed and those clips go offline until you import the file again. ` : ""}
              The original file on your disk is not deleted or changed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (removing) useEditor.getState().removeAsset(removing.id);
                setRemoving(null);
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
