import type {GeoHeatmapPoint, HeatmapStyle} from "./geoPresentation.js";

const wrap=(x:number)=>((x+540)%360)-180;
const metersPerDegree=111195;

// Use the shortest enclosing longitude interval, including across the date line.
function extent(points:GeoHeatmapPoint[],radius:number) {
  const xs=points.map(p=>p[1]).sort((a,b)=>a-b);
  let start=xs[0],gap=start+360-xs[xs.length-1];
  for(let i=1;i<xs.length;i++) {
    if(xs[i]-xs[i-1]>gap) {
      gap=xs[i]-xs[i-1];
      start=xs[i];
    }
  }
  let south=90,north=-90;
  for(const [y] of points) { south=Math.min(south,y);north=Math.max(north,y); }
  const dy=radius/metersPerDegree;
  const dx=Math.min(180,dy/Math.max(.00001,Math.cos((north+south)*Math.PI/360)));
  const span=Math.min(360,360-gap+2*dx);
  return {west:span===360?-180:wrap(start-dx),span,south:Math.max(-90,south-dy),north:Math.min(90,north+dy),dx,dy};
}

// Binning first bounds the cost of overlapping samples. The compact kernel has
// unit peak so max is measured in the same units as the supplied intensities.
function blur(source:Float32Array,size:number,radius:number,horizontal:boolean) {
  const result=new Float32Array(source.length);
  const weights=Array.from({length:Math.ceil(radius)},(_,i)=>Math.pow(1-(i/radius)**2,2));
  const stride=horizontal?1:size;
  for(let index=0;index<source.length;index++) {
    const v=source[index];
    if(!v) continue;
    const pos=horizontal ? index%size : Math.floor(index/size);
    result[index]+=v;
    for(let i=1;i<weights.length;i++) {
      const delta=v*weights[i];
      if(i<=pos) result[index-i*stride]+=delta;
      if(i+pos<size) result[index+i*stride]+=delta;
    }
  }
  return result;
}

const ramp=[[30,95,220],[0,214,223],[106,235,118],[255,219,63],[255,72,41]];

export function heatRaster(input:GeoHeatmapPoint[],style:Required<HeatmapStyle>,size=256) {
  const points=input.filter(p=>(p[2]??1)>0);
  if(!points.length) return;
  const {west,span,north,south,dx,dy}=extent(points,style.radiusMeters);
  const bins=new Float32Array(size*size);
  const pixel=(v:number)=>Math.max(0,Math.min(size-1,Math.floor(v*size)));
  for(const [lat,lon,intensity=1] of points) {
    const x=pixel(((lon-west+360)%360)/span);
    const y=pixel((north-lat)/(north-south));
    bins[y*size+x]+=intensity;
  }
  const width=Math.max(1.5,size*dx/span),height=Math.max(1.5,size*dy/(north-south));
  const density=blur(blur(bins,size,width,true),size,height,false);
  const pixels=new Uint8ClampedArray(size*size*4);
  for(let i=0;i<density.length;i++) {
    if(!density[i]) continue;
    const t=Math.min(1,density[i]/style.max),scaled=t*(ramp.length-1);
    const j=Math.min(ramp.length-2,Math.floor(scaled));
    for(let c=0;c<3;c++) pixels[i*4+c]=ramp[j][c]+(ramp[j+1][c]-ramp[j][c])*(scaled-j);
    pixels[i*4+3]=255*style.opacity*Math.sqrt(t);
  }
  return {pixels,size,west,south,north,east:span===360?180:wrap(west+span),span};
}
