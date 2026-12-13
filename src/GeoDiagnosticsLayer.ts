import {
  ArcType, CallbackProperty, Cartesian2, Cartesian3, Cartographic, ClassificationType, Color,
  ConstantPositionProperty, Entity, GroundPolylinePrimitive, GroundPrimitive, HeightReference,
  LabelGraphics, Matrix4, PolygonGraphics, PolygonHierarchy, PolylineDashMaterialProperty,
  PolylineGraphics, Transforms, type Viewer
} from "cesium";
import {describeShape, measurements, meters, readDiagnostics} from "./geoDiagnostics.js";
import type {CorrespondenceSelectionDetail, GeoCoordinate, GeoPresentationModel, GeoRegistrationBranch,
  GeoDiagnosticsOptions, RegistrationUncertainty} from "./geoPresentation.js";

type Hit={tooltip:string; point?:CorrespondenceSelectionDetail};
const hits=new WeakMap<Entity,Hit>();
export function diagnosticHit(entity:Entity) { return hits.get(entity); }

type Item={entity:Entity; paint?:string; vertices?:Cartesian3[]; fill?:PolygonHierarchy};
const world=([lat,lon]:GeoCoordinate)=>Cartesian3.fromDegrees(lon,lat);

// Horizontal metric semiaxes in a local east/north tangent plane. Bearings run clockwise from north.
export function uncertaintyRing(center:GeoCoordinate,shape:RegistrationUncertainty) {
  const frame=Transforms.eastNorthUpToFixedFrame(world(center));
  const circle="radiusMeters" in shape;
  const a=circle?shape.radiusMeters:shape.semiMajorMeters;
  const b=circle?shape.radiusMeters:shape.semiMinorMeters;
  const theta=circle?0:shape.orientationDegrees*Math.PI/180;
  const sin=Math.sin(theta),cos=Math.cos(theta);
  return Array.from({length:64},(_,i)=>{
    const major=a*Math.cos(i*Math.PI/32),minor=b*Math.sin(i*Math.PI/32);
    const local=new Cartesian3(major*sin+minor*cos,major*cos-minor*sin,0);
    return Matrix4.multiplyByPoint(frame,local,new Cartesian3());
  });
}

// Construct the chevron in Earth-fixed coordinates to use the short direction across the dateline.
function arrow(from:Cartesian3,to:Cartesian3) {
  const length=Cartesian3.distance(from,to);
  if (length<.001) return;
  const tip=Cartesian3.lerp(from,to,.65,new Cartesian3());
  const base=Cartesian3.lerp(from,to,.48,new Cartesian3());
  const delta=Cartesian3.subtract(tip,base,new Cartesian3());
  const side=Cartesian3.cross(delta,tip,new Cartesian3());
  if (Cartesian3.magnitudeSquared(side)<1e-10) return;
  Cartesian3.multiplyByScalar(Cartesian3.normalize(side,side),length*.09,side);
  return [Cartesian3.add(base,side,new Cartesian3()),tip,Cartesian3.subtract(base,side,new Cartesian3())];
}

export class GeoDiagnosticsLayer {
  private items=new Map<string,Item>();
  private clamp:boolean;
  readonly summaries=new Map<string,string[]>();
  framingPoints:Cartesian3[]=[];
  get active(){return this.items.size>0;}

  constructor(private viewer:Viewer) {
    this.clamp=GroundPolylinePrimitive.isSupported(viewer.scene) && GroundPrimitive.isSupported(viewer.scene);
  }

  private project=(p:Cartesian3,lift=0)=>{
    const c=Cartographic.fromCartesian(p);
    const height=this.viewer.scene.globe.getHeight(c);
    return Cartesian3.fromRadians(c.longitude,c.latitude,(Number.isFinite(height)?height!:0)+lift);
  };

  private path(item:Item,points:Cartesian3[],color:Color,width:number,ring=false) {
    const line=ring?[...points,points[0]]:points;
    if (this.clamp) {
      item.vertices=line;
      if (ring) item.fill=new PolygonHierarchy(points.map(p=>Cartesian3.clone(p)));
    } else {
      // Sample the loaded terrain along open vectors as well as closed uncertainty contours.
      const vertices:Cartesian3[]=[];
      for (let i=1;i<line.length;i++) {
        const count=ring?1:16;
        for (let j=0;j<count;j++) vertices.push(this.project(Cartesian3.lerp(line[i-1],line[i],j/count,new Cartesian3()),.5));
      }
      vertices.push(this.project(line[line.length-1],.5));
      item.vertices=vertices;
    }
    const paint=JSON.stringify([color,width,ring]);
    if (item.paint===paint) return;
    item.paint=paint;
    item.entity.polyline=new PolylineGraphics({
      positions:new CallbackProperty(()=>item.vertices,false),width,clampToGround:this.clamp,
      classificationType:ClassificationType.TERRAIN,arcType:this.clamp?ArcType.GEODESIC:ArcType.NONE,
      zIndex:this.clamp?3:undefined,
      material:ring?new PolylineDashMaterialProperty({color,dashLength:12}):color
    });
    if (ring && this.clamp) item.entity.polygon=new PolygonGraphics({
      hierarchy:new CallbackProperty(()=>item.fill,false),classificationType:ClassificationType.TERRAIN,
      material:color.withAlpha(.13),zIndex:2
    });
  }

  private badge(item:Item,position:Cartesian3,text:string,color:Color,point:boolean) {
    const e=item.entity;
    if (e.position) (e.position as ConstantPositionProperty).setValue(position);
    else e.position=new ConstantPositionProperty(position);
    const paint=JSON.stringify([text,color,point]);
    if (item.paint===paint) return;
    item.paint=paint;
    const ink=color.red*.299+color.green*.587+color.blue*.114>.42?Color.fromCssColorString("#051020"):Color.WHITE;
    e.label=new LabelGraphics({
      text,font:point?"bold 14px sans-serif":"bold 12px sans-serif",showBackground:true,
      backgroundColor:point?color:Color.fromCssColorString("#071827").withAlpha(.92),
      fillColor:point?ink:Color.lerp(color,Color.WHITE,.5,new Color()),
      backgroundPadding:new Cartesian2(5,4),pixelOffset:new Cartesian2(0,point?0:20),
      heightReference:HeightReference.CLAMP_TO_TERRAIN,disableDepthTestDistance:0
    });
  }

  sync(model:GeoPresentationModel,branches:GeoRegistrationBranch[],options:GeoDiagnosticsOptions,showTargets:boolean) {
    const show={...model.layers.diagnostics,...options};
    const keep=new Set<string>();
    this.framingPoints=[];
    this.summaries.clear();
    branches.forEach((b,index)=>{
      if (!b.shown) return;
      const data=readDiagnostics(model.branches[index]);
      if (!data) return;
      const color=Color.fromCssColorString(b.color ?? "") ?? Color.WHITE;
      const algorithm=[data.algorithm,data.algorithmVersion].filter(Boolean).join(" ");
      const part=(kind:string,id:string,hit:Hit)=>{
        const key=JSON.stringify([model.platformId,b.id,kind,id]);
        keep.add(key);
        let item=this.items.get(key);
        if (!item) {
          item={entity:this.viewer.entities.add({id:"geo-diagnostics:"+key})};
          this.items.set(key,item);
        }
        hits.set(item.entity,hit);
        return item;
      };
      const outline=(coords:GeoCoordinate,shape:RegistrationUncertainty,title:string,id:string)=>{
        if ("radiusMeters" in shape && !shape.radiusMeters) return;
        const ring=uncertaintyRing(coords,shape);
        const hit={tooltip:title+"\nReported uncertainty · "+describeShape(shape)};
        this.path(part("uncertainty",id,hit),ring,color,2,true);
        for (let i=0;i<ring.length;i+=8) this.framingPoints.push(this.project(ring[i]));
      };
      if (show.measurements) {
        this.summaries.set(b.id,measurements(data));
        if (data.center && data.centerDisplacementMeters!==undefined) {
          const position=this.project(world(data.center));
          const text=meters(data.centerDisplacementMeters);
          this.badge(part("measurement","center",{tooltip:b.label+" · Center shift "+text}),position,text,color,false);
          this.framingPoints.push(position);
        }
      }
      if (show.uncertainty && data.center && data.uncertainty) {
        outline(data.center,data.uncertainty,b.label+" · Frame center","center");
      }
      if (show.correctionVectors) for (const d of data.displacements) {
        if (!d.meters || (d.kind==="target" && !showTargets)) continue;
        const from=world(d.from),to=world(d.to);
        const head=arrow(from,to);
        if (!head) continue;
        const key=JSON.stringify([d.kind,d.corner,d.originalId,d.correctedId]);
        const name=d.kind==="center"?"Frame center":d.kind==="corner"?"Corner "+d.corner:
          "Target "+d.originalId+" → "+d.correctedId;
        const hit={tooltip:name+" · "+meters(d.meters)+"\nOriginal → "+b.label};
        const width=d.kind==="center"?4:2.5;
        this.path(part("vector",key,hit),[from,to],color,width);
        this.path(part("arrow",key,hit),head,color,width+1);
        this.framingPoints.push(this.project(from),this.project(to));
      }
      data.correspondences.forEach((p,i)=>{
        const coords:GeoCoordinate=[p.latitude,p.longitude];
        const title=b.label+" · Point "+p.id;
        if (show.uncertainty && p.uncertainty) outline(coords,p.uncertainty,title,"point:"+p.id);
        if (!show.correspondences) return;
        const point:CorrespondenceSelectionDetail={...p,platformId:model.platformId,branchId:b.id,branchLabel:b.label};
        if (data.algorithm) point.algorithm=data.algorithm;
        const lines=[title,p.latitude.toFixed(6)+", "+p.longitude.toFixed(6)];
        if (p.row!==undefined) lines.push("Row "+p.row+" · Column "+p.column);
        if (p.elevationMeters!==undefined) lines.push("Elevation "+meters(p.elevationMeters));
        if (p.uncertainty) lines.push("Uncertainty · "+describeShape(p.uncertainty));
        if (algorithm) lines.push(algorithm);
        const position=this.project(world(coords));
        this.badge(part("point",p.id,{point,tooltip:lines.join("\n")}),position,
          /^\d{1,2}$/.test(p.id)?p.id:String(i+1),color,true);
        this.framingPoints.push(position);
      });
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

  destroy(){this.prune(new Set());this.framingPoints=[];this.summaries.clear();}
}
