import { selectedVmtiTargets, type VmtiSourceState } from "./geo-core/vmtiSources.js";
import { presentTargets } from "./geo-core/presentationModel.js";
import {
  ArcType, BillboardGraphics, CallbackProperty, Cartesian3, Cartographic, ClassificationType,
  Color, ConstantPositionProperty, Entity, GroundPolylinePrimitive, GroundPrimitive, HeightReference,
  PolygonGraphics, PolygonHierarchy, PolylineDashMaterialProperty, PolylineGraphics, Viewer
} from "cesium";
import { activeBranch, geometryValidity, mergeRegistration, quad, validCoordinate } from "./geoPresentation.js";
import { GeoDiagnosticsLayer } from "./GeoDiagnosticsLayer.js";
import { GeoVmtiLayer, geographicTargets, targetPaint } from "./GeoVmtiLayer.js";
import type { Platform, VmtiStyle } from "./types.js";
import type { GeoCoordinate, GeoPresentationModel, GroundOverlayOptions, GeoPresentationBranch,
  EffectiveGeoPresentationModel, GeoVmtiOptions, GeoRegistrationDescriptor, GeoRegistrationSettings, GeoRegistrationOptions, GeoBranchStyle } from "./geoPresentation.js";
import { equalGroundGeometry, smoothGroundGeometry } from "./groundMotion.mjs";

type Ground = {center?: Cartesian3; corners: (Cartesian3 | undefined)[]};
type Surface = {center?: Cartesian3; corners: Cartesian3[]};
type Paint = {
  color: string; centerColor: string; width: number; size: number; opacity: number;
  fillColor: string; fillOpacity: number; contrast: boolean; dash: boolean; line: boolean; connections: boolean;
};

function groundPaint(branch:GeoPresentationBranch | undefined, opts:GeoBranchStyle, base:string, stale=false) {
  const outline=branch?.styles.footprint;
  const resolve=(value:string | undefined,fallback:string)=>stale ? "#808080" :
    typeof value==="string" && Color.fromCssColorString(value) ? value : fallback;
  const color=resolve(opts.color ?? outline?.color,base);
  return {
    color,centerColor:resolve(opts.color ?? branch?.styles.frameCenter.color,color),
    fillColor:resolve(opts.color ?? outline?.fillColor,color),
    width:opts.outlineWidth ?? (outline?.weight && outline.weight>0 ? outline.weight : 3),
    size:opts.markerSize ?? 18,opacity:outline?.opacity ?? 1,
    fillOpacity:opts.fill===false ? 0 : opts.fillOpacity ?? outline?.fillOpacity ?? .1,
    contrast:opts.contrast ?? true,dash:opts.dashed ?? !!outline?.dashArray
  };
}

function marker(color: string) {
  const path = "M12 1V23 M1 12H23";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none">
    <path d="${path}" stroke="#07131e" stroke-width="5"/><path d="${path}" stroke="${color}" stroke-width="2.5"/>
    <circle cx="12" cy="12" r="2" fill="white" stroke="#07131e"/></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

/** A single registration owns its interpolation state, geometry and Cesium entities. */
class BranchLayer {
  private smooth = false;
  private entities = new Map<string,Entity>();
  private goal: Surface = {corners: []};
  private displayed: Surface = {corners: []};
  private origin?: Cartesian3;
  private key?: string;
  private lastStyle?: string;
  private edges: Cartesian3[][] = [];
  private fills: Cartesian3[][] = [];
  private readonly clamp: boolean;

  constructor(private viewer: Viewer, private prefix: string) {
    const scene = viewer.scene;
    this.clamp = GroundPrimitive.isSupported(scene) && GroundPolylinePrimitive.isSupported(scene);
  }

  get framingPoints() {
    return this.displayed.center ? [...this.displayed.corners, this.displayed.center] : this.displayed.corners;
  }

  private project = (point: Cartesian3, lift = 0) => {
    const p = Cartographic.fromCartesian(point);
    const height = this.viewer.scene.globe.getHeight(p);
    return Cartesian3.fromRadians(p.longitude, p.latitude, (Number.isFinite(height) ? height! : 0) + lift);
  };

  private ground = ([lat,lon]: GeoCoordinate) => this.project(Cartesian3.fromDegrees(lon,lat));

  sync(native: Ground | undefined, origin: Cartesian3 | undefined, visible: boolean, platform: Platform, base: string,
    model: GeoPresentationModel | undefined, branch: GeoPresentationBranch | undefined, opts: GeoBranchStyle, connections: boolean) {
    this.smooth = !!model;
    const footprints = visible && (opts.footprints ?? model?.layers.footprints ?? true);
    const centers = visible && (opts.frameCenters ?? model?.layers.frameCenters ?? true);
    const next: Surface = {corners: []};
    if (model) {
      if (centers && branch?.validity.center && validCoordinate(branch.center)) next.center = this.ground(branch.center);
      if (footprints && branch?.validity.footprints) {
        for (const ring of branch.footprints) {
          const points = quad(ring);
          if (points) next.corners.push(...points.map(this.ground));
        }
      }
    } else if (native) {
      if (centers) next.center = native.center;
      if (footprints && native.corners.length === 4 && native.corners.every(Boolean)) next.corners = native.corners as Cartesian3[];
    } else if (visible) {
      // Reported ground geometry remains usable even if aircraft altitude is missing.
      const p = platform.frameCenter;
      if (centers && p && !platform.frameCenterOffEarth && validCoordinate([p.latitude,p.longitude])) {
        next.center = this.ground([p.latitude,p.longitude]);
      }
      if (footprints && platform.frameCorners?.length === 4 && !platform.frameCornersOffEarth?.some(Boolean)) {
        const corners = quad(platform.frameCorners.flatMap<GeoCoordinate>(point =>
          point ? [[point.latitude,point.longitude]] : []));
        if (corners) next.corners = corners.map(this.ground);
      }
    }

    // Never interpolate between registrations, missing geometry or different ring layouts.
    const key = JSON.stringify([branch?.id, next.corners.length]);
    this.goal = next;
    this.origin = origin;
    this.displayed = !model || key !== this.key ? next :
      smoothGroundGeometry(this.displayed,next,0,this.project) as Surface;
    this.key = key;
    const style: Paint = {
      ...groundPaint(branch,opts,base,platform.stale),
      connections:connections && !!origin,line:(opts.centerLine ?? true) && !!origin
    };
    this.updateGeometry();
    const styleKey = JSON.stringify([style,!!next.center,next.corners.length]);
    if (styleKey !== this.lastStyle) {
      this.paint(style);
      this.lastStyle = styleKey;
    }
    this.updateMarker();
    return {footprintShown:!!next.corners.length, centerShown:!!next.center, dashed:style.dash};
  }

  tick(elapsed: number, origin?: Cartesian3) {
    this.origin = origin;
    if (!this.smooth || equalGroundGeometry(this.displayed,this.goal)) return;
    const next = smoothGroundGeometry(this.displayed,this.goal,elapsed,this.project) as Surface;
    if (equalGroundGeometry(next,this.displayed)) return;
    this.displayed = next;
    this.updateGeometry();
    this.updateMarker();
    this.viewer.scene.requestRender();
  }

  private updateMarker() {
    const point = this.displayed.center;
    const entity = this.entities.get("marker");
    if (point && entity) {
      const position = entity.position as ConstantPositionProperty | undefined;
      if (position) position.setValue(point);
      else entity.position = new ConstantPositionProperty(point);
    }
  }

  private updateGeometry() {
    this.edges = [];
    this.fills = [];
    for (let i=0;i<this.displayed.corners.length;i+=4) {
      const ring = this.displayed.corners.slice(i,i+4);
      if (this.clamp) {
        this.edges.push([...ring,ring[0]]);
        // Cesium projects polygon vertices onto the ellipsoid in place. Do not
        // let that flatten the elevated endpoints used by rays and framing.
        this.fills.push(ring.map(point=>Cartesian3.clone(point)));
        continue;
      }
      // Fallback for contexts without depth textures. Drape a small mesh over
      // already loaded tiles. No per-vertex network requests or async races.
      const mix = (a: Cartesian3,b: Cartesian3,t: number) => Cartesian3.lerp(a,b,t,new Cartesian3());
      const n = 8;
      const rows = Array.from({length:n+1},(_,y) => {
        const a = mix(ring[0],ring[3],y/n), b = mix(ring[1],ring[2],y/n);
        return Array.from({length:n+1},(_,x) => this.project(mix(a,b,x/n),0.5));
      });
      for (let y=0;y<n;y++) for (let x=0;x<n;x++) {
        this.fills.push([rows[y][x],rows[y][x+1],rows[y+1][x+1],rows[y+1][x]]);
      }
      this.edges.push([...rows[0],...rows.slice(1).map(row=>row[n]),...rows[n].slice(0,n).reverse(),
        ...rows.slice(0,n).reverse().map(row=>row[0])]);
    }
  }

  private paint(style: Paint) {
    const keep = new Set<string>();
    const entity = (name: string) => {
      keep.add(name);
      let e = this.entities.get(name);
      if (!e) {
        e = this.viewer.entities.add({id: this.prefix + name});
        this.entities.set(name,e);
      }
      return e;
    };
    const color = Color.fromCssColorString(style.color).withAlpha(style.opacity);
    const center = Color.fromCssColorString(style.centerColor);
    const ground = {classificationType: ClassificationType.TERRAIN};
    this.edges.forEach((_,i) => {
      const positions = new CallbackProperty(()=>this.edges[i],false);
      const path = {...ground,positions,clampToGround:this.clamp,arcType:this.clamp?ArcType.GEODESIC:ArcType.NONE};
      if (style.contrast) entity("border-"+i).polyline = new PolylineGraphics({
        ...path,width:style.width+3,material:Color.BLACK.withAlpha(0.82),zIndex:this.clamp?1:undefined
      });
      entity("edge-"+i).polyline = new PolylineGraphics({
        ...path,width:style.width,zIndex:this.clamp?2:undefined,material:style.dash ? new PolylineDashMaterialProperty({color,dashLength:20}) : color
      });
    });
    if (style.fillOpacity > 0) this.fills.forEach((_,i) => {
      entity("fill-"+i).polygon = new PolygonGraphics({
        ...ground, hierarchy:new CallbackProperty(()=>new PolygonHierarchy(this.fills[i]),false),
        material:Color.fromCssColorString(style.fillColor).withAlpha(style.fillOpacity),perPositionHeight:!this.clamp
      });
    });
    if (style.connections) this.displayed.corners.forEach((_,i) => {
      entity("connection-"+i).polyline = new PolylineGraphics({
        positions:new CallbackProperty(()=>this.origin && this.displayed.corners[i] ? [this.origin,this.displayed.corners[i]] : [],false),
        arcType:ArcType.NONE,width:1.5,material:new PolylineDashMaterialProperty({color:color.withAlpha(0.65),dashLength:14})
      });
    });
    if (this.displayed.center) {
      entity("marker").billboard = new BillboardGraphics({
        image:marker(center.toCssColorString()),width:style.size,height:style.size,
        heightReference:HeightReference.CLAMP_TO_TERRAIN,disableDepthTestDistance:0
      });
      if (style.line) entity("center-line").polyline = new PolylineGraphics({
        positions:new CallbackProperty(()=>this.origin && this.displayed.center ? [this.origin,this.displayed.center] : [],false),
        arcType:ArcType.NONE,material:center.withAlpha(0.8),width:1.5
      });
    }
    for (const [name,e] of this.entities) if (!keep.has(name)) {
      this.viewer.entities.remove(e);
      this.entities.delete(name);
    }
  }

  destroy() {
    for (const entity of this.entities.values()) this.viewer.entities.remove(entity);
    this.entities.clear();
  }
}

const palette = ["#22C55E","#3B82F6","#A855F7","#06B6D4","#EF4444","#EC4899"];

/** Reconcile layers by persistent ID. An unconfigured scene keeps its single native/snapshot layer. */
export class GroundOverlay {
  snapshot?: GeoPresentationModel;
  selection?: string;
  options: GroundOverlayOptions = {};
  comparison?: GeoRegistrationSettings;
  singleVmti?: GeoVmtiOptions;
  get vmti() { return this.comparison ? this.comparison.vmti : this.singleVmti; }
  descriptors: GeoRegistrationDescriptor[] = [];
  private effectiveBranches?: GeoPresentationBranch[];
  videoActive=false;
  private effectiveLayers?: EffectiveGeoPresentationModel["layers"];
  private targetStyle?: VmtiStyle;
  private stale=false;
  private get legacyColors() { return this.snapshot?.mode==="legacy" || !this.comparison; }
  private detections?: GeoVmtiLayer;
  private diagnostics?: GeoDiagnosticsLayer;
  get summaries() { return this.diagnostics?.summaries; }
  get hasInteractions() { return this.diagnostics?.active || this.descriptors.some(b=>b.targetsShown); }
  private colors = new Map<string,string>();
  private layers = new Map<string,BranchLayer>();

  constructor(private viewer: Viewer, private id: string) {}

  get nativeRays() {
    return !this.snapshot || !this.comparison || this.comparison.frustum === "original";
  }

  configure(patch: GeoRegistrationOptions | null) {
    this.comparison = patch === null ? undefined : mergeRegistration(this.comparison,patch);
  }

  get framingPoints() {
    return Array.from(this.layers.values()).flatMap(layer=>layer.framingPoints).concat(this.detections?.framingPoints ?? [],this.diagnostics?.framingPoints ?? []);
  }

  private style(branch: GeoPresentationBranch): GeoBranchStyle {
    const config = this.comparison;
    if (!config) return this.options;
    const custom = Object.hasOwn(config.styles,branch.id) ? config.styles[branch.id] : undefined;
    const original = branch.id === "original";
    return {
      ...this.options,
      dashed:branch.styles.footprint.dashArray === undefined ? original : !!branch.styles.footprint.dashArray,
      ...custom
    };
  }

  /** Materialize a detached snapshot only on demand. The source remains available for later overrides. */
  effectiveModel(): EffectiveGeoPresentationModel | undefined {
    const source=this.snapshot, layers=this.effectiveLayers;
    if (!source || !layers) return;
    const selected=this.descriptors.find(b=>b.selected);
    const mode=this.comparison?.mode ?? (source.mode==="legacy" ? "legacy" :
      source.mode==="corrected" || (source.mode==="all" && (this.selection ?? selected?.id ?? "original")!=="original")
        ? "corrected" : "original");
    const branches=(this.effectiveBranches ?? source.branches).map((branch,i)=>{
      const b=this.descriptors[i];
      const opts=this.style(branch);
      const outline=branch.styles.footprint;
      const paint=groundPaint(branch,opts,b.color!,this.stale);
      const ground={...opts,footprints:b.footprintEnabled,frameCenters:b.centerEnabled,
        color:paint.color,dashed:paint.dash,outlineWidth:paint.width,fill:paint.fillOpacity>0,fillOpacity:paint.fillOpacity,
        markerSize:paint.size,contrast:paint.contrast,centerLine:opts.centerLine ?? true};
      return {...branch,visible:b.shown,selected:b.selected,validity:b.validity,ground,
        footprintShown:b.footprintShown,centerShown:b.centerShown,targetsShown:b.targetsShown,
        styles:{
          footprint:{...outline,color:paint.color,weight:paint.width,opacity:paint.opacity,fillOpacity:paint.fillOpacity,fillColor:paint.fillColor,
            dashArray:b.dashed ? outline.dashArray || "10 6" : undefined},
          frameCenter:{...branch.styles.frameCenter,color:paint.centerColor}
        },
        targets:Array.isArray(branch.targets) ? branch.targets.filter(Boolean).map(t=>({...t,
          style:{...t.style,...targetPaint(t,b,this.legacyColors,this.targetStyle)}})) : []};
    });
    return structuredClone({...source,mode,layers,branches});
  }

  sync(native: Ground | undefined, origin: Cartesian3 | undefined, visible: boolean, platform: Platform, nativeColor: string, showTargets=true, vmtiStyle?:VmtiStyle, sources?:VmtiSourceState) {
    const model = this.snapshot;
    const config = model && this.comparison;
    const keep = new Set<string>();
    const fallbackColor = (branch?: GeoPresentationBranch) => !branch ? nativeColor :
      branch.id === "original" ? "#F59E0B" : (config && this.colors.get(branch.id)) ?? "#22C55E";
    const draw = (key: string, branch: GeoPresentationBranch | undefined, style: GeoBranchStyle, connections=false) => {
      keep.add(key);
      let layer = this.layers.get(key);
      if (!layer) {
        layer = new BranchLayer(this.viewer,this.id+":graphic:geo-"+key);
        this.layers.set(key,layer);
      }
      return layer.sync(native,origin,visible,platform,fallbackColor(branch),model,branch,
        this.videoActive && !config ? {...style,footprints:false} : style,connections);
    };
    if (config) {
      const ids=model.branches.filter(b=>b.id!=="original").map(b=>b.id).sort();
      for (const id of ids) if (!this.colors.has(id)) this.colors.set(id,palette[this.colors.size%palette.length]);
      if (config.mode==="corrected" && (!config.branchId || config.branchId==="original")) {
        config.branchId=ids.find(id=>model.branches.some(b=>b.id===id && b.visible));
      }
    }
    const single=model && !config ? activeBranch(model,this.selection) : undefined;
    if (!model) draw("",undefined,this.options);
    this.targetStyle=vmtiStyle;
    this.stale=!!platform.stale;
    this.effectiveBranches=model?.branches.map(branch=>{
      if (!sources || !platform.vmtiReports || branch!==single) return branch;
      const selected=selectedVmtiTargets(sources,platform.vmtiReports);
      return {...branch,targetSource:"reported",validity:{...branch.validity,targets:!!selected.length},
        targets:presentTargets(selected,"original-reported",color=>({color}))};
    });
    const targets=this.effectiveBranches?.map(geographicTargets) ?? [];
    const vmti=this.vmti;
    const sourceVmti=model?.layers.vmti;
    const live=visible && !platform.stale;
    const enabled=live && showTargets && !!vmti && !!sourceVmti?.enabled && vmti.enabled!==false;
    const effectiveVmti={
      centroids:false,boundingBoxes:false,boundaries:false,labels:false,classification:false,confidence:false,tooltips:true,
      ...sourceVmti,...vmti,enabled
    };
    const diagnostics=live && config?.diagnostics ? {...model?.layers.diagnostics,...config.diagnostics} : {};
    this.effectiveLayers=model && {
      footprints:visible && (this.options.footprints ?? model.layers.footprints),
      frameCenters:visible && (this.options.frameCenters ?? model.layers.frameCenters),
      vmti:effectiveVmti,diagnostics
    };
    this.descriptors = (model?.branches ?? []).map((b,index)=>{
      const original=b.id==="original";
      const selected=config ? (config.mode==="original" ? original : config.mode==="corrected"
        ? b.id===config.branchId : b.id===(config.branchId ?? "original")) : b===single;
      const included=!config ? selected : config.mode==="all"
        ? original || config.branches===null || config.branches.includes(b.id)
        : config.mode==="original" ? original : !original && selected;
      const style:GeoBranchStyle=this.style(b);
      const shown=visible && b.visible && included;
      const result=shown ? draw(config ? "branch-"+encodeURIComponent(b.id)+"-" : "",b,style,
        config?.frustum==="all" || (config?.frustum==="selected" && selected)) : undefined;
      return {
        id:b.id,label:b.label,visible:b.visible,selected:selected && b.visible && included,shown,validity:{...geometryValidity(b),targets:targets[index].length>0},
        targets:targets[index].length,targetSource:b.targetSource ?? "unavailable",targetsShown:0,
        footprintEnabled:style.footprints ?? model!.layers.footprints,
        centerEnabled:style.frameCenters ?? model!.layers.frameCenters,targetsEnabled:enabled,
        color:groundPaint(b,style,fallbackColor(b),platform.stale).color,
        dashed:result?.dashed ?? style.dashed ?? !!b.styles.footprint.dashArray,
        footprintShown:!!result?.footprintShown,centerShown:!!result?.centerShown
      };
    });
    if (model && config?.diagnostics && visible && !platform.stale) {
      this.diagnostics ??= new GeoDiagnosticsLayer(this.viewer);
      this.diagnostics.sync(model,this.descriptors,config.diagnostics,
        showTargets && !!model.layers.vmti?.enabled && config.vmti?.enabled!==false);
    } else {
      this.diagnostics?.destroy();
      this.diagnostics=undefined;
    }
    if (model && enabled) {
      this.detections ??= new GeoVmtiLayer(this.viewer);
      this.detections.sync(model,this.descriptors,effectiveVmti,targets,this.legacyColors,vmtiStyle);
    } else {
      this.detections?.destroy();
      this.detections=undefined;
    }
    for (const [key,layer] of this.layers) if (!keep.has(key)) {
      layer.destroy();
      this.layers.delete(key);
    }
    this.viewer.scene.requestRender();
  }

  tick(elapsed: number, origin?: Cartesian3) {
    for (const layer of this.layers.values()) layer.tick(elapsed,origin);
  }

  destroy() {
    for (const layer of this.layers.values()) layer.destroy();
    this.detections?.destroy();
    this.diagnostics?.destroy();
    this.layers.clear();
  }
}
