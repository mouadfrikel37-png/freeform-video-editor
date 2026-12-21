/// <reference lib="webworker" />
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";

env.allowLocalModels = false;
env.useBrowserCache = true;

let loaded: { model: string; pipe: AutomaticSpeechRecognitionPipeline } | null = null;

type In = { type: "load"; model: string } | { type: "run"; id: number; model: string; audio: Float32Array; language: string | null };

async function load(model: string) {
  if (loaded?.model === model) return loaded.pipe;
  const files = new Map<string, { loaded: number; total: number }>();
  const pipe = (await pipeline("automatic-speech-recognition", model, {
    device: "wasm",
    dtype: "q8",
    progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (p.status !== "progress" || !p.file || !p.total) return;
      files.set(p.file, { loaded: p.loaded ?? 0, total: p.total });
      let l = 0;
      let t = 0;
      for (const f of files.values()) {
        l += f.loaded;
        t += f.total;
      }
      postMessage({ type: "download", loaded: l, total: t });
    },
  })) as unknown as AutomaticSpeechRecognitionPipeline;
  loaded = { model, pipe };
  return pipe;
}

self.onmessage = async (e: MessageEvent<In>) => {
  const msg = e.data;
  try {
    const pipe = await load(msg.model);
    if (msg.type === "load") return postMessage({ type: "ready" });
    const opts: Record<string, unknown> = { return_timestamps: "word", chunk_length_s: 30, stride_length_s: 5, task: "transcribe" };
    if (msg.language) opts["language"] = msg.language;
    const out = (await pipe(msg.audio, opts)) as { text: string; chunks?: { text: string; timestamp: [number, number | null] }[] };
    postMessage({ type: "result", id: msg.id, text: out.text, chunks: out.chunks ?? [] });
  } catch (err) {
    postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
