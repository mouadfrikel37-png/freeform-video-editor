import { useEffect, useMemo, useState } from "react";
import { frameAt, loudness, thumbnails, type Loudness, type Thumb } from "./media";
import { Playback } from "./playback";
import { assetMap, useEditor } from "./store";
import type { Asset } from "./types";

export function useAssets() {
  const project = useEditor((s) => s.project);
  return useMemo(() => assetMap(project), [project?.assets]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** A playback clock that lives as long as `key` stays the same. */
export function usePlayback(key: string) {
  const playback = useMemo(() => new Playback(), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => playback.dispose(), [playback]);
  return playback;
}

export function useThumbnails(asset: Asset | undefined, count = 24): Thumb[] {
  const v = useEditor((s) => s.filesVersion);
  const [thumbs, setThumbs] = useState<Thumb[]>([]);
  useEffect(() => {
    let live = true;
    if (asset?.kind === "video") void thumbnails(asset, count).then((t) => live && setThumbs(t));
    else setThumbs([]);
    return () => void (live = false);
  }, [asset?.fingerprint, asset?.id, count, v]); // eslint-disable-line react-hooks/exhaustive-deps
  return thumbs;
}

export function useFrame(asset: Asset | undefined, t: number, width = 320): string | null {
  const v = useEditor((s) => s.filesVersion);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (asset) void frameAt(asset, t, width).then((u) => live && setUrl(u));
    return () => void (live = false);
  }, [asset?.fingerprint, asset?.id, t, width, v]); // eslint-disable-line react-hooks/exhaustive-deps
  return url;
}

/** Loudness curve of a file. Analysing a long file takes a while, so progress is reported (0..1) until it is ready. */
export function useLoudness(asset: Asset | undefined): { data: Loudness | null; progress: number | null } {
  const v = useEditor((s) => s.filesVersion);
  const [state, setState] = useState<{ data: Loudness | null; progress: number | null }>({ data: null, progress: null });
  useEffect(() => {
    let live = true;
    setState({ data: null, progress: null });
    if (!asset?.hasAudio) return;
    setState({ data: null, progress: 0 });
    loudness(asset, (p) => live && setState({ data: null, progress: p }))
      .then((data) => live && setState({ data, progress: null }))
      .catch(() => live && setState({ data: null, progress: null }));
    return () => void (live = false);
  }, [asset?.fingerprint, asset?.id, asset?.hasAudio, v]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}
