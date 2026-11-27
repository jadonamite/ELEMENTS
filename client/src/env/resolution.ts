import balance from '../../../shared/balance.json';

const look = balance.look;

/** Frames judged together. */
const WINDOW = 60;
/** After any change of size or ratio, and after a hitch, frames are not judged for this long (ms): buffers and shaders settle. */
const SETTLE_MS = 750;
/** A gap this long is not a frame the scene drew slowly (loading, a hidden tab, the opening covering the world). */
const HITCH_MS = 250;
/** A frame is late when it takes this much longer than the budget. */
const LATE = 1.25;
/** More late frames than this share of a window: the ratio is too high. At most this share: there may be room above. */
const SLOW_SHARE = 0.1;
const FAST_SHARE = 0.02;
/** A window whose mean interval exceeds the budget by this much is too slow, however its frames spread over vsync. */
const SLOW_MEAN = 1.05;
/** How long a ratio that proved slow is left alone, doubling each time it proves slow again (ms). */
const BACKOFF_MS = 30_000;
const BACKOFF_MAX_MS = 600_000;
const STORE_KEY = 'elements_pixel_ratio';

export interface GovernorOptions {
  /** The screen's own pixel ratio; the governor never draws above it. */
  deviceRatio?: () => number;
  /** Where the last ratio that kept up is kept for the next visit (localStorage in the browser). */
  store?: Pick<Storage, 'getItem' | 'setItem'> | null;
  /** Frames a second the game aims for; on a slower display, the display's own rate. */
  targetFps?: number;
}

/**
 * Picks the pixel ratio the scene is drawn at, from how the frames actually arrive.
 *
 * The budget is the longer of 1/targetFps and the display's own interval (the shortest steady interval seen, since vsync
 * never reports a frame faster than the display). A window is slow when its mean interval is over budget or too many
 * frames are late (well over budget); on a fast display a missed budget shows as a mix of short and long intervals, on a
 * 60 Hz one as doubled frames, and both rules see it. A slow window steps the ratio down and marks that ratio slow; a
 * window on budget with almost no late frames steps up, unless the ratio above
 * proved slow recently. A slow ratio is retried only after a wait that doubles each time it fails, so the governor
 * settles instead of swinging. Hitches and the moments after a resize are not judged.
 *
 * `apply(ratio, width, height)` sizes the renderer and the composer; everything sized by the composer follows.
 */
export class ResolutionGovernor {
  private readonly deviceRatio: () => number;
  private readonly store: GovernorOptions['store'];
  private readonly targetMs: number;
  private width = 1;
  private height = 1;
  private current: number;
  private displayMs = Infinity;
  private last = -1;
  private settleUntil = 0;
  private intervals: number[] = [];
  private late = 0;
  /** Set right after stepping up: the window may end early as soon as the new ratio is clearly too slow. */
  private probing = false;
  private readonly slow = new Map<number, { until: number; wait: number }>();

  constructor(private readonly apply: (ratio: number, width: number, height: number) => void, options: GovernorOptions = {}) {
    this.deviceRatio = options.deviceRatio ?? (() => (typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1));
    this.store = options.store !== undefined ? options.store : browserStore();
    this.targetMs = 1000 / (options.targetFps ?? look.targetFps);
    const stored = Number(safe(() => this.store?.getItem(STORE_KEY)));
    this.current = this.clamp(Number.isFinite(stored) && stored > 0 ? stored : look.minPixelRatio);
  }

  get ratio(): number { return this.current; }

  /** The highest ratio worth drawing at on this screen. */
  get ceiling(): number { return Math.max(look.minPixelRatio, Math.min(this.deviceRatio(), look.maxPixelRatio)); }

  /** New canvas size in CSS pixels. */
  resize(width: number, height: number, now = performance.now()): void {
    this.width = width; this.height = height;
    this.current = this.clamp(this.current);
    this.set(this.current, now);
  }

  /** Once per drawn frame. */
  tick(now = performance.now()): void {
    const interval = this.last < 0 ? HITCH_MS : now - this.last;
    this.last = now;
    if (interval >= HITCH_MS) { this.restart(now); return; }
    if (now < this.settleUntil) return;
    this.intervals.push(interval);
    if (interval > this.budget() * LATE) this.late++;
    if (this.probing && this.late > WINDOW * SLOW_SHARE) { this.judge(now); return; }
    if (this.intervals.length >= WINDOW) this.judge(now);
  }

  private budget(): number { return Math.max(this.targetMs, this.displayMs); }

  private judge(now: number): void {
    const sorted = [...this.intervals].sort((a, b) => a - b);
    const full = sorted.length >= WINDOW;
    // Only a full window can show the display's interval; a probe cut short is all slow frames.
    if (full) this.displayMs = Math.min(this.displayMs, Math.max(1000 / 240, sorted[Math.floor(sorted.length * 0.1)]!));
    const share = this.late / sorted.length;
    const mean = sorted.reduce((sum, x) => sum + x, 0) / sorted.length;
    const slow = share > SLOW_SHARE || (full && mean > this.budget() * SLOW_MEAN);
    const fast = full && share <= FAST_SHARE && mean <= this.budget();
    const step = look.pixelRatioStep;
    if (slow && this.current > look.minPixelRatio) {
      const mark = this.slow.get(this.current);
      const wait = mark ? Math.min(BACKOFF_MAX_MS, mark.wait * 2) : BACKOFF_MS;
      this.slow.set(this.current, { until: now + wait, wait });
      this.set(this.clamp(this.current - step), now);
    } else if (fast && this.current < this.ceiling) {
      const up = this.clamp(this.current + step);
      const mark = this.slow.get(up);
      if (!mark || now >= mark.until) { this.set(up, now); this.probing = true; return; }
      this.restart(now, false);
    } else {
      this.restart(now, false);
    }
    if (fast) safe(() => this.store?.setItem(STORE_KEY, String(this.current)));
  }

  private set(ratio: number, now: number): void {
    this.current = ratio;
    this.apply(ratio, this.width, this.height);
    this.restart(now);
  }

  /** Starts a new window; `settle` also skips the next moments. */
  private restart(now: number, settle = true): void {
    this.intervals = []; this.late = 0; this.probing = false;
    if (settle) this.settleUntil = now + SETTLE_MS;
  }

  private clamp(ratio: number): number {
    const step = look.pixelRatioStep;
    const snapped = Math.round(ratio / step) * step;
    return Math.min(this.ceiling, Math.max(look.minPixelRatio, snapped));
  }
}

function browserStore(): Storage | null {
  return safe(() => (typeof localStorage === 'undefined' ? null : localStorage)) ?? null;
}

function safe<T>(read: () => T): T | undefined {
  try { return read(); } catch { return undefined; }
}
