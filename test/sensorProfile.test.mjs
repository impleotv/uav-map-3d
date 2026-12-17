import test from 'node:test';
import assert from 'node:assert/strict';
import {FrameHistory, gpuTimer} from '../dist/videoRenderer.js';

test('hitches keep surrounding frames, numeric capture timing and wrapped video PTS', () => {
  const history = new FrameHistory();
  for (let i = -4; i <= 4; i++) {
    const at = 1000 + i * 33 + (i >= 0 ? 67 : 0);
    history.record({at, captureAt: 990 + i * 33, pts: (2 ** 33 + i * 3003) % 2 ** 33});
  }
  assert.equal(history.hitches.length, 1);
  const {frames, gapMs} = history.hitches[0];
  assert.equal(gapMs, 100);
  assert.equal(frames.length, 9);
  assert.equal(frames[4].captureGapMs, 33);
  assert.equal(frames[4].ptsStepMs, 3003 / 90);
  for (let i = 0; i < 200; i++) history.record({at: 1260 + i * 60, captureAt: 1250 + i * 60, pts: i * 3003});
  assert.equal(history.recent.length, 120);
  assert.equal(history.hitches.length, 32);
  assert.ok(history.hitches.some(h => h.gapMs === 100));
});

test('GPU queries are bounded, asynchronous and discarded across disjoint intervals', () => {
  assert.equal(gpuTimer(null), undefined);
  let next = 0, ready = false, disjoint = false, deleted = 0;
  const timer = gpuTimer({
    getExtension: () => ({}), isContextLost: () => false,
    getParameter: () => disjoint, getQuery: () => null,
    createQuery: () => ++next, beginQuery() {}, endQuery() {},
    QUERY_RESULT_AVAILABLE: 1, QUERY_RESULT: 2,
    getQueryParameter(_, param) {
      if (param === 1) return ready;
      assert.ok(ready);
      return 2500000;
    },
    deleteQuery() {deleted++;}
  });
  const frame = {};
  for (let i = 0; i < 10; i++) {
    timer.begin();
    timer.end(frame);
    timer.poll();
  }
  assert.equal(next, 8);
  assert.equal(frame.gpuMs, undefined);
  disjoint = true;
  timer.poll();
  assert.equal(deleted, 8);
  disjoint = false;
  timer.begin();
  timer.end(frame);
  ready = true;
  timer.poll();
  assert.equal(frame.gpuMs, 2.5);
  timer.begin();
  timer.end({});
  timer.clear();
  assert.equal(deleted, 10);
});
