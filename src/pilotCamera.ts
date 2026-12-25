import {Cartesian3, Cartographic, Matrix3, Matrix4, Quaternion, Transforms} from "cesium";
import type {Attitude, Position} from "./types.js";
import {sceneAxes} from "./math.mjs";
import {smoothPlatformPose} from "./platformMotion.mjs";
import type {PilotSettings} from "./pilotSettings.js";

export interface PilotMotion {
  /** Meters per second. Supply only fresh, compatible components. */
  groundSpeed?: number | null;
  trueAirspeed?: number | null;
  indicatedAirspeed?: number | null;
  verticalSpeed?: number | null;
  northVelocity?: number | null;
  eastVelocity?: number | null;
}

/** Host comparisons against synchronized motion history. Only Auto uses these hints. */
export interface PilotEstimate extends PilotMotion {
  preferGroundSpeed?: boolean;
  preferVerticalSpeed?: boolean;
  preferTrack?: boolean;
}

export interface PilotSample {
  /** Unique live platform and PID identifier, opaque to the renderer. */
  id: string;
  generation?: string;
  timestamp: string | null;
  position: Position | null;
  attitude: Attitude | null;
  motion?: PilotMotion;
  /** Position-derived motion in m/s for the same timestamp and source. */
  calculatedMotion?: PilotEstimate;
  timing: "display" | "raw";
  paused?: boolean;
  stale?: boolean;
  /** Set on seek, loop, rate change or another timeline discontinuity. */
  discontinuity?: boolean;
}

export interface AircraftPose {
  position: Cartesian3;
  orientation: Quaternion;
}
const column = (m: Matrix3, i: number) => Matrix3.getColumn(m, i, new Cartesian3());
const transform = (m: Matrix3, v: Cartesian3) => Matrix3.multiplyByVector(m, v, new Cartesian3());
const localFrame = (position: Cartesian3) =>
  Matrix4.getMatrix3(Transforms.eastNorthUpToFixedFrame(position), new Matrix3());

/** World-space body frame, with forward, right and down as its three columns. */
export function aircraftPose(position: Cartesian3, attitude: Attitude): AircraftPose {
  const axes = sceneAxes(attitude);
  const local = Matrix3.fromColumnMajorArray([...axes.forward, ...axes.right, ...axes.up.map((x) => -x)]);
  const world = Matrix3.multiply(localFrame(position), local, new Matrix3());
  return {position, orientation: Quaternion.fromRotationMatrix(world)};
}

export function validAttitude(value: Attitude | null): value is Attitude {
  return (
    !!value &&
    [value.heading, value.pitch, value.roll].every(Number.isFinite) &&
    value.heading >= 0 &&
    value.heading <= 360 &&
    Math.abs(value.pitch) <= 90 &&
    Math.abs(value.roll) <= 180
  );
}

/** No filtering of display samples. The host owns PTS, hold policy and expiry. */
export class PilotMotionState {
  private previous?: AircraftPose;
  private target?: AircraftPose;
  private sample?: PilotSample;
  private lastTime?: number;

  clear() {
    this.previous = undefined;
    this.target = undefined;
    this.sample = undefined;
    this.lastTime = undefined;
  }

  receive(sample: PilotSample, target: AircraftPose) {
    const old = this.sample;
    if (
      old?.id !== sample.id ||
      old.generation !== sample.generation ||
      old.timing !== sample.timing ||
      sample.discontinuity ||
      sample.paused ||
      old.paused ||
      old.stale
    )
      this.clear();
    this.target = target;
    this.sample = sample;
  }

  advance(now: number, smoothingMs: number) {
    if (!this.sample || !this.target) return;
    const dt = (now - (this.lastTime ?? now)) / 1000;
    this.lastTime = now;
    const direct = this.sample.timing !== "raw" || this.sample.paused;
    const pose = direct
      ? this.target
      : (smoothPlatformPose(this.previous, this.target, dt, smoothingMs / 1000) as AircraftPose);
    this.previous = pose;
    return pose;
  }
}

/** Recompute the local level basis at the displayed position, including during easing. */
export function cameraFrame(
  pose: AircraftPose,
  settings: PilotSettings,
  zoom: number,
  width: number,
  height: number,
) {
  const {mount, lens} = settings;
  const body = Matrix3.fromQuaternion(pose.orientation);
  const translation = transform(body, new Cartesian3(mount.forward, mount.right, mount.down));
  const position = Cartesian3.add(pose.position, translation, new Cartesian3());
  // sceneAxes is expressed in ENU. Convert to aircraft forward/right/down before composition.
  const mounted = sceneAxes({heading: mount.yaw, pitch: mount.pitch, roll: mount.roll});
  const apply = ([east, north, up]: number[]) => transform(body, new Cartesian3(north, east, -up));
  const direction = apply(mounted.forward),
    up = apply(mounted.up),
    right = apply(mounted.right);
  const level = localFrame(pose.position);
  const east = column(level, 0),
    north = column(level, 1),
    vertical = column(level, 2);
  const nose = column(body, 0),
    wing = column(body, 1),
    down = column(body, 2);
  const heading = Math.atan2(Cartesian3.dot(nose, east), Cartesian3.dot(nose, north));
  const roll = Math.atan2(-Cartesian3.dot(wing, vertical), -Cartesian3.dot(down, vertical));
  const aspectRatio = width / height;
  const tanHalfX = lens.imageWidth / (2 * lens.focalLength * zoom);
  const fov = 2 * Math.atan(tanHalfX / Math.min(1, aspectRatio));
  const focalPixels = width / (2 * tanHalfX);
  const location = Cartographic.fromCartesian(pose.position);
  return {
    position,
    direction,
    up,
    right,
    nose,
    east,
    north,
    vertical,
    heading,
    roll,
    location,
    width,
    height,
    fov,
    aspectRatio,
    focalPixels,
  };
}
export type CameraFrame = ReturnType<typeof cameraFrame>;

export function projectDirection(frame: CameraFrame, v: Cartesian3) {
  const depth = Cartesian3.dot(frame.direction, v);
  if (depth <= 1e-6) return;
  const k = frame.focalPixels / depth;
  return {
    x: frame.width / 2 + k * Cartesian3.dot(frame.right, v),
    y: frame.height / 2 - k * Cartesian3.dot(frame.up, v),
  };
}

/** A tangent on the circle of constant local elevation, projected through the active lens. */
export function pitchMark(frame: CameraFrame, degrees: number) {
  const {east, north, vertical, direction, right} = frame;
  const bearing = Math.atan2(Cartesian3.dot(direction, east), Cartesian3.dot(direction, north));
  const pitch = (degrees * Math.PI) / 180;
  const v = Cartesian3.multiplyByScalar(vertical, Math.sin(pitch), new Cartesian3());
  const add = (axis: Cartesian3, weight: number) =>
    Cartesian3.add(v, Cartesian3.multiplyByScalar(axis, weight, new Cartesian3()), v);
  add(east, Math.sin(bearing) * Math.cos(pitch));
  add(north, Math.cos(bearing) * Math.cos(pitch));
  const p = projectDirection(frame, v);
  if (!p) return;
  const tangent = Cartesian3.cross(v, vertical, new Cartesian3());
  return {...p, angle: Math.atan2(-Cartesian3.dot(frame.up, tangent), Cartesian3.dot(right, tangent))};
}

export function flightPath(frame: CameraFrame, motion: PilotMotion) {
  const {eastVelocity: e, northVelocity: n, verticalSpeed: u} = motion;
  if (e == null || n == null || u == null || ![e, n, u].every(Number.isFinite) || Math.hypot(e, n, u) < 0.5)
    return;
  const velocity = Cartesian3.multiplyByScalar(frame.east, e, new Cartesian3());
  for (const [axis, speed] of [
    [frame.north, n],
    [frame.vertical, u],
  ] as const)
    Cartesian3.add(velocity, Cartesian3.multiplyByScalar(axis, speed, new Cartesian3()), velocity);
  return projectDirection(frame, velocity);
}
