import {Cartesian3, Cartographic, Matrix4} from "cesium";
import {footprintProjection} from "./targetGeometry.mjs";

// Corners are in *image* order. Sorting geographically would lose camera roll.
export function videoProjection(corners) {
  if(corners?.length!==4 || !corners.every(p=>p && Number.isFinite(p.latitude) &&
    Number.isFinite(p.longitude) && Math.abs(p.latitude)<=90 && Math.abs(p.longitude)<=180)) return null;
  return footprintProjection(corners.map(p=>Cartesian3.fromDegrees(p.longitude,p.latitude)));
}

export const cells=16;
// Keep chord error below the half-metre surface lift on ordinary
// ellipsoid footprints. Account for uneven projective subdivision.
export function ellipsoidCells(mapping) {
    const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const corners = uv.map(([u, v]) => mapping.xy(u, v));
    const weights = uv.map(([u, v]) => mapping.weight(u, v));
    const diameter = Math.max(...corners.flatMap(a => corners.map(b => Cartesian3.distance(a, b))));
    if (diameter <= 2000)
        return 1;
    return diameter * Math.max(...weights) / Math.min(...weights) <= 8000 ? 4 : cells;
}
export function videoIndices(cells=16) {
  const indices=new Uint16Array(cells*cells*6);
  for(let j=0,k=0;j<cells;j++) for(let i=0;i<cells;i++) {
    const a=j*(cells+1)+i,b=a+cells+1;
    indices.set([a,b,a+1,a+1,b,b+1],k);
    k+=6;
  }
  return indices;
}

export function videoMesh(mapping, height, vertices, cells=16) {
  const points=[],corners=[];
  for(let j=0,k=0;j<=cells;j++) for(let i=0;i<=cells;i++) {
    const u=i/cells,v=j/cells;
    const p=Cartographic.fromCartesian(mapping.toWorld(mapping.xy(u,v)));
    const z=height(p);
    p.height=(Number.isFinite(z)?z:0)+0.5;
    const point=Cartographic.toCartesian(p);
    points.push(point);
    if((!i||i===cells)&&(!j||j===cells)) corners[j===0?(i?1:0):(i?2:3)]=point;
    const local=mapping.toLocal(point);
    // Interpolate homogeneous image coordinates, then divide in the fragment
    // shader. This keeps lines straight on both sides of every mesh diagonal.
    const w=mapping.weight(u,v);
    vertices.set([local.x,local.y,local.z,u*w,v*w,w],k);
    k+=6;
  }
  const edge=[],stride=cells+1;
  for(let i=0;i<cells;i++) edge.push(points[i]);
  for(let i=0;i<cells;i++) edge.push(points[i*stride+cells]);
  for(let i=cells;i>0;i--) edge.push(points[cells*stride+i]);
  for(let i=cells;i>0;i--) edge.push(points[i*stride]);
  edge.push(points[0]);
  return {points,corners,edge,cells,modelMatrix:Matrix4.clone(mapping.world)};
}

// Clip in homogeneous coordinates so a near-plane crossing or a footprint
// surrounding the whole viewport still counts as visible.
export function projectedSize(clip,width,height) {
  if(!width||!height||clip.length!==4) return null;
  let poly=clip;
  for(const axis of ["x","y","z"]) for(const sign of [-1,1]) {
    const next=[];
    for(let i=0;i<poly.length;i++) {
      const a=poly[i],b=poly[(i+1)%poly.length];
      const d=a.w+sign*a[axis],e=b.w+sign*b[axis];
      if(d>=0) next.push(a);
      if((d<0)!==(e<0)) {
        const t=d/(d-e),p={};
        for(const k of ["x","y","z","w"]) p[k]=a[k]+(b[k]-a[k])*t;
        next.push(p);
      }
    }
    poly=next;
    if(!poly.length) return null;
  }
  const edge=(a,b)=>a.w<=0||b.w<=0 ? Math.max(width,height) :
    Math.hypot((a.x/a.w-b.x/b.w)*width/2,(a.y/a.w-b.y/b.w)*height/2);
  const [a,b,c,d]=clip;
  return {width:Math.ceil(Math.max(edge(a,b),edge(d,c))),height:Math.ceil(Math.max(edge(a,d),edge(b,c)))};
}

export class VideoDemand {
  tier=0;
  since=null;
  update(size,aspect,now) {
    const tiers=[0,160,320,480,640,960];
    const width=size?Math.max(size.width,size.height*aspect,1):0;
    const tier=tiers.find(n=>n>=width)??960;
    if(tier && tier<this.tier && width<=tiers[tiers.indexOf(this.tier)-1]*0.8) {
      this.since??=now;
      if(now-this.since<750) return;
    } else {
      this.since=null;
      if(tier && tier<=this.tier) return;
    }
    this.since=null;
    if(tier===this.tier) return;
    this.tier=tier;
    return {visible:!!tier,width:tier,height:Math.round(tier/aspect)};
  }
}
