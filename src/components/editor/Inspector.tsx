import { Diamond, RotateCcw, Trash2, Unplug, Volume2, VolumeX, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { relink } from "@/editor/actions";
import { MIN_SCALE, addKeyAt, keyClock, moveAt, setMoveAt } from "@/editor/composition";
import { useAssets } from "@/editor/hooks";
import { useEditor } from "@/editor/store";
import { formatDuration, formatTime, ms } from "@/editor/time";
import { neighbours } from "@/editor/timeline";
import type { TimelineItem } from "@/editor/types";
import { TimeField } from "./TimeField";

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="space-y-1">
    <Label className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</Label>
    {children}
  </div>
);
const Meta = ({ k, v }: { k: string; v: string }) => (
  <div className="flex justify-between gap-3 py-0.5">
    <dt className="text-muted-foreground">{k}</dt>
    <dd className="timecode truncate text-right">{v}</dd>
  </div>
);

export function Inspector() {
  const project = useEditor((s) => s.project);
  const selection = useEditor((s) => s.selection);
  const target = useEditor((s) => s.target);
  const missing = useEditor((s) => s.missing);
  const assets = useAssets();
  const { mutate } = useEditor.getState();
  if (!project) return null;
  const item = selection.length === 1 ? project.items.find((i) => i.id === selection[0]) : undefined;
  const edit = (fn: (i: TimelineItem) => void) =>
    mutate((p) => {
      const i = p.items.find((x) => x.id === item?.id);
      if (i) fn(i);
    }, { history: true });
  /** For sliders: the drag is one undo step, taken when the pointer goes down. */
  const live = (fn: (i: TimelineItem) => void) =>
    mutate((p) => {
      const i = p.items.find((x) => x.id === item?.id);
      if (i) fn(i);
    });
  const grab = { onPointerDownCapture: () => useEditor.getState().checkpoint(), onKeyDownCapture: () => useEditor.getState().checkpoint() };

  if (item) {
    const asset = assets.get(item.assetId);
    const head = () => useEditor.getState().getPlayhead?.() ?? item.start;
    const here = moveAt(item, head());
    const scale = here?.scale ?? 1;
    const keys = (item.keys ?? []).filter((k) => k.at >= item.in - 0.001 && k.at <= item.in + item.duration + 0.001);
    const addKey = () => {
      const t = head();
      if (t < item.start || t > item.start + item.duration) return void toast.info("Move the playhead onto this clip first.");
      edit((i) => addKeyAt(i, t));
    };
    const { prev, next } = neighbours(project.items, item);
    const maxDur = Math.min(next - item.start, item.kind === "image" ? Infinity : (asset?.duration ?? item.duration) - item.in);
    return (
      <section aria-label="Inspector" className="h-full space-y-4 overflow-y-auto bg-panel p-3">
        <header>
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Timeline item</h2>
          <p className="mt-1 truncate text-sm font-medium">{asset?.name ?? "Missing file"}</p>
        </header>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Starts at">
            <TimeField label="Starts at" value={item.start} onChange={(t) => t !== null && t >= prev && t + item.duration <= next && edit((i) => void (i.start = t))} />
          </Field>
          <Field label="Length">
            <TimeField label="Length" value={item.duration} onChange={(t) => t !== null && t >= 0.1 && edit((i) => void (i.duration = ms(Math.min(t, maxDur))))} />
          </Field>
          {item.kind !== "image" && (
            <Field label="Source in">
              <TimeField label="Source in" value={item.in} onChange={(t) => t !== null && asset && t < asset.duration - 0.1 && edit((i) => ((i.in = t), (i.duration = ms(Math.min(i.duration, asset.duration - t)))))} />
            </Field>
          )}
        </div>
        {item.kind !== "image" && (
          <Field label={`Volume ${Math.round(item.volume * 100)}%`}>
            <div className="flex items-center gap-2">
              <Button size="icon" variant={item.muted ? "secondary" : "ghost"} className="size-7" aria-label={item.muted ? "Unmute" : "Mute"} aria-pressed={item.muted} onClick={() => edit((i) => void (i.muted = !i.muted))}>
                {item.muted ? <VolumeX /> : <Volume2 />}
              </Button>
              <Slider {...grab} aria-label="Volume" value={[item.volume * 100]} min={0} max={100} step={1} onValueChange={([v]) => live((i) => void (i.volume = (v ?? 100) / 100))} disabled={item.muted} />
            </div>
          </Field>
        )}
        {item.kind !== "audio" && (
          <>
            <Field label="Frame">
              <ToggleGroup type="single" size="sm" variant="outline" value={item.fit} onValueChange={(v) => v && edit((i) => void (i.fit = v as "fill" | "fit"))} className="justify-start">
                <ToggleGroupItem value="fill">Fill</ToggleGroupItem>
                <ToggleGroupItem value="fit">Fit</ToggleGroupItem>
              </ToggleGroup>
            </Field>
            <Field label={`Size ${Math.round(scale * 100)}%`}>
              <Slider {...grab} aria-label="Size on canvas" value={[scale * 100]} min={MIN_SCALE * 100} max={400} step={1} onValueChange={([v]) => live((i) => setMoveAt(i, head(), { x: here?.x ?? 0, y: here?.y ?? 0, scale: (v ?? 100) / 100 }))} />
            </Field>
            <p className="text-xs text-muted-foreground">Drag the picture in the preview to move it, or drag a corner to resize it.</p>
            <Field label="Movement">
              <Button variant="secondary" size="sm" className="w-full" onClick={addKey}>
                <Diamond /> Add keyframe at playhead
              </Button>
            </Field>
            {keys.length > 0 && (
              <ul aria-label="Keyframes" className="space-y-1">
                {keys.map((k) => (
                  <li key={k.at} className="flex items-center gap-1 rounded-sm bg-card pl-2 text-xs">
                    <button type="button" className="timecode min-w-0 flex-1 truncate py-1 text-left hover:text-primary" onClick={() => useEditor.getState().seekPlayhead?.(keyClock(item, k))}>
                      {formatTime(keyClock(item, k), true)} <span className="text-muted-foreground">· {Math.round(k.move.scale * 100)}%</span>
                    </button>
                    <Button size="icon" variant="ghost" className="size-6" aria-label={`Delete keyframe at ${formatTime(keyClock(item, k), true)}`} onClick={() => edit((i) => { const left = (i.keys ?? []).filter((x) => x.at !== k.at); if (left.length) i.keys = left; else (delete i.keys, (i.move = k.move)); })}>
                      <X />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">
              {keys.length ? "Move the playhead, then move or resize the picture: a new keyframe is added there and the picture glides between keyframes while it plays." : "To make the picture move while it plays, add a keyframe, move the playhead to another moment, then drag or resize the picture."}
            </p>
            {(item.move || item.dest || item.keys?.length) && (
              <Button variant="ghost" size="sm" className="w-full" onClick={() => edit((i) => (delete i.move, delete i.dest, delete i.keys))}>
                <RotateCcw /> Reset position and size
              </Button>
            )}
          </>
        )}
        <Button variant="secondary" size="sm" className="w-full" onClick={() => (mutate((p) => void (p.items = p.items.filter((i) => i.id !== item.id)), { history: true }), useEditor.getState().set({ selection: [] }))}>
          <Trash2 /> Remove from timeline
        </Button>
        <p className="text-xs text-muted-foreground">Removing an item only changes the timeline. The file stays in the media list and on your disk.</p>
      </section>
    );
  }

  const asset = target !== "timeline" ? assets.get(target) : undefined;
  if (asset)
    return (
      <section aria-label="Inspector" className="h-full space-y-3 overflow-y-auto bg-panel p-3">
        <header>
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Source file</h2>
          <p className="mt-1 break-words text-sm font-medium">{asset.name}</p>
        </header>
        <dl className="text-xs">
          {asset.kind !== "image" && <Meta k="Length" v={formatTime(asset.duration, true)} />}
          {asset.width > 0 && <Meta k="Frame size" v={`${asset.width} × ${asset.height}`} />}
          {asset.fps > 0 && <Meta k="Frame rate" v={`${asset.fps} fps`} />}
          {asset.videoCodec && <Meta k="Video" v={asset.videoCodec} />}
          <Meta k="Audio" v={asset.kind === "image" ? "—" : asset.hasAudio ? (asset.audioCodec ?? "yes") : "none"} />
          <Meta k="File size" v={`${(asset.size / 1024 ** 2).toFixed(1)} MB`} />
        </dl>
        {asset.warnings.map((w) => (
          <p key={w} className="rounded-sm border border-warning/40 bg-warning/10 p-2 text-xs">
            {w}
          </p>
        ))}
        {missing.includes(asset.id) && (
          <Button size="sm" variant="secondary" className="w-full" onClick={() => void relink(asset)}>
            <Unplug /> Relink file
          </Button>
        )}
        <p className="text-xs text-muted-foreground">Drag the handles under the preview to mark a range, then use Generate Clips.</p>
      </section>
    );

  const total = project.items.reduce((m, i) => Math.max(m, i.start + i.duration), 0);
  return (
    <section aria-label="Inspector" className="h-full space-y-3 overflow-y-auto bg-panel p-3">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Timeline</h2>
      <dl className="text-xs">
        <Meta k="Length" v={total ? formatDuration(total) : "empty"} />
        <Meta k="Items" v={String(project.items.length)} />
        <Meta k="Tracks" v={String(project.tracks.length)} />
        <Meta k="Output shape" v={project.aspect} />
      </dl>
      <p className="text-xs text-muted-foreground">{selection.length > 1 ? `${selection.length} items selected.` : "Select a timeline item to change its timing, volume, framing and position."}</p>
    </section>
  );
}
