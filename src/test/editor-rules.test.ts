import { describe, expect, it } from "vitest";
import { batchSplit, formatTime, frameCount, parseTime, validateRange } from "@/editor/time";
import { addKeyAt, compositionFromGaming, compositionFromTimeline, moveAt, outputSize, pictureBox, placeLayer, retime, setMoveAt, settleMove, withKey } from "@/editor/composition";
import { buildClip, sourceInfo } from "@/editor/sources";
import { newProject } from "@/editor/store";
import { splitItems } from "@/editor/timeline";
import { editSegmentText, mergeSegments, splitSegment, toSrt, wordsToSegments } from "@/editor/captions";
import { findHighlights, validateSuggestion } from "@/editor/highlights";
import type { Asset, TimelineItem, Track } from "@/editor/types";

describe("time entry", () => {
  it("reads MM:SS and HH:MM:SS.mmm", () => {
    expect(parseTime("04:00")).toBe(240);
    expect(parseTime("05:37")).toBe(337);
    expect(parseTime("01:02:03.250")).toBe(3723.25);
    expect(parseTime("5:75")).toBeNull();
    expect(parseTime("abc")).toBeNull();
    expect(formatTime(337)).toBe("05:37");
    expect(formatTime(3723.25, true)).toBe("01:02:03.250");
  });
});

describe("exact range", () => {
  it("04:00 to 05:37 is one 97 second clip", () => {
    const r = validateRange(parseTime("04:00"), parseTime("05:37"), 600);
    expect(r).toEqual({ ok: true, start: 240, end: 337, duration: 97 });
  });
  it("rejects reversed, empty, negative and out-of-bounds ranges instead of fixing them", () => {
    expect(validateRange(337, 240, 600).ok).toBe(false);
    expect(validateRange(240, 240, 600).ok).toBe(false);
    expect(validateRange(-1, 10, 600).ok).toBe(false);
    expect(validateRange(590, 601, 600).ok).toBe(false);
    expect(validateRange(600, 610, 600).ok).toBe(false);
    expect(validateRange(null, 10, 600).ok).toBe(false);
  });
  it("treats the end as exclusive when counting frames", () => {
    expect(frameCount(97, 30)).toBe(2910);
  });
});

describe("batch split", () => {
  it("97 seconds in 40 second pieces with the remainder gives 40, 40, 17", () => {
    const parts = batchSplit(240, 337, 40, true);
    expect(parts.map((p) => p.end - p.start)).toEqual([40, 40, 17]);
    expect(parts[0]?.start).toBe(240);
    expect(parts[2]?.end).toBe(337);
  });
  it("drops the shorter last piece when asked", () => {
    expect(batchSplit(240, 337, 40, false).map((p) => p.end - p.start)).toEqual([40, 40]);
  });
  it("keeps pieces back to back with no gap or overlap", () => {
    const parts = batchSplit(0, 100.5, 33.3, true);
    for (let i = 1; i < parts.length; i++) expect(parts[i]?.start).toBe(parts[i - 1]?.end);
  });
});

describe("placing a layer", () => {
  it("never stretches the picture", () => {
    for (const fit of ["fill", "fit"] as const) {
      const p = placeLayer(1920, 1080, 1080, 1920, fit, { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }, { x: 0, y: 0.3, w: 1, h: 0.7 });
      expect(p.sw / p.sh).toBeCloseTo(p.dw / p.dh, 6);
    }
  });
  it("moves and resizes a picture by hand without stretching it, cut off at the frame edge", () => {
    // 1920x1080 in a 1080x1920 frame, Fit: the picture is 1080 wide, 607.5 high, centred.
    const same = placeLayer(1920, 1080, 1080, 1920, "fit", undefined, undefined, { x: 0, y: 0, scale: 1 });
    expect(same).toMatchObject(placeLayer(1920, 1080, 1080, 1920, "fit"));
    // Twice the size and a quarter of the frame to the right: the whole picture would be 2160 wide from x = -270.
    const box = pictureBox(1920, 1080, 1080, 1920, "fit", undefined, undefined, { x: 0.25, y: 0, scale: 2 });
    expect(box).toMatchObject({ x: -270, w: 2160, h: 1215 });
    const p = placeLayer(1920, 1080, 1080, 1920, "fit", undefined, undefined, { x: 0.25, y: 0, scale: 2 });
    expect(p).toMatchObject({ dx: 0, dw: 1080, dh: 1215, sx: 240, sw: 960, sh: 1080 });
    expect(p.sw / p.sh).toBeCloseTo(p.dw / p.dh, 6);
    // Moving up by 10% of the frame height shifts it 192 pixels.
    expect(placeLayer(1920, 1080, 1080, 1920, "fit", undefined, undefined, { x: 0, y: -0.1, scale: 1 }).dy).toBeCloseTo(same.dy - 192, 6);
  });
  it("keeps a moved picture inside its own window in a stacked layout", () => {
    const top = { x: 0, y: 0, w: 1, h: 0.5 };
    const p = placeLayer(1920, 1080, 1080, 1920, "fill", undefined, top, { x: 0, y: 0.3, scale: 1 });
    expect(p.dy + p.dh).toBeLessThanOrEqual(960);
    expect(p.sw / p.sh).toBeCloseTo(p.dw / p.dh, 6);
  });
  it("limits a hand-made move: size 10% to 800%, centre stays in the frame, centre snaps to the middle", () => {
    expect(settleMove({ x: 3, y: -3, scale: 50 }, 0.5, 0.5).move).toEqual({ x: 0.5, y: -0.5, scale: 8 });
    expect(settleMove({ x: 0, y: 0, scale: 0.01 }, 0.5, 0.5).move.scale).toBe(0.1);
    expect(settleMove({ x: 0.01, y: 0.2, scale: 1 }, 0.5, 0.5, true)).toEqual({ move: { x: 0, y: 0.2, scale: 1 }, snapX: true, snapY: false });
    expect(settleMove({ x: 0.01, y: 0.2, scale: 1 }, 0.5, 0.5, false).move.x).toBe(0.01);
  });
  it("gives real pixel sizes per shape", () => {
    expect(outputSize("9:16", 1080)).toEqual({ width: 1080, height: 1920 });
    expect(outputSize("16:9", 1080)).toEqual({ width: 1920, height: 1080 });
    expect(outputSize("1:1", 720)).toEqual({ width: 720, height: 720 });
    expect(outputSize("4:5", 1080)).toEqual({ width: 1080, height: 1350 });
  });
});

const asset: Asset = { id: "a", name: "rec.mp4", kind: "video", size: 1, lastModified: 0, fingerprint: "f", duration: 600, width: 1920, height: 1080, fps: 30, hasAudio: true, videoCodec: "avc", audioCodec: "aac", warnings: [] };

describe("gaming layout", () => {
  it("puts the webcam above the gameplay and takes the sound once", () => {
    const c = compositionFromGaming(asset, { assetId: "a", face: { crop: { x: 0, y: 0.6, w: 0.3, h: 0.4 }, fit: "fill" }, game: { crop: { x: 0, y: 0, w: 1, h: 1 }, fit: "fill" }, split: 0.3 }, 10, 40);
    const face = c.layers.find((l) => l.dest?.y === 0);
    const game = c.layers.find((l) => l.dest?.y === 0.3);
    expect(c.aspect).toBe("9:16");
    expect(face?.dest?.h).toBe(0.3);
    expect(game?.dest?.h).toBeCloseTo(0.7);
    expect(c.layers.filter((l) => !l.muted)).toHaveLength(1);
    expect(c.layers.every((l) => l.in === 10 && l.duration === 30)).toBe(true);
  });

  it("keeps a picture moved by hand inside its own part", () => {
    const move = { x: 0.1, y: 0.05, scale: 0.5 };
    const c = compositionFromGaming(asset, { assetId: "a", face: { crop: { x: 0, y: 0, w: 1, h: 1 }, fit: "fill", move }, game: { crop: { x: 0, y: 0, w: 1, h: 1 }, fit: "fill" }, split: 0.3 }, 0, 10);
    const face = c.layers.find((l) => l.dest?.y === 0);
    const game = c.layers.find((l) => l.dest?.y === 0.3);
    expect(face?.move).toEqual(move);
    expect(game?.move).toBeUndefined();
    const p = placeLayer(1920, 1080, 1080, 1920, "fill", face?.crop, face?.dest, face?.move);
    // Half size, shifted right and down, and never drawn below the split line.
    expect(p.dw).toBeCloseTo(540);
    expect(p.dx).toBeCloseTo(540 + 108 - 270);
    expect(p.dy + p.dh).toBeLessThanOrEqual(0.3 * 1920 + 0.001);
  });
});

describe("podcast layout", () => {
  it("stacks the two speakers half and half, takes the sound once and labels the clip", () => {
    const p = newProject("t");
    p.assets.push(asset);
    p.podcast.assetId = "a";
    const src = sourceInfo(p, "podcast");
    expect(src?.kind).toBe("podcast");
    const clip = buildClip(p, src!, 10, 40, "exact");
    const c = clip.composition;
    expect(clip.origin).toBe("podcast");
    expect(c.aspect).toBe("9:16");
    expect(c.layers.find((l) => l.dest?.y === 0)?.crop).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
    expect(c.layers.find((l) => l.dest?.y === 0.5)?.crop).toEqual({ x: 0.5, y: 0, w: 0.5, h: 1 });
    expect(c.layers.filter((l) => !l.muted)).toHaveLength(1);
    expect(c.layers.every((l) => l.in === 10 && l.duration === 30)).toBe(true);
    // The gaming layout of the same project is left alone.
    expect(p.gaming.split).toBe(0.3);
  });
});

describe("clip from the timeline", () => {
  it("keeps only what is inside the range, rebased to zero, and is a separate copy", () => {
    const tracks: Track[] = [{ id: "v2", kind: "video", name: "V2", muted: false }, { id: "v1", kind: "video", name: "V1", muted: false }, { id: "a1", kind: "audio", name: "A1", muted: true }];
    const base = { assetId: "a", volume: 1, muted: false, fit: "fill" as const };
    const items: TimelineItem[] = [
      { ...base, id: "1", kind: "video", trackId: "v1", start: 0, duration: 20, in: 5 },
      { ...base, id: "2", kind: "image", trackId: "v2", start: 12, duration: 4, in: 0 },
      { ...base, id: "3", kind: "audio", trackId: "a1", start: 0, duration: 30, in: 0 },
      { ...base, id: "4", kind: "video", trackId: "v1", start: 40, duration: 5, in: 0 },
    ];
    const c = compositionFromTimeline(items, tracks, 10, 18, "9:16");
    expect(c.duration).toBe(8);
    expect(c.layers.map((l) => l.kind)).toEqual(["audio", "video", "image"]);
    const video = c.layers[1];
    expect(video).toMatchObject({ start: 0, duration: 8, in: 15 });
    expect(c.layers[2]).toMatchObject({ start: 2, duration: 4 });
    expect(c.layers[0]?.muted).toBe(true);
    const first = items[0];
    if (first) first.start = 99;
    expect(video?.start).toBe(0);
  });
});

describe("captions", () => {
  const words = [{ text: "Hello", start: 0, end: 0.4 }, { text: "there.", start: 0.4, end: 0.9 }, { text: "Next", start: 2.5, end: 2.9 }, { text: "line", start: 2.9, end: 3.3 }];
  it("breaks lines at sentence ends and pauses", () => {
    const segs = wordsToSegments(words);
    expect(segs.map((s) => s.text)).toEqual(["Hello there.", "Next line"]);
    expect(segs[0]).toMatchObject({ start: 0, end: 0.9 });
  });
  it("splits, merges and rewrites one segment", () => {
    const [seg] = wordsToSegments(words);
    if (!seg) throw new Error("no segment");
    const parts = splitSegment(seg, 0.4);
    expect(parts?.map((p) => p.text)).toEqual(["Hello", "there."]);
    if (!parts) throw new Error("no split");
    expect(mergeSegments(parts[0], parts[1])).toMatchObject({ start: 0, end: 0.9, text: "Hello there." });
    expect(editSegmentText(seg, "Hi there.").words?.[0]?.text).toBe("Hi");
    expect(editSegmentText(seg, "Hi").words).toBeUndefined();
  });
  it("writes SRT", () => {
    expect(toSrt([{ id: "x", start: 1.5, end: 3, text: "Hi" }])).toBe("1\n00:00:01,500 --> 00:00:03,000\nHi\n");
  });
});

describe("highlight suggestions", () => {
  const step = 0.5;
  const values = new Float32Array(7200).fill(0.02);
  for (let i = 0; i < 7200; i += 40) values[i] = 0.0001; // short pauses
  for (let t = 3500; t < 3530; t += step) values[Math.floor(t / step)] = 0.4; // loud stretch near the end
  const env = { step, start: 0, values };
  const o = { rangeStart: 0, rangeEnd: 3600, target: 30, min: 20, max: 45, count: 5 };
  it("considers the very end of a long recording", () => {
    const found = findHighlights(env, null, o);
    expect(found.some((s) => s.start < 3530 && s.end > 3500)).toBe(true);
  });
  it("only returns times inside the range and length limits", () => {
    for (const s of findHighlights(env, null, { ...o, rangeStart: 600, rangeEnd: 1200 })) expect(validateSuggestion(s, { ...o, rangeStart: 600, rangeEnd: 1200 })).toBe(true);
  });
  it("returns nothing for a silent source with no transcript", () => {
    expect(findHighlights({ step, start: 0, values: new Float32Array(7200) }, null, o)).toEqual([]);
  });
  it("rejects suggestions outside the range", () => {
    expect(validateSuggestion({ start: 3590, end: 3620 }, o)).toBe(false);
    expect(validateSuggestion({ start: -5, end: 20 }, o)).toBe(false);
    expect(validateSuggestion({ start: 10, end: 12 }, o)).toBe(false);
    expect(validateSuggestion({ start: 10, end: 40 }, o)).toBe(true);
  });
});

describe("preview clock", () => {
  it("follows a playing media element", async () => {
    const { advance } = await import("@/editor/playback");
    expect(advance(10, 0.016, 10.02, false)).toBe(10.02);
  });
  it("waits while the element is still seeking instead of running ahead", async () => {
    const { advance } = await import("@/editor/playback");
    expect(advance(28.8, 0.016, null, true)).toBe(28.8);
  });
  it("runs on wall time when nothing is playing media", async () => {
    const { advance } = await import("@/editor/playback");
    expect(advance(3, 0.5, null, false)).toBe(3.5);
  });
});

describe("movement over time", () => {
  const a = { x: 0, y: 0, scale: 1 };
  const b = { x: 0.4, y: -0.2, scale: 2 };
  const item = (): TimelineItem => ({ id: "i", assetId: "a", kind: "video", trackId: "v1", start: 10, duration: 8, in: 5, volume: 1, muted: false, fit: "fill", keys: [{ at: 6, move: a }, { at: 10, move: b }] });

  it("holds the first keyframe before it, the last after it, and glides between them", () => {
    const i = item();
    expect(moveAt(i, 10)).toEqual(a);
    expect(moveAt(i, 11)).toEqual(a);
    expect(moveAt(i, 13)).toEqual({ x: 0.2, y: -0.1, scale: 1.5 });
    expect(moveAt(i, 15)).toEqual(b);
    expect(moveAt(i, 18)).toEqual(b);
  });

  it("uses the fixed place when there are no keyframes", () => {
    const { keys: _keys, ...plain } = item();
    expect(moveAt({ ...plain, move: b }, 12)).toEqual(b);
    expect(moveAt(plain, 12)).toBeUndefined();
  });

  it("a move made by hand adds a keyframe at the playhead only once keyframes exist", () => {
    const i = item();
    setMoveAt(i, 13, b);
    expect(i.keys?.map((k) => k.at)).toEqual([6, 8, 10]);
    expect(moveAt(i, 13)).toEqual(b);
    const { keys: _keys, ...plain } = item();
    const p: TimelineItem = plain;
    setMoveAt(p, 13, b);
    expect(p.keys).toBeUndefined();
    expect(p.move).toEqual(b);
    addKeyAt(p, 12);
    expect(p.keys).toEqual([{ at: 7, move: b }]);
  });

  it("replaces a keyframe set at the same moment instead of stacking a second one", () => {
    expect(withKey([{ at: 6, move: a }], 6.01, b)).toEqual([{ at: 6.01, move: b }]);
  });

  it("keeps keyframes on the same pictures when an item is split or a clip is cut from the timeline", () => {
    const p = newProject("t");
    const i = { ...item(), trackId: p.tracks[0]?.id ?? "v1" };
    p.items.push(i);
    const [rightId] = splitItems(p, ["i"], 13);
    const right = p.items.find((x) => x.id === rightId);
    expect(right && moveAt(right, 13)).toEqual({ x: 0.2, y: -0.1, scale: 1.5 });
    expect(right && moveAt(right, 15)).toEqual(b);
    const c = compositionFromTimeline(p.items, p.tracks, 12, 16, "9:16");
    const at13 = c.layers.find((l) => 1 >= l.start && 1 < l.start + l.duration);
    expect(at13 && moveAt(at13, 1)).toEqual({ x: 0.2, y: -0.1, scale: 1.5 });
    const shorter = retime(c, 1, 3);
    const l = shorter.layers[0];
    expect(l && moveAt(l, 0)).toEqual({ x: 0.2, y: -0.1, scale: 1.5 });
  });
});
