import {
  Cartesian3,
  ConstantPositionProperty,
  ConstantProperty,
  ModelGraphics,
  EllipsoidTerrainProvider,
  Math as CesiumMath,
  PerspectiveFrustum,
  Quaternion,
  type Entity,
} from "cesium";
import {CesiumEnvironment, type EnvironmentOptions} from "./CesiumEnvironment.js";
import {modelOrientation} from "./orientation.mjs";
import {modelUrl} from "./models.mjs";
import {
  aircraftPose,
  cameraFrame,
  PilotMotionState,
  validAttitude,
  type AircraftPose,
  type CameraFrame,
  type PilotSample,
} from "./pilotCamera.js";
import {
  resolvePilotSettings,
  validatePilotSettings,
  type PilotConfig,
  type PilotSettings,
} from "./pilotSettings.js";
import {drawPilotHud} from "./pilotHud.js";
import type {ModelConfig, Platform} from "./types.js";

export * from "./pilotSettings.js";
export type {PilotSample, PilotMotion, PilotEstimate} from "./pilotCamera.js";

export interface PilotViewOptions extends EnvironmentOptions {
  config?: PilotConfig;
  onStatus?: (message: string) => void;
  onZoom?: (factor: number) => void;
  targetFrameRate?: number;
}

type Traffic = Pick<Platform, "id" | "position" | "attitude" | "stale"> & {model: ModelConfig};

/** Independent first-person viewer. The host selects the aircraft and drives the timeline. */
export class PilotView extends CesiumEnvironment<PilotViewOptions> {
  private readonly context: CanvasRenderingContext2D;
  private readonly notice: HTMLDivElement;
  private readonly root: HTMLDivElement;
  private readonly motion = new PilotMotionState();
  private readonly removeTick: () => void;
  private readonly removeDraw: () => void;
  private readonly traffic = new Map<string, Entity>();
  private trafficData: Traffic[] = [];
  private settings: PilotSettings;
  private sample?: PilotSample;
  private rendered?: AircraftPose;
  private frame?: CameraFrame;
  private dirty = true;
  private zoom = 1;
  private suspended = false;
  private status = "";

  constructor(container: HTMLElement, options: PilotViewOptions) {
    const config = resolvePilotSettings(options.config);
    validatePilotSettings(config);
    if (
      options.targetFrameRate !== undefined &&
      !(Number.isFinite(options.targetFrameRate) && options.targetFrameRate > 0)
    )
      throw new RangeError("Target frame rate must be positive.");
    const doc = container.ownerDocument;
    const root = doc.createElement("div");
    root.style.cssText = "position:relative;width:100%;height:100%;overflow:hidden;background:#101b24";
    const overlay = doc.createElement("canvas");
    const ctx = overlay.getContext("2d");
    if (!ctx) throw new Error("Pilot View requires Canvas 2D.");
    container.appendChild(root);
    try {
      super(root, options, false);
    } catch (error) {
      root.remove();
      throw error;
    }
    this.root = root;
    this.settings = config;
    this.context = ctx;
    this.notice = doc.createElement("div");
    this.notice.setAttribute("role", "status");
    this.notice.style.cssText =
      "position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;color:#ffda95;font:600 13px system-ui;text-shadow:0 1px 4px #000";
    overlay.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
    overlay.setAttribute("aria-hidden", "true");
    root.append(overlay, this.notice);
    const viewer = this.viewer;
    if (options.targetFrameRate) viewer.targetFrameRate = options.targetFrameRate;
    viewer.scene.screenSpaceCameraController.enableInputs = false;
    viewer.scene.screenSpaceCameraController.enableCollisionDetection = false;
    viewer.camera.frustum = new PerspectiveFrustum({near: 0.25, far: 50000000, fov: 1, aspectRatio: 1});
    viewer.canvas.addEventListener("wheel", this.wheel, {passive: false});
    this.removeTick = viewer.scene.preUpdate.addEventListener(() => this.update(performance.now()));
    this.removeDraw = viewer.scene.postRender.addEventListener(() => this.draw());
    this.report("Waiting for aircraft telemetry");
  }

  get zoomFactor() {
    return this.zoom;
  }
  get timestamp() {
    return this.sample?.timestamp ?? null;
  }
  get configuration() {
    return resolvePilotSettings(this.settings);
  }

  /** Replace the resolved configuration. Invalid edits leave the current drawing intact. */
  configure(config: PilotConfig) {
    const next = resolvePilotSettings(config);
    validatePilotSettings(next);
    this.settings = next;
    this.invalidate();
  }

  setZoom(factor: number) {
    if (!Number.isFinite(factor) || factor <= 0) throw new RangeError("Zoom must be positive.");
    this.zoom = Math.max(0.25, Math.min(16, factor));
    this.invalidate();
    this.options.onZoom?.(this.zoom);
  }

  private wheel = (event: WheelEvent) => {
    event.preventDefault();
    const pixels =
      event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.root.clientHeight : 1);
    this.setZoom(this.zoom * Math.exp(-CesiumMath.clamp(pixels, -300, 300) * 0.002));
  };

  private report(message: string) {
    if (message === this.status) return;
    this.status = message;
    this.notice.textContent = message;
    this.notice.style.background = this.frame ? "transparent" : "#101b24";
    this.notice.style.alignItems = this.frame ? "end" : "center";
    this.notice.style.paddingBottom = this.frame ? "28px" : "";
    this.options.onStatus?.(message);
  }

  private invalidate() {
    this.dirty = true;
    if (!this.destroyed && !this.suspended) this.viewer.scene.requestRender();
  }

  private clearPose(message: string) {
    this.motion.clear();
    this.frame = this.rendered = undefined;
    this.context.clearRect(0, 0, this.root.clientWidth, this.root.clientHeight);
    this.report(message);
    this.invalidate();
  }

  resetSource() {
    this.sample = undefined;
    this.clearPose("Waiting for aircraft telemetry");
    this.setTraffic([]);
  }

  setSample(input: PilotSample) {
    if (this.destroyed) return;
    const changed = this.sample?.id !== input.id || this.sample.generation !== input.generation;
    if (changed || input.discontinuity) {
      this.sample = undefined;
      this.clearPose("Waiting for aircraft telemetry");
    }
    if (changed) this.setTraffic([]);
    if (input.stale) {
      this.motion.clear();
      if (this.sample) this.sample = {...this.sample, stale: true};
      this.report("Stale telemetry");
      this.invalidate();
      return;
    }
    // Decoders can reuse their objects. Take ownership of this presentation sample.
    this.sample = {
      ...input,
      position: input.position && {...input.position},
      attitude: input.attitude && {...input.attitude},
      motion: {...input.motion},
      calculatedMotion: input.calculatedMotion && {...input.calculatedMotion},
    };
    const reference = input.position?.reference;
    if (reference !== undefined && reference !== "msl" && reference !== "ellipsoid") {
      this.clearPose("Altitude reference unavailable");
      return;
    }
    const position = this.worldPosition(input.position);
    if (!position) {
      this.clearPose(
        input.position?.reference === "msl" && !this.geoid
          ? "MSL height reference unavailable"
          : "Position or altitude unavailable",
      );
      return;
    }
    if (!validAttitude(input.attitude)) {
      this.clearPose("Aircraft attitude unavailable");
      return;
    }
    this.motion.receive(this.sample, aircraftPose(position, input.attitude));
    this.invalidate();
  }

  /** Replace the optional set of other aircraft. Never force distant models to a minimum size. */
  setTraffic(aircraft: Traffic[]) {
    if (this.destroyed) return;
    this.trafficData = aircraft.slice();
    const current = new Set<string>();
    for (const item of aircraft) {
      if (
        item.id === this.sample?.id ||
        item.stale ||
        item.model.visible === false ||
        !validAttitude(item.attitude)
      )
        continue;
      const position = this.worldPosition(item.position);
      if (!position) continue;
      current.add(item.id);
      const {model} = item;
      const entity = this.traffic.get(item.id) ?? this.viewer.entities.add({});
      const orientation = modelOrientation(position, item.attitude, {
        heading: model.headingOffset,
        pitch: model.pitchOffset,
        roll: model.rollOffset,
      });
      if (entity.position instanceof ConstantPositionProperty) entity.position.setValue(position);
      else entity.position = new ConstantPositionProperty(position);
      if (entity.orientation instanceof ConstantProperty) entity.orientation.setValue(orientation);
      else entity.orientation = new ConstantProperty(orientation);
      const uri = modelUrl(model, this.options.assetBaseUrl);
      if (
        !entity.model ||
        entity.model.uri?.getValue() !== uri ||
        entity.model.scale?.getValue() !== model.scale
      )
        entity.model = new ModelGraphics({uri, scale: model.scale});
      this.traffic.set(item.id, entity);
    }
    for (const [id, entity] of this.traffic)
      if (!current.has(id)) {
        this.viewer.entities.remove(entity);
        this.traffic.delete(id);
      }
    this.invalidate();
  }

  protected geoidReady() {
    if (this.sample?.position?.reference === "msl" && !this.sample.stale) this.setSample(this.sample);
    this.setTraffic(this.trafficData);
    this.invalidate();
  }

  protected refreshSurface() {
    this.invalidate();
  }

  private update(now: number) {
    const {clientWidth: w, clientHeight: h} = this.viewer.canvas;
    if (this.suspended || !this.sample || !w || !h) return;
    const pose = this.sample.stale ? this.rendered : this.motion.advance(now, this.settings.smoothingMs);
    if (!pose) return;
    if (
      !this.dirty &&
      this.frame?.width === w &&
      this.frame.height === h &&
      this.rendered &&
      Cartesian3.equals(this.rendered.position, pose.position) &&
      Quaternion.equals(this.rendered.orientation, pose.orientation)
    )
      return;
    this.dirty = false;
    this.rendered = pose;
    const frame = (this.frame = cameraFrame(pose, this.settings, this.zoom, w, h));
    const {camera, scene} = this.viewer;
    camera.setView({destination: frame.position, orientation: {direction: frame.direction, up: frame.up}});
    const frustum = camera.frustum as PerspectiveFrustum;
    frustum.aspectRatio = frame.aspectRatio;
    frustum.fov = frame.fov;
    scene.requestRender();
  }

  private draw() {
    const frame = this.frame;
    if (!frame || !this.sample || this.suspended) return;
    const ctx = this.context,
      canvas = ctx.canvas;
    const ratio = this.root.ownerDocument.defaultView?.devicePixelRatio || 1;
    const width = Math.round(frame.width * ratio),
      height = Math.round(frame.height * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(width / frame.width, 0, 0, height / frame.height, 0, 0);
    if (this.sample.stale) {
      ctx.clearRect(0, 0, frame.width, frame.height);
      return;
    }
    const {location} = frame;
    const terrain =
      this.viewer.terrainProvider instanceof EllipsoidTerrainProvider || this.googlePhotorealistic
        ? undefined
        : this.viewer.scene.globe.getHeight(location);
    const below =
      !this.googlePhotorealistic &&
      (terrain != null
        ? location.height < terrain
        : this.viewer.terrainProvider instanceof EllipsoidTerrainProvider && location.height < 0);
    this.report(below ? "Aircraft below displayed surface" : "");
    const offset = this.geoid?.(
      CesiumMath.toDegrees(location.latitude),
      CesiumMath.toDegrees(location.longitude),
    );
    drawPilotHud(
      ctx,
      frame,
      {
        motion: this.sample.motion ?? {},
        calculatedMotion: this.sample.calculatedMotion,
        msl: offset == null ? undefined : location.height - offset,
        agl: terrain == null ? undefined : location.height - terrain,
      },
      this.settings.hud,
    );
  }

  resize() {
    if (this.destroyed || !this.root.clientWidth || !this.root.clientHeight) return;
    this.viewer.resize();
    this.invalidate();
  }

  suspend() {
    if (this.destroyed || this.suspended) return;
    this.suspended = true;
    this.viewer.useDefaultRenderLoop = false;
  }

  resume() {
    if (this.destroyed || !this.suspended) return;
    this.suspended = false;
    this.viewer.useDefaultRenderLoop = true;
    this.resize();
  }

  destroy() {
    if (this.destroyed) return;
    this.removeTick();
    this.removeDraw();
    this.viewer.canvas.removeEventListener("wheel", this.wheel);
    this.traffic.clear();
    this.trafficData = [];
    super.destroy();
    this.root.remove();
  }
}
