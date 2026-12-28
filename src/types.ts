import type { VmtiReport, VmtiSourceState } from "./geo-core/vmtiSources.js";
import type { VmtiSourceChange } from "./geo-core/vmtiControl.js";
export interface VmtiFrameReport extends VmtiReport { frame?: TargetFrame | null }
export type Attitude = { heading: number; pitch: number; roll: number };
export type LineStyle = { color: string; width: number; opacity: number };
export type TargetStyle = { color: string; width: number; crosshairSize: number };
export type VmtiStyle = { reportedColor: string; estimatedColor: string; width: number; markerSize: number };
export type FrustumStyle = { rays: LineStyle; groundOutline: LineStyle };
export type Position = { latitude: number; longitude: number; height: number; reference?: "ellipsoid" | "msl" };
export type GroundPosition = Omit<Position,"height"> & {height?:number};
export type Platform = {
  generation?: string;
  vmtiReports?: VmtiFrameReport[];
  vmtiSourceState?: VmtiSourceState;
  targetFrame?: TargetFrame | null;
  id: string;
  sourceId: string;
  name: string;
  timestamp: string | null;
  position: Position | null;
  attitude: Attitude | null;
  sensor: Attitude | null;
  fov: { horizontal: number; vertical: number } | null;
  frameCenter: GroundPosition | null;
  /** Normalized MISB ST 0601 target location (tags 40–42), independent of the frame center and VMTI. */
  targetLocation?: GroundPosition | null;
  frameCorners?: (GroundPosition | null)[] | null;
  frameCenterOffEarth?: boolean;
  frameCornersOffEarth?: boolean[];
  range: number | null;
  stale?: boolean;
  status?: string;
  validity?: Partial<Record<"position" | "attitude" | "sensor", "valid" | "missing" | "invalid">>;
};
export type Target = {
  id: string;
  center?: GroundPosition | null;
  boundary?: GroundPosition[] | null;
  boundaryKind?: string | null;
  box?: {left:number;top:number;right:number;bottom:number} | null;
  centroid?: {x:number;y:number} | null;
};
export type TargetFrame = {
  key: string;
  geometry: Pick<Platform,"position"|"attitude"|"sensor"|"fov"|"frameCenter"|"frameCorners"|"frameCenterOffEarth"|"frameCornersOffEarth"|"range">;
  targets: Target[];
};
export type ModelConfig = import("./modelTypes.js").PresentationModel;
export type MapConfig = {
  /** Optional online content. Disabled unless explicitly selected; offline overrides it. */
  ion?: {
    accessToken?: string;
    worldTerrain?: boolean;
    osmBuildings?: boolean;
    bingAerial?: boolean;
    googlePhotorealistic?: boolean;
  };
  terrainUrl?: string;
  imageryUrl?: string;
  imageryScheme?: "xyz" | "tms";
  imageryProjection?: "mercator" | "geographic";
  imageryMaxLevel?: number;
  imageryAttribution?: string;
  offline?: boolean;
};
export type CameraMode = "orbit" | "follow" | "sensor";
export type VideoOverlayOptions = { enabled: boolean; opacity?: number; edgeFeather?: number; corners?: GroundPosition[] };
export type VideoOrientation = {attitude: Attitude; sensor: Attitude};
export type VideoCamera = {
  position: Position;
  frameCenter: GroundPosition | null;
  range: number | null;
  fov: NonNullable<Platform["fov"]>;
  before: VideoOrientation;
  after: VideoOrientation;
  fraction: number;
};
export type VideoOverlayFrame = {
  camera?: VideoCamera;
  /** Omit for live targets. An empty list clears targets for this picture. */
  vmtiReports?: VmtiFrameReport[];
  image: {width:number;height:number;arrayBufferView:Uint8Array} | ImageBitmap | HTMLCanvasElement | HTMLVideoElement | OffscreenCanvas;
  corners: GroundPosition[];
  frameId: string;
  timestamp: string | null;
  aspectRatio?: number;
};
export type VideoDemandDetail = { platformId:string; visible:boolean; width:number; height:number };
export type VideoStatusDetail = { platformId:string; status:"waiting"|"playing"|"invalid" };
export type SceneOptions = {
  /** Commit a pending picture before sampling the camera and targets. */
  onBeforeVideoUpdate?: () => void;
  onVideoStage?: (stage: "preUpdate" | "video" | "platforms" | "targets" | "camera") => void;
  onVideoDemand?: (detail:VideoDemandDetail) => void;
  onVideoStatus?: (detail:VideoStatusDetail) => void;
  assetBaseUrl: string;
  cesiumBaseUrl: string;
  onCorrespondenceSelect?: (detail: import("./geoPresentation.js").CorrespondenceSelectionDetail) => void;
  onVmtiSourceChange?: (event:VmtiSourceChange) => void;
  onVmtiSelect?: (detail: import("./geoPresentation.js").VmtiSelectionDetail) => void;
  onSelect?: (id: string | null) => void;
  onError?: (message: string) => void;
  onGeoRegistrationChange?: (detail: import("./geoPresentation.js").GeoRegistrationChangeDetail) => void;
  onGeoRegistrationBranches?: (detail: import("./geoPresentation.js").GeoRegistrationBranchesDetail) => void;
  onStatus?: (id: string, message: string) => void;
  onCameraMode?: (mode: CameraMode) => void;
};
