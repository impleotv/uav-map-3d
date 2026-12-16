import test from "node:test";
import assert from "node:assert/strict";
import {Cartesian3,Cartographic} from "cesium";
import {videoProjection,videoMesh,videoIndices,projectedSize,VideoDemand,cells} from "../dist/videoGeometry.mjs";
import {VideoLayer} from "../dist/VideoLayer.mjs";

const quad=[[10,179.99],[10,-179.99],[9.99,-179.97],[9.99,179.97]].map(([latitude,longitude])=>({latitude,longitude}));
test("changing edge feather redraws without requiring a new video frame",()=>{
  let redraws=0;
  const viewer={scene:{requestRender:()=>redraws++,postRender:{addEventListener:()=>()=>{}}}};
  const layer=new VideoLayer(viewer,"aircraft",{});
  layer.configure(true,1,quad);
  redraws=0;
  layer.configure(true,1,quad,0.2);
  assert.equal(redraws,1);
  assert.equal(layer.edgeFeather,0.2);
  layer.configure(true,0.5,quad);
  assert.equal(layer.edgeFeather,0.2);
  layer.configure(true,0.5,quad,0);
  assert.equal(layer.edgeFeather,0);
});
test("reported corners wrap the date line and preserve image order and projective weights",()=>{
  const projection=videoProjection(quad);
  const data=new Float32Array((cells+1)**2*6);
  const {corners}=videoMesh(projection,()=>200,data);
  corners.forEach((p,i)=>{
    assert.ok(Cartesian3.distance(p,Cartesian3.fromDegrees(quad[i].longitude,quad[i].latitude,200.5))<0.001);
    assert.ok(Math.abs(Cartographic.fromCartesian(p).height-200.5)<0.001);
  });
  assert.equal(videoIndices().length,cells*cells*6);
  assert.ok(Math.abs(projection.weight(1,1)-1)>0.01);
  const a=projection.xy(0,0), b=projection.xy(1,1);
  const w=projection.weight(1,1);
  const mid=projection.xy(w/(1+w),w/(1+w));
  assert.ok(Cartesian3.distance(mid,Cartesian3.midpoint(a,b,new Cartesian3()))<0.001);
});
test("partial, off-earth, collapsed and crossed footprints fail closed",()=>{
  for(const corners of [quad.slice(1),[null,...quad.slice(1)],[quad[0],quad[0],quad[2],quad[3]],
    [quad[0],quad[2],quad[1],quad[3]],[{latitude:92,longitude:0},...quad.slice(1)]]) assert.equal(videoProjection(corners),null);
});
test("demand accounts for rotation, viewport enclosure and clipping",()=>{
  const points=[[-2,-2],[-2,2],[2,2],[2,-2]].map(([x,y])=>({x,y,z:0,w:1}));
  assert.deepEqual(projectedSize(points,800,600),{width:1200,height:1600});
  assert.equal(projectedSize(points.map(p=>({...p,x:p.x+4})),800,600),null);
  assert.equal(projectedSize(points.map(p=>({...p,w:-1})),800,600),null);
  assert.ok(projectedSize(points.map((p,i)=>({...p,w:i<2?-0.2:2})),800,600));
});
test("tier changes are immediate on zoom-in, delayed on zoom-out and paused off screen",()=>{
  const d=new VideoDemand();
  const sample=(width,t)=>d.update({width,height:55},16/9,t);
  assert.equal(sample(319,0).width,320);
  assert.equal(sample(327,10).width,480);
  assert.equal(sample(318,250),undefined);
  assert.equal(sample(220,500),undefined);
  assert.equal(sample(220,1249),undefined);
  assert.equal(sample(220,1250).width,320);
  assert.equal(sample(1200,1260).width,960);
  assert.equal(d.update(null,16/9,1270).visible,false);
  assert.equal(d.update(null,16/9,1280),undefined);
  assert.deepEqual(sample(120,1290),{visible:true,width:160,height:90});
});
