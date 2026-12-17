import test from 'node:test';
import assert from 'node:assert/strict';
import {Cartesian3, Event, PrimitiveCollection} from 'cesium';
import {warmVmtiShader} from '../dist/videoRenderer.js';

function createScene() {
  return {
    camera: {positionWC: Cartesian3.ZERO, directionWC: Cartesian3.UNIT_X, rightWC: Cartesian3.UNIT_Y, frustum: {near: 1}},
    canvas: {clientWidth: 960, clientHeight: 540},
    pick(position) {this.picked = [position.x, position.y, this.primitives.get(0).show];},
    primitives: new PrimitiveCollection(), preRender: new Event(), postRender: new Event(),
    requests: 0, requestRender() {this.requests++;},
  };
}

test('VMTI warmup draws one transparent dash at the final camera and retains only a hidden collection', t => {
  // Cesium checks browser image types even when the material only uses colors.
  for (const key of ['HTMLCanvasElement', 'HTMLImageElement', 'ImageBitmap', 'OffscreenCanvas']) {
    if (key in globalThis) continue;
    globalThis[key] = class {};
    t.after(() => {delete globalThis[key];});
  }
  const scene = createScene();
  const release = warmVmtiShader(scene);
  const keeper = scene.primitives.get(0);
  assert.equal(scene.requests, 1);
  scene.camera.positionWC = new Cartesian3(7000000, 0, 0);
  scene.preRender.raiseEvent();
  const line = keeper.get(0);
  assert.ok(line.positions.every(p => p.x > 7000001));
  assert.equal(keeper.show, true);
  assert.equal(line.material.type, 'PolylineDash');
  assert.equal(line.material.uniforms.dashLength, 4);
  assert.equal(line.material.uniforms.color.alpha, 0);
  assert.equal(line.material.uniforms.gapColor.alpha, 0);
  scene.postRender.raiseEvent();
  scene.preRender.raiseEvent();
  assert.deepEqual(scene.picked, [480, 270, true]);
  assert.equal(keeper.show, false);
  assert.equal(keeper.length, 1);
  assert.equal(scene.preRender.numberOfListeners + scene.postRender.numberOfListeners, 0);
  release();
  assert.ok(keeper.isDestroyed());
});

test('closing the scene before warmup removes the collection and pending hooks', () => {
  const scene = createScene();
  const release = warmVmtiShader(scene);
  release();
  assert.equal(scene.primitives.length, 0);
  assert.equal(scene.preRender.numberOfListeners + scene.postRender.numberOfListeners, 0);
});
