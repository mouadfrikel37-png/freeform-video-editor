import { create } from "zustand";
import { wordsToSegments } from "./captions";
import { assetMap, updateClip, useEditor } from "./store";
import { formatTime } from "./time";
import { reuseTranscript, transcribeComposition, type ModelInfo } from "./transcribe";

export type CaptionJob = { clipId: string; label: string; value: number | null };
type State = { job: CaptionJob | null; notices: Record<string, { kind: "error" | "info"; text: string }>; clearNotice: (clipId: string) => void };

/** One captioning job at a time, kept outside any screen so it carries on while the user moves around. */
export const useCaptionJobs = create<State>((set, get) => ({
  job: null,
  notices: {},
  clearNotice: (clipId) => {
    const notices = { ...get().notices };
    delete notices[clipId];
    set({ notices });
  },
}));

let controller: AbortController | null = null;
export const cancelCaptions = () => controller?.abort();

/** Captions one clip from its own audio only. Other clips, even overlapping ones, are not touched. */
export async function generateCaptions(clipId: string, model: ModelInfo, language: string): Promise<void> {
  const project = useEditor.getState().project;
  const clip = project?.clips.find((c) => c.id === clipId);
  if (!project || !clip || useCaptionJobs.getState().job) return;
  const assets = assetMap(project);
  controller = new AbortController();
  const note = (kind: "error" | "info", text: string) => useCaptionJobs.setState({ notices: { ...useCaptionJobs.getState().notices, [clipId]: { kind, text } } });
  useCaptionJobs.getState().clearNotice(clipId);
  useCaptionJobs.setState({ job: { clipId, label: "Preparing the speech model", value: null } });
  try {
    const only = clip.composition.layers.filter((l) => l.kind !== "image" && !l.muted);
    const single = only.length === 1 ? only[0] : undefined;
    const asset = single ? assets.get(single.assetId) : undefined;
    let words = single && asset && single.start === 0 && single.volume > 0 ? await reuseTranscript(asset, single.in, single.in + clip.composition.duration, model.id, language) : null;
    if (!words) {
      const res = await transcribeComposition(
        clip.composition,
        assets,
        model,
        language,
        (p) =>
          useCaptionJobs.setState({
            job: p.phase === "download" ? { clipId, label: `Downloading the ${model.label} speech model (about ${model.sizeMb} MB, once)`, value: p.total ? p.loaded / p.total : null } : { clipId, label: `Transcribing on this computer · ${formatTime(p.done)} of ${formatTime(p.total)}`, value: p.total ? p.done / p.total : null },
          }),
        controller.signal,
      );
      if (res.silent) return note("info", `${res.reason} You can still type captions by hand in the caption editor.`);
      words = res.words;
    }
    const segments = wordsToSegments(words);
    if (!segments.length) return note("info", "No speech was recognised in this clip. You can still type captions by hand in the caption editor.");
    updateClip(clipId, (c) => {
      c.captions = segments;
      c.captionState = "generated";
      c.captionLanguage = language;
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") note("info", "Caption generation was cancelled. Nothing was changed.");
    else note("error", (e as Error).message);
  } finally {
    controller = null;
    useCaptionJobs.setState({ job: null });
  }
}
