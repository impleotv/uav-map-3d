import type {Viewer} from "cesium";
export {VideoReports} from "./videoReports.mjs";

type Picture = {
  image?: unknown;
  /** Receipt of the decoded picture, in performance.timeOrigin + performance.now() ms. */
  capturedAt?: number;
  /** When matching finished, independent of renderer backpressure. */
  readyAt?: number;
  /** Hosts with presentation-paced KLV can require a future geometry report. */
  sparse?: boolean;
  timing?: {pts:number};
};

type Playback = "live" | "file";
const reserves = {
  live: {dense: [67,120], sparse: [270,300]},
  file: {dense: [135,150], sparse: [330,350]}
} as const;
const wrap = 2 ** 33;
const clamp = (n:number, lo:number, hi:number) => Math.min(hi, Math.max(lo, n));

// Advance in the media clock. Sample arrival jitter once per picture, never
// on animation ticks. Late UI work cannot reset the phase of the next frame.
class PlayoutClock {
  pts: number;
  base: number;
  reserve: number;
  private target: number;
  private pressure = 0;
  private stable = 0;
  private offsetCount = 0;

  constructor(pts:number, arrival:number, sparse:boolean, private playback:Playback) {
    this.pts = pts;
    this.base = arrival;
    this.target = this.reserve = reserves[playback][sparse ? "sparse" : "dense"][0];
  }

  advance(pts:number, arrival:number, ready:number, sparse:boolean) {
    const ticks = (pts - this.pts + wrap) % wrap;
    const predicted = this.base + ticks / 90;
    if (ticks > 45000 || Math.abs(arrival - predicted) > 500) return false;
    this.pts = pts;
    // The first picture can arrive at the end of a decoder stall. When a
    // burst drains, the following PTS series then predicts arrivals in the
    // future. Correct a sustained offset within a few pictures, before it
    // fills the credit window. Ignore isolated early/late callbacks.
    const offset = arrival - predicted;
    if (Math.abs(offset) > 24) {
      const sign = Math.sign(offset);
      this.offsetCount = Math.sign(this.offsetCount) === sign ? this.offsetCount + sign : sign;
    } else this.offsetCount = 0;
    const correcting = Math.abs(this.offsetCount) >= 3;
    this.base = predicted + (correcting ? clamp(offset / 3, -12, 4) : clamp(offset / 96, -0.2, 0.2));
    const [floor, ceiling] = reserves[this.playback][sparse ? "sparse" : "dense"];
    if (sparse && this.reserve < floor) this.target = this.reserve = floor;
    const end = Math.max(arrival, ready) - this.base;
    if (!correcting && end > this.target - 12) {
      this.pressure += 3;
      this.stable = 0;
      if (this.pressure >= 5) {
        this.target = clamp(Math.max(this.target + 16, end + 16), floor, ceiling);
        this.pressure = 0;
      }
    } else {
      this.pressure = Math.max(0, this.pressure - 1);
      if (++this.stable > 120) this.target = Math.max(floor, this.target - 0.12);
    }
    // Avoid introducing a whole extra refresh in a single deadline.
    this.reserve += clamp(this.target - this.reserve, -0.25, 4);
    return true;
  }
}

/** Bounded ready pictures. Hosts retain ownership of any unmatched frames. */
export class VideoQueue<T extends Picture> {
  private queue: {frame:T; due:number}[] = [];
  private clock?: PlayoutClock;
  private refreshMs = 1000 / 60;
  private lastPicture = -Infinity;
  private lastPts?: number;
  readonly capacity: number;
  constructor(private release:(frame:T)=>void, private superseded?:()=>void,
      private playback:Playback = "live") {
    this.capacity = playback === "file" ? 6 : 4;
  }

  /** Latest time to wait for a bracketing report, on the capturedAt clock.
   * Peek without changing the playout clock or sampling jitter. Keep half
   * a display refresh available for submission, including after a burst. */
  geometryDeadline(pts:number, capturedAt:number, sparse:boolean) {
    const [floor, ceiling] = reserves[this.playback][sparse ? "sparse" : "dense"];
    const clock = this.clock;
    if (clock) {
      const step = (pts - clock.pts + wrap) % wrap;
      const expected = clock.base + step / 90;
      if (step <= 45000 && Math.abs(capturedAt - expected) <= 500) {
        return Math.min(expected + clamp(clock.reserve, floor, ceiling), capturedAt + ceiling)
          - this.refreshMs / 2;
      }
    }
    return capturedAt + floor - this.refreshMs / 2;
  }
  get length() { return this.queue.length; }
  get head() { return this.queue[0]?.frame; }
  get reserveMs() { return this.clock?.reserve ?? 0; }
  shift() { return this.queue.shift()?.frame; }
  private drop() {
    this.release(this.queue.shift()!.frame);
    this.superseded?.();
  }
  push(frame:T) {
    let due = -Infinity;
    if (frame.image && frame.timing && frame.capturedAt !== undefined) {
      const {pts} = frame.timing;
      const arrival = frame.capturedAt;
      const sparse = !!frame.sparse;
      if (this.clock && !this.clock.advance(pts, arrival, frame.readyAt ?? arrival, sparse)) this.reset();
      this.clock ??= new PlayoutClock(pts, arrival, sparse, this.playback);
      due = this.clock.base + this.clock.reserve;
    } else this.clock = undefined;
    if (this.length === this.capacity) this.drop();
    this.queue.push({frame,due});
  }
  reset() {
    for (const {frame} of this.queue) this.release(frame);
    this.queue.length = 0;
    this.clock = undefined;
    this.lastPicture = -Infinity;
    this.lastPts = undefined;
  }
  shouldRender(now:number, refresh:number) {
    if (refresh > 4 && refresh <= 20) this.refreshMs += (refresh - this.refreshMs) * 0.1;
    if (!this.length) return now - this.lastPicture >= 65;
    const tick = performance.timeOrigin + now;
    // Drop only overdue pictures after a real stall. Time spent intentionally
    // waiting for interpolation or the presentation deadline is not lateness.
    while (this.length > 1 && Number.isFinite(this.queue[0].due) &&
        tick - this.queue[0].due > 67 && this.queue[1].due <= tick) this.drop();
    const {frame,due} = this.queue[0];
    const pts = frame.timing?.pts;
    let margin = this.refreshMs / 2;
    if (this.lastPts !== undefined && pts !== undefined) {
      const step = (pts - this.lastPts + wrap) % wrap / 90;
      const refreshes = Math.round(step / this.refreshMs);
      // Near an integral cadence (e.g. 29.97 on 60 Hz), small variations
      // around a half-refresh deadline must not alternate 1 and 3 ticks.
      // Prefer the expected tick until drift exceeds most of one refresh.
      // This does not change PTS deadlines or accumulate rounding error.
      if (refreshes >= 2 && Math.abs(step - refreshes * this.refreshMs) < 1.5) {
        const elapsed = now - this.lastPicture;
        if (elapsed < step - this.refreshMs / 2) margin = this.refreshMs * 0.12;
        else if (elapsed < step + this.refreshMs / 2) margin = this.refreshMs * 0.88;
      }
    }
    if (due - tick > margin) return false;
    this.lastPicture = now;
    this.lastPts = pts;
    return true;
  }
}

/** Run a video-paced sensor view until the returned cleanup is called. */
export function runSensorView(viewer:Viewer, ready:(now:number,refresh:number)=>boolean,
    onError:(error:unknown)=>void, profile?:{tick(render:boolean):void;mark(name:string):void;finish():void},
    refreshPeriod?:()=>number | undefined) {
  const view=viewer.scene;
  const previous=view.msaaSamples, defaultLoop=viewer.useDefaultRenderLoop;
  viewer.useDefaultRenderLoop=false;
  let previousTick=0, active=true;
  const draw=(now:number)=>{
    if (!active || viewer.isDestroyed()) return;
    const render=ready(now,now-previousTick);
    previousTick=now;
    profile?.tick(render);
    if (render) {
      try {
        viewer.resize();
        profile?.mark("resize");
        viewer.render();
      } catch(error) {
        active=false;
        onError(error);
        return;
      } finally {
        profile?.finish();
      }
    }
  };
  // External CEF BeginFrames can be coalesced even while the renderer is
  // idle. Let a timer cover missing callbacks on the same monotonic grid.
  // Both sources consume the same deadline so there is no double commit.
  let deadline=0, period=0, timer:ReturnType<typeof setTimeout> | undefined;
  const advance=(now:number)=>{
    if(!active || viewer.isDestroyed()) return;
    const requested=refreshPeriod?.() ?? 0;
    if(!(requested>=8 && requested<=25)) {
      period=0;
      clearTimeout(timer);
      draw(now);
      return;
    }
    if(requested!==period) {
      period=requested;
      deadline=now;
    }
    if(now<deadline-2) return;
    clearTimeout(timer);
    // Skip missed opportunities after a stall. VideoQueue owns all late
    // picture selection, dropping and metadata decisions.
    deadline+=Math.max(0,Math.floor((now-deadline)/period))*period;
    const tick=deadline;
    deadline+=period;
    timer=setTimeout(()=>advance(performance.now()),Math.max(0,deadline+1-performance.now()));
    draw(tick);
  };
  const frame=(now:number)=>{
    advance(now);
    if(active && !viewer.isDestroyed()) animation=requestAnimationFrame(frame);
  };
  let animation=requestAnimationFrame(frame);
  view.msaaSamples=1;
  view.requestRender();
  return ()=>{
    active=false;
    clearTimeout(timer);
    cancelAnimationFrame(animation);
    if (!viewer.isDestroyed()) {
      viewer.useDefaultRenderLoop=defaultLoop;
      view.msaaSamples=previous;
      view.requestRender();
    }
  };
}
