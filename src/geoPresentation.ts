/** Structural version 1 contract. The renderer does not depend on the 2D package. */
export type GeoCoordinate = [latitude: number, longitude: number, altitudeMeters?: number];
export type GeoAltitude = {meters: number; reference: string};
export type GeoStyle = {
  color?: string; weight?: number; opacity?: number; dashArray?: string | number[];
  fillColor?: string; fillOpacity?: number;
};

export interface GeoPresentationTarget {
  sourceKey?: string;
  sourceLabel?: string;
  prefix?: string;
  id: string;
  /** Reported detection color, when supplied by the decoder. */
  color?: string;
  center?: GeoCoordinate;
  rectangle?: GeoCoordinate[];
  boundary?: GeoCoordinate[];
  style: GeoStyle;
  provenance: string;
  label?: string;
  classification?: string;
  confidence?: string;
  timestamp?: number | string;
  classificationConfidence?: string | number;
  elevation?: GeoAltitude;
  generatedId?: boolean;
}

export interface VmtiSelectionDetail {
  sourceKey?: string;
  sourceLabel?: string;
  prefix?: string;
  platformId: string;
  branchId: string;
  branchLabel: string;
  targetId: string;
  provenance: string;
  latitude?: number;
  longitude?: number;
  label?: string;
  classification?: string;
  confidence?: number | string;
  classificationConfidence?: number | string;
  timestamp?: number | string;
  boundary?: GeoCoordinate[];
}

export interface GeoVmtiOptions {
  enabled?: boolean;
  centroids?: boolean;
  boundingBoxes?: boolean;
  boundaries?: boolean;
  labels?: boolean;
  classification?: boolean;
  confidence?: boolean;
  tooltips?: boolean;
}

export interface GeoDiagnosticsOptions {
  correspondences?: boolean;
  correctionVectors?: boolean;
  measurements?: boolean;
  uncertainty?: boolean;
}

export type RegistrationUncertainty = {radiusMeters:number} |
  {semiMajorMeters:number; semiMinorMeters:number; orientationDegrees:number};

export interface CorrespondencePoint {
  id:string;
  latitude:number;
  longitude:number;
  row?:number;
  column?:number;
  elevationMeters?:number;
  uncertainty?:RegistrationUncertainty;
}

export interface CorrespondenceSelectionDetail extends CorrespondencePoint {
  platformId:string;
  branchId:string;
  branchLabel:string;
  algorithm?:string;
}

export interface RegistrationDisplacement {
  kind:"center"|"corner"|"target";
  from:GeoCoordinate;
  to:GeoCoordinate;
  meters:number;
  corner?:number;
  originalId?:string;
  correctedId?:string;
}

// Preserve the loose version 1 input contract for existing snapshot producers.
export interface GeoDiagnosticsSnapshot {
  branchId:string;
  branchLabel:string;
  algorithm?:string;
  algorithmVersion?:string;
  center?:GeoCoordinate;
  correspondences:unknown[];
  displacements:unknown[];
  uncertainty?:unknown;
  centerDisplacementMeters?:number;
  meanCornerDisplacementMeters?:number;
  maxCornerDisplacementMeters?:number;
}

export interface GeoRegistrationDiagnostics extends GeoDiagnosticsSnapshot {
  correspondences:CorrespondencePoint[];
  displacements:RegistrationDisplacement[];
  uncertainty?:RegistrationUncertainty;
}

export interface GeoPresentationBranch {
  id: string;
  label: string;
  visible: boolean;
  source: "original" | "amendment" | "host";
  timestamp?: string | number;
  validity: {center: boolean; footprints: boolean; targets: boolean};
  center?: GeoCoordinate;
  centerElevation?: GeoAltitude;
  footprints: GeoCoordinate[][];
  styles: {footprint: GeoStyle; frameCenter: GeoStyle};
  targetSource: "reported" | "inherited" | "inherited-offsets" | "unavailable";
  targets: GeoPresentationTarget[];
  diagnostics?: GeoDiagnosticsSnapshot;
}

export type GeoHistory = import("./geo-core/presentationModel.js").PresentationHistory;
export type GeoHeatmapPoint = [latitude:number, longitude:number, intensity?:number];
export type HeatmapStyle = NonNullable<GeoHistory["heatmap"]>["style"];

export interface HistoryOptions {
  /** Omitted switches follow snapshot visibility. Directly supplied data defaults to visible. */
  path?: boolean;
  areas?: boolean;
  heatmap?: boolean;
  pathStyle?: GeoStyle;
  areaStyle?: GeoStyle;
  heatmapStyle?: HeatmapStyle;
}

export interface PlatformHistoryUpdate {
  /** Supply an empty collection to clear a layer, null to follow the snapshot again. */
  path?: GeoCoordinate[] | null;
  areas?: GeoCoordinate[] | GeoCoordinate[][] | null;
  heatmap?: GeoHeatmapPoint[] | null;
  altitudeReference?: string | null;
}

export interface GeoPresentationModel {
  version: 1;
  platformId: string;
  timestamp?: string | number;
  mode: "legacy" | "original" | "corrected" | "all";
  platform: {name: string; position?: GeoCoordinate; altitude?: GeoAltitude; headingDegrees?: number;
    color?: string; platformType?: string};
  history: GeoHistory;
  layers: {footprints: boolean; frameCenters: boolean;
    vmti: {enabled: boolean; centroids: boolean; boundingBoxes: boolean; boundaries?: boolean;
      labels?: boolean; classification?: boolean; confidence?: boolean};
    diagnostics: GeoDiagnosticsOptions};
  branches: GeoPresentationBranch[];
}

export interface GroundOverlayOptions {
  footprints?: boolean;
  fill?: boolean;
  outlineWidth?: number;
  contrast?: boolean;
  fillOpacity?: number;
  frameCenters?: boolean;
  markerSize?: number;
  centerLine?: boolean;
  color?: string;
}

export interface GeoBranchStyle extends GroundOverlayOptions {
  dashed?: boolean;
}

export interface GeoRegistrationOptions {
  /** An object selects snapshot detections. null returns to the native targetFrame. */
  vmti?: GeoVmtiOptions | null;
  /** Opt into snapshot diagnostics. null removes the diagnostic layers. */
  diagnostics?: GeoDiagnosticsOptions | null;
  mode?: "original" | "corrected" | "all";
  branchId?: string;
  /** Correction IDs in All mode. null restores all source-visible corrections. */
  branches?: string[] | null;
  legend?: boolean;
  frustum?: "off" | "original" | "selected" | "all";
  /** Patches by stable ID. A null value resets that branch. */
  styles?: Record<string, GeoBranchStyle | null>;
}

export interface GeoRegistrationSettings {
  vmti?: GeoVmtiOptions;
  diagnostics?: GeoDiagnosticsOptions;
  mode: "original" | "corrected" | "all";
  branchId?: string;
  branches: string[] | null;
  legend: boolean;
  frustum: "off" | "original" | "selected" | "all";
  styles: Record<string, GeoBranchStyle>;
}

export interface GeoRegistrationBranch {
  id: string;
  label: string;
  visible: boolean;
  selected: boolean;
  shown: boolean;
  validity: GeoPresentationBranch["validity"];
  color?: string;
  dashed: boolean;
  footprintShown: boolean;
  centerShown: boolean;
  targetsShown?: number;
  targets?: number;
  targetSource?: GeoPresentationBranch["targetSource"];
}

/** Scene outputs include availability even on hidden branches. */
export interface GeoRegistrationDescriptor extends GeoRegistrationBranch {
  targets: number;
  targetSource: GeoPresentationBranch["targetSource"];
  targetsShown: number;
  footprintEnabled: boolean;
  centerEnabled: boolean;
  targetsEnabled: boolean;
}

export interface GeoRegistrationChangeDetail {
  platformId: string;
  options: GeoRegistrationSettings | undefined;
  branchId?: string;
  vmti?: GeoVmtiOptions;
  ground?: GroundOverlayOptions;
}

export interface GeoRegistrationBranchesDetail {
  platformId: string;
  branches: GeoRegistrationDescriptor[];
}

export interface EffectiveGeoPresentationBranch extends GeoPresentationBranch {
  selected: boolean;
  footprintShown: boolean;
  centerShown: boolean;
  targetsShown: number;
  ground: GeoBranchStyle;
}

export interface EffectiveGeoPresentationModel extends GeoPresentationModel {
  branches: EffectiveGeoPresentationBranch[];
  layers: GeoPresentationModel["layers"] & {vmti: Required<GeoVmtiOptions>};
}

export function mergeGeoVmti(previous: GeoVmtiOptions | undefined, patch: GeoVmtiOptions | null) {
  if (patch === null) return undefined;
  if (typeof patch !== "object" || Array.isArray(patch) ||
      Object.values(patch).some(v=>v!==undefined && typeof v !== "boolean")) throw Error("Invalid VMTI options");
  return Object.fromEntries(Object.entries({...previous,...patch}).filter(([,value])=>value!==undefined)) as GeoVmtiOptions;
}

export function mergeRegistration(previous: GeoRegistrationSettings | undefined, patch: GeoRegistrationOptions): GeoRegistrationSettings {
  const next: GeoRegistrationSettings = previous ? structuredClone(previous) :
    {mode:"all", branches:null, legend:true, frustum:"original", styles:{}};
  if (patch.diagnostics === null) delete next.diagnostics;
  else if (patch.diagnostics !== undefined) {
    const flags=patch.diagnostics;
    if (typeof flags!=="object" || Array.isArray(flags) ||
      Object.entries(flags).some(([key,v])=>!["correspondences","correctionVectors","measurements","uncertainty"].includes(key)
        || (v!==undefined && typeof v!=="boolean"))) throw Error("Invalid registration diagnostics options");
    next.diagnostics=Object.fromEntries(Object.entries({...next.diagnostics,...flags}).filter(([,v])=>v!==undefined));
  }
  if (patch.vmti !== undefined) {
    const vmti=mergeGeoVmti(next.vmti,patch.vmti);
    if (vmti) next.vmti=vmti;
    else delete next.vmti;
  }
  if (patch.mode !== undefined) {
    if (!["original","corrected","all"].includes(patch.mode)) throw Error("Invalid registration mode");
    next.mode=patch.mode;
  }
  if (patch.frustum !== undefined) {
    if (!["off","original","selected","all"].includes(patch.frustum)) throw Error("Invalid frustum mode");
    next.frustum=patch.frustum;
  }
  if (patch.legend !== undefined) {
    if (typeof patch.legend !== "boolean") throw Error("Invalid legend visibility");
    next.legend=patch.legend;
  }
  if (patch.branchId !== undefined) {
    if (!identity(patch.branchId)) throw Error("Invalid registration branch ID");
    next.branchId=patch.branchId;
  }
  if (patch.branches !== undefined) {
    if (patch.branches !== null && (!Array.isArray(patch.branches) || !patch.branches.every(identity))) {
      throw Error("Invalid registration branches");
    }
    next.branches=patch.branches === null ? null : [...new Set(patch.branches)];
  }
  const styles=new Map(Object.entries(next.styles));
  for (const [id,style] of Object.entries(patch.styles ?? {})) {
    if (!identity(id)) throw Error("Invalid style branch ID");
    if (style === null) styles.delete(id);
    else {
      validateOptions(style);
      styles.set(id,{...styles.get(id),...style});
    }
  }
  next.styles=Object.fromEntries(styles);
  return next;
}

export function validateOptions(options: GroundOverlayOptions) {
  const ranges = {outlineWidth: [1, 12], fillOpacity: [0, 1], markerSize: [8, 128]};
  for (const [key,value] of Object.entries(options)) {
    if (key === "color") {
      if (typeof value !== "string" || !/^#[\da-f]{6}$/i.test(value)) throw Error("Expected a #RRGGBB overlay color");
    } else if (Object.hasOwn(ranges,key)) {
      const [min,max] = ranges[key as keyof typeof ranges];
      if (!Number.isFinite(value) || value < min || value > max) throw Error("Invalid overlay " + key);
    } else if (typeof value !== "boolean") throw Error("Expected a boolean for " + key);
  }
}

const identity = (id: unknown) => typeof id === "string" && id.trim().length > 0;
export function copySnapshot(model: GeoPresentationModel) {
  if (model?.version !== 1) throw Error("Unsupported geographic presentation version");
  if (!identity(model.platformId)) throw Error("Invalid presentation platform ID");
  if (!["original","corrected","all","legacy"].includes(model.mode) || !Array.isArray(model.branches) ||
      typeof model.layers?.footprints !== "boolean" || typeof model.layers.frameCenters !== "boolean") {
    throw Error("Invalid geographic presentation");
  }
  const ids = new Set<string>();
  for (const branch of model.branches) {
    if (!identity(branch?.id) || ids.has(branch.id) || typeof branch.visible !== "boolean" ||
        !branch.validity || !branch.styles?.footprint || !branch.styles.frameCenter || !Array.isArray(branch.footprints)) {
      throw Error("Invalid or duplicate geographic branch");
    }
    ids.add(branch.id);
  }
  return structuredClone(model);
}

export function activeBranch(model: GeoPresentationModel, selection?: string) {
  const visible = model.branches.filter(b => b.visible);
  switch (model.mode) {
    case "legacy": return visible[0];
    case "original": return visible.find(b => b.id === "original");
    case "corrected": return visible.find(b => b.id !== "original");
    case "all": return visible.find(b => b.id === (selection ?? "original"));
  }
}

export function geometryValidity(branch: GeoPresentationBranch) {
  return {
    center: !!branch.validity.center && validCoordinate(branch.center),
    footprints: !!branch.validity.footprints && branch.footprints.some(ring=>!!quad(ring)),
    targets: !!branch.validity.targets
  };
}

export function validCoordinate(point?: GeoCoordinate): point is GeoCoordinate {
  return Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]) &&
    Math.abs(point[0]) <= 90 && Math.abs(point[1]) <= 180 && !(point[0] === -90 && point[1] === -180);
}

// The 2D footprint is a closed ring. Cesium expects four corners without the closing duplicate.
export function quad(ring: GeoCoordinate[]): GeoCoordinate[] | undefined {
  if (!Array.isArray(ring) || !ring.every(validCoordinate)) return;
  if (ring.length === 5 && ring[0][0] === ring[4][0] && ring[0][1] === ring[4][1]) ring = ring.slice(0,4);
  if (ring.length !== 4) return;
  const delta = (x: number) => (x + 540) % 360 - 180;
  const turns = ring.map(([y,x],i) => {
    const [b,a] = ring[(i+1)%4], [d,c] = ring[(i+2)%4];
    return delta(a-x)*(d-b) - delta(c-a)*(b-y);
  });
  if (turns.every(v => v > 0) || turns.every(v => v < 0)) return ring;
}
