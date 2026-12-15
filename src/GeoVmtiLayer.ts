import {
  ArcType, BillboardGraphics, Cartesian2, Cartesian3, Cartographic, ClassificationType,
  Color, CallbackProperty, ConstantPositionProperty, Entity, GroundPolylinePrimitive, GroundPrimitive, HeightReference,
  HorizontalOrigin, LabelGraphics, LabelStyle, PolygonGraphics, PolygonHierarchy, PolylineDashMaterialProperty,
  PolylineGraphics, VerticalOrigin, type Viewer
} from "cesium";
import {quad, validCoordinate} from "./geoPresentation.js";
import type {GeoCoordinate, GeoPresentationBranch, GeoPresentationModel, GeoPresentationTarget,
  GeoRegistrationBranch, GeoVmtiOptions, VmtiSelectionDetail} from "./geoPresentation.js";
import type {VmtiStyle} from "./types.js";
import {targetSurfacePoints} from "./targetGeometry.mjs";
import {defaultVmtiStyle} from "./vmtiStyle.mjs";

type Hit = {detail: VmtiSelectionDetail; tooltip?: string};
const hits = new WeakMap<Entity,Hit>();
export function vmtiHit(entity: Entity) { return hits.get(entity); }

// Validate the entire perimeter. Preserve concavities and handle date-line crossings.
function perimeter(points?: GeoCoordinate[]) {
  if (!Array.isArray(points) || !points.every(validCoordinate)) return;
  const ring=points.filter(([y,x],i)=>!i || y!==points[i-1][0] || x!==points[i-1][1]);
  if (ring.length<3) return;
  const [y,x]=ring[0], last=ring[ring.length-1];
  if (last[0]===y && last[1]===x) ring.pop();
  if (ring.length<3 || new Set(ring.map(p=>p.slice(0,2).join(","))).size!==ring.length) return;
  const dx=(lon:number)=>(lon-x+540)%360-180;
  let area=0;
  for (let i=2;i<ring.length;i++) {
    const a=ring[i-1],b=ring[i];
    area+=dx(a[1])*(b[0]-y)-dx(b[1])*(a[0]-y);
  }
  if (area) return ring;
}

/** Validate once for both availability counts and Cesium entities. */
export function geographicTargets(branch:GeoPresentationBranch) {
  const result:{t:GeoPresentationTarget;anchor:GeoCoordinate;center?:GeoCoordinate;boundary?:GeoCoordinate[];box?:GeoCoordinate[]}[]=[];
  if (!branch.validity.targets || branch.targetSource==="unavailable" || !Array.isArray(branch.targets)) return result;
  const seen=new Set<string>();
  for (const t of branch.targets) {
    if (!t || typeof t.id!=="string" || !t.id.trim() || seen.has(JSON.stringify([t.sourceKey,t.id]))) continue;
    const center=validCoordinate(t.center)?t.center:undefined;
    const boundary=perimeter(t.boundary);
    const box=Array.isArray(t.rectangle)?quad(t.rectangle):undefined;
    const anchor=center ?? (boundary ?? box)?.reduce((top,p)=>p[0]>top[0]?p:top);
    if (!anchor) continue;
    seen.add(JSON.stringify([t.sourceKey,t.id]));
    result.push({t,center,boundary,box,anchor});
  }
  return result;
}

export function targetPaint(t:GeoPresentationTarget, branch:GeoRegistrationBranch, legacy:boolean,
    style:VmtiStyle=defaultVmtiStyle) {
  const source=legacy || t.sourceKey ? t.color ?? t.style?.color ?? branch.color : branch.color;
  const color=typeof source==="string" && Color.fromCssColorString(source) ? source : style.reportedColor;
  const weight=style===defaultVmtiStyle && Number.isFinite(t.style?.weight) && t.style.weight!>0 ?
    Math.min(10,t.style.weight!) : style.width;
  return {color,weight};
}

function selection(platformId:string,branch:GeoPresentationBranch,t:GeoPresentationTarget,
  center?:GeoCoordinate,boundary?:GeoCoordinate[]):VmtiSelectionDetail {
  const d:VmtiSelectionDetail={platformId,branchId:branch.id,branchLabel:branch.label,targetId:t.id,provenance:t.provenance};
  if (t.sourceKey) Object.assign(d,{sourceKey:t.sourceKey,sourceLabel:t.sourceLabel,prefix:t.prefix});
  if (center) [d.latitude,d.longitude]=center;
  if (boundary) d.boundary=boundary;
  if (t.label) d.label=t.label;
  if (t.classification) d.classification=t.classification;
  if (t.classificationConfidence!=null) d.classificationConfidence=t.classificationConfidence;
  if (t.timestamp!=null) d.timestamp=t.timestamp;
  if (t.confidence!=null && String(t.confidence).trim()) {
    d.confidence=Number.isFinite(Number(t.confidence)) ? Number(t.confidence) : t.confidence;
  }
  return d;
}

function caption(d:VmtiSelectionDetail, options:GeoVmtiOptions) {
  const parts=[(d.prefix ?? '')+d.targetId];
  if (d.label && d.label!==d.targetId) parts.push(d.label);
  if (options.classification && d.classification && !parts.includes(d.classification)) parts.push(d.classification);
  if (options.confidence && d.confidence!=null) parts.push("Conf. "+d.confidence);
  return parts.join(" · ");
}

function tooltip(d:VmtiSelectionDetail, box:boolean) {
  const lines=["Target "+caption(d,{}),d.platformId+" · "+(d.sourceLabel ?? d.branchLabel)];
  if (d.classification) lines.push("Class  "+d.classification);
  if (d.classificationConfidence!=null) lines.push("Class confidence  "+d.classificationConfidence);
  if (d.confidence!=null) lines.push("Detection confidence  "+d.confidence);
  if (d.latitude!=null && d.longitude!=null) lines.push(d.latitude.toFixed(6)+", "+d.longitude.toFixed(6));
  if (d.boundary) lines.push("Geographic boundary · "+d.boundary.length+" vertices");
  if (box) lines.push("Geographic box");
  lines.push(d.provenance);
  if (d.timestamp!=null) lines.push(String(d.timestamp));
  return lines.join("\n");
}

function dot(color:Color) {
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><circle cx="18" cy="18" r="16" fill="white"/><circle cx="18" cy="18" r="12" fill="'+color.toCssHexString()+'" stroke="#081423" stroke-width="4"/></svg>';
  return "data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
}

type Item = {entity:Entity; paint?:string; positions?:Cartesian3[]; polygon?:PolygonHierarchy};

/** One snapshot layer per platform. Keys separate registrations and each pickable part. */
export class GeoVmtiLayer {
  private items=new Map<string,Item>();
  private clamp:boolean;
  framingPoints:Cartesian3[]=[];

  constructor(private viewer:Viewer) {
    this.clamp=GroundPolylinePrimitive.isSupported(viewer.scene) && GroundPrimitive.isSupported(viewer.scene);
  }

  private project=(p:Cartesian3)=>{
    const c=Cartographic.fromCartesian(p);
    const h=this.viewer.scene.globe.getHeight(c);
    return Cartesian3.fromRadians(c.longitude,c.latitude,Number.isFinite(h)?h!:0);
  };

  sync(model:GeoPresentationModel,branches:GeoRegistrationBranch[],show:GeoVmtiOptions,
      targets:ReturnType<typeof geographicTargets>[],legacy:boolean,style:VmtiStyle=defaultVmtiStyle) {
    const keep=new Set<string>();
    this.framingPoints=[];
    branches.forEach((b,index)=>{
      b.targetsShown=0;
      const branch=model.branches[index];
      if (!b.shown || !show.enabled) return;
      for (const {t,center,boundary,box,anchor} of targets[index]) {
        const detail=selection(model.platformId,branch,t,center,boundary);
        const hit={detail,tooltip:show.tooltips===false ? undefined : tooltip(detail,!!box)};
        const before=keep.size;
        const part=(kind:string)=>{
          const key=JSON.stringify([model.platformId,branch.id,t.sourceKey,t.id,kind]);
          keep.add(key);
          let item=this.items.get(key);
          if (!item) {
            item={entity:this.viewer.entities.add({id:"geo-vmti:"+key})};
            this.items.set(key,item);
          }
          hits.set(item.entity,hit);
          return item;
        };
        const paint=targetPaint(t,b,legacy,style);
        const color=Color.fromCssColorString(paint.color);
        const width=paint.weight;
        const position=([lat,lon]:GeoCoordinate)=>this.project(Cartesian3.fromDegrees(lon,lat));
        const line=(kind:string,ring:GeoCoordinate[],fill:boolean)=>{
          const item=part(kind), e=item.entity;
          const points=ring.map(position);
          this.framingPoints.push(...points);
          const positions=this.clamp ? [...points,points[0]] : targetSurfacePoints({closed:true,points},this.project);
          item.positions=positions;
          if (this.clamp) item.polygon=new PolygonHierarchy(points.map(p=>Cartesian3.clone(p)));
          const opacity=fill ? t.style?.fillOpacity ?? 0.18 : 0.07;
          const paint=JSON.stringify([color,width,opacity]);
          if (item.paint!==paint) {
            e.polyline=new PolylineGraphics({positions:new CallbackProperty(()=>item.positions,false),
              clampToGround:this.clamp,classificationType:ClassificationType.TERRAIN,
              arcType:this.clamp?ArcType.GEODESIC:ArcType.NONE,width,zIndex:this.clamp?5:undefined,
              material:fill?color:new PolylineDashMaterialProperty({color,dashLength:12})});
            if (this.clamp) e.polygon=new PolygonGraphics({classificationType:ClassificationType.TERRAIN,
              hierarchy:new CallbackProperty(()=>item.polygon,false),
              material:color.withAlpha(Math.max(0,Math.min(1,opacity))),zIndex:4});
            item.paint=paint;
          }
        };
        if (show.boundaries && boundary) line("boundary",boundary,true);
        if (show.boundingBoxes && box) line("box",box,false);
        const marker=!!(show.centroids && center);
        if (marker || show.labels) {
          const item=part("anchor"),e=item.entity;
          const point=position(anchor);
          this.framingPoints.push(point);
          if (e.position) (e.position as ConstantPositionProperty).setValue(point);
          else e.position=new ConstantPositionProperty(point);
          const text=show.labels ? caption(detail,show) : undefined;
          const paint=JSON.stringify([color,style.markerSize,text,marker]);
          if (item.paint!==paint) {
            const ground={heightReference:HeightReference.CLAMP_TO_TERRAIN,disableDepthTestDistance:0};
            const size=style.markerSize;
            e.billboard=marker ? new BillboardGraphics({...ground,image:dot(color),width:size,height:size}) : undefined;
            e.label=text ? new LabelGraphics({...ground,text,font:"bold 13px sans-serif",style:LabelStyle.FILL_AND_OUTLINE,
              fillColor:Color.lerp(color,Color.WHITE,.32,new Color()),outlineColor:Color.BLACK,outlineWidth:2,showBackground:true,
              backgroundColor:Color.fromCssColorString("#061322").withAlpha(.86),backgroundPadding:new Cartesian2(6,4),
              horizontalOrigin:HorizontalOrigin.CENTER,verticalOrigin:VerticalOrigin.BOTTOM,pixelOffset:new Cartesian2(0,-10)}) : undefined;
            item.paint=paint;
          }
        }
        if (keep.size>before) b.targetsShown++;
      }
    });
    this.prune(keep);
  }

  private prune(keep:Set<string>) {
    for (const [key,{entity}] of this.items) if (!keep.has(key)) {
      hits.delete(entity);
      this.viewer.entities.remove(entity);
      this.items.delete(key);
    }
  }

  destroy() { this.prune(new Set()); this.framingPoints=[]; }
}
