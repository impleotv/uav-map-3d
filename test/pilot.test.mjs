import assert from "node:assert/strict";
import test from "node:test";
import {Cartesian3, Math as CesiumMath, Quaternion} from "cesium";
import {
  PilotView,
  pilotError,
  resolvePilotSettings,
  horizontalFov,
  focalLengthForFov,
} from "@impleotv-pm/uav-map-3d/pilot";
import {presentationDefaults, presentationError, resolvePresentation} from "../dist/models.mjs";
import {
  aircraftPose,
  cameraFrame,
  PilotMotionState,
  projectDirection,
  pitchMark,
  flightPath,
} from "../dist/pilotCamera.js";
import {instruments, drawPilotHud} from "../dist/pilotHud.js";

const origin = Cartesian3.fromDegrees(0, 0, 1500);
const level = {heading: 0, pitch: 0, roll: 0};
const epsilon = (a, b, tolerance = 1e-7) => assert.ok(Math.abs(a - b) < tolerance, a + " differs from " + b);
const equalVector = (a, b) => epsilon(Cartesian3.distance(a, b), 0);
const frame = (attitude = level, config = {}, w = 1200, h = 675) =>
  cameraFrame(aircraftPose(origin, attitude), resolvePilotSettings(config), 1, w, h);
const sample = {
  id: "a:258",
  generation: "1",
  timestamp: "1625000000000000000",
  position: {latitude: 0, longitude: 0, height: 1500},
  attitude: level,
  timing: "display",
};

test("pilot camera uses true body axes and geodetic height, independent of payload and model alignment", () => {
  for (const [heading, direction] of [
    [0, [0, 0, 1]],
    [90, [0, 1, 0]],
    [180, [0, 0, -1]],
    [270, [0, -1, 0]],
  ]) {
    const f = frame({...level, heading});
    equalVector(f.direction, new Cartesian3(...direction));
    equalVector(f.up, Cartesian3.UNIT_X);
    equalVector(f.position, origin);
  }
  const f = frame({heading: 90, pitch: 0, roll: 90}, {mount: {forward: 2, right: 3, down: 4}});
  equalVector(f.position, new Cartesian3(origin.x - 3, 2, 4));
  equalVector(f.up, new Cartesian3(0, 0, -1));
  // A pitch-down mount on an aircraft rolled 90° points to its right in local level.
  const banked = frame({...level, roll: 90}, {mount: {pitch: -30}});
  equalVector(banked.direction, new Cartesian3(0, -0.5, Math.sqrt(0.75)));
});

test("focal length, direct horizontal angle, zoom and portrait framing use identical projections", () => {
  epsilon(horizontalFov({imageWidth: 36, focalLength: 24}), 73.73979529);
  for (const mm of [16, 24, 35, 50, 85]) {
    const angle = horizontalFov({imageWidth: 36, focalLength: mm});
    epsilon(focalLengthForFov(angle), mm);
    for (const [w, h] of [
      [1200, 675],
      [500, 800],
      [500, 500],
    ]) {
      const f = frame(level, {lens: {focalLength: mm}}, w, h);
      epsilon(f.focalPixels, (w * mm) / 36);
      epsilon(Math.tan(f.fov / 2), (Math.max(1, h / w) * 18) / mm);
      epsilon(projectDirection(f, new Cartesian3(0, 18 / mm, 1)).x, w);
      assert.equal(projectDirection(f, new Cartesian3(0, 0, -1)), undefined);
    }
  }
  const f = cameraFrame(aircraftPose(origin, level), resolvePilotSettings(), 2, 1200, 675);
  epsilon(f.focalPixels, 1600);
  assert.throws(() => focalLengthForFov(180));
  assert.throws(() => horizontalFov({focalLength: -10, imageWidth: 36}));
});

test("horizon follows the local level, nose marker follows body and flight vector follows velocity", () => {
  const pitched = frame({...level, pitch: 10}),
    offset = frame(level, {mount: {pitch: -10}});
  const drop = 800 * Math.tan(CesiumMath.toRadians(10));
  epsilon(pitchMark(pitched, 0).y, 337.5 + drop);
  epsilon(pitchMark(pitched, 10).y, 337.5);
  epsilon(projectDirection(offset, offset.nose).y, 337.5 - drop);
  epsilon(pitchMark(frame({...level, roll: 30}), 0).angle, -Math.PI / 6);
  assert.equal(flightPath(offset, {verticalSpeed: 1}), undefined);
  assert.equal(flightPath(offset, {verticalSpeed: 0, eastVelocity: 0, northVelocity: 0}), undefined);
  const p = flightPath(frame(), {northVelocity: 80, eastVelocity: 8, verticalSpeed: 4});
  epsilon(p.x, 680);
  epsilon(p.y, 297.5);
  for (const pitch of [-90, 90]) {
    const f = frame({...level, pitch});
    assert.equal(pitchMark(f, 0), undefined);
    assert.ok([f.roll, f.heading, f.fov].every(Number.isFinite));
  }
});

test("display packets bypass easing. Raw input eases on the short arc, never crossing source boundaries", () => {
  const a = aircraftPose(origin, {...level, heading: 359});
  const b = aircraftPose(Cartesian3.fromDegrees(0.001, 0, 1500), {...level, heading: 1});
  function run(steps, end = {}) {
    const state = new PilotMotionState();
    state.receive({...sample, timing: "raw"}, a);
    state.advance(0, 100);
    state.receive({...sample, timing: "raw", ...end}, b);
    let pose;
    for (let i = 1; i <= steps; i++) pose = state.advance((i * 100 * Math.log(2)) / steps, 100);
    return pose;
  }
  const half = run(1);
  equalVector(half.position, Cartesian3.midpoint(a.position, b.position, new Cartesian3()));
  equalVector(run(10).position, half.position);
  epsilon(Math.abs(Quaternion.dot(half.orientation, run(10).orientation)), 1);
  const h = cameraFrame(half, resolvePilotSettings(), 1, 900, 500).heading;
  epsilon(h, 0, 1e-5);
  for (const end of [
    {generation: "2"},
    {id: "b:258"},
    {id: "a:300"},
    {discontinuity: true},
    {paused: true},
    {timing: "display"},
  ])
    assert.equal(run(1, end), b);
  const state = new PilotMotionState();
  state.receive(sample, a);
  state.advance(0, 100);
  state.receive(sample, b);
  assert.equal(state.advance(1, 100), b);
  state.clear();
  assert.equal(state.advance(2, 100), undefined);
});

test("pilot presentation inherits individual fields and rejects incomplete drafts atomically", () => {
  assert.equal(resolvePresentation().pilot, undefined);
  const parent = {pilot: {hud: {template: "classic", enabled: true}, mount: {pitch: 5}}};
  const child = {pilot: {hud: {opacity: 0, enabled: false}, mount: {right: 5}, smoothingMs: 0}};
  const result = resolvePresentation(parent, child);
  assert.equal(result.pilot.hud.template, "classic");
  assert.equal(result.pilot.hud.opacity, 0);
  assert.equal(result.pilot.hud.enabled, false);
  assert.equal(result.pilot.mount.pitch, 5);
  assert.equal(result.pilot.mount.right, 5);
  assert.equal(result.pilot.smoothingMs, 0);
  assert.equal(parent.pilot.hud.enabled, true);
  for (const pilot of [
    null,
    [],
    {lens: {focalLength: ""}},
    {lens: {imageWidth: 0}},
    {mount: {roll: NaN}},
    {smoothingMs: -1},
    {hud: {speedSource: "SPD"}},
    {hud: {opacity: 1.2}},
    {hud: {enabled: "false"}},
    {hud: {accent: "red"}},
  ]) {
    assert.ok(pilotError(pilot));
    assert.ok(presentationError({...presentationDefaults, pilot}));
  }
  const view = Object.create(PilotView.prototype);
  view.settings = result.pilot;
  assert.throws(() => view.configure({lens: {imageWidth: 0}}));
  assert.deepEqual(view.configuration, result.pilot);
});

test("metric horizontal speed is independent of climb, altitude and motion geometry", () => {
  const config = {hud: {units: "metric", speedSource: "GS"}};
  const {hud} = resolvePilotSettings(config);
  const kmh = resolvePilotSettings(config, {hud: {metricSpeedUnit: "km/h"}}).hud;
  const data = {
    motion: {groundSpeed: 25, indicatedAirspeed: 30, trueAirspeed: 35, verticalSpeed: -2.5},
    msl: 1000, agl: 60,
  };
  assert.equal(hud.metricSpeedUnit, "m/s");
  assert.equal(instruments(data, hud).speed, 25);
  assert.equal(instruments(data, hud).speedUnit, "M/S");
  for (const [speedSource, speed] of [["GS", 90], ["IAS", 108], ["TAS", 126]]) {
    const v = instruments(data, {...kmh, speedSource});
    epsilon(v.speed, speed);
    assert.equal(v.speedUnit, "KM/H");
    assert.equal(v.speedInterval, 20);
    assert.equal(v.vertical, -2.5);
    assert.equal(v.verticalUnit, "M/S");
    assert.equal(v.altitude, 1000);
    assert.equal(v.agl, 60);
    assert.deepEqual(v.motion, instruments(data, hud).motion);
  }
  const estimated = instruments({motion: {}, calculatedMotion: data.motion}, kmh);
  assert.equal(estimated.motion.estimatedSpeed, true);
  assert.equal(estimated.speed, 90);
  assert.equal(estimated.vertical, -2.5);
  assert.equal(instruments({motion: {}}, kmh).speed, undefined);
  assert.equal(instruments({motion: {groundSpeed: 0}}, kmh).speed, 0);
  const aviation = instruments(data, {...kmh, units: "aviation"});
  assert.equal(aviation.speedUnit, "KT");
  epsilon(aviation.speed, 25 * 3600 / 1852);
  assert.equal(aviation.verticalUnit, "FPM");
  assert.ok(pilotError({hud: {metricSpeedUnit: "mph"}}));
});

test("instruments preserve zero, hide unavailable airspeed and keep the height reference explicit", () => {
  const {hud} = resolvePilotSettings();
  const data = {motion: {groundSpeed: 0, verticalSpeed: -3.048, trueAirspeed: 51.444444444}, msl: 304.8};
  const v = instruments(data, hud);
  epsilon(v.altitude, 1000);
  epsilon(v.vertical, -600);
  epsilon(v.speed, 100);
  assert.equal(v.secondaryGS, 0);
  assert.equal(instruments(data, {...hud, speedSource: "GS"}).speed, 0);
  assert.equal(v.agl, undefined);
  epsilon(instruments(data, {...hud, speedSource: "TAS"}).speed, 100);
  assert.equal(instruments(data, {...hud, speedSource: "IAS"}).speed, undefined);
  assert.equal(instruments(data, {...hud, units: "metric"}).altitude, 304.8);
  const labels = [];
  const ctx = new Proxy(
    {fillText: (text) => labels.push(text), createLinearGradient: () => ({addColorStop() {}})},
    {get: (o, key) => o[key] ?? (() => {})},
  );
  for (const template of ["flight", "minimal", "classic"]) {
    labels.length = 0;
    drawPilotHud(ctx, frame(), data, {...hud, template});
    assert.ok(labels.some((s) => s.includes("000°T")));
    assert.ok(labels.some((s) => s.includes("1000")));
    assert.ok(labels.some((s) => s.includes("GS")));
    assert.ok(labels.every((s) => !s.includes("NaN")));
    labels.length = 0;
    drawPilotHud(ctx, frame(), {...data, motion: {groundSpeed: 25, verticalSpeed: -2.5}},
      {...hud, template, units: "metric", metricSpeedUnit: "km/h"});
    assert.ok(labels.includes(template === "minimal" ? "GS 90 KM/H" : "GS KM/H"));
    assert.ok(labels.includes("VS -2.5 M/S"));
    labels.length = 0;
    drawPilotHud(ctx, frame(), data, {...hud, template, opacity: 0});
    assert.deepEqual(labels, []);
  }
});

test("pilot traffic excludes own aircraft and stale tracks, retains physical scale and clears on removal", () => {
  const view = Object.create(PilotView.prototype);
  const entities = new Set();
  Object.assign(view, {
    sample,
    traffic: new Map(),
    options: {assetBaseUrl: "https://example.test/"},
    viewer: {
      entities: {
        add(e) {
          entities.add(e);
          return e;
        },
        remove(e) {
          entities.delete(e);
        },
      },
      scene: {requestRender() {}},
    },
  });
  const aircraft = {...sample, model: {...presentationDefaults, scale: 2}};
  view.setTraffic([aircraft, {...aircraft, id: "another"}, {...aircraft, id: "old", stale: true}]);
  assert.equal(entities.size, 1);
  const {model} = view.traffic.get("another");
  assert.equal(model.scale.getValue(), 2);
  assert.equal(model.minimumPixelSize, undefined);
  view.setTraffic([{...aircraft, id: "another", attitude: {...level, roll: 10}}]);
  assert.equal(view.traffic.get("another").model, model);
  view.setTraffic([]);
  assert.equal(entities.size, 0);
});

test("pilot never falls back to the gimbal and removes invalid or stale pose history", () => {
  const view = Object.create(PilotView.prototype);
  const reports = [];
  Object.assign(view, {
    motion: new PilotMotionState(),
    settings: resolvePilotSettings(),
    options: {onStatus: (s) => reports.push(s)},
    zoom: 1,
    traffic: new Map(),
    root: {},
    context: {clearRect() {}},
    notice: {style: {}},
    viewer: {
      camera: {
        frustum: {},
        setView(v) {
          this.pose = v;
        },
      },
      canvas: {clientWidth: 800, clientHeight: 450},
      scene: {requestRender() {}},
    },
  });
  view.setSample({
    ...sample,
    sensor: {heading: 270, pitch: -90, roll: 45},
    fov: {horizontal: 1, vertical: 0.5},
  });
  view.update(1);
  equalVector(view.viewer.camera.pose.orientation.direction, Cartesian3.UNIT_Z);
  assert.equal(view.timestamp, sample.timestamp);
  view.setSample({...sample, timing: "raw"});
  view.update(1.5);
  view.setSample({...sample, stale: true, attitude: null});
  view.update(2);
  assert.equal(reports.at(-1), "Stale telemetry");
  assert.ok(view.frame);
  view.setSample({...sample, timing: "raw", attitude: {...level, heading: 90}});
  view.update(2.5);
  equalVector(view.frame.direction, Cartesian3.UNIT_Y);
  view.setSample({...sample, position: {...sample.position, reference: "unknown"}});
  assert.equal(reports.at(-1), "Altitude reference unavailable");
  view.setSample({...sample, attitude: null});
  assert.equal(view.frame, undefined);
  view.setSample({...sample, position: {...sample.position, height: -3, reference: "msl"}});
  assert.equal(reports.at(-1), "MSL height reference unavailable");
  view.geoid = () => -10;
  view.geoidReady();
  view.update(3);
  epsilon(view.frame.location.height, -13);
  view.setSample({...sample, id: "b:258", stale: true});
  assert.equal(view.timestamp, null);
  assert.equal(view.frame, undefined);
  view.resetSource();
  assert.equal(view.timestamp, null);
});

test("ground motion modes preserve measured airspeed and use a coherent flight vector", () => {
  const {hud} = resolvePilotSettings({hud: {speedSource: "GS"}});
  assert.equal(hud.motionSource, "auto");
  const calculatedMotion = {groundSpeed: 50, northVelocity: 50, eastVelocity: 0, verticalSpeed: 2};
  const motion = {groundSpeed: 0, northVelocity: -42, indicatedAirspeed: 38};
  const data = {motion, calculatedMotion};
  const auto = instruments(data, hud);
  epsilon(auto.speed, 50 * 3600 / 1852);
  epsilon(auto.vertical, 120 / 0.3048);
  assert.ok(flightPath(frame(), auto.motion));
  assert.equal(auto.motion.northVelocity, 50);
  assert.equal(auto.motion.estimatedSpeed, true);
  assert.equal(auto.motion.estimatedClimb, true);
  const reported = instruments(data, {...hud, motionSource: "reported"});
  assert.equal(reported.speed, 0);
  assert.equal(reported.vertical, undefined);
  assert.equal(flightPath(frame(), reported.motion), undefined);
  assert.equal(instruments({motion}, {...hud, motionSource: "calculated"}).speed, undefined);
  epsilon(instruments(data, {...hud, motionSource: "calculated", speedSource: "IAS"}).speed, 38 * 3600 / 1852);
  assert.equal(instruments(data, {...hud, speedSource: "TAS"}).speed, undefined);
  const preferred = instruments({...data, motion: {groundSpeed: 30, verticalSpeed: -1}}, hud);
  assert.equal(preferred.motion.groundSpeed, 30);
  assert.equal(preferred.motion.verticalSpeed, -1);
  const quiet = instruments({motion: {groundSpeed: 0, verticalSpeed: 0},
    calculatedMotion: {groundSpeed: 0.3, verticalSpeed: 0.2}}, hud);
  assert.equal(quiet.speed, 0);
  assert.equal(quiet.vertical, 0);
  assert.ok(pilotError(resolvePilotSettings({hud: {motionSource: "bad"}})));
});

test("only Auto honors sustained disagreement hints, without overriding airspeed or low-speed zeros", () => {
  const {hud} = resolvePilotSettings();
  const motion = {groundSpeed: 7, northVelocity: 7, eastVelocity: 0, verticalSpeed: -1, trueAirspeed: 19};
  const estimate = {
    groundSpeed: 10, northVelocity: 0, eastVelocity: 10, verticalSpeed: 2,
    preferGroundSpeed: true, preferVerticalSpeed: true, preferTrack: true,
  };
  const data = {motion, calculatedMotion: estimate};
  const auto = instruments(data, hud).motion;
  assert.deepEqual([auto.groundSpeed, auto.verticalSpeed, auto.northVelocity, auto.eastVelocity], [10, 2, 0, 10]);
  assert.ok(auto.estimatedSpeed && auto.estimatedClimb);
  assert.equal(auto.trueAirspeed, 19);
  const reported = instruments(data, {...hud, motionSource: "reported"}).motion;
  assert.deepEqual([reported.groundSpeed, reported.verticalSpeed, reported.northVelocity, reported.eastVelocity],
    [7, -1, 7, 0]);
  const invalid = instruments({...data, calculatedMotion: {...estimate, groundSpeed: NaN, eastVelocity: null}}, hud).motion;
  assert.deepEqual([invalid.groundSpeed, invalid.northVelocity, invalid.eastVelocity], [7, 7, 0]);
  const zero = instruments({
    motion: {groundSpeed: 0, verticalSpeed: 0, northVelocity: 0, eastVelocity: 0},
    calculatedMotion: {...estimate, groundSpeed: 1, verticalSpeed: 1, eastVelocity: 1},
  }, hud).motion;
  assert.equal(zero.groundSpeed, 0);
  assert.equal(zero.verticalSpeed, 0);
  assert.equal(zero.eastVelocity, 0);
});

test("Auto selects available airspeed independently of reported and estimated ground motion", () => {
  const {hud} = resolvePilotSettings({hud: {units: "metric", metricSpeedUnit: "km/h"}});
  const data = {motion: {indicatedAirspeed: 30, trueAirspeed: 35, groundSpeed: 20},
    calculatedMotion: {groundSpeed: 25, preferGroundSpeed: true}};
  const v = instruments(data, hud);
  assert.equal(v.speedSource, "IAS");
  assert.equal(v.speed, 108);
  assert.equal(v.secondaryGS, 90);
  assert.equal(instruments(data, {...hud, motionSource: "reported"}).secondaryGS, 72);
  assert.equal(instruments(data, {...hud, secondaryGS: false}).secondaryGS, undefined);
  assert.equal(instruments({motion: {...data.motion, indicatedAirspeed: 0}}, hud).speed, 0);
  const tas = instruments({motion: {...data.motion, indicatedAirspeed: NaN}}, hud);
  assert.equal(tas.speedSource, "TAS");
  assert.equal(tas.speed, 126);
  const gs = instruments({...data, motion: {}}, hud);
  assert.equal(gs.speedSource, "GS");
  assert.equal(gs.speed, 90);
  assert.equal(gs.secondaryGS, undefined);
  const labels = [];
  const ctx = new Proxy(
    {fillText: text => labels.push(text), createLinearGradient: () => ({addColorStop() {}})},
    {get: (o, key) => o[key] ?? (() => {})},
  );
  for (const template of ["flight", "classic", "minimal"]) {
    const draw = patch => {
      labels.length = 0;
      drawPilotHud(ctx, frame(), data, {...hud, template, ...patch});
      return labels.filter(s => s.startsWith("GS"));
    };
    assert.deepEqual(draw({}), ["GS≈ 90 KM/H"]);
    assert.ok(labels.includes(template === "minimal" ? "IAS 108 KM/H" : "IAS KM/H"));
    assert.deepEqual(draw({secondaryGS: false}), []);
    assert.deepEqual(draw({speed: false}), []);
    assert.equal(draw({speedSource: "GS"}).length, 1);
  }
});
