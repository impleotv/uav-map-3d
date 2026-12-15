import assert from "node:assert/strict";
import test from "node:test";
import { diagnosticHit, uncertaintyRing } from "../dist/GeoDiagnosticsLayer.js";
import { heatRaster } from "../dist/historyHeatmap.js";
import { vmtiHit } from "../dist/GeoVmtiLayer.js";
import { TargetLayer } from "../dist/TargetLayer.mjs";
import { PrimitiveCollection, Cartesian3, Cartographic, Ellipsoid, EllipsoidTerrainProvider, EntityCollection, HeightReference, PerspectiveFrustum } from "cesium";
import { Scene, normalizeFrustumStyle } from "../dist/index.js";

for(const name of ["HTMLCanvasElement","HTMLImageElement","ImageBitmap","OffscreenCanvas"]) globalThis[name]??=class {};
const platform={id:"p",sourceId:"feed",name:"One",position:{latitude:41,longitude:-105,height:2000},
  frameCenter:{latitude:41.01,longitude:-105},attitude:null,sensor:null,range:null,fov:null};
const branch=(id,y)=>({id,label:id,visible:true,source:id==="original"?"original":"amendment",
  center:[y,-105],centerElevation:{meters:987,reference:"MSL"},validity:{center:true,footprints:true,targets:false},
  footprints:[[[y+0.01,-105.01],[y+0.01,-104.99],[y-0.01,-104.99],[y-0.01,-105.01],[y+0.01,-105.01]]],
  styles:{footprint:{color:"#22c55e"},frameCenter:{}},targets:[],targetSource:"unavailable"});
const model=(id="p")=>({version:1,mode:"all",platformId:id,platform:{name:"One"},timestamp:0,
  layers:{footprints:true,frameCenters:true,vmti:{enabled:true,centroids:true,boundingBoxes:true},diagnostics:{}},
  history:{altitudeReference:"unknown",areas:{coordinates:[],visible:false,style:{}},path:{coordinates:[],visible:false,style:{}}},
  branches:[branch("original",41),branch("a",41.03),branch("b",41.04)]});

function fixture(data=platform,clamp=true) {
  const scene=Object.create(Scene.prototype),entities=new EntityCollection(),errors=[],flights=[],status=[];
  const globe={getHeight:()=>125,pick:()=>undefined};
  const context={depthTexture:clamp,stencilBuffer:clamp};
  const noop=()=>{};
  Object.assign(scene,{platforms:new Map(),mode:"orbit",destroyed:false,initialFramed:true,platformUpdateTime:1,
    geoid:()=>0,modelChecks:new Map(),frustumStyle:normalizeFrustumStyle(),mapGeneration:0,
    removeCameraListener:noop,removeSelectionListener:noop,removeTerrainListener:noop,removePrimitiveListener:noop,
    options:{onError:e=>errors.push(e),onStatus:(_,s)=>status.push(s),assetBaseUrl:"http://localhost/scene/"},
    viewer:{entities,terrainProvider:new EllipsoidTerrainProvider(),canvas:{clientWidth:1000,clientHeight:700,removeEventListener:noop},
      scene:{requestRender:noop,globe,context,frameState:{context},screenSpaceCameraController:{}},destroy:noop,resize:noop,
      camera:{frustum:new PerspectiveFrustum(),cancelFlight:noop,lookAtTransform:noop,setView:noop,flyToBoundingSphere:b=>flights.push(b)}}});
  scene.upsertPlatforms([data]);
  const geo=(suffix,id="p")=>entities.getById(id+":graphic:geo-"+suffix);
  const center=()=>Cartographic.fromCartesian(geo("marker").position.getValue());
  return {scene,geo,entities,globe,errors,status,flights,center};
}

test("snapshot input and output are detached, invalid replacements are atomic, original API returns on clear",()=>{
  const {scene,geo,errors,entities,flights}=fixture();
  const ray=entities.getById("p:graphic:line-0");
  assert.equal(ray.show,true);
  const input=model();
  scene.setPresentationModel(input);
  input.branches[0].center[0]=5;
  scene.getPresentationModel("p").branches.pop();
  assert.deepEqual(scene.getPresentationModel("p"),model());
  assert.equal(ray.show,false);
  for(const invalid of [{...model(),version:2},model(" "),model("other"),{...model(),branches:[branch("a",1),branch("a",2)]}])
    scene.setPresentationModel(invalid);
  assert.equal(errors.length,4);
  assert.deepEqual(scene.getPresentationModel("p"),model());
  scene.clearPresentationModel("p");
  assert.equal(scene.getPresentationModel("p"),undefined);
  assert.equal(geo("marker"),undefined);
  assert.equal(ray.show,true);
  assert.equal(flights.length,0);
});

test("All remembers an explicit selection through reorder, loss and restoration. Other modes follow snapshot visibility",()=>{
  const {scene,geo,center,status}=fixture();
  const data=model();
  scene.setPresentationModel(data);
  const active=()=>scene.getGeoRegistrationBranches("p").find(b=>b.selected)?.id;
  assert.equal(active(),"original");
  scene.setGeoRegistrationBranch("p","b");
  assert.ok(Math.abs(center().latitude*180/Math.PI-41.04)<1e-6);
  data.branches.reverse();
  scene.setPresentationModel(data);
  assert.equal(active(),"b");
  data.branches.shift();
  scene.setPresentationModel(data);
  assert.equal(active(),undefined);
  assert.equal(geo("edge-0"),undefined);
  assert.equal(geo("marker"),undefined);
  assert.match(status.at(-1),/unavailable/);
  scene.setPresentationModel(model());
  assert.equal(active(),"b");
  scene.setPresentationModel({...data,mode:"corrected"});
  assert.equal(active(),"a");
  scene.setPresentationModel({...data,mode:"original"});
  assert.equal(active(),"original");
  scene.setPresentationModel({...data,mode:"legacy",branches:[branch("other",12)]});
  assert.equal(active(),"other");
});

test("ground outline and fill share four corners, terrain refinement updates heights independently of reported elevation",()=>{
  const {scene,geo,center,globe}=fixture();
  scene.setPresentationModel(model());
  const edge=geo("edge-0").polyline,fill=geo("fill-0").polygon;
  assert.equal(edge.clampToGround.getValue(),true);
  assert.equal(fill.perPositionHeight.getValue(),false);
  assert.deepEqual(edge.positions.getValue().slice(0,4),fill.hierarchy.getValue().positions);
  assert.equal(edge.positions.getValue().length,5);
  assert.equal(geo("marker").billboard.heightReference.getValue(),HeightReference.CLAMP_TO_TERRAIN);
  assert.equal(geo("marker").billboard.disableDepthTestDistance.getValue(),0);
  assert.ok(Math.abs(center().height-125)<0.001);
  globe.getHeight=()=>-36;
  scene.render(scene.platforms.get("p"));
  scene.updatePlatforms(1500);
  assert.ok(Math.abs(center().height+36)<0.001);
  assert.equal(scene.getPresentationModel("p").branches[0].centerElevation.meters,987);
  assert.ok(Cartesian3.equals(geo("center-line").polyline.positions.getValue()[1],geo("marker").position.getValue()));
});

test("missing or invalid shapes clear independently, without fallback to native geometry",()=>{
  const {scene,geo}=fixture();
  const data=model();
  scene.setPresentationModel(data);
  data.branches[0].footprints[0].splice(1,1);
  scene.setPresentationModel(data);
  assert.equal(geo("fill-0"),undefined);
  assert.ok(geo("marker"));
  data.branches[0].center=[91,0];
  scene.setPresentationModel(data);
  assert.equal(geo("marker"),undefined);
  assert.equal(geo("center-line"),undefined);
  const hidden=model();
  hidden.layers.frameCenters=hidden.layers.footprints=false;
  scene.setPresentationModel(hidden);
  assert.equal(geo("marker"),undefined);
  assert.equal(geo("edge-0"),undefined);
});

test("no aircraft position is required for snapshot geometry or explicit framing",()=>{
  const {scene,geo,flights}=fixture({...platform,position:null});
  scene.setPresentationModel(model());
  assert.ok(geo("marker") && geo("edge-0"));
  assert.equal(geo("center-line"),undefined);
  assert.equal(flights.length,0);
  scene.fitAll();
  assert.equal(flights.length,1);
  scene.configureModel("p",{visible:false,preset:"uav",scale:1});
  assert.equal(geo("edge-0"),undefined);
  assert.equal(geo("marker"),undefined);
});

test("styles stay per platform, repeated updates reuse entities and source lifetime changes release overlays",()=>{
  const {scene,geo,entities,flights}=fixture();
  scene.upsertPlatforms([{...platform,id:"q",sourceId:"second"}]);
  scene.setPresentationModel(model("q"));
  scene.setPresentationModel(model());
  const edge=geo("edge-0"),count=entities.values.length;
  for(let i=0;i<60;i++) scene.setPresentationModel(model());
  assert.equal(entities.values.length,count);
  assert.equal(edge,geo("edge-0"));
  scene.configureGroundOverlays("p",{fill:false,contrast:false,outlineWidth:5,markerSize:26,centerLine:false});
  assert.equal(geo("fill-0"),undefined);
  assert.equal(geo("border-0"),undefined);
  assert.equal(geo("center-line"),undefined);
  assert.equal(edge.polyline.width.getValue(),5);
  assert.equal(geo("marker").billboard.width.getValue(),26);
  assert.equal(geo("marker","q").billboard.width.getValue(),18);
  assert.throws(()=>scene.configureGroundOverlays("p",{fillOpacity:2}));
  assert.equal(flights.length,0);
  scene.upsertPlatforms([{...platform,generation:"next"}]);
  assert.equal(scene.getPresentationModel("p"),undefined);
  scene.setPresentationModel(model());
  scene.upsertPlatforms([{...platform,generation:"next",sourceId:"new"}]);
  assert.equal(geo("marker"),undefined);
  scene.resetSource("second");
  assert.equal(geo("marker","q"),undefined);
  scene.setPresentationModel(model());
  scene.destroy();
  assert.equal(geo("marker"),undefined);
  assert.equal(scene.getPresentationModel("p"),undefined);
});

test("fallback samples loaded terrain for subdivided edges and fill cells",()=>{
  const {scene,geo}=fixture(platform,false);
  scene.setPresentationModel(model());
  const points=geo("edge-0").polyline.positions.getValue();
  assert.equal(points.length,33);
  assert.ok(points.every(p=>Math.abs(Cartographic.fromCartesian(p).height-125.5)<0.001));
  assert.equal(geo("fill-63").polygon.perPositionHeight.getValue(),true);
  scene.removePlatform("p");
  assert.equal(geo("fill-63"),undefined);
});

test("Cesium-only hosts can enhance native geographic data without providing any snapshot",()=>{
  const data={...platform,position:null,frameCorners:branch("original",41).footprints[0].slice(0,4)
    .map(([latitude,longitude])=>({latitude,longitude}))};
  const {scene,geo}=fixture(data);
  scene.configureGroundOverlays("p",{markerSize:22});
  assert.ok(geo("edge-0"));
  assert.equal(geo("marker").billboard.width.getValue(),22);
  assert.equal(scene.getPresentationModel("p"),undefined);
  scene.upsertPlatforms([{...data,frameCornersOffEarth:[false,true],frameCenterOffEarth:true}]);
  assert.equal(geo("marker"),undefined);
  assert.equal(geo("edge-0"),undefined);
  scene.clearPresentationModel("p");
  assert.equal(geo("fill-0"),undefined);
});

test("comparison is opt-in, isolates branch geometry and retains selection on reordering and restoration",()=>{
  const {scene,geo,flights,entities}=fixture();
  const data=model();
  scene.setPresentationModel(data);
  scene.setGeoRegistrationBranch("p","a");
  assert.equal(scene.getGeoRegistrationOptions("p"),undefined);
  const shown=()=>scene.getGeoRegistrationBranches("p").filter(b=>b.shown).map(b=>b.id).sort();
  assert.deepEqual(shown(),["a"]);
  scene.configureGeoRegistration("p",{mode:"all",branchId:"b"});
  assert.deepEqual(shown(),["a","b","original"]);
  assert.equal(geo("marker"),undefined);
  const a=geo("branch-a-edge-0"), b=geo("branch-b-marker");
  assert.ok(a && b && geo("branch-original-fill-0"));
  const count=entities.values.length;
  for(let i=0;i<25;i++) {
    data.branches.reverse();
    scene.setPresentationModel(data);
  }
  assert.equal(a,geo("branch-a-edge-0"));
  assert.equal(b,geo("branch-b-marker"));
  assert.equal(entities.values.length,count);
  scene.configureGeoRegistration("p",{mode:"corrected"});
  assert.deepEqual(shown(),["b"]);
  assert.equal(geo("branch-a-edge-0"),undefined);
  const partial={...data,branches:data.branches.filter(b=>b.id!=="b")};
  scene.setPresentationModel(partial);
  assert.deepEqual(shown(),[]);
  scene.setPresentationModel(data);
  assert.deepEqual(shown(),["b"]);
  scene.configureGeoRegistration("p",{mode:"original"});
  assert.deepEqual(shown(),["original"]);
  scene.configureGeoRegistration("p",{mode:"all",branches:["a"]});
  assert.deepEqual(shown(),["a","original"]);
  scene.configureGeoRegistration("p",null);
  assert.deepEqual(shown(),["a"]);
  assert.equal(geo("branch-a-marker"),undefined);
  assert.ok(geo("marker"));
  assert.equal(flights.length,0);
});

test("branch options patch independently, mask source-hidden branches, isolate platforms and validate atomically",()=>{
  const {scene,geo}=fixture();
  scene.upsertPlatforms([{...platform,id:"q"}]);
  const input=model();
  input.branches[2].visible=false;
  input.branches[1].styles.footprint.fillColor="#ff0000";
  scene.setPresentationModel(input);
  scene.setPresentationModel(model("q"));
  const patch={mode:"all",branches:["a","b"],styles:{a:{color:"#654321",outlineWidth:6,frameCenters:false,dashed:true}}};
  scene.configureGeoRegistration("p",patch);
  patch.branches.pop();
  scene.configureGeoRegistration("p",{styles:{a:{fill:false}}});
  assert.equal(geo("branch-a-edge-0").polyline.width.getValue(),6);
  assert.equal(geo("branch-a-marker"),undefined);
  assert.equal(geo("branch-a-fill-0"),undefined);
  assert.equal(geo("branch-b-edge-0"),undefined);
  assert.ok(geo("branch-original-marker"));
  assert.ok(geo("marker","q"));
  const before=scene.getGeoRegistrationOptions("p");
  assert.deepEqual(before.branches,["a","b"]);
  for(const invalid of [{mode:"unknown"},{frustum:"unknown"},{branches:[10]},{styles:{a:{outlineWidth:-1}}}]) {
    assert.throws(()=>scene.configureGeoRegistration("p",invalid));
    assert.deepEqual(scene.getGeoRegistrationOptions("p"),before);
  }
  before.styles.a.color="blue";
  assert.equal(scene.getGeoRegistrationBranches("p")[1].color,"#654321");
  scene.configureGeoRegistration("p",{styles:{a:null}});
  assert.ok(geo("branch-a-marker") && geo("branch-a-fill-0"));
  const restored=geo("branch-a-fill-0").polygon.material.color.getValue();
  assert.deepEqual([restored.red,restored.green,restored.blue],[1,0,0]);
  scene.configureGeoRegistration("p",{mode:"corrected"});
  assert.equal(scene.getGeoRegistrationOptions("p").branchId,"a");
  scene.upsertPlatforms([{...platform,generation:"reset"}]);
  assert.equal(scene.getGeoRegistrationOptions("p"),undefined);
  assert.equal(geo("branch-a-marker"),undefined);
});

test("native and comparison rays switch independently and polygon projection cannot flatten connection endpoints",()=>{
  const data={...platform,frameCorners:branch("original",41).footprints[0].slice(0,4)
    .map(([latitude,longitude])=>({latitude,longitude}))};
  const {scene,geo,entities}=fixture(data);
  scene.setPresentationModel(model());
  scene.configureGeoRegistration("p",{mode:"all",branchId:"a"});
  const physical=entities.getById("p:graphic:line-0");
  assert.ok(physical.show);
  scene.configureGeoRegistration("p",{frustum:"selected"});
  assert.equal(physical.show,false);
  assert.equal(geo("branch-b-connection-0"),undefined);
  const ray=geo("branch-a-connection-0");
  const positions=geo("branch-a-fill-0").polygon.hierarchy.getValue().positions;
  for(const p of positions) Ellipsoid.WGS84.scaleToGeodeticSurface(p,p);
  const corner=ray.polyline.positions.getValue()[1];
  assert.ok(Math.abs(Cartographic.fromCartesian(corner).height-125)<0.001);
  scene.setGeoRegistrationBranch("p","b");
  assert.ok(geo("branch-b-connection-3"));
  assert.equal(geo("branch-a-connection-0"),undefined);
  scene.configureGeoRegistration("p",{frustum:"all"});
  assert.ok(geo("branch-a-connection-3") && geo("branch-original-connection-2"));
  scene.configureGeoRegistration("p",{frustum:"off"});
  assert.ok(geo("branch-b-center-line"));
  assert.equal(geo("branch-b-connection-0"),undefined);
  assert.equal(physical.show,false);
  scene.configureGeoRegistration("p",{frustum:"original"});
  assert.equal(physical.show,true);
});

test("legend updates without replacing the disclosure, escapes labels and cleans up with its viewer",async()=>{
  const {JSDOM}=await import("jsdom");
  const dom=new JSDOM("<div id='viewer'></div>");
  const host=dom.window.document.getElementById("viewer");
  const {scene}=fixture();
  scene.viewer.canvas.parentElement=host;
  const changes=[],descriptions=[];
  scene.options.onGeoRegistrationChange=e=>changes.push(e);
  scene.options.onGeoRegistrationBranches=e=>descriptions.push(e);
  const data=model();
  data.branches[1].label="<img src=x>";
  data.branches[2].styles.footprint={};
  data.branches[1].styles.footprint={};
  scene.setPresentationModel(data);
  assert.equal(host.children.length,0);
  scene.configureGeoRegistration("p",{mode:"all",branches:["a","b"]});
  const legend=host.querySelector("details");
  legend.open=true;
  assert.ok(legend.textContent.includes("<img src=x>"));
  assert.equal(host.querySelector("img"),null);
  const initial=scene.getGeoRegistrationBranches("p");
  assert.notEqual(initial[1].color,initial[2].color);
  const length=descriptions.length;
  data.branches[0].center[0]+=0.01;
  scene.setPresentationModel(data);
  assert.equal(descriptions.length,length);
  assert.equal(changes.length,1);
  scene.setPresentationModel({...data,branches:data.branches.slice(0,2)});
  assert.ok(legend.open);
  assert.match(legend.textContent,/Unavailable · b/);
  scene.configureGeoRegistration("p",{legend:false});
  assert.equal(host.children.length,0);
  scene.configureGeoRegistration("p",{legend:true,mode:"corrected",branchId:"b"});
  assert.match(host.textContent,/Unavailable · b/);
  scene.configureModel("p",{visible:false});
  assert.equal(host.children.length,0);
  scene.configureModel("p",{visible:true});
  assert.match(host.textContent,/Unavailable · b/);
  scene.upsertPlatforms([{...platform,id:"q",sourceId:"q"}]);
  scene.setPresentationModel(model("q"));
  scene.configureGeoRegistration("q",{mode:"original"});
  assert.equal(host.querySelectorAll("section").length,2);
  scene.removePlatform("q");
  assert.equal(host.querySelectorAll("section").length,1);
  assert.deepEqual(descriptions.at(-1).branches,[]);
  scene.destroy();
  assert.equal(host.children.length,0);
  dom.window.close();
});

function detections(){
  const data=model();
  data.layers.vmti={enabled:true,centroids:true,boundingBoxes:true,boundaries:true,labels:true,classification:true};
  for (const b of data.branches) {
    const [y,x]=b.center;
    b.validity.targets=true;
    b.targetSource=b.id==="b"?"inherited-offsets":"reported";
    const provenance=b.id==="original"?"original-reported":b.id==="a"?"amended-reported":"inherited-offsets";
    b.targets=[{id:"101",center:b.center,rectangle:b.footprints[0],classification:"Truck",label:"Test",
      confidence:"0",classificationConfidence:93,timestamp:0,provenance,style:{}},
      {id:"202",boundary:[[y,x],[y+.002,x],[y+.001,x+.001],[y+.001,x+.002],[y,x+.001],[y,x]],
        provenance,style:{},classification:"<img src=x>"}];
  }
  return data;
}
const targetParts=entities=>entities.values.filter(e=>vmtiHit(e));
function findPart(entities,branch,id,kind) {
  return targetParts(entities).find(e=>{
    const {detail}=vmtiHit(e);
    return detail.branchId===branch && detail.targetId===id && (kind==="anchor"?e.position:e.polyline);
  });
}

test("snapshot VMTI follows terrain, branch identity and layer switches without inventing a center",()=>{
  const {scene,entities,flights,globe}=fixture();
  const data=detections();
  scene.setPresentationModel(data);
  scene.configureGeoRegistration("p",{mode:"all"});
  assert.equal(targetParts(entities).length,0);
  scene.configureGeoRegistration("p",{vmti:{confidence:true}});
  assert.equal(targetParts(entities).length,12);
  assert.deepEqual(scene.getGeoRegistrationBranches("p").map(b=>b.targetsShown),[2,2,2]);
  const anchor=findPart(entities,"a","101","anchor");
  assert.equal(anchor.label.text.getValue(),"101 · Test · Truck · Conf. 0");
  assert.equal(anchor.billboard.heightReference.getValue(),HeightReference.CLAMP_TO_TERRAIN);
  assert.equal(anchor.label.disableDepthTestDistance.getValue(),0);
  const extent=findPart(entities,"a","101","box");
  assert.equal(extent.polyline.clampToGround.getValue(),true);
  assert.equal(extent.polyline.positions.getValue().length,5);
  assert.deepEqual(vmtiHit(extent).detail,vmtiHit(anchor).detail);
  assert.equal(vmtiHit(anchor).detail.confidence,0);
  assert.equal(vmtiHit(anchor).detail.timestamp,0);
  const boundary=findPart(entities,"b","202","boundary");
  assert.equal(boundary.polygon.hierarchy.getValue().positions.length,5);
  assert.equal(vmtiHit(boundary).detail.provenance,"inherited-offsets");
  assert.ok(!("latitude" in vmtiHit(boundary).detail));
  assert.equal(findPart(entities,"b","202","anchor").billboard,undefined);
  assert.match(vmtiHit(anchor).tooltip,/Class confidence  93/);
  globe.getHeight=()=>290;
  data.branches.reverse();
  for(let i=0;i<5;i++) scene.setPresentationModel(data);
  assert.equal(findPart(entities,"a","101","anchor"),anchor);
  assert.ok(Math.abs(Cartographic.fromCartesian(anchor.position.getValue()).height-290)<.001);
  scene.configureGeoRegistration("p",{mode:"corrected",branchId:"a",vmti:{centroids:false,boundaries:false,tooltips:false}});
  assert.equal(vmtiHit(boundary),undefined);
  assert.equal(anchor.billboard,undefined);
  assert.equal(vmtiHit(anchor).tooltip,undefined);
  assert.ok(anchor.label);
  scene.configureGeoRegistration("p",{vmti:{labels:false}});
  assert.deepEqual(targetParts(entities),[extent]);
  assert.throws(()=>scene.configureGeoRegistration("p",{mode:"all",vmti:{labels:1}}));
  assert.equal(scene.getGeoRegistrationOptions("p").mode,"corrected");
  scene.configureGeoRegistration("p",{vmti:{labels:undefined}});
  assert.equal(findPart(entities,"a","101","anchor").label.text.getValue(),"101 · Test · Truck · Conf. 0");
  assert.equal(flights.length,0);
  scene.clearPresentationModel("p");
  assert.equal(targetParts(entities).length,0);
});

test("invalid geography, stale frames, suppression and removal clear obsolete VMTI parts",()=>{
  const {scene,entities}=fixture(platform,false);
  const data=detections(),original=data.branches[0];
  scene.setPresentationModel(data);
  scene.configureGeoRegistration("p",{mode:"original",vmti:{}});
  const boundary=findPart(entities,"original","202","boundary");
  assert.equal(boundary.polyline.clampToGround.getValue(),false);
  const points=boundary.polyline.positions.getValue();
  assert.deepEqual(points[0],points.at(-1));
  assert.ok(Math.abs(Cartographic.fromCartesian(points[1]).height-125.5)<.001);
  original.targets[1].boundary[2]=[91,0];
  original.targets[0].rectangle=[[1,2],[1,2],[1,1],[1,1]];
  scene.setPresentationModel(data);
  assert.equal(targetParts(entities).length,1);
  assert.equal(vmtiHit(boundary),undefined);
  original.targets[0].center=[0,181];
  scene.setPresentationModel(data);
  assert.equal(targetParts(entities).length,0);
  scene.setPresentationModel(detections());
  scene.upsertPlatforms([{...platform,stale:true}]);
  assert.equal(targetParts(entities).length,0);
  scene.upsertPlatforms([platform]);
  assert.equal(targetParts(entities).length,4);
  scene.setPresentationModel({...detections(),layers:{...data.layers,vmti:{...data.layers.vmti,enabled:false}}});
  assert.equal(targetParts(entities).length,0);
  scene.setPresentationModel(detections());
  scene.configureModel("p",{showVmtiTargets:false});
  assert.equal(targetParts(entities).length,0);
  scene.configureModel("p",{showVmtiTargets:true});
  scene.setPresentationModel({...data,branches:[]});
  assert.equal(targetParts(entities).length,0);
  scene.setPresentationModel(detections());
  scene.removePlatform("p");
  assert.equal(entities.values.length,0);
});

test("exactly one detached selection per target click, with normal viewer clicks delegated and native frames restored",()=>{
  const {scene,entities}=fixture();
  const viewer=scene.viewer;
  const events=[],callbacks=[];
  let normal=0,pick;
  const originalClick=()=>normal++;
  let click=originalClick;
  viewer.screenSpaceEventHandler={getInputAction:()=>click,setInputAction:fn=>{click=fn;}};
  viewer.scene.primitives=new PrimitiveCollection();
  viewer.scene.pick=()=>({id:pick});
  viewer.container=new EventTarget();
  viewer.container.addEventListener("uavmap:vmti-select",e=>events.push(e.detail));
  scene.targets=new TargetLayer(viewer,detail=>callbacks.push(detail));
  scene.upsertPlatforms([{...platform,targetFrame:{key:"k",geometry:platform,targets:[{id:"native",center:platform.frameCenter}]}}]);
  assert.equal(scene.targetStats.active,1);
  scene.setPresentationModel(detections());
  assert.equal(scene.targetStats.active,1);
  scene.configureGeoRegistration("p",{mode:"all",vmti:{enabled:true}});
  assert.equal(scene.targetStats.active,0);
  for(const part of targetParts(entities)) {
    pick=part;
    click({position:{}});
    assert.deepEqual(events.at(-1),vmtiHit(part).detail);
  }
  assert.equal(events.length,12);
  assert.equal(normal,0);
  assert.deepEqual(events,callbacks);
  const overlapping=pick;
  pick=entities.getById("p:graphic:geo-branch-a-fill-0");
  viewer.scene.drillPick=()=>[{id:pick},{id:overlapping}];
  click({position:{}});
  assert.equal(normal,0);
  assert.equal(events.length,13);
  assert.deepEqual(events.at(-1),vmtiHit(overlapping).detail);
  pick={id:"p:graphic:line-0"};
  click({position:{}});
  assert.equal(normal,0);
  assert.equal(events.length,14);
  const i=events.findIndex(e=>e.boundary);
  events[i].boundary[0][0]=0;
  assert.notEqual(callbacks[i].boundary[0][0],0);
  assert.notEqual(scene.getPresentationModel("p").branches[0].targets[1].boundary[0][0],0);
  scene.configureTargets({visible:false});
  assert.equal(targetParts(entities).length,0);
  click({position:{}});
  assert.equal(normal,1);
  scene.configureTargets({visible:true});
  assert.equal(targetParts(entities).length,12);
  scene.configureGeoRegistration("p",{vmti:{enabled:false}});
  assert.equal(targetParts(entities).length,0);
  assert.equal(scene.targetStats.active,0);
  scene.configureGeoRegistration("p",{vmti:null});
  assert.equal(scene.targetStats.active,1);
  scene.destroy();
  assert.equal(click,originalClick);
});

function registered() {
  const data=detections();
  data.layers.diagnostics={correspondences:true,correctionVectors:true,measurements:true,uncertainty:true};
  const root=data.branches[0];
  for (const b of data.branches.slice(1)) {
    const [latitude,longitude]=b.center;
    b.diagnostics={
      branchId:b.id,branchLabel:b.label,algorithm:"Fit",algorithmVersion:"2",center:b.center,
      uncertainty:{semiMajorMeters:60,semiMinorMeters:20,orientationDegrees:45},
      correspondences:[{id:"9",latitude:latitude+.001,longitude,row:0,column:20,elevationMeters:905,
        uncertainty:{radiusMeters:12}}],
      displacements:[{kind:"center",from:root.center,to:b.center,meters:100},
        ...[1,2,3,4].map(corner=>({kind:"corner",corner,from:root.footprints[0][corner-1],
          to:b.footprints[0][corner-1],meters:corner*10})),
        {kind:"target",from:root.center,to:b.center,originalId:"101",correctedId:"101",meters:22}]
    };
  }
  return data;
}
const diagnosticsIn=entities=>entities.values.filter(e=>diagnosticHit(e));
const diagnosticOf=(entities,text)=>diagnosticsIn(entities).find(e=>diagnosticHit(e).tooltip.includes(text));

test("registration diagnostics are opt-in, detached, stable by ID and clear on replacement",()=>{
  const {scene,entities,globe,flights}=fixture();
  const data=registered();
  scene.setPresentationModel(data);
  scene.configureGeoRegistration("p",{mode:"all"});
  assert.equal(diagnosticsIn(entities).length,0);
  const saved=scene.getGeoRegistrationDiagnostics("p");
  assert.deepEqual(saved.map(d=>[d.centerDisplacementMeters,d.meanCornerDisplacementMeters,d.maxCornerDisplacementMeters]),
    [[100,25,40],[100,25,40]]);
  assert.equal(saved[1].displacements.length,5,"inherited detections never create target matches");
  saved[0].correspondences[0].latitude=0;
  assert.notEqual(scene.getGeoRegistrationDiagnostics("p")[0].correspondences[0].latitude,0);
  scene.configureGeoRegistration("p",{diagnostics:{}});
  const point=diagnosticOf(entities,"a · Point 9\n41");
  assert.ok(point.label);
  assert.equal(point.label.heightReference.getValue(),HeightReference.CLAMP_TO_TERRAIN);
  assert.equal(point.label.disableDepthTestDistance.getValue(),0);
  assert.equal(diagnosticsIn(entities).length,30);
  assert.equal(diagnosticsIn(entities).filter(e=>e.polygon).length,4);
  const vector=diagnosticOf(entities,"Corner 1");
  assert.equal(vector.polyline.clampToGround.getValue(),true);
  const count=entities.values.length;
  globe.getHeight=()=>407;
  for(let i=0;i<6;i++) {
    data.branches.reverse();
    scene.setPresentationModel(data);
    assert.equal(entities.values.length,count);
    assert.equal(diagnosticOf(entities,"a · Point 9\n41"),point);
  }
  assert.ok(Math.abs(Cartographic.fromCartesian(point.position.getValue()).height-407)<.001);
  scene.configureGeoRegistration("p",{diagnostics:{correspondences:false,correctionVectors:false}});
  assert.equal(diagnosticsIn(entities).length,6);
  assert.equal(diagnosticHit(point),undefined);
  assert.equal(diagnosticHit(vector),undefined);
  scene.configureGeoRegistration("p",{mode:"corrected",branchId:"b",diagnostics:{uncertainty:false}});
  assert.equal(diagnosticsIn(entities).length,1);
  assert.equal(diagnosticsIn(entities)[0].label.text.getValue(),"100.0 m");
  assert.throws(()=>scene.configureGeoRegistration("p",{mode:"original",diagnostics:{uncertainty:1}}));
  assert.equal(scene.getGeoRegistrationOptions("p").mode,"corrected");
  scene.configureGeoRegistration("p",{diagnostics:{correspondences:undefined}});
  assert.equal(diagnosticsIn(entities).length,2);
  scene.setPresentationModel({...data,branches:data.branches.slice(0,2)});
  assert.equal(diagnosticsIn(entities).length,0);
  scene.setPresentationModel(data);
  assert.equal(diagnosticsIn(entities).length,2);
  scene.configureGeoRegistration("p",{diagnostics:null});
  assert.equal(diagnosticsIn(entities).length,0);
  assert.ok(scene.getGeoRegistrationOptions("p"));
  assert.equal(flights.length,0);
  scene.configureGeoRegistration("p",{diagnostics:{}});
  scene.upsertPlatforms([{...platform,stale:true}]);
  assert.equal(diagnosticsIn(entities).length,0);
  scene.upsertPlatforms([platform]);
  assert.ok(diagnosticsIn(entities).length);
  scene.removePlatform("p");
  assert.equal(entities.values.length,0);
  assert.deepEqual(scene.getGeoRegistrationDiagnostics("p"),[]);
});

test("uncertainty uses metric semiaxes clockwise from north, crosses the dateline and follows sampled terrain",()=>{
  const c=Cartesian3.fromDegrees(0,0);
  const shape={semiMajorMeters:70,semiMinorMeters:15,orientationDegrees:90};
  const ring=uncertaintyRing([0,0],shape);
  assert.equal(ring.length,64);
  assert.ok(Math.abs(ring[0].y-70)<1e-6 && Math.abs(ring[0].z)<1e-6);
  assert.ok(Math.abs(Cartesian3.distance(c,ring[16])-15)<1e-6);
  assert.equal(uncertaintyRing([0,0],{radiusMeters:30})[0].z,30);
  const {scene,entities}=fixture(platform,false);
  const data=registered();
  data.branches[1].diagnostics.displacements=[{kind:"center",from:[0,179.999],to:[0,-179.999],meters:222}];
  scene.setPresentationModel(data);
  scene.configureGeoRegistration("p",{mode:"corrected",branchId:"a",diagnostics:{}});
  const arrow=diagnosticOf(entities,"Frame center · 222");
  const positions=arrow.polyline.positions.getValue();
  assert.equal(positions.length,17);
  assert.ok(positions.every(p=>Math.abs(Cartographic.fromCartesian(p).longitude)>3.14));
  assert.ok(positions.every(p=>Math.abs(Cartographic.fromCartesian(p).height-125.5)<.001));
  const outline=diagnosticOf(entities,"Reported uncertainty");
  assert.equal(outline.polygon,undefined);
  const path=outline.polyline.positions.getValue();
  assert.deepEqual(path[0],path.at(-1));
});

test("malformed records are isolated and zero displacement creates no vector",()=>{
  const {scene,entities}=fixture();
  const data=registered(),a=data.branches[1].diagnostics;
  a.uncertainty={semiMajorMeters:3,semiMinorMeters:4,orientationDegrees:0};
  a.correspondences.push(null,{latitude:91,longitude:0,id:"invalid"});
  a.correspondences[0].uncertainty={radiusMeters:0};
  a.correspondences[0].column=-1;
  a.displacements=[null,{kind:"center",from:[0,0],to:[0,0],meters:0},
    {kind:"target",from:[1,1],to:[2,2],meters:30},
    {kind:"corner",corner:1,from:[1,1],to:[0,181],meters:30}];
  data.branches[2].diagnostics.branchId="a";
  scene.setPresentationModel(data);
  scene.configureGeoRegistration("p",{diagnostics:{}});
  const records=scene.getGeoRegistrationDiagnostics("p");
  assert.equal(records.length,1);
  assert.equal(records[0].uncertainty,undefined);
  assert.equal(records[0].correspondences.length,1);
  assert.equal(records[0].correspondences[0].row,undefined);
  assert.equal(records[0].displacements.length,1);
  assert.ok(diagnosticsIn(entities).every(e=>!e.polyline));
  assert.equal(diagnosticOf(entities,"Center shift").label.text.getValue(),"0.0 m");
  delete data.branches[1].diagnostics;
  scene.setPresentationModel(data);
  assert.equal(diagnosticsIn(entities).length,0);
});

test("point picks remain independent of VMTI, prioritize target endpoints and detach event data",()=>{
  const {scene,entities}=fixture();
  const events=[],callbacks=[],targets=[];
  let click,pick,normal=0;
  const v=scene.viewer;
  v.screenSpaceEventHandler={getInputAction:()=>click??(()=>normal++),setInputAction:fn=>{click=fn;}};
  v.scene.primitives=new PrimitiveCollection();
  v.scene.pick=()=>({id:pick});
  v.container=new EventTarget();
  v.container.addEventListener("uavmap:correspondence-select",e=>events.push(e.detail));
  scene.targets=new TargetLayer(v,t=>targets.push(t),d=>callbacks.push(d));
  scene.setPresentationModel(registered());
  scene.configureGeoRegistration("p",{vmti:{},diagnostics:{}});
  pick=diagnosticOf(entities,"Target 101");
  v.scene.drillPick=()=>[{id:pick},{id:findPart(entities,"a","101","anchor")}];
  click({position:{}});
  assert.equal(targets.length,1);
  assert.equal(events.length,0);
  scene.configureTargets({visible:false});
  assert.equal(diagnosticOf(entities,"Target 101"),undefined);
  pick=diagnosticOf(entities,"a · Point 9\n41");
  click({position:{}});
  assert.equal(normal,0);
  assert.equal(events.length,1);
  assert.deepEqual(events,callbacks);
  assert.deepEqual(events[0],{platformId:"p",branchId:"a",branchLabel:"a",algorithm:"Fit",
    id:"9",latitude:41.03+.001,longitude:-105,row:0,column:20,elevationMeters:905,uncertainty:{radiusMeters:12}});
  events[0].uncertainty.radiusMeters=0;
  assert.equal(callbacks[0].uncertainty.radiusMeters,12);
  assert.equal(diagnosticHit(pick).point.uncertainty.radiusMeters,12);
  scene.clearPresentationModel("p");
  assert.equal(diagnosticHit(pick),undefined);
  scene.destroy();
});

test("measurement-only updates refresh the legend without branch change events",async()=>{
  const {JSDOM}=await import("jsdom");
  const dom=new JSDOM("<div></div>");
  const {scene}=fixture(),host=dom.window.document.querySelector("div");
  scene.viewer.canvas.parentElement=host;
  const data=registered();
  let calls=0;
  scene.options.onGeoRegistrationBranches=()=>calls++;
  scene.setPresentationModel(data);
  scene.configureGeoRegistration("p",{mode:"corrected",branchId:"a",diagnostics:{measurements:true}});
  assert.match(host.textContent,/Corners mean 25.0 m · max 40.0 m/);
  const before=calls;
  data.branches[1].diagnostics.centerDisplacementMeters=47;
  data.branches[1].diagnostics.algorithm="<img src=x>";
  scene.setPresentationModel(data);
  assert.equal(host.querySelector("img"),null);
  assert.match(host.textContent,/Center shift 47.0 m/);
  assert.equal(calls,before);
  scene.configureGeoRegistration("p",{diagnostics:null});
  assert.doesNotMatch(host.textContent,/Center shift/);
  scene.destroy();
  dom.window.close();
});

const decodedPacket=()=>({
  klv:{2:0,5:0,6:0,7:0,13:41,14:-105,15:2200,sensorAltitudeReference:"ellipsoid",
    16:35,17:21,18:0,19:-80,20:0,21:1400,23:41,24:-105,25:123,frameCenterElevationReference:"MSL",
    26:.01,27:-.01,28:.01,29:.01,30:-.01,31:.01,32:-.01,33:-.01,
    40:40,41:-105,42:0,
    74:{targets:[{targetId:101,10:.002,11:.003,classification:"Truck",confidence:85}]},
    101:[{143:"a",98:{2:"Affine",4:[[50],[90]],5:[[41.01],[-105]],
        targetMatches:[{originalId:101,correctedId:2}]},23:41.01,5:65,
        74:{targets:[{targetId:2,10:.001,11:.002}]}},
      {143:"b",98:{},24:-104.99,5:120,74:[]}]}
});

test("decoded KLV creates aircraft, terrain layers, VMTI and diagnostics without a producer scene",()=>{
  const {scene,entities,geo,flights}=fixture();
  scene.updatePlatformData("decoded",{...decodedPacket(),sourceId:"one",name:"Camera 2"});
  const entry=scene.platforms.get("decoded");
  assert.deepEqual(entry.data.position,{latitude:41,longitude:-105,height:2200,reference:"ellipsoid"});
  assert.deepEqual(entry.data.sensor,{heading:0,pitch:-80,roll:0});
  assert.equal(entry.data.targetLocation.height,0);
  assert.equal(entry.data.frameCenter.reference,"msl");
  assert.equal(entry.data.frameCorners.length,4);
  assert.equal(scene.getPresentationModel("decoded").timestamp,0);
  assert.deepEqual(scene.getGeoRegistrationBranches("decoded").filter(b=>b.shown).map(b=>b.id),["original"]);
  const packet=decodedPacket();
  scene.configureGeoRegistration("decoded",{mode:"all",vmti:{},diagnostics:{correspondences:true,correctionVectors:true}});
  assert.ok(geo("branch-a-marker","decoded"));
  assert.equal(scene.getGeoRegistrationDiagnostics("decoded")[1].displacements.length,6);
  assert.equal(diagnosticOf(entities,"Point 1").label.text.getValue(),"1");
  assert.equal(findPart(entities,"a","2","anchor").billboard.heightReference.getValue(),HeightReference.CLAMP_TO_TERRAIN);
  const count=entities.values.length;
  scene.updatePlatformData("decoded",{klv:{5:15}});
  assert.equal(entry.data.attitude.heading,15);
  assert.equal(entities.values.length,count);
  scene.setAmendLS(0);
  assert.equal(entry.data.attitude.heading,65);
  assert.equal(entry.data.frameCenter.latitude,41.01);
  assert.deepEqual(scene.getGeoRegistrationBranches("decoded").map(b=>b.shown),[true,true,true]);
  assert.equal(scene.getPresentationModel("decoded").branches[0].center[0],41);
  packet.klv[101].reverse();
  scene.updatePlatformData("decoded",{klv:{amend:packet.klv[101]}});
  assert.equal(entry.data.attitude.heading,120);
  assert.equal(entities.values.length,count);
  scene.configureGeoRegistration("decoded",null);
  const legacy=scene.getPresentationModel("decoded");
  assert.equal(legacy.mode,"legacy");
  assert.equal(legacy.branches[0].id,"b");
  assert.deepEqual(legacy.branches[0].targets,[]);
  assert.equal(targetParts(entities).length,0);
  scene.setAmendLS(-1);
  assert.equal(entry.data.attitude.heading,15);
  assert.throws(()=>scene.setAmendLS(-2));
  assert.equal(flights.length,0);
  scene.resetSource("one");
  assert.equal(scene.getPresentationModel("decoded"),undefined);
  assert.equal(geo("marker","decoded"),undefined);
});

test("decoded updates replace collections atomically and isolate source state from external snapshots",()=>{
  const {scene,entities,geo}=fixture();
  const input=decodedPacket();
  scene.updatePlatformData("p",{...input,geoRegistration:{branches:[
    {id:"b",label:"Host B",klv:{24:-104.98},inheritedOffsetsValid:true}]}});
  input.klv[101].pop();
  scene.configureGeoRegistration("p",{mode:"corrected",branchId:"b",vmti:{}});
  assert.equal(scene.getPresentationModel("p").branches[2].source,"host");
  assert.ok(findPart(entities,"b","101","anchor"));
  scene.updatePlatformData("p",{geoRegistration:{branches:[]}});
  assert.equal(scene.getPresentationModel("p").branches[2].source,"amendment");
  assert.equal(targetParts(entities).length,0);
  assert.ok(geo("branch-b-marker"));
  const original=scene.getPresentationModel("p");
  assert.throws(()=>scene.updatePlatformData("p",{klv:new Uint8Array(2)}));
  assert.deepEqual(scene.getPresentationModel("p"),original);
  scene.updatePlatformData("p",{klv:{101:[],74:[],23:[],13:[],40:null}});
  assert.equal(scene.getGeoRegistrationBranches("p").length,1);
  assert.equal(scene.platforms.get("p").data.position,null);
  assert.equal(scene.platforms.get("p").data.targetLocation,null);
  assert.equal(geo("branch-b-marker"),undefined);
  scene.updatePlatformData("p",{generation:"next",klv:{5:32}});
  assert.equal(scene.getGeoRegistrationOptions("p"),undefined);
  assert.deepEqual(scene.getPresentationModel("p").branches[0].footprints,[]);
  scene.setPresentationModel(model());
  scene.setAmendLS(0);
  assert.deepEqual(scene.getPresentationModel("p"),model());
  scene.removePlatform("p");
  scene.updatePlatformData("p",{klv:{23:2,24:3}});
  assert.equal(scene.getPresentationModel("p").platform.headingDegrees,undefined);
  scene.clearPresentationModel("p");
  scene.setAmendLS(-1);
  assert.equal(scene.getPresentationModel("p"),undefined);
});

test("standalone decoded VMTI follows amendment telemetry and restores native detections",()=>{
  const {scene,entities,flights}=fixture();
  const viewer=scene.viewer;
  const picks=[];
  let click,hit;
  viewer.container=new EventTarget();
  viewer.scene.primitives=new PrimitiveCollection();
  viewer.screenSpaceEventHandler={getInputAction:()=>undefined,setInputAction:fn=>click=fn,removeInputAction:()=>{}};
  viewer.scene.pick=()=>({id:hit});
  viewer.container.addEventListener("uavmap:vmti-select",e=>picks.push(e.detail));
  scene.targets=new TargetLayer(viewer);
  scene.upsertPlatforms([{...platform,targetFrame:{key:"k",geometry:platform,targets:[{id:"native",center:platform.frameCenter}]}}]);
  const packet=decodedPacket();
  packet.klv[74].targets[0].color="#FF00FF";
  scene.updatePlatformData("p",packet);
  assert.equal(scene.targetStats.active,1);
  assert.equal(targetParts(entities).length,0);
  scene.configureGeoVmti("p",{labels:true});
  assert.equal(scene.getGeoRegistrationOptions("p"),undefined);
  assert.equal(scene.targetStats.active,0);
  assert.equal(scene.getEffectivePresentationModel("p").branches[0].targets[0].style.color.toLowerCase(),"#ff00ff");
  assert.ok(findPart(entities,"original","101","anchor").label);
  scene.setAmendLS(0);
  hit=findPart(entities,"a","2","anchor");
  click({position:{}});
  assert.equal(picks.length,1);
  assert.equal(picks[0].provenance,"amended-reported");
  assert.equal(picks[0].branchId,"a");
  assert.equal(scene.getEffectivePresentationModel("p").mode,"legacy");
  scene.setAmendLS(1);
  assert.equal(vmtiHit(hit),undefined);
  assert.equal(targetParts(entities).length,0);
  assert.equal(scene.targetStats.active,0);
  scene.setAmendLS(-1);
  scene.configureTargets({visible:false});
  assert.equal(targetParts(entities).length,0);
  assert.equal(scene.getEffectivePresentationModel("p").layers.vmti.enabled,false);
  scene.configureTargets({visible:true});
  assert.ok(findPart(entities,"original","101","anchor"));
  scene.configureGeoVmti("p",{enabled:false});
  assert.equal(targetParts(entities).length,0);
  assert.equal(scene.targetStats.active,0);
  scene.configureGeoVmti("p",null);
  assert.equal(scene.targetStats.active,1);
  assert.equal(scene.getGeoVmtiOptions("p"),undefined);
  assert.equal(flights.length,0);
  scene.destroy();
});

test("single-view choices survive comparison but never leak between platforms or generations",()=>{
  const {scene,entities}=fixture();
  scene.setPresentationModel(detections());
  scene.configureGeoVmti("p",{labels:false,centroids:true});
  scene.setGeoRegistrationBranch("p","b");
  assert.equal(scene.getEffectivePresentationModel("p").mode,"corrected");
  assert.ok(findPart(entities,"b","101","anchor"));
  assert.equal(findPart(entities,"original","101","anchor"),undefined);
  scene.configureGeoRegistration("p",{mode:"all"});
  assert.equal(targetParts(entities).length,0);
  scene.configureGeoVmti("p",{boundaries:true});
  assert.equal(scene.getGeoRegistrationOptions("p").vmti.boundaries,true);
  assert.equal(targetParts(entities).length,12);
  scene.configureGeoRegistration("p",null);
  assert.deepEqual(scene.getGeoVmtiOptions("p"),{labels:false,centroids:true});
  const settings=scene.getGeoVmtiOptions("p");
  settings.labels=true;
  assert.throws(()=>scene.configureGeoVmti("p",{labels:10}));
  assert.equal(scene.getGeoVmtiOptions("p").labels,false);
  scene.updatePlatformData("q",decodedPacket());
  assert.equal(scene.getGeoVmtiOptions("q"),undefined);
  assert.equal(scene.getGeoRegistrationBranches("q")[0].targetsShown,0);
  scene.upsertPlatforms([{...platform,stale:true}]);
  assert.equal(targetParts(entities).length,0);
  scene.upsertPlatforms([{...platform,generation:"new"}]);
  assert.equal(scene.getGeoVmtiOptions("p"),undefined);
  assert.equal(scene.getEffectivePresentationModel("p"),undefined);
  scene.destroy();
});

test("effective presentation applies local styles, selection, source limits and visibility without rewriting input",()=>{
  const {scene}=fixture();
  const source=registered();
  source.branches[2].visible=false;
  scene.setPresentationModel(source);
  scene.configureGroundOverlays("p",{footprints:false,outlineWidth:7});
  scene.configureGeoRegistration("p",{mode:"all",branchId:"a",styles:{
    a:{color:"#0088dd",dashed:true,frameCenters:false,footprints:true,fill:false}
  },vmti:{labels:false},diagnostics:{uncertainty:false}});
  const effective=scene.getEffectivePresentationModel("p");
  assert.equal(effective.layers.footprints,false);
  assert.equal(effective.layers.vmti.labels,false);
  assert.equal(effective.layers.diagnostics.uncertainty,false);
  assert.equal(effective.layers.diagnostics.measurements,true);
  assert.deepEqual(effective.branches.map(b=>b.visible),[true,true,false]);
  const a=effective.branches[1];
  assert.ok(a.selected && a.footprintShown && !a.centerShown && a.styles.footprint.dashArray);
  assert.equal(a.styles.footprint.weight,7);
  assert.equal(a.styles.footprint.fillOpacity,0);
  assert.equal(a.targets[0].style.color,"#0088dd");
  a.targets.length=0;
  assert.equal(scene.getEffectivePresentationModel("p").branches[1].targets.length,2);
  assert.deepEqual(scene.getPresentationModel("p"),source);
  scene.configureModel("p",{visible:false});
  assert.ok(scene.getEffectivePresentationModel("p").branches.every(b=>!b.visible && b.targetsShown===0));
  scene.configureModel("p",{visible:true});
  source.layers.vmti.enabled=false;
  scene.setPresentationModel(source);
  scene.configureGeoVmti("p",{enabled:true});
  assert.equal(scene.getEffectivePresentationModel("p").layers.vmti.enabled,false);
  scene.clearPresentationModel("p");
  assert.equal(scene.getEffectivePresentationModel("p"),undefined);
});

test("branch availability and registration events are detached, deduplicated and cleared",async()=>{
  const {JSDOM}=await import("jsdom");
  const dom=new JSDOM("<main><div></div></main>");
  const {scene}=fixture();
  const host=dom.window.document.querySelector("div");
  scene.viewer.container=scene.viewer.canvas.parentElement=host;
  const changes=[],events=[],callbacks=[];
  host.parentNode.addEventListener("uavmap:georegistration-change",e=>changes.push(e.detail));
  host.parentNode.addEventListener("uavmap:georegistration-branches",e=>events.push(e.detail));
  scene.options.onGeoRegistrationBranches=d=>callbacks.push(d);
  const data=detections();
  data.branches[1].targets.push({id:"bad",center:[91,12]});
  data.branches[2].validity.center=false;
  scene.setPresentationModel(data);
  assert.equal(events.length,1);
  assert.equal(events[0].branches[1].targets,2);
  assert.equal(events[0].branches[2].targetSource,"inherited-offsets");
  assert.equal(events[0].branches[2].targetsShown,0);
  events[0].branches.pop();
  assert.equal(callbacks[0].branches.length,3);
  scene.configureGeoVmti("p",{labels:true});
  assert.equal(changes.length,1);
  assert.equal(changes[0].vmti.labels,true);
  scene.configureGeoVmti("p",{labels:true});
  scene.setGeoRegistrationBranch("p","a");
  assert.equal(changes.length,2);
  assert.equal(changes[1].branchId,"a");
  scene.configureGeoRegistration("p",{mode:"all",vmti:{}});
  assert.match(host.textContent,/Unavailable · center/);
  changes.at(-1).options.mode="original";
  assert.equal(scene.getGeoRegistrationOptions("p").mode,"all");
  const before=events.length;
  data.branches[1].center[0]+=.01;
  scene.setPresentationModel(data);
  assert.equal(events.length,before);
  data.branches[1].targets=[];
  data.branches[1].targetSource="unavailable";
  scene.setPresentationModel(data);
  assert.equal(events.length,before+1);
  assert.match(host.textContent,/Unavailable · targets/);
  scene.removePlatform("p");
  assert.deepEqual(events.at(-1),{platformId:"p",branches:[]});
  assert.deepEqual(changes.at(-1),{platformId:"p",options:undefined});
  assert.equal(events.length,callbacks.length);
  scene.destroy();
  dom.window.close();
});

const route=[[41,-105,2300],[41.002,-104.997,0],[41.003,-104.998,1500]];
const coverage=[[41,-105],[41.001,-105],[41.001,-104.999],[41,-104.999]];
const samples=[[41,-105,1],[41.0001,-105,.5],[41,-104.99,0]];
function withHistory() {
  const m=model();
  m.history={altitudeReference:"MSL",
    path:{coordinates:structuredClone(route),visible:true,style:{color:"#00ffff",weight:5}},
    areas:{coordinates:[coverage],visible:false,style:{fillOpacity:.24}},
    heatmap:{coordinates:samples,visible:true,style:{radiusMeters:50,max:3}}};
  return m;
}

test("v1 history is opt-in and respects source visibility, styles, terrain and local overrides",()=>{
  const {scene,geo,flights}=fixture();
  const data=withHistory();
  scene.setPresentationModel(data);
  assert.equal(geo("history-path-0"),undefined);
  assert.equal(scene.getHistoryOptions("p"),undefined);
  assert.deepEqual(scene.getEffectivePresentationModel("p").history,data.history);
  scene.configureHistory("p",{});
  const path=geo("history-path-0"),heat=geo("history-heatmap-0");
  assert.ok(heat);
  assert.equal(path.polyline.clampToGround.getValue(),true);
  assert.equal(path.polyline.width.getValue(),5);
  assert.ok(Math.abs(Cartographic.fromCartesian(path.polyline.positions.getValue()[0]).height)<.001);
  assert.equal(geo("history-areas-0"),undefined);
  scene.configureHistory("p",{areas:true,heatmap:false,areaStyle:{color:"#aa00ff"}});
  const area=geo("history-areas-0");
  assert.equal(area.polygon.hierarchy.getValue().positions.length,4);
  assert.equal(area.polyline.positions.getValue().length,5);
  assert.equal(area.polyline.clampToGround.getValue(),true);
  assert.equal(area.polygon.material.color.getValue().alpha,.24);
  assert.equal(geo("history-heatmap-0"),undefined);
  assert.equal(geo("history-path-0"),path);
  const effective=scene.getEffectivePresentationModel("p").history;
  assert.deepEqual(effective.path.coordinates,route);
  assert.equal(effective.altitudeReference,"MSL");
  assert.equal(effective.areas.visible,true);
  assert.equal(effective.heatmap.visible,false);
  assert.equal(effective.heatmap.style.radiusMeters,50);
  effective.path.coordinates[0][2]=1;
  scene.getHistoryOptions("p").areaStyle.color="red";
  assert.deepEqual(scene.getPresentationModel("p"),data);
  assert.equal(scene.getPlatformHistory("p").path.coordinates[0][2],2300);
  assert.equal(scene.getHistoryOptions("p").areaStyle.color,"#aa00ff");
  data.branches.reverse();
  scene.setPresentationModel(data);
  scene.configureGeoRegistration("p",{mode:"all"});
  scene.setGeoRegistrationBranch("p","b");
  scene.configureGeoRegistration("p",null);
  assert.equal(geo("history-areas-0"),area);
  assert.equal(geo("history-path-0"),path);
  assert.equal(flights.length,0);
  scene.configureHistory("p",null);
  assert.equal(geo("history-path-0"),undefined);
  assert.equal(geo("history-areas-0"),undefined);
  scene.configureHistory("p",{});
  scene.setPresentationModel(model());
  assert.equal(geo("history-path-0"),undefined);
  assert.equal(geo("history-heatmap-0"),undefined);
  scene.destroy();
});

test("history updates isolate platforms, guard invalid data and keep direct inputs independent of playback",()=>{
  const {scene,geo,entities,flights}=fixture();
  scene.updatePlatformData("p",decodedPacket());
  scene.upsertPlatforms([{...platform,id:"q",sourceId:"q"}]);
  const data=structuredClone({path:route,areas:coverage,heatmap:samples,altitudeReference:"ellipsoid"});
  scene.updatePlatformHistory("p",data);
  data.areas[0][0]=0;
  assert.equal(geo("history-areas-0"),undefined);
  scene.configureHistory("p",{path:true,areas:true,heatmap:true});
  scene.configureHistory("q",{});
  scene.updatePlatformPath("q",route);
  const q=geo("history-path-0","q");
  const area=geo("history-areas-0"),heat=geo("history-heatmap-0");
  assert.ok(area && heat && q);
  assert.equal(scene.getPlatformHistory("p").areas.coordinates[0][0][0],41);
  scene.updatePlatformData("p",{klv:{5:28}});
  scene.setAmendLS(0);
  scene.configureGeoRegistration("p",{mode:"corrected",branchId:"a",vmti:{}});
  const marker=geo("branch-a-marker");
  scene.updatePlatformPath("p",route.slice(1));
  assert.equal(geo("history-heatmap-0"),heat);
  assert.equal(geo("history-areas-0"),area);
  assert.equal(geo("branch-a-marker"),marker);
  const previous=scene.getPlatformHistory("p");
  for(const invalid of [{path:[[91,2],[40,1]]},{areas:[[0,1],[0,2],[0,3]]},
    {path:[],heatmap:[[40,-105,-1]]},{path:[[1,1,NaN],[1,2]]}]) {
    assert.throws(()=>scene.updatePlatformHistory("p",invalid));
    assert.deepEqual(scene.getPlatformHistory("p"),previous);
  }
  for(const invalid of [{areas:0},{pathStyle:{weight:-1}},{heatmapStyle:{max:0}},{heatmapStyle:{radiusMeters:0}}])
    assert.throws(()=>scene.configureHistory("p",invalid));
  scene.configureModel("p",{visible:false});
  assert.equal(geo("history-areas-0"),undefined);
  scene.configureModel("p",{visible:true});
  assert.ok(geo("history-areas-0"));
  scene.updatePlatformArea("p",[]);
  assert.equal(geo("history-areas-0"),undefined);
  assert.ok(geo("history-path-0"));
  scene.clearPlatformHistory("p");
  assert.equal(entities.values.filter(e=>e.id.startsWith("p:graphic:geo-history-")).length,0);
  assert.equal(geo("history-path-0","q"),q);
  assert.equal(flights.length,0);
  scene.updatePlatformHeatmap("p",samples);
  scene.updatePlatformData("p",{generation:"new",klv:{5:0}});
  assert.equal(scene.getHistoryOptions("p"),undefined);
  assert.equal(geo("history-heatmap-0"),undefined);
  scene.resetSource("q");
  assert.equal(geo("history-path-0","q"),undefined);
  scene.destroy();
});

test("direct overrides can follow new snapshots again and frame history without an aircraft",()=>{
  const {scene,geo,flights,entities}=fixture({...platform,position:null,frameCenter:null});
  scene.configureHistory("p",{path:true});
  scene.updatePlatformPath("p",route);
  assert.equal(flights.length,0);
  scene.fitAll();
  assert.equal(flights.length,1);
  const model=withHistory();
  model.history.path.coordinates=route.slice(0,2);
  scene.setPresentationModel(model);
  assert.equal(scene.getPlatformHistory("p").path.coordinates.length,3);
  scene.updatePlatformPath("p",null);
  assert.equal(scene.getPlatformHistory("p").path.coordinates.length,2);
  scene.updatePlatformArea("p",coverage);
  scene.clearPresentationModel("p");
  assert.equal(geo("history-path-0"),undefined);
  assert.ok(geo("history-areas-0"));
  scene.destroy();
  assert.equal(entities.values.some(e=>e.id.includes("geo-history-")),false);
});

test("fallback resamples path and coverage over loaded terrain and clears obsolete geometry",()=>{
  const {scene,geo,globe}=fixture(platform,false);
  scene.setPresentationModel(withHistory());
  scene.configureHistory("p",{areas:true});
  const line=geo("history-path-0").polyline;
  assert.equal(line.clampToGround.getValue(),false);
  assert.ok(line.positions.getValue().length>route.length);
  const h=()=>Cartographic.fromCartesian(geo("history-path-0").polyline.positions.getValue()[0]).height;
  assert.ok(Math.abs(h()-125.6)<.001);
  assert.equal(geo("history-areas-0").polygon,undefined);
  assert.ok(geo("history-heatmap-0").point);
  globe.getHeight=()=>550;
  scene.syncHistory(scene.platforms.get("p"),true);
  assert.ok(Math.abs(h()-550.6)<.001);
  const invalid=withHistory();
  invalid.history.path.coordinates=[[10,5],[10,210]];
  invalid.history.areas.coordinates=[[[0,0],[0,1]]];
  invalid.history.heatmap.coordinates=[[1,1,0],[1,1,-1]];
  scene.setPresentationModel(invalid);
  for(const key of ["path","areas","heatmap"]) assert.equal(geo("history-"+key+"-0"),undefined);
  scene.destroy();
});

test("heat uses summed intensity, local metric radius, transparent edges and short date-line bounds",()=>{
  const style={radiusMeters:80,opacity:.8,max:2};
  const alpha=grid=>grid.pixels[(32*64+32)*4+3];
  const single=heatRaster([[45,40]],style,64);
  const pair=heatRaster([[45,40,.5],[45,40,1.5]],style,64);
  assert.ok(alpha(pair)>alpha(single));
  assert.equal(alpha(pair),204);
  assert.equal(pair.pixels[3],0);
  assert.equal(heatRaster([[41,-105,0]],style),undefined);
  const wide=heatRaster([[45,40]],{...style,radiusMeters:160});
  assert.ok(Math.abs(wide.span/single.span-2)<.00001);
  const crossing=heatRaster([[10,179.999],[10,-179.999]],style);
  assert.ok(crossing.west>crossing.east && crossing.span<.01);
});

test("decoded source selection does not switch platform telemetry",()=>{
  const {scene}=fixture();
  const target={101:[{id:7,17:{latitude:41,longitude:-105}}]};
  const config={selection:"all",showPrefix:true,colorBySource:true,overrides:{}};
  scene.updatePlatformData("p",{klv:{23:41,24:-105,74:target,101:[{23:42,143:"AQ==",74:target}]}});
  scene.setVmtiSourceConfig("p",config);
  const branch=()=>scene.getEffectivePresentationModel("p").branches[0];
  assert.deepEqual(branch().targets.map(t=>[t.sourceKey,t.id]),[["root","7"],["msid:AQ==","7"]]);
  assert.equal(branch().targetsShown,2);
  scene.setVmtiSourceConfig("p",{...config,selection:"msid:AQ=="});
  assert.equal(branch().targets.length,1);
  assert.equal(branch().center[0],41);
  scene.updatePlatformData("p",{klv:{74:target}});
  assert.equal(branch().targets.length,0);
  scene.removePlatform("p");
});
