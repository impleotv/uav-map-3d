import { VmtiSourceControl, type VmtiSourceTheme } from "./geo-core/vmtiControl.js";
import { selectedVmtiSources, vmtiAppearance, type VmtiSourceConfig } from "./geo-core/vmtiSources.js";
import {
  Viewer, Cartesian3, Cartographic, Matrix4, Transforms, Quaternion,
  Cartesian2, Color, ColorMaterialProperty, ArcType, ConstantPositionProperty, ConstantProperty, CallbackProperty, Entity, PolygonHierarchy,
  UrlTemplateImageryProvider, CesiumTerrainProvider, EllipsoidTerrainProvider,
  Ellipsoid, Ray, IntersectionTests, PerspectiveFrustum,
  HeadingPitchRange, Math as CesiumMath, buildModuleUrl,
  GeographicTilingScheme, WebMercatorTilingScheme, Model,
  IonResource, IonImageryProvider, IonWorldImageryStyle, Cesium3DTileset, PolylineDashMaterialProperty,
} from "cesium";
import { readDiagnostics } from "./geoDiagnostics.js";
import { DecodedPlatform, type DecodedPlatformUpdate } from "./decodedPlatform.js";
import { HistoryLayer } from "./HistoryLayer.js";
import type { GeoCoordinate, GeoHeatmapPoint, GeoHistory, HistoryOptions, PlatformHistoryUpdate } from "./geoPresentation.js";
import { GroundOverlay } from "./GroundOverlay.js";
import { RegistrationLegend } from "./RegistrationLegend.js";
import { copySnapshot, mergeGeoVmti, validateOptions } from "./geoPresentation.js";
import type { GeoVmtiOptions, GeoRegistrationChangeDetail, GeoRegistrationBranchesDetail,
  GeoPresentationModel, GroundOverlayOptions, GeoRegistrationOptions, GeoRegistrationSettings } from "./geoPresentation.js";
import { sensorGroundGeometry, groundOutlineSegments } from "./ground.mjs";
import { sceneAxes } from "./math.mjs";
import { modelUrl, presentationDefaults, presentationName } from "./models.mjs";
import { modelOrientation } from "./orientation.mjs";
import { normalizeFrustumStyle } from "./frustumStyle.mjs";
import { sceneBounds, framingRange } from "./framing.mjs";
import { sensorViewPosition, groundReferenceFromRange } from "./sensorView.mjs";
import { interpolateAxes, sensorZoom, sensorLens, smoothSensorCamera } from "./sensorCamera.mjs";
import { smoothPlatformPose } from "./platformMotion.mjs";
import { smoothGroundGeometry, equalGroundGeometry } from "./groundMotion.mjs";
import { readGeoidGrid } from "./geoid.mjs";
import { VideoLayer } from "./VideoLayer.mjs";
import type { VideoCamera, VideoOrientation, VideoOverlayOptions, VideoOverlayFrame } from "./types.js";
import { TargetLayer } from "./TargetLayer.mjs";
import { normalizeTargetStyle, targetCrosshairImage } from "./targetStyle.mjs";
import { normalizeVmtiStyle } from "./vmtiStyle.mjs";
import type { VmtiFrameReport, Platform, ModelConfig, SceneOptions, MapConfig, CameraMode, Position, GroundPosition, FrustumStyle, LineStyle, VmtiStyle } from "./types.js";

type PlatformPose = {position: Cartesian3; orientation?: Quaternion};
type GroundGeometry = {center?: Cartesian3; corners: (Cartesian3 | undefined)[]};
type Entry = { video?:VideoLayer; history?:HistoryLayer; decoded?:DecodedPlatform; measurementKey?:string; registrationKey?: string; branchKey?: string; overlay?: GroundOverlay; data: Platform; config: Omit<ModelConfig, "vmtiStyle"> & {vmtiStyle?: VmtiStyle}; model: Entity; graphics: Entity[]; lines: Cartesian3[][]; rays?: Cartesian3[][]; pose?: PlatformPose; targetOrientation?: Quaternion; ground?: GroundGeometry; targetGround?: GroundGeometry; projectGround?: (point: Cartesian3) => Cartesian3; footprint?: Cartesian3[]; targetPoint?: Cartesian3; sensor?: { direction: Cartesian3; up: Cartesian3; right: Cartesian3 }; position?: Cartesian3; sensorPosition?: Cartesian3 };
const defaults = presentationDefaults as Entry["config"];
const radians = CesiumMath.toRadians;

export class Scene {
  readonly viewer: Viewer;
  private platforms = new Map<string, Entry>();
  private selected: string | null = null;
  private mode: CameraMode = "orbit";
  private sensorZoomFactor = 1;
  private sensorCamera?: ReturnType<typeof smoothSensorCamera>;
  private sensorCameraId: string | null = null;
  private sensorCameraTime = 0;
  private cameraTimestamp: string | null = null;
  get sensorCameraTimestamp() { return this.cameraTimestamp; }
  private platformUpdateTime = 0;
  private sensorWheel = (event: WheelEvent) => {
    if (this.mode !== "sensor") return;
    event.preventDefault();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.viewer.canvas.clientHeight : 1);
    this.zoomSensor(Math.exp(-Math.max(-300, Math.min(300, pixels)) * 0.002));
  };
  private destroyed = false;
  private mapGeneration = 0;
  private osmBuildings?: Cesium3DTileset;
  private googlePhotorealistic?: Cesium3DTileset;
  private initialFramed = false;
  private geoid: ((lat: number, lon: number) => number) | null = null;
  private removeCameraListener: () => void;
  private removeSelectionListener: () => void;
  private removeTerrainListener: () => void;
  private removePrimitiveListener: () => void;
  private modelChecks = new Map<string, "loading" | "valid" | "failed">();
  private options: SceneOptions;
  private frustumStyle: FrustumStyle = normalizeFrustumStyle();
  private targets?: TargetLayer;
  private decodedSources=false;
  private control?: VmtiSourceControl;
  private unmountVmti?: () => void;
  private get sourceControl() {
    return this.control ??= new VmtiSourceControl(event => {
      this.setVmtiSourceConfig(event.platformId,event.config);
      this.options.onVmtiSourceChange?.(event);
    });
  }

  getVmtiSourceState(id:string) { return this.sourceControl.get(id); }

  setVmtiSourceConfig(id:string, config:VmtiSourceConfig) {
    this.sourceControl.configure(id,config);
    const entry=this.platforms.get(id);
    if (entry) {
      if (entry.decoded) this.enableDecodedSources(entry);
      this.syncOverlay(entry);
      this.renderTargets(entry);
      this.viewer.scene.requestRender();
    }
  }

  setVmtiSourceTheme(theme?: VmtiSourceTheme) {
    this.sourceControl.setTheme(theme);
  }

  mountVmtiSourceControl(host:HTMLElement, platformId?:string) {
    return this.sourceControl.mount(host,platformId);
  }

  private enableDecodedSources(entry: Entry) {
    if (!entry.decoded || !entry.overlay) return;
    const {id,name}=entry.data;
    entry.data.vmtiReports=entry.decoded.reports;
    this.sourceControl.update(id,name,entry.decoded.reports.map(r=>r.source));
    entry.overlay.singleVmti ??= {centroids:true,boundingBoxes:true,boundaries:true};
  }

  setVmtiSourceControlEnabled(enabled:boolean) {
    this.decodedSources=enabled;
    if (enabled) for (const entry of this.platforms.values()) {
      if (entry.decoded) {this.enableDecodedSources(entry);this.render(entry);}
    }
    this.unmountVmti?.();
    this.unmountVmti=undefined;
    if (!enabled) return;
    const host=document.createElement("div");
    host.style.cssText="position:absolute;left:50%;top:8px;transform:translateX(-50%);max-width:80%;z-index:2";
    this.viewer.container.appendChild(host);
    const cleanup=this.mountVmtiSourceControl(host);
    this.unmountVmti=()=>{cleanup();host.remove();};
  }
  private amendIndex = -1;
  private legend?: RegistrationLegend;

  constructor(container: HTMLElement, options: SceneOptions) {
    this.options = options;
    (buildModuleUrl as typeof buildModuleUrl & {setBaseUrl(url: string): void}).setBaseUrl(options.cesiumBaseUrl);
    this.viewer = new Viewer(container, {
      baseLayer: false, baseLayerPicker: false, geocoder: false, animation: false,
      timeline: false, homeButton: false, navigationHelpButton: false,
      sceneModePicker: false, fullscreenButton: false, selectionIndicator: true,
      infoBox: false, requestRenderMode: true, maximumRenderTimeChange: Infinity,
      terrainProvider: new EllipsoidTerrainProvider(), shouldAnimate: false,
    });
    this.viewer.scene.globe.depthTestAgainstTerrain = true;
    this.targets = new TargetLayer(this.viewer,options.onVmtiSelect,options.onCorrespondenceSelect);
    this.viewer.canvas.addEventListener("wheel", this.sensorWheel, {passive:false});
    this.viewer.scene.globe.baseColor = Color.fromCssColorString("#273f4b");
    this.removeCameraListener = this.viewer.scene.preUpdate.addEventListener(() => {
      const mark=this.options.onVideoStage;
      mark?.("preUpdate");
      this.options.onBeforeVideoUpdate?.();
      mark?.("video");
      this.updatePlatforms();
      mark?.("targets");
      this.updateCamera();
      mark?.("camera");
    });
    this.removePrimitiveListener = this.viewer.scene.primitives.primitiveAdded.addEventListener(primitive => {
      if (primitive instanceof Model) primitive.errorEvent.addEventListener(error => {
        this.error(`Model resource could not load: ${error.message}`);
      });
    });
    this.removeTerrainListener = this.viewer.scene.globe.tileLoadProgressEvent.addEventListener(count => {
      if (count === 0 && !(this.viewer.terrainProvider instanceof EllipsoidTerrainProvider)) {
        this.targets?.invalidateSurface();
        for (const entry of this.platforms.values()) {
          entry.video?.refreshSurface();
          this.syncHistory(entry,true);
          this.render(entry);
        }
        this.viewer.scene.requestRender();
      }
    });
    this.removeSelectionListener = this.viewer.selectedEntityChanged.addEventListener(entity => {
      const id = entity?.id?.replace(/:graphic:.*$/, "") ?? null;
      if (!id || this.platforms.has(id)) {
        const previous = this.selected ? this.platforms.get(this.selected) : undefined;
        if (previous) previous.model.show = previous.config.visible !== false && !!previous.position;
        this.selected = id;
        if (this.mode === "follow") this.setCameraMode("follow");
        options.onSelect?.(id);
      }
    });
    this.viewer.scene.renderError.addEventListener((_scene, error) => this.error(`3D rendering failed: ${error.message}`));
    void fetch(new URL("geoid/egm96_15.gtx", options.assetBaseUrl)).then(r => {
      if (!r.ok) throw new Error("Geoid grid unavailable");
      return r.arrayBuffer();
    }).then(buffer => {
      if (this.destroyed) return;
      this.geoid = readGeoidGrid(buffer);
      this.targets?.invalidateSurface();
      for (const entry of this.platforms.values()) this.render(entry);
      if (!this.initialFramed && [...this.platforms.values()].some(entry=>entry.position||entry.targetPoint)) {
        this.initialFramed = true;
        this.select(this.platforms.keys().next().value ?? null);
        this.fitAll();
      }
    }).catch(error => this.error(`${error.message}; MSL positions cannot be displayed accurately.`));
  }

  /** A provider supplies complete reported image corners, independently of estimated sensor rays. */
  configureVideoOverlay(id:string, options:VideoOverlayOptions) {
    const entry=this.platforms.get(id);
    if(!entry || this.destroyed) return;
    const opacity=options.opacity??1;
    if(!Number.isFinite(opacity)||opacity<0||opacity>1) throw new RangeError("Video opacity must be between 0 and 1");
    const edgeFeather=options.edgeFeather??0;
    if(!Number.isFinite(edgeFeather)||edgeFeather<0||edgeFeather>0.5) throw new RangeError("Video edge feather must be between 0 and 0.5");
    const active=!!entry.video?.active;
    if(!options.enabled) this.releaseVideo(entry);
    else {
      const layer=entry.video??=this.viewer.scene.primitives.add(new VideoLayer(this.viewer,id,this.options));
      layer.configure(entry.config.visible!==false && !entry.data.stale,opacity,options.corners??entry.data.frameCorners,edgeFeather);
    }
    if(active!==!!entry.video?.active) this.render(entry);
  }

  /** The image is borrowed only for the duration of the upload. */
  updateVideoFrame(id:string,frame:VideoOverlayFrame) {
    const entry=this.platforms.get(id);
    if(!entry?.video || this.destroyed) return false;
    const layer=entry.video, active=layer.active, previous=layer.surface;
    const hadReports=layer.vmtiReports!==undefined;
    const accepted=layer.setFrame(frame);
    layer.vmtiReports=accepted?frame.vmtiReports:undefined;
    layer.camera=accepted && frame.camera && frame.timestamp!=null
      ? {...frame.camera,timestamp:frame.timestamp}:undefined;
    if(active!==layer.active) this.render(entry);
    else if(accepted) {
      if(layer.surface!==previous) this.applyVideoCorners(entry);
      if(hadReports || layer.vmtiReports!==undefined) this.renderTargets(entry);
    }
    return accepted;
  }

  clearVideoFrame(id:string) {
    const entry=this.platforms.get(id);
    if(!entry?.video || this.destroyed || !entry.video.texture) return;
    entry.video.clear();
    this.render(entry);
  }

  private releaseVideo(entry:Entry) {
    if(!entry.video) return;
    this.viewer.scene.primitives.remove(entry.video);
    entry.video=undefined;
  }

  private applyVideoCorners(entry:Entry) {
    const corners=entry.video?.surface?.corners;
    if(!corners || !entry.video?.active) return;
    if(entry.ground) entry.ground={...entry.ground,corners};
    const offset=entry.overlay || !entry.ground?.center ? 0 : 1;
    if(entry.rays?.length===4+offset)
      corners.forEach((p:Cartesian3,i:number)=>{entry.rays![i+offset][1]=p;});
  }

  private error(message: string) { if (!this.destroyed) this.options.onError?.(message); }
  /** Attach a detached geographic snapshot to an existing native platform. */
  setPresentationModel(model: GeoPresentationModel) {
    if (this.destroyed) return;
    let snapshot: GeoPresentationModel;
    try { snapshot = copySnapshot(model); }
    catch (error) { this.error((error as Error).message); return; }
    const entry = this.platforms.get(snapshot.platformId);
    if (!entry) { this.error("Unknown presentation platform: " + snapshot.platformId); return; }
    entry.decoded=undefined;
    const initial = !entry.overlay;
    const overlay = entry.overlay ??= new GroundOverlay(this.viewer,snapshot.platformId);
    const hadRays=overlay.nativeRays;
    overlay.snapshot = snapshot;
    this.syncHistory(entry);
    if (initial || hadRays!==overlay.nativeRays) this.render(entry);
    else this.syncOverlay(entry);
  }

  getPresentationModel(id: string): GeoPresentationModel | undefined {
    const model = this.platforms.get(id)?.overlay?.snapshot;
    return model && structuredClone(model);
  }

  /** Geographic source with Cesium visibility, selection and style overrides applied. */
  getEffectivePresentationModel(id: string) {
    const entry=this.platforms.get(id);
    const model=entry?.overlay?.effectiveModel();
    // Before a host opts into history, keep the version 1 snapshot's original fields.
    if (model && entry?.history) model.history=entry.history.history ?? model.history;
    return model;
  }

  private syncHistory(entry:Entry,terrainChanged=false) {
    entry.history?.sync(entry.decoded ? undefined : entry.overlay?.snapshot?.history,
      entry.config.visible!==false,terrainChanged);
  }

  /** Opt into terrain history after registering the platform. Null disables it without losing data. */
  configureHistory(id:string,options:HistoryOptions|null) {
    const entry=this.platforms.get(id);
    if(!entry) return;
    const layer=entry.history ?? new HistoryLayer(this.viewer,id);
    layer.configure(options);
    entry.history=layer;
    this.syncHistory(entry);
  }

  getHistoryOptions(id:string) {
    const options=this.platforms.get(id)?.history?.options;
    return options && structuredClone(options);
  }

  getPlatformHistory(id:string):GeoHistory|undefined {
    const entry=this.platforms.get(id);
    if(!entry) return;
    if(entry.history) return entry.history.history;
    const history=entry.overlay?.snapshot?.history;
    if(!history) return;
    const result=structuredClone(history);
    if(result.path) result.path.visible=false;
    if(result.areas) result.areas.visible=false;
    if(result.heatmap) result.heatmap.visible=false;
    return result;
  }

  /** Direct collections override matching snapshot layers. Omitted layers persist. */
  updatePlatformHistory(id:string,patch:PlatformHistoryUpdate) {
    const entry=this.platforms.get(id);
    if(!entry) return;
    const layer=entry.history ?? new HistoryLayer(this.viewer,id);
    layer.update(patch);
    entry.history=layer;
    this.syncHistory(entry);
  }

  updatePlatformPath(id:string,path:GeoCoordinate[]|null) {
    this.updatePlatformHistory(id,{path});
  }

  updatePlatformArea(id:string,areas:GeoCoordinate[]|GeoCoordinate[][]|null) {
    this.updatePlatformHistory(id,{areas});
  }

  updatePlatformHeatmap(id:string,heatmap:GeoHeatmapPoint[]|null) {
    this.updatePlatformHistory(id,{heatmap});
  }

  clearPlatformHistory(id:string) {
    this.updatePlatformHistory(id,{path:[],areas:[],heatmap:[],altitudeReference:null});
  }

  /** Select geographic detections on the active view. Null returns to native targetFrame. */
  configureGeoVmti(id:string, patch:GeoVmtiOptions | null) {
    const entry=this.platforms.get(id);
    const overlay=entry?.overlay;
    if (!entry || !overlay?.snapshot) return;
    if (overlay.comparison) return this.configureGeoRegistration(id,{vmti:patch});
    const hadGeo=!!overlay.vmti;
    overlay.singleVmti=mergeGeoVmti(overlay.singleVmti,patch);
    this.syncOverlay(entry);
    if (hadGeo!==!!overlay.vmti) this.renderTargets(entry);
  }

  getGeoVmtiOptions(id:string) {
    const options=this.platforms.get(id)?.overlay?.vmti;
    return options && structuredClone(options);
  }

  clearPresentationModel(id: string) {
    const entry = this.platforms.get(id);
    if (!entry?.overlay) return;
    entry.decoded=undefined;
    entry.overlay.destroy();
    entry.overlay = undefined;
    this.resetRegistration(entry);
    this.render(entry);
  }

  /** In All mode this changes the focus without hiding the other selected branches. */
  setGeoRegistrationBranch(id: string, branchId: string) {
    const entry = this.platforms.get(id);
    if (!entry?.overlay?.snapshot) return;
    if (typeof branchId !== "string" || !branchId.trim()) throw Error("Invalid registration branch ID");
    if (entry.overlay.comparison) entry.overlay.configure({branchId});
    else entry.overlay.selection = branchId;
    this.syncOverlay(entry);
  }

  /** Opt into local comparison, or pass null to restore the original snapshot selector. */
  configureGeoRegistration(id: string, patch: GeoRegistrationOptions | null) {
    const entry = this.platforms.get(id);
    if (!entry?.overlay?.snapshot) return;
    const overlay = entry.overlay;
    const hadRays=overlay.nativeRays;
    const hadSnapshotTargets=!!overlay.vmti;
    const wasComparing=!!overlay.comparison;
    overlay.configure(patch);
    if (entry.decoded && this.amendIndex>=0 && wasComparing!==!!overlay.comparison) {
      overlay.snapshot=entry.decoded.resolve(this.amendIndex,!!overlay.comparison).model;
    }
    if (hadRays!==overlay.nativeRays) this.render(entry);
    else {
      this.syncOverlay(entry);
      if (hadSnapshotTargets!==!!overlay.vmti) this.renderTargets(entry);
    }
  }

  getGeoRegistrationOptions(id: string): GeoRegistrationSettings | undefined {
    const options=this.platforms.get(id)?.overlay?.comparison;
    return options && structuredClone(options);
  }

  /** Validated, detached diagnostic records, including hidden branches. */
  getGeoRegistrationDiagnostics(id:string) {
    const branches=this.platforms.get(id)?.overlay?.snapshot?.branches ?? [];
    return structuredClone(branches.map(readDiagnostics).filter(d=>d!==undefined));
  }

  getGeoRegistrationBranches(id: string) {
    return structuredClone(this.platforms.get(id)?.overlay?.descriptors ?? []);
  }

  private registrationEvent(type:string, detail:GeoRegistrationChangeDetail | GeoRegistrationBranchesDetail) {
    const host=this.viewer.container;
    if (!host?.dispatchEvent) return;
    const EventType=host.ownerDocument?.defaultView?.CustomEvent ?? CustomEvent;
    host.dispatchEvent(new EventType(type,{detail:structuredClone(detail),bubbles:true,composed:true}));
  }

  private notifyChange(detail:GeoRegistrationChangeDetail) {
    this.registrationEvent("uavmap:georegistration-change",detail);
    this.options.onGeoRegistrationChange?.(detail);
  }

  private notifyBranches(detail:GeoRegistrationBranchesDetail) {
    this.registrationEvent("uavmap:georegistration-branches",detail);
    this.options.onGeoRegistrationBranches?.(detail);
  }

  private resetRegistration(entry: Entry) {
    const platformId=entry.data.id;
    this.targets?.setGeoTargets(platformId,false);
    this.legend?.remove(platformId);
    const hadOptions=entry.registrationKey!==undefined;
    const hadBranches=entry.branchKey!==undefined;
    entry.registrationKey=entry.branchKey=entry.measurementKey=undefined;
    if (hadOptions) this.notifyChange({platformId,options:undefined});
    if (hadBranches) this.notifyBranches({platformId,branches:[]});
  }

  configureGroundOverlays(id: string, options: GroundOverlayOptions) {
    const entry = this.platforms.get(id);
    if (!entry) return;
    validateOptions(options);
    const initial = !entry.overlay;
    const overlay = entry.overlay ??= new GroundOverlay(this.viewer,id);
    Object.assign(overlay.options,options);
    if (initial) this.render(entry);
    else this.syncOverlay(entry);
  }

  private syncOverlay(entry: Entry) {
    const overlay = entry.overlay;
    if (!overlay) return;
    overlay.videoActive=!!entry.video?.active;
    overlay.sync(entry.ground,entry.pose?.position,entry.config.visible !== false,entry.data,
      entry.config.frustum?.groundOutline?.color ?? this.frustumStyle.groundOutline.color,
      this.targets?.visible!==false && entry.config.showVmtiTargets!==false,entry.config.vmtiStyle,this.control?.get(entry.data.id));
    if (!overlay.snapshot) return;
    this.targets?.setGeoTargets(entry.data.id,overlay.hasInteractions);
    const platformId=entry.data.id;
    const branches=overlay.descriptors;
    const options=overlay.comparison;
    const branchId=options ? undefined : overlay.snapshot.mode==="legacy" ?
      overlay.snapshot.branches[0]?.id : overlay.selection;
    const ground=Object.keys(overlay.options).length ? overlay.options : undefined;
    const vmti=options ? undefined : overlay.singleVmti;
    const registrationKey=options || vmti || ground || branchId ?
      JSON.stringify({options,branchId,vmti,ground}) : undefined;
    const branchKey=JSON.stringify([entry.config.visible!==false,branches]);
    const changed=entry.registrationKey!==registrationKey;
    const updated=entry.branchKey!==branchKey;
    const measurementKey=overlay.summaries && JSON.stringify([...overlay.summaries]);
    if (!changed && !updated && entry.measurementKey===measurementKey) return;
    entry.measurementKey=measurementKey;
    entry.registrationKey=registrationKey;
    entry.branchKey=branchKey;
    if (options?.legend && entry.config.visible!==false) {
      this.legend ??= new RegistrationLegend();
      this.legend.update(this.viewer.canvas.parentElement,platformId,options,branches,overlay.summaries);
    } else this.legend?.remove(platformId);
    if (!changed && !updated) return;
    const labels=branches.filter(b=>b.shown).map(b=>b.label);
    this.options.onStatus?.(platformId,labels.length ? "Registration: "+labels.join(", ") : "Registration unavailable");
    if (changed) this.notifyChange(structuredClone({platformId,options,
      ...(branchId && {branchId}),...(vmti && {vmti}),...(ground && {ground})}));
    if (updated) this.notifyBranches({platformId,branches:structuredClone(branches)});
  }

  configureTargets(options: {visible?:boolean} = {}) {
    this.targets?.configure(options);
    for(const entry of this.platforms.values()) {
      if (entry.overlay?.vmti || entry.overlay?.comparison?.diagnostics) this.syncOverlay(entry);
      if (!entry.overlay?.vmti && this.targets?.visible) this.renderTargets(entry);
    }
  }
  get targetStats() { return this.targets?.stats; }
  configureFrustum(style: {rays?:Partial<LineStyle>;groundOutline?:Partial<LineStyle>}) {
    this.frustumStyle=normalizeFrustumStyle(style);
    if(this.destroyed)return;
    for(const entry of this.platforms.values())this.render(entry);
    this.viewer.scene.requestRender();
  }
  private worldPosition(p: Position | GroundPosition | null): Cartesian3 | undefined {
    if (!p || typeof p.height!=="number" || ![p.latitude,p.longitude,p.height].every(Number.isFinite) || Math.abs(p.latitude)>90 || Math.abs(p.longitude)>180) return;
    if (p.reference === "msl" && !this.geoid) return;
    const height = p.height + (p.reference === "msl" ? this.geoid!(p.latitude,p.longitude) : 0);
    return Cartesian3.fromDegrees(p.longitude,p.latitude,height);
  }

  private targetLocationPosition(location: GroundPosition): Cartesian3 | undefined {
    if(!Number.isFinite(location.latitude)||!Number.isFinite(location.longitude)||Math.abs(location.latitude)>90||Math.abs(location.longitude)>180)return;
    if(location.height!==undefined)return this.worldPosition(location);
    const p=Cartographic.fromDegrees(location.longitude,location.latitude);
    const terrainHeight=this.viewer.scene.globe.getHeight(p);
    return Cartesian3.fromRadians(p.longitude,p.latitude,(typeof terrainHeight==="number"&&Number.isFinite(terrainHeight)?terrainHeight:0)+0.5);
  }

  /** Merge decoded fields, or create a platform on its first packet. */
  updatePlatformData(id:string, input:DecodedPlatformUpdate) {
    if (this.destroyed) return;
    if (typeof id!=="string" || !id.trim() || !input || typeof input!=="object" || Array.isArray(input) ||
        (input.sourceId!==undefined && (typeof input.sourceId!=="string" || !input.sourceId.trim())) ||
        (input.generation!==undefined && typeof input.generation!=="string") ||
        (input.name!==undefined && typeof input.name!=="string") ||
        (input.stale!==undefined && typeof input.stale!=="boolean")) {
      throw Error("Invalid decoded platform update");
    }
    const entry=this.platforms.get(id);
    const sourceId=input.sourceId ?? entry?.data.sourceId ?? id;
    const generation=input.generation ?? (entry?.data.sourceId===sourceId?entry.data.generation:undefined);
    const same=entry && entry.data.sourceId===sourceId && entry.data.generation===generation ? entry : undefined;
    const decoded=same?.decoded ?? new DecodedPlatform(id,sourceId,generation,same?.data);
    decoded.update(input);
    const {data,model}=decoded.resolve(this.amendIndex ?? -1,!!same?.overlay?.comparison);
    this.putPlatform(data,decoded,model);
    this.finishUpdate(id);
  }

  /** Zero-based top-level amendment for decoded streams. -1 returns to the root. */
  setAmendLS(index:number) {
    if (!Number.isInteger(index) || index < -1) throw Error("Invalid amendment index");
    if (this.destroyed || this.amendIndex===index) return;
    this.amendIndex=index;
    for (const entry of this.platforms.values()) if (entry.decoded && entry.overlay) {
      const {data,model}=entry.decoded.resolve(index,!!entry.overlay.comparison);
      entry.data=data;
      if(this.control?.get(data.id)) this.enableDecodedSources(entry);
      entry.overlay.snapshot=model;
      this.render(entry);
    }
  }

  upsertPlatforms(platforms: Platform[]) {
    for (const data of platforms) {
      if (!data.id || !data.sourceId) continue;
      this.putPlatform(data);
    }
    this.finishUpdate(platforms[0]?.id ?? null);
  }

  private putPlatform(data:Platform,decoded?:DecodedPlatform,snapshot?:GeoPresentationModel) {
    let entry = this.platforms.get(data.id);
    if(entry && (entry.data.generation!==data.generation || entry.data.sourceId!==data.sourceId)) {
      this.releaseVideo(entry);
      entry.history?.destroy();
      entry.history=undefined;
      entry.overlay?.destroy();
      entry.overlay=undefined;
      entry.decoded=undefined;
      this.resetRegistration(entry);
      entry.pose=undefined;entry.ground=undefined;entry.targetGround=undefined;
      this.targets?.remove(data.id);
      this.control?.remove(data.id);
    }
    if (!entry) {
      entry = { data, config: {...defaults}, model: this.viewer.entities.add({id:data.id}), graphics:[], lines:[] };
      this.platforms.set(data.id,entry);
    }
    // Preserve targets pinned to a texture during unrelated telemetry updates.
    const keepVideoTargets=!decoded && !entry.overlay && entry.video?.active &&
      entry.video.vmtiReports!==undefined && !entry.data.stale && !data.stale &&
      entry.data.name===data.name && !!data.vmtiSourceState && !!data.vmtiReports &&
      JSON.stringify(entry.data.vmtiSourceState)===JSON.stringify(data.vmtiSourceState);
    const useDecodedSources=decoded && (this.decodedSources || this.control?.get(data.id));
    if (useDecodedSources) data.vmtiReports=decoded.reports;
    if (data.vmtiReports) this.sourceControl.update(data.id,data.name || data.id,data.vmtiReports.map(r=>r.source),data.vmtiSourceState);
    else if(entry.data.vmtiReports) this.control?.remove(data.id);
    entry.data = data;
    if (decoded && snapshot) {
      entry.decoded=decoded;
      entry.overlay ??= new GroundOverlay(this.viewer,data.id);
      entry.overlay.snapshot=snapshot;
      if (useDecodedSources) this.enableDecodedSources(entry);
    } else if (entry.decoded) entry.decoded.native=data;
    this.render(entry,keepVideoTargets);
  }

  private finishUpdate(firstId:string|null) {
    this.viewer.scene.requestRender();
    if (!this.initialFramed && ([...this.platforms.values()].some(entry=>entry.position||entry.targetPoint)||(this.targets?.stats.active??0)>0)) {
      this.initialFramed = true;
      this.select(firstId);
      this.fitAll();
    }
  }

  configureModel(id: string, config: ModelConfig) {
    const entry = this.platforms.get(id); if (!entry) return;
    if(config.showVmtiTargets!==undefined&&typeof config.showVmtiTargets!=="boolean")throw new Error("Target visibility must be a boolean");
    if(config.showVmtiId!==undefined&&typeof config.showVmtiId!=="boolean")throw new Error("Show VMTI ID must be a boolean");
    if(config.showTarget!==undefined&&typeof config.showTarget!=="boolean")throw new Error("Show Target must be a boolean");
    if(config.frustum)normalizeFrustumStyle(config.frustum);
    if(config.targetStyle)normalizeTargetStyle(config.targetStyle);
    const vmtiStyle = config.vmtiStyle ? normalizeVmtiStyle(config.vmtiStyle) : undefined;
    entry.config = {...defaults,...config,vmtiStyle}; this.render(entry);
    // A configured stationary position may be the first usable position,
    // including when reopening after the geoid grid has already loaded.
    if (!this.initialFramed && (entry.position||entry.targetPoint)) {
      this.initialFramed = true;
      this.select(id);
      this.fitAll();
    }
  }

  private checkModel(url: string) {
    if (this.modelChecks.has(url)) return;
    this.modelChecks.set(url,"loading");
    void Model.fromGltfAsync({url,incrementallyLoadTextures:false}).then(model=>{
      model.destroy();
      if (!this.destroyed) this.modelChecks.set(url,"valid");
    }).catch(error=>{
      if (this.destroyed) return;
      this.modelChecks.set(url,"failed");
      this.error(`Model could not load: ${String(error)}. Showing a position marker.`);
    }).finally(()=>{
      if (!this.destroyed) for (const entry of this.platforms.values()) if (entry.config.url===url) this.render(entry);
    });
  }

  private render(entry: Entry,keepVideoTargets=false) {
    if (this.destroyed) return;
    try {
    for (const graphic of entry.graphics) graphic.show = false;
    entry.lines = []; entry.rays = []; entry.footprint = undefined; entry.sensor = undefined; entry.sensorPosition = undefined;
    entry.targetGround = undefined;
    const {data,config,model} = entry;
    if(entry.video) {
      const video=entry.video;
      video.configure(config.visible!==false && !data.stale,video.opacity,video.expected);
      video.outline(config.frustum?.groundOutline??this.frustumStyle.groundOutline);
    }
    const position = this.worldPosition(data.position ?? (config.preset === "camera" && data.validity?.position!=="invalid" ? config.fixedPosition ?? null : null));
    entry.position = position;
    model.show = config.visible !== false && !!position;
    if (!position) { entry.pose = undefined; entry.ground = undefined; entry.targetOrientation = undefined; this.options.onStatus?.(data.id,"Position or altitude unavailable"); return; }
    const ellipsoidGround=this.viewer.terrainProvider instanceof EllipsoidTerrainProvider;
    const project=(point:Cartesian3)=>{
      const cartographic=Cartographic.fromCartesian(point);
      const height=ellipsoidGround && entry.video?.active?0:this.viewer.scene.globe.getHeight(cartographic) ?? 0;
      return Cartesian3.fromRadians(cartographic.longitude,cartographic.latitude,height);
    };
    const surfacePosition=(p:GroundPosition)=>project(Cartesian3.fromDegrees(p.longitude,p.latitude,0));
    const frameCenterSurface=data.frameCenter?surfacePosition(data.frameCenter):undefined;
    const frameCornerSurfaces=data.frameCorners?.map(corner=>corner?surfacePosition(corner):undefined);
    const frameCenter=this.worldPosition(data.frameCenter) ?? (ellipsoidGround?groundReferenceFromRange(position,frameCenterSurface,data.range):undefined);
    const frameCorners=data.frameCorners?.map(corner=>this.worldPosition(corner));
    // Negative geodetic heights are valid. An ellipsoid-only globe otherwise
    // buries these platforms; display their estimated height above the local
    // target surface while retaining the original signed telemetry coordinates.
    const belowSurface=ellipsoidGround&&Cartographic.fromCartesian(position).height<0;
    const placement=belowSurface&&frameCenter?sensorViewPosition({origin:position,direction:undefined,range:data.range,frameCenter,ellipsoidGround,project}):undefined;
    const displayPosition=placement?.position ?? position;
    if (!entry.pose || Cartesian3.distance(entry.pose.position,displayPosition)>10000) entry.ground=undefined;
    entry.position=displayPosition;
    model.name = presentationName(config, data.name);
    const color = data.stale ? Color.GRAY : Color.fromCssColorString("#65c9ff");
    model.label = {text: presentationName(config, data.name), font:"13px sans-serif", fillColor:Color.WHITE,
      showBackground:true, backgroundColor:Color.BLACK.withAlpha(0.65), pixelOffset: new Cartesian2(0,-64),
      disableDepthTestDistance: 0} as any;
    const attitude = data.attitude ?? (config.preset === "camera" && data.validity?.attitude!=="invalid" ? config.fixedAttitude : null);
    if (config.url) this.checkModel(config.url);
    if (attitude && (!config.url || this.modelChecks.get(config.url)==="valid")) {
      entry.targetOrientation = modelOrientation(position,attitude,
        {heading:config.headingOffset,pitch:config.pitchOffset,roll:config.rollOffset});
      const uri = modelUrl(config,this.options.assetBaseUrl);
      model.model = {uri,scale:config.scale,minimumPixelSize:96,maximumScale:Math.max(1,config.scale)*600,
        color:Color.WHITE, silhouetteColor:color,silhouetteSize:1} as any;
      model.point = undefined;
    } else {
      model.model = undefined; entry.targetOrientation = undefined;
      model.point = {pixelSize:10,color,outlineColor:Color.WHITE,outlineWidth:1} as any;
    }
    this.applyPlatformPose(entry, smoothPlatformPose(entry.pose,{position:displayPosition,orientation:entry.targetOrientation},0));
    if (config.visible === false) { entry.ground=undefined; this.viewer.scene.requestRender(); return; }
    const addLine = (points: Cartesian3[], groundOutline = false) => {
      const index = entry.lines.length;
      if (!groundOutline) {
        points[0] = entry.pose!.position;
        entry.rays!.push(points);
      }
      entry.lines.push(points);
      let entity = this.viewer.entities.getById(`${data.id}:graphic:line-${index}`);
      if (!entity) {
        entity = this.viewer.entities.add({id:`${data.id}:graphic:line-${index}`,
          polyline:{positions:new CallbackProperty(()=>entry.lines[index]??[],false)}});
        entry.graphics.push(entity);
      }
      // Line indices can be reused as partial telemetry arrives; refresh the
      // style so a ground edge never inherits a faint sensor-ray appearance.
      const line=entity.polyline!;
      const key=groundOutline?"groundOutline":"rays";
      const style={...this.frustumStyle[key],...config.frustum?.[key]};
      line.width=new ConstantProperty(style.width);
      line.material=new ColorMaterialProperty((data.stale?Color.GRAY:Color.fromCssColorString(style.color)).withAlpha(style.opacity));
      line.clampToGround=new ConstantProperty(groundOutline);
      line.arcType=new ConstantProperty(groundOutline?ArcType.GEODESIC:ArcType.NONE);
      entity.show = true;
    };
    const sensor = data.sensor ?? (config.preset === "camera" && config.fixedAttitude && data.validity?.sensor!=="invalid" ? {heading:0,pitch:0,roll:0} : null);
    if (attitude && sensor) {
      const local = sceneAxes(attitude,sensor);
      const transform = Transforms.eastNorthUpToFixedFrame(position);
      const world = (v: number[]) => Cartesian3.normalize(Matrix4.multiplyByPointAsVector(transform,new Cartesian3(...v),new Cartesian3()),new Cartesian3());
      entry.sensor = {direction:world(local.forward),up:world(local.up),right:world(local.right)};
    }
    const viewpoint=entry.sensor?sensorViewPosition({origin:position,direction:entry.sensor.direction,
      frameCenter,range:data.range,ellipsoidGround,project}):undefined;
    entry.sensorPosition=viewpoint?.position;
    const ground=sensorGroundGeometry({origin:position,
      axes:entry.sensor?{forward:entry.sensor.direction,right:entry.sensor.right,up:entry.sensor.up}:undefined,
      fov:data.fov,frameCenter,frameCorners,
      frameCenterSurface,frameCornerSurfaces,frameCenterOffEarth:data.frameCenterOffEarth,frameCornersOffEarth:data.frameCornersOffEarth,
      range:data.range,ellipsoidGround,
      intersect:(direction:Cartesian3)=>this.intersect(position,direction),
      project});
    entry.targetGround = {center:ground.center,corners:ground.corners};
    entry.projectGround = project;
    entry.ground = smoothGroundGeometry(entry.ground,entry.targetGround,0,project);
    this.applyVideoCorners(entry);
    const displayedGround=entry.ground!;
    if(!entry.overlay && displayedGround.center)addLine([displayPosition,displayedGround.center]);
    if (entry.overlay?.nativeRays!==false) for(const corner of displayedGround.corners)if(corner)addLine([displayPosition,corner]);
    if (!entry.overlay && !entry.video?.active) for(const segment of groundOutlineSegments(displayedGround.corners))addLine(segment,true);
    if(!entry.overlay && !entry.video?.active && displayedGround.corners.length===4&&displayedGround.corners.every(Boolean)) {
      const points=displayedGround.corners as Cartesian3[];
      entry.footprint=points;
      let footprint=this.viewer.entities.getById(`${data.id}:graphic:footprint`);
      if(!footprint) {
        footprint=this.viewer.entities.add({id:`${data.id}:graphic:footprint`,polygon:{hierarchy:new CallbackProperty(()=>new PolygonHierarchy(entry.footprint??[]),false),material:color.withAlpha(0.04),perPositionHeight:true}});
        entry.graphics.push(footprint);
      }
      footprint.polygon!.material=new ColorMaterialProperty((data.stale?Color.GRAY:Color.fromCssColorString(config.frustum?.groundOutline?.color??this.frustumStyle.groundOutline.color)).withAlpha(0.04));
      footprint.show=true;
    }
    const status=ground.center||ground.corners.some(Boolean)||data.frameCenterOffEarth||data.frameCornersOffEarth?.some(Boolean)?ground.status:attitude?"Sensor orientation incomplete":"Platform attitude unavailable";
    this.options.onStatus?.(data.id,status+(placement?.approximate?" · Platform height above map estimated from target/range (approximate)":"")+(viewpoint?.approximate?" · Sensor viewpoint corrected for flat map (approximate)":""));
    if(this.mode==="sensor"&&this.selected===data.id)model.show=false;
    this.viewer.scene.requestRender();
    } finally {
      this.syncHistory(entry);
      this.syncOverlay(entry);
      this.renderTargetLocation(entry);
      if(!keepVideoTargets || !entry.video?.active) this.renderTargets(entry);
    }
  }

  private renderTargetLocation(entry: Entry) {
    const {data,config} = entry;
    const markerId=`${data.id}:graphic:target-crosshair`,lineId=`${data.id}:graphic:target-line`;
    const marker=this.viewer.entities.getById(markerId),line=this.viewer.entities.getById(lineId);
    entry.targetPoint=undefined;
    if(marker)marker.show=false;
    if(line)line.show=false;
    this.viewer.scene.requestRender();
    const location=data.targetLocation;
    if(!location||data.stale||config.visible===false||config.showTarget===false) return;
    const point=this.targetLocationPosition(location);
    if(!point)return;
    const style=normalizeTargetStyle(config.targetStyle);
    entry.targetPoint=point;
    const targetMarker=marker??this.viewer.entities.add({id:markerId});
    if(!marker)entry.graphics.push(targetMarker);
    targetMarker.position=new ConstantPositionProperty(point);
    targetMarker.billboard={image:targetCrosshairImage(style),width:style.crosshairSize,height:style.crosshairSize} as any;
    targetMarker.show=true;
    if(entry.pose) {
      const targetLine=line??this.viewer.entities.add({id:lineId,polyline:{positions:new CallbackProperty(()=>entry.pose&&entry.targetPoint?[entry.pose.position,entry.targetPoint]:[],false)}});
      if(!line)entry.graphics.push(targetLine);
      targetLine.polyline!.width=new ConstantProperty(style.width);
      targetLine.polyline!.material=new PolylineDashMaterialProperty({color:Color.fromCssColorString(style.color),dashLength:16});
      targetLine.polyline!.arcType=new ConstantProperty(ArcType.NONE);
      targetLine.show=true;
    }
  }

  // Geographic-only inputs can also be drawn when no presentation model is active.
  private reportFrame(platform:Platform,report:VmtiFrameReport) {
    if (report.frame || !report.targets.length) return report.frame;
    const point=([latitude,longitude]:GeoCoordinate)=>({latitude,longitude});
    return {key:report.source.key,geometry:platform,targets:report.targets.map(t=>({
      id:t.id,center:t.center && point(t.center),boundary:(t.boundary ?? t.rectangle)?.map(point)
    }))};
  }

  private renderTargets(entry: Entry) {
    if(!this.targets)return;
    const {id,stale}=entry.data;
    const timed: VmtiFrameReport[] | undefined=entry.video?.active?entry.video.vmtiReports:undefined;
    const vmtiReports=timed??entry.data.vmtiReports;
    const targetFrame=timed?timed.find(r=>r.source.key==="root")?.frame:entry.data.targetFrame;
    if (entry.overlay?.vmti || stale || entry.config.visible===false || entry.config.showVmtiTargets===false) {
      this.targets.remove(id);
      return;
    }
    if (!this.targets.visible) return;
    const state=vmtiReports && this.sourceControl.get(id);
    if (state && vmtiReports) {
      const frames=selectedVmtiSources(state).flatMap(source=>{
        const report=vmtiReports.find(r=>r.source.key===source.key);
        const frame=report && this.reportFrame(entry.data,report);
        if (!frame?.targets.length) return [];
        return [{frame,source,appearance:vmtiAppearance(source,state.config)}];
      });
      this.targets.retain(id,frames.map(f=>f.source.key));
      for(const {frame,source,appearance} of frames)
        this.renderFrame(entry,frame,{platformId:id,sourceKey:source.key,sourceLabel:source.label,
          color:appearance.color,prefix:appearance.prefix});
    } else {
      this.targets.retain(id,[undefined]);
      if (targetFrame) this.renderFrame(entry,targetFrame);
      else this.targets.remove(id);
    }
  }

  private renderFrame(entry:Entry,frame:NonNullable<Platform["targetFrame"]>,
      source?:{platformId:string;sourceKey:string;sourceLabel:string;color?:string;prefix:string}) {
    if (!this.targets) return;
    // The detection packet supplies geometry, never independently merged fields.
    const data=frame.geometry;
    const ellipsoidGround=this.viewer.terrainProvider instanceof EllipsoidTerrainProvider;
    const project=(point:Cartesian3)=>{
      const p=Cartographic.fromCartesian(point);
      return Cartesian3.fromRadians(p.longitude,p.latitude,ellipsoidGround?0:this.viewer.scene.globe.getHeight(p)??0);
    };
    if(entry.video?.active && entry.video.vmtiReports!==undefined) {
      this.targets.upsert(entry.data.id,presentationName(entry.config,entry.data.name),entry.data.generation??"",frame,
        entry.video.surface!.corners,project,false,entry.config.vmtiStyle,entry.config.showVmtiId===true,source,entry.video.projection!);
      return;
    }
    const surface=(p:GroundPosition)=>project(Cartesian3.fromDegrees(p.longitude,p.latitude,0));
    const position=this.worldPosition(data.position);
    let axes;
    if(position&&data.attitude&&data.sensor) {
      const local=sceneAxes(data.attitude,data.sensor),transform=Transforms.eastNorthUpToFixedFrame(position);
      const world=(v:number[])=>Cartesian3.normalize(Matrix4.multiplyByPointAsVector(transform,new Cartesian3(...v),new Cartesian3()),new Cartesian3());
      axes={forward:world(local.forward),right:world(local.right),up:world(local.up)};
    }
    const frameCenterSurface=data.frameCenter?surface(data.frameCenter):undefined;
    const frameCenter=this.worldPosition(data.frameCenter)??(position&&ellipsoidGround?groundReferenceFromRange(position,frameCenterSurface,data.range):undefined);
    const ground=sensorGroundGeometry({origin:position??new Cartesian3(),axes,fov:data.fov,
      frameCenter,frameCenterSurface,frameCorners:data.frameCorners?.map(p=>this.worldPosition(p)),
      frameCornerSurfaces:data.frameCorners?.map(p=>p?surface(p):undefined),
      frameCenterOffEarth:data.frameCenterOffEarth,frameCornersOffEarth:data.frameCornersOffEarth,
      range:data.range,ellipsoidGround,intersect:(direction:Cartesian3)=>position?this.intersect(position,direction):undefined,project});
    const corners=ground.corners.length===4&&ground.corners.every(Boolean)&&!data.frameCornersOffEarth?.some(Boolean)?ground.corners:[];
    const shared=!!entry.targetGround&&equalGroundGeometry({corners},{corners:entry.targetGround.corners});
    this.targets.upsert(entry.data.id,presentationName(entry.config,entry.data.name),entry.data.generation??"",frame,corners,project,shared,entry.config.vmtiStyle,entry.config.showVmtiId===true,source);
  }

  private applyPlatformPose(entry: Entry, pose: PlatformPose) {
    entry.pose = pose;
    if (entry.model.position instanceof ConstantPositionProperty) entry.model.position.setValue(pose.position);
    else entry.model.position = new ConstantPositionProperty(pose.position);
    if (pose.orientation) {
      if (entry.model.orientation instanceof ConstantProperty) entry.model.orientation.setValue(pose.orientation);
      else entry.model.orientation = new ConstantProperty(pose.orientation);
    } else entry.model.orientation = undefined;
    for (const ray of entry.rays ?? []) ray[0] = pose.position;
  }

  private updatePlatforms(now = performance.now()) {
    const elapsed = (now - (this.platformUpdateTime || now)) / 1000;
    this.platformUpdateTime = now;
    for (const entry of this.platforms.values()) {
      if (!entry.position) { entry.overlay?.tick(elapsed); continue; }
      const previous = entry.pose;
      const pose = smoothPlatformPose(previous,{position:entry.position,orientation:entry.targetOrientation},elapsed);
      const poseChanged = !previous || !Cartesian3.equals(previous.position,pose.position) || !Quaternion.equals(previous.orientation,pose.orientation);
      if (poseChanged) this.applyPlatformPose(entry,pose);
      let groundChanged = false;
      if (entry.targetGround && entry.projectGround) {
        const ground = smoothGroundGeometry(entry.ground,entry.targetGround,elapsed,entry.projectGround);
        if(entry.video?.active) ground.corners=entry.video.surface!.corners;
        groundChanged = !equalGroundGeometry(entry.ground,ground);
        if (groundChanged) {
          entry.ground = ground;
          // Same ordering as render(), with shared corner objects for the fill,
          // closed outline and sensor rays. No entity recreation per frame.
          entry.lines = []; entry.rays = []; entry.footprint = undefined;
          if (entry.overlay?.nativeRays!==false) for (const point of [entry.overlay ? undefined : ground.center,...ground.corners]) if (point) {
            const ray = [pose.position,point];
            entry.lines.push(ray); entry.rays.push(ray);
          }
          if (entry.overlay && !entry.overlay.snapshot) this.syncOverlay(entry);
          if (!entry.overlay && !entry.video?.active) entry.lines.push(...groundOutlineSegments(ground.corners));
          if (!entry.overlay && !entry.video?.active && ground.corners.length===4 && ground.corners.every(Boolean)) {
            const points=ground.corners as Cartesian3[];
            entry.footprint=points;
          }
        }
      }
      entry.overlay?.tick(elapsed,pose.position);
      if (poseChanged || groundChanged) this.viewer.scene.requestRender();
    }
    this.options.onVideoStage?.("platforms");
    this.targets?.tick(elapsed,(id:string)=>this.platforms.get(id)?.ground?.corners);
  }

  private intersect(origin: Cartesian3, direction: Cartesian3): Cartesian3 | undefined {
    const ray = new Ray(origin,direction);
    const terrain = this.viewer.scene.globe.pick(ray,this.viewer.scene);
    if (terrain) return terrain;
    if (!(this.viewer.terrainProvider instanceof EllipsoidTerrainProvider)) return;
    const interval = IntersectionTests.rayEllipsoid(ray,Ellipsoid.WGS84);
    if (!interval || interval.start < 0) return;
    return Ray.getPoint(ray,interval.start);
  }

  select(id: string | null) {
    if (this.selected) {
      const previous = this.platforms.get(this.selected);
      if (previous) previous.model.show = previous.config.visible !== false && !!previous.position;
    }
    this.selected = id && this.platforms.has(id) ? id : null;
    this.viewer.selectedEntity = this.selected ? this.platforms.get(this.selected)?.model : undefined;
    if (this.mode === "follow") this.setCameraMode("follow");
    this.viewer.scene.requestRender();
  }

  setCameraMode(mode: CameraMode) {
    const entry = this.selected ? this.platforms.get(this.selected) : undefined;
    if (mode === "sensor" && (!entry?.sensor || !entry.data.fov)) { this.error("Select a platform with complete sensor orientation and FOV."); return; }
    this.viewer.camera.cancelFlight();
    this.viewer.trackedEntity = undefined;
    this.viewer.camera.lookAtTransform(Matrix4.IDENTITY);
    this.viewer.camera.frustum = new PerspectiveFrustum({fov:radians(60),aspectRatio:this.viewer.canvas.clientWidth/Math.max(1,this.viewer.canvas.clientHeight),near:1});
    for (const item of this.platforms.values()) item.model.show = item.config.visible !== false && !!item.position;
    this.mode = mode;
    this.sensorCamera = undefined;
    this.sensorZoomFactor = 1;
    this.options.onCameraMode?.(mode);
    if (mode === "follow" && entry?.position) {
      entry.model.viewFrom = new ConstantProperty(new Cartesian3(-300,-300,200));
      this.viewer.trackedEntity = entry.model;
    }
    this.viewer.scene.screenSpaceCameraController.enableInputs = mode !== "sensor";
    this.updateCamera(); this.viewer.scene.requestRender();
  }

  zoomSensor(factor: number) {
    if (this.mode !== "sensor" || !Number.isFinite(factor) || factor <= 0) return;
    this.sensorZoomFactor = sensorZoom(this.sensorZoomFactor, factor);
    this.viewer.scene.requestRender();
  }

  resetSensorZoom() {
    this.sensorZoomFactor = 1;
    this.viewer.scene.requestRender();
  }

  private frameCamera(data:VideoCamera) {
    const origin=this.worldPosition(data.position);
    if(!origin) return;
    const transform=Transforms.eastNorthUpToFixedFrame(origin);
    const world=(v:number[])=>Matrix4.multiplyByPointAsVector(transform,new Cartesian3(...v),new Cartesian3());
    const axes=(sample:VideoOrientation)=>{
      const local=sceneAxes(sample.attitude,sample.sensor);
      return {direction:world(local.forward),up:world(local.up)};
    };
    const orientation=interpolateAxes(axes(data.before),axes(data.after),data.fraction);
    const ellipsoidGround=this.viewer.terrainProvider instanceof EllipsoidTerrainProvider;
    const center=data.frameCenter;
    const ground=center && Cartesian3.fromDegrees(center.longitude,center.latitude);
    const frameCenter=this.worldPosition(center) ?? (ellipsoidGround?groundReferenceFromRange(origin,ground,data.range):undefined);
    const viewpoint=sensorViewPosition({origin,direction:orientation.direction,frameCenter,range:data.range,
      ellipsoidGround,project:(p:Cartesian3)=>Ellipsoid.WGS84.scaleToGeodeticSurface(p)});
    return {position:viewpoint.position,...orientation,...sensorLens(data.fov,this.sensorZoomFactor)};
  }

  private updateCamera() {
    this.cameraTimestamp=null;
    if (this.mode !== "sensor") return;
    if (!this.selected) { this.setCameraMode("orbit"); return; }
    const entry = this.platforms.get(this.selected);
    const frame=entry?.video?.active?entry.video.camera:undefined;
    const synced=frame && this.frameCamera(frame);
    if (!entry || (!synced && (!entry.position || !entry.sensor || !entry.data.fov)) || entry.config.visible === false) { this.setCameraMode("orbit"); return; }
    if (this.sensorCameraId !== this.selected) {
      this.sensorCamera = undefined;
      this.sensorZoomFactor = 1;
      this.sensorCameraId = this.selected;
    }
    const now = performance.now();
    if(synced) this.cameraTimestamp=frame.timestamp;
    const target = synced ?? {position:entry.sensorPosition ?? entry.position!, ...entry.sensor!, ...sensorLens(entry.data.fov,this.sensorZoomFactor)};
    const previous = this.sensorCamera;
    const pose = synced ?? smoothSensorCamera(previous,target,(now-this.sensorCameraTime)/1000);
    this.sensorCamera = pose;
    this.sensorCameraTime = now;
    entry.model.show = false;
    if (previous && Cartesian3.equals(previous.position,pose.position) && Cartesian3.equals(previous.direction,pose.direction) &&
      Cartesian3.equals(previous.up,pose.up) && previous.h===pose.h && previous.v===pose.v) return;
    const {direction,up,h,v} = pose;
    this.viewer.camera.setView({destination:pose.position,orientation:{direction,up}});
    // Cesium's 3D camera controller requires PerspectiveFrustum. Its fov is
    // horizontal for landscape frustums and vertical for portrait frustums.
    const lens=this.viewer.camera.frustum as PerspectiveFrustum;
    lens.fov=2*Math.atan(Math.max(h,v));
    lens.aspectRatio=h/v;
    lens.near=1;
    lens.far=50000000;
    entry.model.show = false; // Avoid looking through the platform mesh.
    this.viewer.scene.requestRender();
  }

  fitAll() {
    this.viewer.camera.cancelFlight();
    this.viewer.resize();
    this.setCameraMode("orbit");
    for (const entry of this.platforms.values()) entry.model.show = entry.config.visible !== false && !!entry.position;
    const points = [...(this.targets?.framingPoints() ?? [])];
    for (const entry of this.platforms.values()) {
      if (entry.video?.enabled && entry.video.expected?.every(Boolean)) {
        for(const p of entry.video.expected) points.push(Cartesian3.fromDegrees(p.longitude,p.latitude));
      }
      if (entry.overlay) points.push(...entry.overlay.framingPoints);
      if (entry.history) for(const point of entry.history.framingPoints) points.push(point);
    }
    const bounds = sceneBounds(this.platforms.values(),points);
    if (!bounds) return;
    const frustum = this.viewer.camera.frustum as PerspectiveFrustum;
    const canvas = this.viewer.canvas;
    const range = framingRange(bounds.radius,frustum.fovy,frustum.aspectRatio,canvas.clientWidth,canvas.clientHeight);
    this.viewer.camera.flyToBoundingSphere(bounds,{duration:0.6,offset:new HeadingPitchRange(0,-0.65,range)});
  }

  removePlatform(id: string) {
    const entry = this.platforms.get(id); if (!entry) return;
    if (id === this.selected) { this.setCameraMode("orbit"); this.select(null); }
    this.releaseVideo(entry);
    entry.history?.destroy();
    entry.overlay?.destroy();
    this.viewer.entities.remove(entry.model); for (const entity of entry.graphics) this.viewer.entities.remove(entity);
    this.platforms.delete(id);
    this.control?.remove(id);
    this.resetRegistration(entry);
    this.targets?.remove(id);
    // Stop/end-of-file removes all entities. A subsequent playback session
    // must select and frame its first usable platform again, just like opening
    // the view. Otherwise the previous selection stays null indefinitely.
    if (this.platforms.size === 0) this.initialFramed = false;
    this.viewer.scene.requestRender();
  }
  resetSource(sourceId: string) { for (const [id,entry] of this.platforms) if (entry.data.sourceId === sourceId) this.removePlatform(id); }

  async configureMap(config: MapConfig) {
    if (this.destroyed) return;
    const generation = ++this.mapGeneration;
    const current = () => !this.destroyed && generation === this.mapGeneration;
    const refresh = () => {
      this.targets?.invalidateSurface();
      for (const entry of this.platforms.values()) {
        entry.video?.refreshSurface();
          this.syncHistory(entry,true);
        this.render(entry);
      }
      this.viewer.scene.requestRender();
    };
    // Each call replaces the configuration. Remove online content immediately,
    // including when switching offline while an earlier load is still pending.
    if (this.osmBuildings) this.viewer.scene.primitives.remove(this.osmBuildings);
    this.osmBuildings = undefined;
    if (this.googlePhotorealistic) this.viewer.scene.primitives.remove(this.googlePhotorealistic);
    this.googlePhotorealistic = undefined;
    this.viewer.scene.globe.show = true;
    this.viewer.terrainProvider = new EllipsoidTerrainProvider();
    this.viewer.imageryLayers.removeAll();
    refresh();
    const ion = config.offline ? undefined : config.ion;
    const accessToken = ion?.accessToken?.trim();
    const requested = ion && (ion.worldTerrain || ion.osmBuildings || ion.bingAerial || ion.googlePhotorealistic);
    if (requested && !accessToken) this.error("A Cesium ion access token is required for online map content.");
    const online = accessToken ? ion : undefined;
    const report = (message: string) => { if (current()) this.error(message); };
    // Keep independent services usable if another service is unavailable.
    await Promise.all([
      (async () => {
        try {
          const url = config.terrainUrl || (online?.worldTerrain
            ? await IonResource.fromAssetId(1, {accessToken}) : undefined);
          if (!url || !current()) return;
          const terrain = await CesiumTerrainProvider.fromUrl(url);
          if (!current()) return;
          terrain.errorEvent.addEventListener(() => report("Terrain tile unavailable."));
          this.viewer.terrainProvider = terrain;
          refresh();
        } catch { report("Terrain could not load. Check the URL or ion token and asset access. Using the ellipsoid globe."); }
      })(),
      (async () => {
        try {
          const provider = config.imageryUrl
            ? new UrlTemplateImageryProvider({url:config.imageryScheme==="tms" ? config.imageryUrl.replaceAll("{y}","{reverseY}") : config.imageryUrl,credit:config.imageryAttribution,maximumLevel:config.imageryMaxLevel??19,
              tilingScheme:config.imageryProjection==="geographic"?new GeographicTilingScheme():new WebMercatorTilingScheme()})
            : online?.bingAerial ? await IonImageryProvider.fromAssetId(IonWorldImageryStyle.AERIAL, {accessToken}) : undefined;
          if (!provider || !current()) return;
          provider.errorEvent.addEventListener(() => report("Imagery tile unavailable."));
          this.viewer.imageryLayers.addImageryProvider(provider);
          this.viewer.scene.requestRender();
        } catch { report("Imagery could not load. Check the URL or ion token and asset access."); }
      })(),
      (async () => {
        if (!online?.osmBuildings) return;
        try {
          const resource = await IonResource.fromAssetId(96188, {accessToken});
          if (!current()) return;
          const buildings = await Cesium3DTileset.fromUrl(resource);
          if (!current()) { buildings.destroy(); return; }
          buildings.tileFailed.addEventListener(() => report("OSM Buildings tile unavailable."));
          this.osmBuildings = this.viewer.scene.primitives.add(buildings);
          buildings.show = !this.googlePhotorealistic;
          this.viewer.scene.requestRender();
        } catch { report("OSM Buildings could not load. Check the ion token and asset access."); }
      })(),
      (async () => {
        if (!online?.googlePhotorealistic) return;
        try {
          // Resolve with this scene's token; the convenience factory uses a
          // global token/cache. The viewer has no geocoder.
          const resource = await IonResource.fromAssetId(2275207, {accessToken});
          if (!current()) return;
          const tiles = await Cesium3DTileset.fromUrl(resource, {enableCollision:true});
          if (!current()) { tiles.destroy(); return; }
          tiles.tileFailed.addEventListener(() => report("Google Photorealistic 3D tile unavailable."));
          this.googlePhotorealistic = this.viewer.scene.primitives.add(tiles);
          // Google includes its own ground mesh. Preserve the globe object
          // for existing geometry calculations and later map restoration.
          this.viewer.scene.globe.show = false;
          if (this.osmBuildings) this.osmBuildings.show = false;
          this.viewer.scene.requestRender();
        } catch { report("Google Photorealistic 3D Tiles could not load. Enable the Google asset in Cesium ion and check your token's access. Keeping the configured map."); }
      })(),
    ]);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true; ++this.mapGeneration;
    this.viewer.canvas.removeEventListener("wheel", this.sensorWheel);
    this.removeCameraListener(); this.removeSelectionListener(); this.removeTerrainListener(); this.removePrimitiveListener();
    this.modelChecks.clear();
    this.unmountVmti?.();
    this.control?.clear();
    this.targets?.destroy();
    this.legend?.destroy();
    for (const entry of this.platforms.values()) {
      entry.history?.destroy();
      entry.overlay?.destroy();
    }
    this.platforms.clear(); this.viewer.destroy();
  }
}
