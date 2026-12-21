import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Download, FolderInput, HardDrive, Loader2, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cacheClear, cacheStats } from "@/editor/db";
import { MODELS, deleteModel, downloadModel, importModelFiles, modelDownloaded, type ModelInfo } from "@/editor/transcribe";
import { IconButton } from "./Transport";
import { ProgressBar } from "./ProgressBar";

const mb = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.round(n / 1024 ** 2)} MB`);

export function useModelStatus() {
  const [status, setStatus] = useState<Record<string, boolean>>({});
  const refresh = useCallback(async () => {
    const entries = await Promise.all(MODELS.map(async (m) => [m.id, await modelDownloaded(m)] as const));
    setStatus(Object.fromEntries(entries));
  }, []);
  useEffect(() => void refresh(), [refresh]);
  return { status, refresh };
}

export function ModelsPanel() {
  const { status, refresh } = useModelStatus();
  const [busy, setBusy] = useState<{ id: string; loaded: number; total: number } | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const importFor = useRef<ModelInfo | null>(null);

  const download = async (m: ModelInfo) => {
    ctl.current = new AbortController();
    setBusy({ id: m.id, loaded: 0, total: 0 });
    try {
      await downloadModel(m, (loaded, total) => setBusy({ id: m.id, loaded, total }), ctl.current.signal);
      toast.success(`${m.label} speech model is ready and works offline.`);
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast.error((e as Error).message);
    } finally {
      setBusy(null);
      void refresh();
    }
  };

  return (
    <section aria-labelledby="models-h" className="rounded-md border bg-card">
      <header className="border-b px-4 py-3">
        <h2 id="models-h" className="text-sm font-semibold">Speech models</h2>
        <p className="mt-1 text-xs text-muted-foreground">Captions and speech-aware suggestions use a Whisper model that runs on this computer. A model is downloaded once from huggingface.co, together with the speech engine from cdn.jsdelivr.net, and both are kept in this app's storage on this computer for later use without internet. Cutting and export never need one.</p>
      </header>
      <ul className="divide-y">
        {MODELS.map((m) => {
          const b = busy?.id === m.id ? busy : null;
          return (
            <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {m.label} <span className="font-normal text-muted-foreground">· about {m.sizeMb} MB · multilingual</span>
                </p>
                <p className="text-xs text-muted-foreground">{m.note}</p>
                {b && (
                  <div className="mt-1.5 flex items-center gap-2">
                    <ProgressBar value={b.total ? b.loaded / b.total : null} className="flex-1" label="Downloading model" />
                    <span className="timecode text-xs text-muted-foreground">{b.total ? `${mb(b.loaded)} / ${mb(b.total)}` : "Starting…"}</span>
                  </div>
                )}
              </div>
              {b ? (
                <Button size="sm" variant="secondary" onClick={() => ctl.current?.abort()}>
                  <X /> Cancel
                </Button>
              ) : status[m.id] ? (
                <>
                  <span className="flex items-center gap-1 text-xs text-success">
                    <CheckCircle2 className="size-3.5" /> Downloaded
                  </span>
                  <IconButton label={`Delete ${m.label} model`} onClick={async () => (await deleteModel(m), void refresh())}>
                    <Trash2 />
                  </IconButton>
                </>
              ) : (
                <>
                  <IconButton
                    label="Import model files from a folder (offline setup)"
                    disabled={!!busy}
                    onClick={() => {
                      importFor.current = m;
                      picker.current?.click();
                    }}
                  >
                    <FolderInput />
                  </IconButton>
                  <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void download(m)}>
                    {busy ? <Loader2 className="animate-spin" /> : <Download />} Download
                  </Button>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <input
        ref={picker}
        type="file"
        multiple
        className="hidden"
        aria-hidden
        tabIndex={-1}
        {...({ webkitdirectory: "" } as object)}
        onChange={async (e) => {
          const m = importFor.current;
          const list = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (!m || !list.length) return;
          const n = await importModelFiles(m, list);
          await refresh();
          if (await modelDownloaded(m)) toast.success(`Imported ${n} files for the ${m.label} model.`);
          else toast.error(`That folder does not look like the ${m.label} model. It needs config.json, the tokenizer files and an onnx folder, as in ${m.repo}.`);
        }}
      />
    </section>
  );
}

export function StoragePanel() {
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null);
  const [stats, setStats] = useState<Record<string, number>>({});
  const refresh = useCallback(async () => {
    const e = await navigator.storage?.estimate?.();
    if (e) setUsage({ usage: e.usage ?? 0, quota: e.quota ?? 0 });
    setStats(await cacheStats());
  }, []);
  useEffect(() => void refresh(), [refresh]);
  const rows: [string, string, string][] = [
    ["thumbs", "Timeline thumbnails", "Rebuilt the next time a video is shown"],
    ["frame", "Clip cover frames", "Rebuilt when the clip gallery opens"],
    ["env", "Waveforms and loudness", "Re-analysed when needed"],
    ["transcript", "Source transcripts", "Speech will be transcribed again"],
  ];
  return (
    <section aria-labelledby="storage-h" className="rounded-md border bg-card">
      <header className="border-b px-4 py-3">
        <h2 id="storage-h" className="flex items-center gap-2 text-sm font-semibold">
          <HardDrive className="size-4" /> Storage
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Projects, caches and models live in this app's storage on this computer. Your video files stay where they are and are never copied or changed.
          {usage && ` Using ${mb(usage.usage)} of ${mb(usage.quota)} available to the app.`}
        </p>
      </header>
      <ul className="divide-y">
        {rows.map(([key, label, note]) => (
          <li key={key} className="flex items-center gap-3 px-4 py-2">
            <div className="min-w-0 flex-1">
              <p>
                {label} <span className="text-muted-foreground">· {stats[key] ?? 0} cached</span>
              </p>
              <p className="text-xs text-muted-foreground">{note}</p>
            </div>
            <Button size="sm" variant="ghost" disabled={!stats[key]} onClick={async () => (await cacheClear(`${key}:`), void refresh())}>
              Clear
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
