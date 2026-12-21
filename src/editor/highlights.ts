import { ms } from "./time";

/** Loudness of the source in fixed steps, e.g. one RMS value per 0.5 s. */
export type Envelope = { step: number; start: number; values: Float32Array | number[] };
export type TranscriptSegment = { id: number; start: number; end: number; text: string };

export type Suggestion = {
  id: string;
  start: number;
  end: number;
  title: string;
  reason: string;
  excerpt: string;
  score: number;
  kind: "heuristic";
};

export type HighlightOptions = { rangeStart: number; rangeEnd: number; target: number; min: number; max: number; count: number };

const HOOK = /\b(wait|what|no way|insane|crazy|watch|look|listen|secret|never|best|worst|why|how|let's go|oh my|unbelievable|finally|actually|the reason|here's)\b/i;

/**
 * Picks stretches worth reviewing from loudness and, when a transcript exists, from what was said.
 * This is a rule-based scorer, not a language model: it scores every window across the whole range,
 * so the last minute is weighed exactly like the first, and it returns fewer results than asked when
 * nothing stands out. Every time it returns comes from the range itself.
 */
export function findHighlights(env: Envelope, transcript: TranscriptSegment[] | null, o: HighlightOptions): Suggestion[] {
  const { rangeStart, rangeEnd } = o;
  const span = rangeEnd - rangeStart;
  if (span <= 0) return [];
  const target = Math.min(o.target, span);
  const min = Math.min(o.min, target);
  const max = Math.max(o.max, target);
  const vals = Array.from(env.values);
  const at = (t: number) => vals[Math.min(vals.length - 1, Math.max(0, Math.floor((t - env.start) / env.step)))] ?? 0;
  const inRange = vals.filter((_, i) => {
    const t = env.start + i * env.step;
    return t >= rangeStart && t < rangeEnd;
  });
  const mean = inRange.reduce((a, b) => a + b, 0) / Math.max(1, inRange.length);
  const sd = Math.sqrt(inRange.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, inRange.length)) || 1e-6;
  const quiet = Math.max(mean * 0.35, 1e-4);
  const hasSound = mean > 5e-4;
  const segs = transcript?.filter((s) => s.end > rangeStart && s.start < rangeEnd) ?? [];
  if (!hasSound && segs.length === 0) return [];

  // Nearest pause or sentence boundary within `reach` seconds, so cuts avoid mid-sentence.
  const snap = (t: number, reach: number, kind: "start" | "end") => {
    let best = t;
    let bestCost = Infinity;
    for (const s of segs) {
      const b = kind === "start" ? s.start : s.end;
      const d = Math.abs(b - t);
      if (d <= reach && d < bestCost) {
        best = b;
        bestCost = d;
      }
    }
    if (bestCost < Infinity) return best;
    for (let d = 0; d <= reach; d += env.step) {
      for (const c of [t - d, t + d]) if (c >= rangeStart && c <= rangeEnd && at(c) < quiet) return c;
    }
    return t;
  };

  const step = Math.max(env.step, Math.min(5, target / 6));
  const cands: Suggestion[] = [];
  for (let t = rangeStart; t + min <= rangeEnd + 1e-6; t += step) {
    let a = Math.max(rangeStart, snap(t, 3, "start"));
    let b = Math.min(rangeEnd, snap(Math.min(rangeEnd, a + target), 4, "end"));
    if (b - a > max) b = a + max;
    if (b - a < min) b = Math.min(rangeEnd, a + min);
    if (b - a < min - 1e-6) continue;
    a = ms(a);
    b = ms(b);
    let sum = 0;
    let n = 0;
    let peak = 0;
    for (let x = a; x < b; x += env.step) {
      const v = at(x);
      sum += v;
      n++;
      peak = Math.max(peak, v);
    }
    const loud = (sum / Math.max(1, n) - mean) / sd;
    const burst = (peak - mean) / sd;
    const startsClean = at(a - env.step) < quiet || a === rangeStart;
    const endsClean = at(b) < quiet || b === rangeEnd;
    const inside = segs.filter((s) => s.start >= a - 0.25 && s.end <= b + 0.25);
    const text = inside.map((s) => s.text.trim()).join(" ");
    const words = text ? text.split(/\s+/).length : 0;
    const density = words / (b - a);
    const first = inside[0]?.text ?? "";
    const last = inside[inside.length - 1]?.text.trim() ?? "";
    const hook = HOOK.test(first) || /\?/.test(first);
    const emphatic = (text.match(/[!?]/g) ?? []).length;
    const closes = /[.!?…]$/.test(last);
    let score = loud * 1.0 + Math.min(burst, 4) * 0.35 + (startsClean ? 0.4 : 0) + (endsClean ? 0.4 : 0);
    if (segs.length) score += Math.min(density, 3.5) * 0.5 + (hook ? 0.8 : 0) + Math.min(emphatic, 4) * 0.2 + (closes ? 0.5 : 0) - (words < 8 ? 1.5 : 0);
    const why: string[] = [];
    if (hook) why.push("opens on a hook line");
    if (loud > 0.5) why.push("louder than the rest of the range");
    if (burst > 2.5) why.push("has a sharp reaction peak");
    if (density > 2.2) why.push("dense speech");
    if (emphatic >= 2) why.push("questions or exclamations");
    if (closes) why.push("ends on a finished sentence");
    else if (endsClean) why.push("ends on a pause");
    if (startsClean && !hook) why.push("starts after a pause");
    if (!why.length) why.push("steady activity");
    cands.push({
      id: `${a}-${b}`,
      start: a,
      end: b,
      title: first ? first.trim().split(/\s+/).slice(0, 7).join(" ") : `Loud moment at ${Math.floor(a / 60)}:${String(Math.floor(a % 60)).padStart(2, "0")}`,
      reason: why.join(", ").replace(/^./, (c) => c.toUpperCase()) + ".",
      excerpt: text.length > 180 ? text.slice(0, 177) + "…" : text,
      score,
      kind: "heuristic",
    });
  }
  cands.sort((x, y) => y.score - x.score);
  const picked: Suggestion[] = [];
  const top = cands[0]?.score ?? 0;
  for (const c of cands) {
    if (picked.length >= o.count) break;
    // Near-duplicates: skip anything sharing more than 30% with a pick.
    if (picked.some((p) => Math.min(p.end, c.end) - Math.max(p.start, c.start) > 0.3 * Math.min(p.end - p.start, c.end - c.start))) continue;
    // Fewer rather than weak: drop candidates far below the best one.
    if (picked.length > 0 && c.score < top - 3.5) break;
    picked.push(c);
  }
  return picked.sort((x, y) => x.start - y.start);
}

/** Model output is untrusted: a suggestion is kept only when its times sit inside the requested range and length limits. */
export function validateSuggestion(s: { start: number; end: number }, o: Pick<HighlightOptions, "rangeStart" | "rangeEnd" | "min" | "max">): boolean {
  return Number.isFinite(s.start) && Number.isFinite(s.end) && s.start >= o.rangeStart - 1e-3 && s.end <= o.rangeEnd + 1e-3 && s.end - s.start >= o.min - 1e-3 && s.end - s.start <= o.max + 1e-3;
}
