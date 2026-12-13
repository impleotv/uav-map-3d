import {
  ArcType, Cartesian3, Cartographic, ClassificationType, Color, GroundPolylinePrimitive, GroundPrimitive,
  ImageMaterialProperty, PolygonHierarchy, PolylineDashMaterialProperty, Rectangle, type Entity, type Viewer
} from "cesium";
import type {GeoCoordinate,GeoHistory,GeoStyle,HistoryOptions,PlatformHistoryUpdate} from "./geoPresentation.js";
import {historyKeys,mergeHistoryData,mergeHistoryOptions,resolveHistory,type HistoryKey} from "./historyData.js";
import {heatRaster} from "./historyHeatmap.js";
import {distanceMeters} from "./geo-core/geoMath.js";

type Resolved=ReturnType<typeof resolveHistory>;
const same=(a:GeoCoordinate,b:GeoCoordinate)=>a[0]===b[0] && a[1]===b[1];

/** Owns only the three history layers. No camera, telemetry or registration state. */
export class HistoryLayer {
  options?:HistoryOptions;
  private local:ReturnType<typeof mergeHistoryData>={};
  private source?:GeoHistory;
  private visible=false;
  private data?:Resolved;
  private groups=new Map<HistoryKey,{key:string;entities:Entity[];bounds:GeoCoordinate[]}>();
  private clamp:boolean;
  private dirty=true;

  constructor(private viewer:Viewer,private id:string) {
    this.clamp=GroundPrimitive.isSupported(viewer.scene) && GroundPolylinePrimitive.isSupported(viewer.scene);
  }

  configure(patch:HistoryOptions|null) {
    this.options=patch===null ? undefined : mergeHistoryOptions(this.options,patch);
    this.dirty=true;
  }

  update(patch:PlatformHistoryUpdate) {
    this.local=mergeHistoryData(this.local,patch);
    this.dirty=true;
  }

  get history() { return this.data && structuredClone(this.data); }

  private ground([lat,lon]:GeoCoordinate) {
    const height=this.viewer.scene.globe.getHeight(Cartographic.fromDegrees(lon,lat));
    return Cartesian3.fromDegrees(lon,lat,(Number.isFinite(height)?height!:0)+.6);
  }

  get framingPoints() {
    return [...this.groups.values()].flatMap(g=>g.bounds.map(p=>this.ground(p)));
  }

  private remove(kind:HistoryKey) {
    const group=this.groups.get(kind);
    if(!group) return;
    for(const entity of group.entities) this.viewer.entities.remove(entity);
    this.groups.delete(kind);
  }

  sync(source:GeoHistory|undefined,visible:boolean,terrainChanged=false) {
    const resample=terrainChanged && !this.clamp;
    if(!this.dirty && this.source===source && this.visible===visible && !resample) return;
    this.dirty=false;
    this.source=source;
    this.visible=visible;
    const data=this.data=resolveHistory(source,this.local,this.options,visible);
    for(const kind of historyKeys) {
      const layer=data[kind];
      if(!layer.visible || !layer.coordinates.length) { this.remove(kind);continue; }
      const key=JSON.stringify(layer);
      if(!resample && this.groups.get(kind)?.key===key) continue;
      this.remove(kind);
      const group={key,entities:[] as Entity[],bounds:[] as GeoCoordinate[]};
      this.groups.set(kind,group);
      const add=(graphic:Entity.ConstructorOptions)=>{
        const id=this.id+":graphic:geo-history-"+kind+"-"+group.entities.length;
        group.entities.push(this.viewer.entities.add({...graphic,id}));
      };
      if(kind==="heatmap") {
        this.heatmap(data.heatmap,add,group.bounds);
      } else {
        const rings=kind==="areas"?data.areas.coordinates:[data.path.coordinates];
        for(const ring of rings) {
          const points=ring.filter((point,i)=>!i || !same(point,ring[i-1]));
          if(points.length<2) continue;
          for(const p of points) group.bounds.push(p);
          if(kind==="areas" && !same(points[0],points.at(-1)!)) points.push(points[0]);
          this.shape(points,data[kind].style,kind==="areas",add);
        }
      }
    }
    this.viewer.scene.requestRender();
  }

  private shape(points:GeoCoordinate[],style:GeoStyle,area:boolean,add:(value:Entity.ConstructorOptions)=>void) {
    const positions:Cartesian3[]=[];
    if(this.clamp) {
      for(const [y,x] of points) positions.push(Cartesian3.fromDegrees(x,y));
    } else {
      // Densify outlines against loaded tiles when ground primitives are unavailable.
      positions.push(this.ground(points[0]));
      for(let i=1;i<points.length;i++) {
        const a=points[i-1],b=points[i],dx=(b[1]-a[1]+540)%360-180;
        const n=Math.max(1,Math.min(128,Math.ceil(distanceMeters(a,b)/20)));
        for(let k=1;k<=n;k++) positions.push(this.ground([a[0]+(b[0]-a[0])*k/n,(a[1]+dx*k/n+540)%360-180]));
      }
    }
    const color=Color.fromCssColorString(style.color!).withAlpha(style.opacity??1);
    const fill=area && this.clamp && (style.fillOpacity??0)>0;
    add({
      polyline:{positions,material:style.dashArray?new PolylineDashMaterialProperty({color}):color,
        width:style.weight,classificationType:ClassificationType.TERRAIN,clampToGround:this.clamp,
        arcType:this.clamp?ArcType.GEODESIC:ArcType.NONE,zIndex:this.clamp?(area?-2:-1):undefined},
      polygon:fill?{hierarchy:new PolygonHierarchy(positions.slice(0,-1)),
        material:Color.fromCssColorString(style.fillColor??style.color!).withAlpha(style.fillOpacity!),
        classificationType:ClassificationType.TERRAIN,zIndex:-3}:undefined
    });
  }

  private heatmap(layer:Resolved["heatmap"],add:(value:Entity.ConstructorOptions)=>void,bounds:GeoCoordinate[]) {
    if(!layer.style.opacity) return;
    const canvas=this.clamp && GroundPrimitive.supportsMaterials(this.viewer.scene) ?
      this.viewer.container?.ownerDocument?.createElement("canvas") : undefined;
    const context=canvas?.getContext("2d");
    const raster=heatRaster(layer.coordinates,layer.style,context?256:24);
    if(!raster) return;
    const {pixels,size,west,south,east,north,span}=raster;
    bounds.push([south,west],[north,east],[north,west],[south,east]);
    if(canvas && context) {
      canvas.width=canvas.height=size;
      const image=context.createImageData(size,size);
      image.data.set(pixels);
      context.putImageData(image,0,0);
      add({rectangle:{coordinates:Rectangle.fromDegrees(west,south,east,north),
        material:new ImageMaterialProperty({image:canvas,transparent:true}),
        classificationType:ClassificationType.TERRAIN,zIndex:-2}});
      return;
    }
    // Use a bounded set of terrain-sampled cells on older graphics contexts.
    for(let i=0;i<size*size;i++) {
      const offset=i*4;
      if(!pixels[offset+3]) continue;
      const lat=north-(Math.floor(i/size)+.5)*(north-south)/size;
      const lon=(west+(i%size+.5)*span/size+540)%360-180;
      add({position:this.ground([lat,lon]),point:{pixelSize:9,
        color:Color.fromBytes(pixels[offset],pixels[offset+1],pixels[offset+2],pixels[offset+3])}});
    }
  }

  destroy() {
    for(const key of historyKeys) this.remove(key);
    this.data=undefined;
    this.source=undefined;
    this.local={};
  }
}
