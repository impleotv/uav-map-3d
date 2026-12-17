import type {Viewer} from 'cesium';
const videoClock = () => performance.timeOrigin + performance.now();

// All absolute times use the same monotonic epoch as the supplied video samples.
// Keep numeric diagnostics only. No scene, bitmap, telemetry or target references.
type Frame = Record<string, number>;
type Hitch = {at: number; gapMs: number; index: number; frames: Frame[]};
type Task = {at: number; duration: number; type: string};

export class FrameHistory {
  recent: Frame[] = [];
  hitches: Hitch[] = [];
  private last?: Frame;

  record(frame: Frame) {
    const previous = this.last;
    if (previous) {
      frame.gapMs = frame.at - previous.at;
      frame.ptsStepMs = ((frame.pts - previous.pts + 2 ** 33) % 2 ** 33) / 90;
      frame.captureGapMs = frame.captureAt - previous.captureAt;
    }
    this.last = frame;
    for (const hitch of this.hitches) {
      if (hitch.frames.length <= hitch.index + 4) hitch.frames.push(frame);
    }
    if (frame.gapMs > 50) {
      const frames = [...this.recent.slice(-4), frame];
      this.hitches.push({at: frame.at, gapMs: frame.gapMs, index: frames.length - 1, frames});
      // Preserve the worst stalls even during sustained overload.
      if (this.hitches.length > 32) {
        const shortest = this.hitches.reduce((a, b) => a.gapMs <= b.gapMs ? a : b);
        this.hitches.splice(this.hitches.indexOf(shortest), 1);
      }
    }
    this.recent.push(frame);
    if (this.recent.length > 120) this.recent.shift();
  }
}

type TimerExtension = {TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number};

// Check availability on later animation ticks. Never block for a result or
// reuse an interval that spans a disjoint clock or lost WebGL context.
export function gpuTimer(gl: WebGL2RenderingContext | null) {
  const ext = gl?.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExtension | null;
  if (!gl || !ext) return;
  const pending: {query: WebGLQuery; frame: Frame}[] = [];
  let active: WebGLQuery | null = null;
  const clear = () => {
    for (const entry of pending.splice(0)) gl.deleteQuery(entry.query);
  };
  return {
    poll() {
      if (!pending.length) return;
      if (gl.isContextLost() || gl.getParameter(ext.GPU_DISJOINT_EXT)) return clear();
      while (pending.length && gl.getQueryParameter(pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
        const {query, frame} = pending.shift()!;
        frame.gpuMs = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
        gl.deleteQuery(query);
      }
    },
    begin() {
      if (pending.length >= 8 || gl.isContextLost() || gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) return;
      active = gl.createQuery();
      if (active) gl.beginQuery(ext.TIME_ELAPSED_EXT, active);
    },
    end(frame: Frame) {
      if (!active) return;
      if (!gl.isContextLost()) {
        gl.endQuery(ext.TIME_ELAPSED_EXT);
        pending.push({query: active, frame});
      }
      active = null;
    },
    clear,
  };
}

export function profileSensor(viewer: Viewer, onFrame?: (frame: Frame) => void) {
  const history = new FrameHistory();
  const scene = viewer.scene;
  const gpu = gpuTimer(scene.canvas.getContext('webgl2'));
  const tasks: Task[] = [];
  const observer = typeof PerformanceObserver === 'function' ? new PerformanceObserver(list => {
    for (const task of list.getEntries()) {
      tasks.push({at: performance.timeOrigin + task.startTime, duration: task.duration, type: task.entryType});
      if (tasks.length > 128) tasks.shift();
    }
  }) : undefined;
  for (const type of ['longtask', 'long-animation-frame']) {
    if (observer && PerformanceObserver.supportedEntryTypes.includes(type)) observer.observe({type});
  }

  let frame: Frame | undefined;
  let lastMark = 0, lastTick = 0, maxTick = 0, skipped = 0;
  const mark = (name: string) => {
    if (!frame) return;
    const time = videoClock();
    frame[name + 'Ms'] = time - lastMark;
    lastMark = time;
  };
  const sample = (data: Frame) => {
    if (frame) {
      frame.at = data.at;
      frame.pts = data.pts;
      frame.cameraPts = data.cameraPts;
      frame.captureAt = data.at - data.latencyMs;
      frame.vmtiPts = data.vmtiPts;
      if (data.receivedAt >= frame.captureAt) frame.waitForDrawMs = frame.drawAt - data.receivedAt;
      frame.maxTickMs = maxTick;
      frame.skippedTicks = skipped;
      maxTick = skipped = 0;
    }
  };
  const remove = [
    scene.postUpdate.addEventListener(() => mark('postUpdate')),
    scene.preRender.addEventListener(() => mark('preRender')),
    scene.postRender.addEventListener(() => mark('postRender')),
  ];

  // Nested CPU timers, inclusive of their children. Probe only this viewer,
  // tolerate absent Cesium internals, and restore exact method ownership.
  function measure(object: object, method: string, key: string) {
    const original = Reflect.get(object, method);
    if (typeof original !== 'function') return;
    const own = Object.prototype.hasOwnProperty.call(object, method);
    function timed(this: unknown, ...args: unknown[]) {
      const current = frame;
      if (!current) return Reflect.apply(original, this, args);
      const start = performance.now();
      try {return Reflect.apply(original, this, args);}
      finally {current[key] = (current[key] ?? 0) + performance.now() - start;}
    }
    if (!Reflect.set(object, method, timed)) return;
    remove.push(() => {
      if (Reflect.get(object, method) !== timed) return;
      if (own) Reflect.set(object, method, original);
      else Reflect.deleteProperty(object, method);
    });
  }
  measure(viewer.dataSourceDisplay, 'update', 'entitiesMs');
  measure(scene, 'updateAndExecuteCommands', 'commandsMs');
  measure(scene, 'resolveFramebuffers', 'resolveMs');
  measure(scene.primitives, 'update', 'primitivesMs');
  for (const method of ['beginFrame', 'update', 'render', 'endFrame']) {
    measure(scene.globe, method, 'globeMs');
  }

  const snapshot = () => ({
    gpuTimer: !!gpu, tasks, recent: history.recent, hitches: history.hitches,
  });
  return {
    mark, sample, snapshot,
    tick(render: boolean) {
      const now = videoClock();
      if (lastTick) maxTick = Math.max(maxTick, now - lastTick);
      lastTick = now;
      gpu?.poll();
      if (!render) {skipped++; return;}
      frame = {drawAt: now};
      gpu?.begin();
      lastMark = videoClock();
      frame.timerSetupMs = lastMark - now;
    },
    finish() {
      if (!frame) return;
      mark('tail');
      gpu?.end(frame);
      frame.totalMs = videoClock() - frame.drawAt;
      if (frame.at !== undefined) {
        history.record(frame);
        onFrame?.(frame);
      }
      frame = undefined;
    },
    dispose() {
      for (const off of remove) off();
      observer?.disconnect();
      gpu?.clear();
    },
  };
}
