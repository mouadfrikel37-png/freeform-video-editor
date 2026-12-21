import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, AlertTriangle, Cpu, Download, X, Zap } from "lucide-react";
import { toast } from "sonner";
import type { StreamTargetChunk } from "mediabunny";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toSrt, toVtt } from "@/editor/captions";
import { outputSize } from "@/editor/composition";
import { useAssets } from "@/editor/hooks";
import { hardwareEncoderAvailable, pickCodecs, renderComposition, sourceFps, sourceSize, verifyExport, type QualityId } from "@/editor/render";
import { updateClip, useEditor } from "@/editor/store";
import { formatDuration } from "@/editor/time";
import { ASPECTS, type AspectId, type CaptionMode } from "@/editor/types";
import { ProgressBar } from "./ProgressBar";

const SIZES = [360, 480, 720, 1080, 1440, 2160];
const NAMES: Record<number, string> = { 360: "360p", 480: "480p", 720: "720p HD", 1080: "1080p Full HD", 1440: "1440p", 2160: "2160p 4K" };
type SaveWindow = Window & { showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle> };
type Run = { state: "idle" } | { state: "running"; progress: number; stage: string } | { state: "failed"; error: string } | { state: "cancelled" };

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function ExportDialog() {
  const clipId = useEditor((s) => s.exporting);
  const project = useEditor((s) => s.project);
  const clip = project?.clips.find((c) => c.id === clipId);
  const assets = useAssets();
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [size, setSize] = useState("1080");
  const [cw, setCw] = useState("1080");
  const [ch, setCh] = useState("1920");
  const [fpsChoice, setFpsChoice] = useState("source");
  const [quality, setQuality] = useState<QualityId | "custom">("high");
  const [mbps, setMbps] = useState("8");
  const [format, setFormat] = useState<"srt" | "vtt">("srt");
  const [name, setName] = useState("");
  const [run, setRun] = useState<Run>({ state: "idle" });
  const [enc, setEnc] = useState<{ video: string | null; audio: string | null; hardware: boolean } | null>(null);
  const ctl = useRef<AbortController | null>(null);

  const src = useMemo(() => (clip ? sourceSize(clip.composition, assets) : null), [clip?.composition, assets]); // eslint-disable-line react-hooks/exhaustive-deps
  const srcFps = clip ? sourceFps(clip.composition, assets) : 30;
  const aspect = clip?.composition.aspect ?? "9:16";
  const dims = size === "source" ? src : size === "custom" ? (/^\d+$/.test(cw) && /^\d+$/.test(ch) ? { width: Number(cw), height: Number(ch) } : null) : outputSize(aspect, Number(size));
  const dimsError = !dims ? "Enter a width and height in whole pixels." : dims.width % 2 || dims.height % 2 ? "Width and height must be even numbers." : dims.width < 16 || dims.height < 16 || dims.width > 7680 || dims.height > 7680 ? "Width and height must be between 16 and 7680 pixels." : null;
  const fps = fpsChoice === "source" ? srcFps : Number(fpsChoice);
  const upscale = !!dims && !!src && (dims.width > src.width + 1 || dims.height > src.height + 1);
  const bitrateOk = quality !== "custom" || (/^\d+(\.\d+)?$/.test(mbps) && Number(mbps) >= 0.2 && Number(mbps) <= 200);
  const hasCaptions = !!clip && clip.captions.some((c) => c.text.trim());
  const mode: CaptionMode = hasCaptions ? (clip?.captionMode ?? "none") : "none";

  useEffect(() => {
    if (!clip) return;
    setRun({ state: "idle" });
    setName(clip.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "clip");
  }, [clipId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true;
    setEnc(null);
    if (!dims || dimsError) return;
    void (async () => {
      const c = await pickCodecs(dims.width, dims.height);
      const hardware = c.video === "avc" && (await hardwareEncoderAvailable(dims.width, dims.height));
      if (live) setEnc({ ...c, hardware });
    })();
    return () => void (live = false);
  }, [dims?.width, dims?.height, dimsError]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => {
    if (run.state === "running") return;
    useEditor.getState().set({ exporting: null });
  };

  const start = async () => {
    if (!clip || !project || !dims || dimsError) return;
    const fileName = `${name.trim() || "clip"}.mp4`;
    let handle: FileSystemFileHandle | null = null;
    const w = window as SaveWindow;
    if (w.showSaveFilePicker) {
      try {
        // The system dialog asks before replacing an existing file.
        handle = await w.showSaveFilePicker({ suggestedName: fileName, types: [{ description: "MP4 video", accept: { "video/mp4": [".mp4"] } }] });
      } catch (e) {
        if ((e as DOMException).name === "AbortError") return;
        handle = null; // not allowed in this window: build the file in memory and download it instead
      }
    }
    ctl.current = new AbortController();
    setRun({ state: "running", progress: 0, stage: "Rendering" });
    let writable: FileSystemWritableFileStream | null = null;
    try {
      // Written to a temporary file first; the chosen file is only replaced once the export has finished.
      if (handle) writable = await handle.createWritable();
      const result = await renderComposition(
        clip.composition,
        assets,
        { width: dims.width, height: dims.height, fps, quality: quality === "custom" ? "high" : quality, ...(quality === "custom" ? { bitrateMbps: Number(mbps) } : {}), ...(mode === "burn" ? { captions: { segments: clip.captions, style: clip.captionStyle } } : {}) },
        writable as WritableStream<StreamTargetChunk> | null,
        (p) => setRun({ state: "running", progress: p, stage: "Rendering" }),
        ctl.current.signal,
      );
      setRun({ state: "running", progress: 1, stage: "Checking the finished file" });
      const file = handle ? await handle.getFile() : result.blob;
      if (!file) throw new Error("The export produced no file.");
      const checked = await verifyExport(file, { width: dims.width, height: dims.height, duration: result.frames / fps, fps, audio: !!result.audioCodec });
      if (!handle && result.blob) saveBlob(result.blob, fileName);
      if (mode === "sidecar") saveBlob(new Blob([format === "srt" ? toSrt(clip.captions) : toVtt(clip.captions)], { type: "text/plain" }), `${name.trim() || "clip"}.${format}`);
      updateClip(clip.id, (c) => void (c.exported = { at: Date.now(), fileName: handle?.name ?? fileName, width: checked.width, height: checked.height, duration: checked.duration, codec: `${result.videoCodec}${result.audioCodec ? ` + ${result.audioCodec}` : ""}` }));
      useEditor.getState().mutate((p) => void (p.gallery.selectedClipId = clip.id), { now: true });
      useEditor.getState().set({ exporting: null });
      setRun({ state: "idle" });
      toast.success(`Exported ${handle?.name ?? fileName}`, { description: `${checked.width} × ${checked.height}, ${checked.duration.toFixed(2)} s, verified. ${handle ? "Saved where you chose." : "Saved to your downloads folder."}` });
      if (!path.endsWith("/clips")) void navigate({ to: "/project/$projectId/clips", params: { projectId: project.id } });
    } catch (e) {
      await writable?.abort().catch(() => undefined);
      const err = e as Error;
      if (err.name === "AbortError") setRun({ state: "cancelled" });
      else setRun({ state: "failed", error: /quota|space|ENOSPC/i.test(`${err.name} ${err.message}`) ? "The disk ran out of space while writing. Free some space or choose another location, then try again. Nothing was left behind." : err.message });
    }
  };

  if (!clip) return null;
  const busy = run.state === "running";
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl" onInteractOutside={(e) => busy && e.preventDefault()} onEscapeKeyDown={(e) => busy && e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Export “{clip.title}”</DialogTitle>
          <DialogDescription>{formatDuration(clip.composition.duration)} · rendered from the original files on this computer.</DialogDescription>
        </DialogHeader>
        <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="ex-aspect">Shape</Label>
            <Select value={aspect} onValueChange={(v) => updateClip(clip.id, (c) => void (c.composition.aspect = v as AspectId))} disabled={busy}>
              <SelectTrigger id="ex-aspect" className="h-8">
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
          <div className="space-y-1">
            <Label htmlFor="ex-size">Size</Label>
            <Select value={size} onValueChange={setSize} disabled={busy}>
              <SelectTrigger id="ex-size" className="h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {src && (
                  <SelectItem value="source">
                    Source size — {src.width} × {src.height}
                  </SelectItem>
                )}
                {SIZES.map((s) => {
                  const d = outputSize(aspect, s);
                  return (
                    <SelectItem key={s} value={String(s)}>
                      {NAMES[s]} — {d.width} × {d.height}
                    </SelectItem>
                  );
                })}
                <SelectItem value="custom">Custom…</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {size === "custom" && (
            <div className="flex items-end gap-2 sm:col-span-2">
              <div className="space-y-1">
                <Label htmlFor="ex-w">Width</Label>
                <Input id="ex-w" className="timecode h-8 w-24" inputMode="numeric" value={cw} onChange={(e) => setCw(e.target.value.trim())} />
              </div>
              <span className="pb-1.5 text-muted-foreground">×</span>
              <div className="space-y-1">
                <Label htmlFor="ex-h">Height</Label>
                <Input id="ex-h" className="timecode h-8 w-24" inputMode="numeric" value={ch} onChange={(e) => setCh(e.target.value.trim())} />
              </div>
              <p className="pb-1.5 text-xs text-muted-foreground">The picture is cropped to fit, never stretched.</p>
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="ex-fps">Frame rate</Label>
            <Select value={fpsChoice} onValueChange={setFpsChoice} disabled={busy}>
              <SelectTrigger id="ex-fps" className="h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="source">Same as source — {srcFps} fps</SelectItem>
                {[24, 25, 30, 50, 60].map((f) => (
                  <SelectItem key={f} value={String(f)}>
                    {f} fps
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ex-q">Quality</Label>
            <div className="flex gap-2">
              <Select value={quality} onValueChange={(v) => setQuality(v as QualityId | "custom")} disabled={busy}>
                <SelectTrigger id="ex-q" className="h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">Low (smallest file)</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                  <SelectItem value="max">Maximum</SelectItem>
                  <SelectItem value="custom">Set bitrate…</SelectItem>
                </SelectContent>
              </Select>
              {quality === "custom" && <Input aria-label="Video bitrate in megabits per second" className="timecode h-8 w-20" inputMode="decimal" value={mbps} onChange={(e) => setMbps(e.target.value.trim())} />}
            </div>
            {quality === "custom" && <p className="text-xs text-muted-foreground">{bitrateOk ? `Mbps · about ${((Number(mbps) * clip.composition.duration) / 8).toFixed(1)} MB of video` : "Enter 0.2 to 200 Mbps."}</p>}
          </div>
          <div className="space-y-1">
            <Label htmlFor="ex-cap">Captions</Label>
            <Select value={mode} onValueChange={(v) => updateClip(clip.id, (c) => void (c.captionMode = v as CaptionMode))} disabled={busy || !hasCaptions}>
              <SelectTrigger id="ex-cap" className="h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="burn">Burned into the video</SelectItem>
                <SelectItem value="sidecar">Separate subtitle file</SelectItem>
                <SelectItem value="none">{hasCaptions ? "Clean video, no captions" : "This clip has no captions"}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {mode === "sidecar" ? (
            <div className="space-y-1">
              <Label htmlFor="ex-fmt">Subtitle format</Label>
              <Select value={format} onValueChange={(v) => setFormat(v as "srt" | "vtt")} disabled={busy}>
                <SelectTrigger id="ex-fmt" className="h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="srt">SRT</SelectItem>
                  <SelectItem value="vtt">WebVTT</SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : (
            <div />
          )}
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="ex-name">File name</Label>
            <div className="flex items-center gap-1.5">
              <Input id="ex-name" className="h-8" value={name} onChange={(e) => setName(e.target.value.replace(/[\\/:*?"<>|]+/g, ""))} />
              <span className="text-muted-foreground">.mp4</span>
            </div>
            <p className="text-xs text-muted-foreground">You choose the folder when the export starts. An existing file is only replaced after you confirm, and only once the new one is complete.</p>
          </div>
        </fieldset>

        <div className="space-y-1.5 rounded-sm border bg-card p-2.5 text-xs">
          {dimsError ? (
            <p className="text-destructive">{dimsError}</p>
          ) : (
            dims && (
              <p className="timecode font-medium">
                {dims.width} × {dims.height} · {fps} fps · MP4
              </p>
            )
          )}
          {enc && !dimsError && (
            <p className="flex items-center gap-1.5 text-muted-foreground">
              {enc.hardware ? <Zap className="size-3.5 text-success" /> : <Cpu className="size-3.5" />}
              {!enc.video ? "This computer has no video encoder for this size. Choose a smaller size." : `${enc.video === "avc" ? "H.264" : enc.video.toUpperCase()}${enc.audio ? ` + ${enc.audio.toUpperCase()}` : ""} · ${enc.hardware ? "hardware encoder found" : "no hardware encoder for this size, using the processor"}`}
            </p>
          )}
          {enc?.video && enc.video !== "avc" && <p className="flex items-start gap-1.5 text-warning"><AlertTriangle className="mt-px size-3.5 shrink-0" /> H.264 is not available on this computer, so {enc.video.toUpperCase()} is used instead. Some players may not open the file.</p>}
          {upscale && src && (
            <p className="flex items-start gap-1.5 text-warning">
              <AlertTriangle className="mt-px size-3.5 shrink-0" /> Larger than the source ({src.width} × {src.height} for this shape). The picture will be enlarged and look softer.
            </p>
          )}
        </div>

        {run.state === "running" && (
          <div className="space-y-1.5" role="status">
            <p className="flex justify-between text-xs">
              <span>{run.stage}…</span>
              <span className="timecode">{Math.round(run.progress * 100)}%</span>
            </p>
            <ProgressBar value={run.progress} label="Export progress" />
          </div>
        )}
        {run.state === "failed" && (
          <p role="alert" className="flex items-start gap-2 rounded-sm border border-destructive/50 bg-destructive/10 p-2 text-xs">
            <AlertCircle className="mt-px size-3.5 shrink-0 text-destructive" /> Export failed: {run.error} Your edits are safe.
          </p>
        )}
        {run.state === "cancelled" && <p className="rounded-sm border bg-card p-2 text-xs">Export cancelled. The unfinished file was discarded and your edits are unchanged.</p>}

        <DialogFooter>
          {busy ? (
            <Button variant="secondary" onClick={() => ctl.current?.abort()}>
              <X /> Cancel export
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={close}>
                Back
              </Button>
              <Button disabled={!!dimsError || !bitrateOk || !enc?.video} onClick={() => void start()}>
                <Download /> {run.state === "failed" || run.state === "cancelled" ? "Retry" : "Export"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
