/** Times are seconds, kept to the millisecond. A range is [start, end): the end is exclusive. */
export const ms = (t: number) => Math.round(t * 1000) / 1000;

export function formatTime(t: number, withMs = false): string {
  const total = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(total / 3_600_000);
  const m = Math.floor((total % 3_600_000) / 60_000);
  const s = Math.floor((total % 60_000) / 1000);
  const milli = total % 1000;
  const pad = (n: number, l = 2) => String(n).padStart(l, "0");
  const base = h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  return withMs ? `${base}.${pad(milli, 3)}` : base;
}

export function formatDuration(t: number): string {
  const r = ms(t);
  if (r < 60) return `${Number.isInteger(r) ? r : r.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")} s`;
  return `${formatTime(r)} (${Math.round(r)} s)`;
}

/** Parses MM:SS, HH:MM:SS, with optional .mmm, or plain seconds. Returns null when it is not a time. */
export function parseTime(input: string): number | null {
  const s = input.trim();
  if (!s) return null;
  if (!/^\d+(:\d{1,2}){0,2}([.,]\d{1,3})?$/.test(s)) return null;
  const [whole = "", frac = ""] = s.replace(",", ".").split(".");
  const parts = whole.split(":").map(Number);
  if (parts.length > 1 && parts.slice(1).some((p) => p >= 60)) return null;
  let secs = 0;
  for (const p of parts) secs = secs * 60 + p;
  return ms(secs + (frac ? Number(`0.${frac}`) : 0));
}

export type RangeCheck = { ok: true; start: number; end: number; duration: number } | { ok: false; error: string };

/** Checks a requested range against its source. Never adjusts it: a bad range is reported, not fixed. */
export function validateRange(start: number | null, end: number | null, sourceDuration: number): RangeCheck {
  if (start === null) return { ok: false, error: "Start is not a valid time. Use MM:SS or HH:MM:SS.mmm." };
  if (end === null) return { ok: false, error: "End is not a valid time. Use MM:SS or HH:MM:SS.mmm." };
  if (start < 0 || end < 0) return { ok: false, error: "Times cannot be negative." };
  if (end < start) return { ok: false, error: "End is before start." };
  if (end === start) return { ok: false, error: "The range is empty." };
  const limit = ms(sourceDuration);
  if (start >= limit) return { ok: false, error: `Start is past the end of the source (${formatTime(limit, true)}).` };
  if (end > limit + 0.0005) return { ok: false, error: `End is past the end of the source (${formatTime(limit, true)}).` };
  return { ok: true, start: ms(start), end: ms(end), duration: ms(end - start) };
}

/** Consecutive pieces of `length` seconds across [start, end). */
export function batchSplit(start: number, end: number, length: number, keepRemainder: boolean): { start: number; end: number }[] {
  if (!(length > 0) || !(end > start)) return [];
  const out: { start: number; end: number }[] = [];
  const total = Math.round((end - start) * 1000);
  const step = Math.round(length * 1000);
  const base = Math.round(start * 1000);
  for (let o = 0; o < total; o += step) {
    const pieceEnd = Math.min(o + step, total);
    if (pieceEnd - o < step && !keepRemainder) break;
    out.push({ start: (base + o) / 1000, end: (base + pieceEnd) / 1000 });
  }
  return out;
}

/** Number of output frames for a duration, with the end exclusive. */
export const frameCount = (duration: number, fps: number) => Math.max(1, Math.round(duration * fps));
