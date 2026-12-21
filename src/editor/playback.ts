import { useSyncExternalStore } from "react";

/**
 * Next clock time. A playing media element leads; while one is still seeking or buffering the clock
 * waits for it instead of running ahead, so the element is never chased with repeated seeks.
 */
export function advance(time: number, dt: number, master: number | null, waiting: boolean): number {
  if (master !== null && Math.abs(master - time) < 1) return Math.max(master, time - 0.05);
  return waiting ? time : time + dt;
}

/** One clock for a preview. Media elements follow it; when a playing element is available the clock follows that instead, so sound and picture stay together. */
export class Playback {
  time = 0;
  playing = false;
  duration = 0;
  /** Set by the view: the timeline time of a playing media element, when there is one. */
  master: (() => number | null) | null = null;
  /** Set by the view: true while a media element that should be playing is still seeking or buffering. */
  waiting: (() => boolean) | null = null;
  private held = 0;
  private listeners = new Set<() => void>();
  private raf = 0;
  private last = 0;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  private emit() {
    for (const l of this.listeners) l();
  }
  setDuration(d: number) {
    this.duration = d;
    if (this.time > d) this.seek(d);
  }
  play() {
    if (this.playing || this.duration <= 0) return;
    if (this.time >= this.duration - 0.02) this.time = 0;
    this.playing = true;
    this.last = performance.now();
    this.emit();
    const tick = () => {
      if (!this.playing) return;
      const now = performance.now();
      const dt = (now - this.last) / 1000;
      this.last = now;
      const m = this.master?.() ?? null;
      // An element that never gets ready must not freeze the clock for good: stop waiting after 5 s.
      const stuck = m === null && !!this.waiting?.();
      this.held = stuck ? this.held + dt : 0;
      this.time = advance(this.time, dt, m, stuck && this.held < 5);
      if (this.time >= this.duration) {
        this.time = this.duration;
        this.playing = false;
      }
      this.emit();
      if (this.playing) this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
  pause() {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.emit();
  }
  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }
  seek(t: number) {
    this.time = Math.min(this.duration, Math.max(0, t));
    this.last = performance.now();
    this.held = 0;
    this.emit();
  }
  dispose() {
    this.pause();
    this.listeners.clear();
  }
}

export const usePlaybackTime = (p: Playback) => useSyncExternalStore(p.subscribe, () => p.time, () => 0);
export const usePlaying = (p: Playback) => useSyncExternalStore(p.subscribe, () => p.playing, () => false);
