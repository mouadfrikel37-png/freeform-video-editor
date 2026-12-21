import { uid, type CaptionSegment, type CaptionStyle, type Word } from "./types";
import { ms } from "./time";

export const sortSegments = (s: CaptionSegment[]) => [...s].sort((a, b) => a.start - b.start);

export const activeSegment = (segments: CaptionSegment[], t: number) => segments.find((s) => t >= s.start && t < s.end) ?? null;

/** Groups timed words into readable caption lines: breaks on long pauses, sentence ends and length. */
export function wordsToSegments(words: Word[], maxChars = 34, maxGap = 0.7): CaptionSegment[] {
  const out: CaptionSegment[] = [];
  let cur: Word[] = [];
  const flush = () => {
    const first = cur[0];
    const last = cur[cur.length - 1];
    if (!first || !last) return;
    out.push({ id: uid(), start: ms(first.start), end: ms(Math.max(last.end, first.start + 0.1)), text: cur.map((w) => w.text).join(" "), words: cur });
    cur = [];
  };
  for (const raw of words) {
    const w = { ...raw, text: raw.text.trim() };
    if (!w.text) continue;
    const prev = cur[cur.length - 1];
    const len = cur.reduce((n, x) => n + x.text.length + 1, 0);
    if (prev && (w.start - prev.end > maxGap || len + w.text.length > maxChars || /[.!?…]$/.test(prev.text))) flush();
    cur.push(w);
  }
  flush();
  // No two captions on screen at once.
  for (let i = 0; i < out.length - 1; i++) {
    const a = out[i];
    const b = out[i + 1];
    if (a && b && a.end > b.start) a.end = b.start;
  }
  return out;
}

/** Changing the wording keeps word timings only when the word count is unchanged. */
export function editSegmentText(seg: CaptionSegment, text: string): CaptionSegment {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  const { words, ...rest } = seg;
  if (words && words.length === parts.length) return { ...rest, text, words: words.map((w, i) => ({ ...w, text: parts[i] ?? w.text })) };
  return { ...rest, text };
}

export function splitSegment(seg: CaptionSegment, at: number): [CaptionSegment, CaptionSegment] | null {
  if (at <= seg.start + 0.05 || at >= seg.end - 0.05) return null;
  if (seg.words?.length) {
    const left = seg.words.filter((w) => (w.start + w.end) / 2 < at);
    const right = seg.words.filter((w) => (w.start + w.end) / 2 >= at);
    if (left.length && right.length)
      return [
        { id: seg.id, start: seg.start, end: ms(at), text: left.map((w) => w.text).join(" "), words: left },
        { id: uid(), start: ms(at), end: seg.end, text: right.map((w) => w.text).join(" "), words: right },
      ];
  }
  const parts = seg.text.trim().split(/\s+/);
  const cut = Math.min(parts.length - 1, Math.max(1, Math.round(parts.length * ((at - seg.start) / (seg.end - seg.start)))));
  if (parts.length < 2) return [{ id: seg.id, start: seg.start, end: ms(at), text: seg.text }, { id: uid(), start: ms(at), end: seg.end, text: "" }];
  return [
    { id: seg.id, start: seg.start, end: ms(at), text: parts.slice(0, cut).join(" ") },
    { id: uid(), start: ms(at), end: seg.end, text: parts.slice(cut).join(" ") },
  ];
}

export function mergeSegments(a: CaptionSegment, b: CaptionSegment): CaptionSegment {
  const [first, second] = a.start <= b.start ? [a, b] : [b, a];
  const merged: CaptionSegment = { id: first.id, start: first.start, end: Math.max(first.end, second.end), text: `${first.text} ${second.text}`.trim() };
  if (first.words && second.words) merged.words = [...first.words, ...second.words];
  return merged;
}

const stamp = (t: number, sep: string) => {
  const total = Math.max(0, Math.round(t * 1000));
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${p(Math.floor(total / 3_600_000))}:${p(Math.floor((total % 3_600_000) / 60_000))}:${p(Math.floor((total % 60_000) / 1000))}${sep}${p(total % 1000, 3)}`;
};

export const toSrt = (segments: CaptionSegment[]) =>
  sortSegments(segments)
    .filter((s) => s.text.trim())
    .map((s, i) => `${i + 1}\n${stamp(s.start, ",")} --> ${stamp(s.end, ",")}\n${s.text.trim()}\n`)
    .join("\n");

export const toVtt = (segments: CaptionSegment[]) =>
  "WEBVTT\n\n" +
  sortSegments(segments)
    .filter((s) => s.text.trim())
    .map((s) => `${stamp(s.start, ".")} --> ${stamp(s.end, ".")}\n${s.text.trim()}\n`)
    .join("\n");

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * Paints the caption that is on screen at time t. The preview overlay and the exporter both
 * call this with the same output size, which is what keeps the burned-in result identical.
 */
export function drawCaptions(ctx: Ctx, W: number, H: number, segments: CaptionSegment[], style: CaptionStyle, t: number): void {
  const seg = activeSegment(segments, t);
  if (!seg || !seg.text.trim()) return;
  const fontPx = Math.max(8, (style.size / 100) * H);
  ctx.save();
  ctx.font = `${style.weight} ${fontPx}px ${style.font}`;
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  const up = (s: string) => (style.uppercase ? s.toUpperCase() : s);
  const timed = seg.words && seg.words.length > 0 && seg.words.map((w) => w.text).join(" ") === seg.text.trim().split(/\s+/).join(" ");
  const tokens = timed && seg.words ? seg.words.map((w) => ({ text: up(w.text), active: t >= w.start && t < w.end })) : seg.text.trim().split(/\s+/).map((text) => ({ text: up(text), active: false }));
  const space = ctx.measureText(" ").width;
  const maxW = W * (1 - 2 * style.margin);
  const lines: { tokens: { text: string; active: boolean; w: number }[]; width: number }[] = [];
  let line: { text: string; active: boolean; w: number }[] = [];
  let width = 0;
  for (const tok of tokens) {
    const w = ctx.measureText(tok.text).width;
    if (line.length && width + space + w > maxW) {
      lines.push({ tokens: line, width });
      line = [];
      width = 0;
    }
    width += (line.length ? space : 0) + w;
    line.push({ ...tok, w });
  }
  if (line.length) lines.push({ tokens: line, width });
  const lineH = fontPx * 1.22;
  const blockH = lines.length * lineH;
  const safeY = H * style.margin * 0.6;
  const top = Math.min(H - safeY - blockH, Math.max(safeY, style.position * H - blockH / 2));
  const blockW = Math.max(...lines.map((l) => l.width));
  const lineX = (w: number) => (style.align === "left" ? W * style.margin : style.align === "right" ? W * (1 - style.margin) - w : (W - w) / 2);
  if (style.backgroundOpacity > 0) {
    const pad = fontPx * 0.35;
    ctx.globalAlpha = style.backgroundOpacity;
    ctx.fillStyle = style.background;
    const bx = lineX(blockW) - pad;
    ctx.beginPath();
    ctx.roundRect(bx, top - pad * 0.6, blockW + pad * 2, blockH + pad * 1.2, fontPx * 0.25);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  const outline = (style.outlineWidth / 100) * fontPx * 2;
  lines.forEach((l, i) => {
    let x = lineX(l.width);
    const y = top + lineH * i + lineH / 2;
    for (const tok of l.tokens) {
      if (outline > 0) {
        ctx.lineWidth = outline;
        ctx.strokeStyle = style.outlineColor;
        ctx.strokeText(tok.text, x, y);
      }
      ctx.fillStyle = tok.active && style.highlightWord ? style.highlightColor : style.color;
      ctx.fillText(tok.text, x, y);
      x += tok.w + space;
    }
  });
  ctx.restore();
}
