import "@impleotv-pm/uav-map-3d/styles.css";
import { presentationDefaults } from "@impleotv-pm/uav-map-3d/models";
import { Scene, type CorrespondenceSelectionDetail, type DecodedPlatformUpdate, type GeoDiagnosticsOptions, type GeoCoordinate, type GeoHeatmapPoint,
  type VmtiSelectionDetail, type GeoVmtiOptions, type GeoRegistrationOptions, type GeoBranchStyle, type GeoPresentationBranch } from "@impleotv-pm/uav-map-3d";
import { Cartesian3, Cartographic, CustomHeightmapTerrainProvider, GeographicTilingScheme,
  HeadingPitchRange, Material, Math as CesiumMath, Matrix4 } from "cesium";

const el = (id:string) => document.getElementById(id)!;
const scene = new Scene(el("scene"), {
  assetBaseUrl:new URL("scene/",document.baseURI).href,
  cesiumBaseUrl:new URL("cesium/",document.baseURI).href,
  onError:message => el("errors").textContent = message
});
let changeCount=0,branchCount=0;
for(const kind of ["change","branches"]) {
  el("scene").addEventListener("uavmap:georegistration-"+kind,event=>{
    const change=kind==="change";
    if(change) changeCount++; else branchCount++;
    el("eventCount").textContent=changeCount+" settings changes · "+branchCount+" branch updates";
    el(change?"lastChange":"lastBranches").textContent=JSON.stringify((event as CustomEvent).detail,null,2);
  });
}
let selections=0;
function clearSelection() {
  selections=0;
  el("picked").textContent="Map selection";
  el("count").textContent="";
  el("hint").textContent="Click a numbered correspondence or a VMTI target to inspect its selection event.";
  el("selection").hidden=true;
  el("payload").textContent="";
}
el("scene").addEventListener("uavmap:vmti-select",event=>{
  const d=(event as CustomEvent<VmtiSelectionDetail>).detail;
  el("picked").textContent=d.branchLabel+" · "+d.targetId;
  el("count").textContent="Click "+(++selections);
  el("hint").textContent=[d.classification,d.provenance,d.latitude==null?"Boundary only":
    d.latitude.toFixed(6)+", "+d.longitude!.toFixed(6)].join(" · ");
  el("payload").textContent=JSON.stringify(d,null,2);
  el("selection").hidden=false;
});
el("scene").addEventListener("uavmap:correspondence-select",event=>{
  const d=(event as CustomEvent<CorrespondenceSelectionDetail>).detail;
  el("picked").textContent=d.branchLabel+" · Point "+d.id;
  el("count").textContent="Click "+(++selections);
  el("hint").textContent=[d.algorithm,"Row "+d.row+" · Column "+d.column,
    d.latitude.toFixed(6)+", "+d.longitude.toFixed(6)].join(" · ");
  el("payload").textContent=JSON.stringify(d,null,2);
  el("selection").hidden=false;
});
const {viewer} = scene;
const {globe} = viewer.scene;
const id = "UAV-1", lat = 41.103, lon = -104.84945;
let tick = 0, paused = false, removed = false, reversed = false;
let mode = "ridge", providerRevision = 0, ready = false;
const scheme = new GeographicTilingScheme();
const size = 33;

// Evaluate the same continuous function at every shared tile boundary.
const hills = new CustomHeightmapTerrainProvider({
  tilingScheme:scheme,width:size,height:size,
  callback(x,y,level) {
    const r = scheme.tileXYToRectangle(x,y,level);
    const heights = new Float32Array(size*size);
    for (let j=0;j<size;j++) {
      const n = (CesiumMath.toDegrees(r.north - r.height*j/(size-1))-lat)*111100;
      for (let i=0;i<size;i++) {
        const e = (CesiumMath.toDegrees(r.west + r.width*i/(size-1))-lon)*84000;
        const ridge = (e+0.55*n+60*Math.sin(n/160))/210;
        heights[j*size+i] = 1740 + 146*Math.exp(-ridge*ridge) + 32*Math.cos(n/117) + 20*Math.sin(e/93+n/161);
      }
    }
    return heights;
  }
});

// Cesium globe material for visual checks of slope, contour crossings and occlusion.
const contours = new Material({fabric:{type:"DemoContours",source:`
  czm_material czm_getMaterial(czm_materialInput inputData) {
    czm_material m = czm_getDefaultMaterial(inputData);
    float h = inputData.height;
    float t = smoothstep(1690.0,1940.0,h);
    vec3 base = mix(vec3(0.055,0.17,0.23),vec3(0.25,0.45,0.43),t);
    base = mix(base,vec3(0.64,0.69,0.59),smoothstep(0.66,1.0,t));
    vec3 eye = inputData.positionToEyeEC;
    vec3 normal = normalize(cross(dFdx(eye),dFdy(eye)));
    float shade = clamp(dot(normal,normalize(vec3(-0.6,0.7,0.5))),0.0,1.0);
    float contour = abs(fract(h/20.0+0.5)-0.5)*20.0;
    float edge = 1.0-smoothstep(0.0,max(0.01,fwidth(h)),contour);
    m.diffuse = base*(0.58+0.62*shade) + 0.11*edge;
    m.alpha = 1.0;
    return m;
  }`}});
const camera = (view:string) => {
  if (view === "fit") return scene.fitAll();
  scene.setCameraMode("orbit");
  const height = mode === "ridge" ? 1930 : mode === "flat" ? 0 : globe.getHeight(Cartographic.fromDegrees(lon,lat)) ?? 0;
  viewer.camera.cancelFlight();
  viewer.camera.lookAt(Cartesian3.fromDegrees(lon,lat,height),
    new HeadingPitchRange(view==="top" ? 0 : -0.48, view==="top" ? -Math.PI/2 : view==="low" ? -0.18 : -0.67,
      (view==="top" ? 1660 : view==="low" ? 1320 : 1390)*Math.max(1,1.35*viewer.canvas.clientHeight/viewer.canvas.clientWidth)));
  viewer.camera.lookAtTransform(Matrix4.IDENTITY);
  viewer.scene.requestRender();
};
// The host supplies decoded local sets, never computed branch outlines or displacements.
function geography(y:number,x:number,variant:"root"|"a"|"b") {
  const a=variant==="a";
  const north=y+(a?.0006:-.00065),east=x+.00175;
  const dy=a?.00075:-.00045,dx=-.00165+Math.cos(tick/15)*.00029;
  const vmti={targets:[
    {targetId:101,classification:"Truck",confidence:87,classificationConfidence:92,
      10:dy,11:dx,13:dy+.00017,14:dx-.00035,15:dy-.00017,16:dx+.00035},
    {targetId:202,classification:"Van",confidence:94,classificationConfidence:89,
      targetBoundary:[[north+.00019,east-.00038],[north+.00015,east+.00021],[north-.00006,east+.00038],
        [north-.00025,east+.00013],[north-.00018,east-.00032]]}
  ]};
  return {
    23:y,24:x,26:.00135,27:-.0032,28:.00135+(a?.00028:variant==="b"?-.00032:0),
    29:.0032,30:-.00135,31:.0029,32:-.00135,33:-.0029,
    ...(variant==="b"?{}:{74:vmti}),
    ...(variant==="root"?{}:{98:{
      2:a?"Affine fit":"Projective fit",3:a?"1.2":"2.0",
      uncertainty:a?{radiusMeters:48}:{semiMajorMeters:78,semiMinorMeters:40,orientationDegrees:62},
      correspondences:[
        {id:"1",row:180,column:324,latitude:y+(a?.0003:-.00084),longitude:x-.0022,
          elevationMeters:1840,uncertainty:{radiusMeters:25}},
        {id:"2",row:734,column:1490,latitude:y+(a?.00114:-.0007),longitude:x+.0021,
          uncertainty:{semiMajorMeters:36,semiMinorMeters:18,orientationDegrees:35}}
      ],
      targetMatches:a?[{originalId:101,correctedId:101}]:[]
    }})
  };
}
let single=false;
let initialized=false;
const amend=el("amend") as HTMLSelectElement;
let heading=75;
let lastPacket:DecodedPlatformUpdate;
function send(packet:DecodedPlatformUpdate) {
  lastPacket=packet;
  scene.updatePlatformData(id,packet);
}
const input=(id:string)=>el(id) as HTMLInputElement;
// Replay an earlier survey independently of the live amendment and comparison controls.
const historyChecks=document.querySelectorAll<HTMLInputElement>("[data-history]");
const lookback=input("lookback"),radius=input("radius");
function historySummary() {
  const data=scene.getPlatformHistory(id);
  el("pathCount").textContent=(data?.path.coordinates.length ?? 0)+" points";
  el("areaCount").textContent=(data?.areas.coordinates.length ?? 0)+" frames";
  el("heatCount").textContent=(data?.heatmap?.coordinates.length ?? 0)+" samples";
  el("minutes").textContent=lookback.value+" min";
  el("meters").textContent=radius.value+" m";
  inspect();
}
function loadHistory() {
  const minutes=Number(lookback.value);
  const path:GeoCoordinate[]=[],areas:GeoCoordinate[][]=[],heatmap:GeoHeatmapPoint[]=[];
  for(let i=minutes*8;i>=0;i--) {
    const t=i/64;
    path.push([lat-.0044*Math.sin(t*3.1),lon-.00358+.008*t-.0014*Math.sin(5*t),2220+50*t]);
    if(i && i%8===0) {
      const y=lat+.00335+.00066*Math.sin(6*t),x=lon+.0058-.010*t;
      areas.push([[y+.00073,x-.00094],[y+.00061,x+.00114],[y-.00066,x+.00098],[y-.00058,x-.00126]]);
      for(let j=0;j<12;j++) {
        const angle=j*2.4,d=.00012+(j%4)*.0001;
        heatmap.push([y+d*Math.sin(angle),x+1.45*d*Math.cos(angle),.34+.65*Math.cos(t*7)**2]);
      }
    }
  }
  scene.updatePlatformHistory(id,{altitudeReference:"ellipsoid",path,areas,heatmap});
  historySummary();
}
function restoreHistory() {
  for(const control of historyChecks) control.checked=true;
  lookback.value=lookback.defaultValue;
  radius.value=radius.defaultValue;
  scene.configureHistory(id,{path:true,areas:true,heatmap:true,
    pathStyle:{color:"#39DCEB",weight:4},areaStyle:{color:"#C0A5FF",weight:2,fillOpacity:.13},
    heatmapStyle:{radiusMeters:+radius.value,opacity:.86,max:8}});
  loadHistory();
}
for(const control of historyChecks) control.onchange=()=>{
  scene.configureHistory(id,{[control.dataset.history!]:control.checked});
  historySummary();
};
lookback.oninput=loadHistory;
radius.oninput=()=>{
  scene.configureHistory(id,{heatmapStyle:{radiusMeters:+radius.value}});
  historySummary();
};
el("historyClear").onclick=()=>{scene.clearPlatformHistory(id);historySummary();};
el("historyLoad").onclick=loadHistory;
const vmtiControls=document.querySelectorAll<HTMLInputElement>("#vmti input");
const vmtiDefaults:GeoVmtiOptions=Object.fromEntries(Array.from(vmtiControls,c=>[c.dataset.layer!,c.defaultChecked]));
const diagnosticControls=document.querySelectorAll<HTMLInputElement>("#diagnostics input");
const diagnosticDefaults:GeoDiagnosticsOptions=Object.fromEntries(Array.from(diagnosticControls,c=>[c.dataset.layer!,c.defaultChecked]));
for (const control of diagnosticControls) control.onchange=()=>change({diagnostics:{[control.dataset.layer!]:control.checked}});
const initialComparison:GeoRegistrationOptions={mode:"all",branches:["reg-a","reg-b"],vmti:vmtiDefaults,diagnostics:diagnosticDefaults};
let savedComparison:GeoRegistrationOptions=initialComparison;
for (const control of vmtiControls) control.onchange=()=>{
  scene.configureGeoVmti(id,{[control.dataset.layer!]:control.checked});
  refresh();
};
function switchView(next:boolean) {
  if (!initialized || next===single) return;
  single=next;
  if (single) {
    savedComparison=scene.getGeoRegistrationOptions(id)!;
    scene.configureGeoRegistration(id,null);
    if (!scene.getGeoVmtiOptions(id)) scene.configureGeoVmti(id,vmtiDefaults);
  } else scene.configureGeoRegistration(id,savedComparison);
  clearSelection();
  refresh();
}
el("compare").onclick=()=>switchView(false);
el("single").onclick=()=>switchView(true);
const overrides={branchFootprint:"footprints",branchCenter:"frameCenters",branchFill:"fill",branchLine:"centerLine"} as const;
function change(patch:GeoRegistrationOptions) {
  scene.configureGeoRegistration(id,patch);
  refresh();
}
function style(patch:GeoBranchStyle|null) {
  if (current) change({styles:{[current.id]:patch}});
}
let current: GeoPresentationBranch | undefined;
function inspect() {
  if ((el("raw") as HTMLDetailsElement).open) el("fields").textContent=JSON.stringify(lastPacket,null,2);
  if ((el("inspect") as HTMLDetailsElement).open) {
    const view=(el("modelView") as HTMLSelectElement).value;
    const data=view==="history" ? scene.getPlatformHistory(id) : view==="source" ? scene.getPresentationModel(id) : view==="descriptors" ?
      scene.getGeoRegistrationBranches(id) : scene.getEffectivePresentationModel(id);
    el("json").textContent=JSON.stringify(data,null,2);
  }
}
function report() {
  const center = current?.center;
  const h = center && (mode === 'flat' ? 0 : globe.getHeight(Cartographic.fromDegrees(center[1],center[0])));
  el("surface").textContent = h === undefined ? "—" : h.toFixed(1)+" m";
  el("status").textContent = (paused?"Paused":"Live")+" · "+(globe.tilesLoaded?"Surface ready":"Refining terrain");
}
function refresh() {
  const model=scene.getPresentationModel(id);
  if(!model) return;
  const settings=scene.getGeoRegistrationOptions(id);
  const vmti=scene.getGeoVmtiOptions(id);
  const branches=scene.getGeoRegistrationBranches(id);
  el("effective").textContent="Heading "+model.platform.headingDegrees+"° · "+branches.filter(b=>b.shown).length+" of "+branches.length+" views shown";
  el("single").setAttribute("aria-pressed",String(single));
  el("compare").setAttribute("aria-pressed",String(!single));
  el("singleNote").hidden=!single;
  for (const field of ["modes","branches","stylePanel","registrationDiagnostics"]) el(field).hidden=single;
  input("legend").disabled=single;
  (el("frustum") as HTMLSelectElement).disabled=single;
  const active=branches.find(b=>b.selected && b.shown);
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-mode]"))
    button.setAttribute("aria-pressed",String(button.dataset.mode===settings?.mode));
  for (const control of diagnosticControls) {
    control.checked=settings?.diagnostics?.[control.dataset.layer as keyof GeoDiagnosticsOptions] ?? control.defaultChecked;
  }
  for (const control of vmtiControls) {
    const field=control.dataset.layer as keyof GeoVmtiOptions;
    control.checked=vmti?.[field] ?? control.defaultChecked;
    control.disabled=field!=="enabled" && !vmti?.enabled;
  }
  input("legend").checked=settings?.legend ?? false;
  const rays=settings?.frustum ?? "original";
  (el("frustum") as HTMLSelectElement).value=rays;
  el("rayNote").textContent=rays==="original"?"Blue rays follow the aircraft telemetry.":
    rays==="off"?"Corner rays hidden. Center lines are independent.":"Dashed rays connect the aircraft to registration corners.";
  current=model.branches.find(b=>b.id===active?.id);
  el("active").textContent=current?.label ?? "Registration unavailable";
  el("active").style.color=active?.color ?? "#ffad99";
  el("location").textContent=current?.center?.map(v=>v?.toFixed(6)).join(", ") ?? "—";
  const elevation=current?.centerElevation;
  el("reported").textContent=elevation ? elevation.meters+" m "+elevation.reference : "—";
  el("valid").textContent=current?.validity.footprints ? "Valid footprint" : "No footprint";
  el("available").textContent=active ? active.targetsShown+" of "+active.targets : "—";
  el("provenance").textContent=active?.targetSource.replaceAll("-"," ") ?? "—";
  const list=el("branches");
  const signature=JSON.stringify([branches,settings?.mode,settings?.branches]);
  if (settings && list.dataset.state!==signature) {
    list.dataset.state=signature;
    list.replaceChildren();
    for (const b of branches) {
      const row=document.createElement("div");
      const check=document.createElement("input");
      check.type="checkbox";
      check.checked=b.shown;
      check.disabled=settings.mode!=="all" || b.id==="original" || !b.visible;
      check.setAttribute("aria-label","Show "+b.label);
      check.onchange=()=>{
        const ids=new Set(settings.branches ?? branches.map(b=>b.id));
        if (check.checked) ids.add(b.id); else ids.delete(b.id);
        change({branches:[...ids],...(!check.checked && b.selected ? {branchId:"original"} : {})});
      };
      const button=document.createElement("button");
      button.disabled=!b.visible || settings.mode==="original" || (settings.mode==="corrected" ? b.id==="original" : !b.shown);
      button.setAttribute("aria-label",b.label+" details");
      button.setAttribute("aria-pressed",String(b.selected && b.shown));
      const swatch=document.createElement("i");
      swatch.style.setProperty("--color",b.color!);
      if (b.dashed) swatch.style.borderTopStyle="dashed";
      const note=document.createElement("small");
      note.textContent=!b.visible?"Unavailable":!b.shown?"Hidden":b.selected?"Selected":"Visible";
      button.append(swatch,b.label,note);
      button.onclick=()=>{scene.setGeoRegistrationBranch(id,b.id);refresh();};
      row.append(check,button);
      list.append(row);
    }
  }
  (el("styleOptions") as HTMLFieldSetElement).disabled=!active;
  if (active && settings) {
    const local=settings.styles[active.id];
    input("branchColor").value=active.color!;
    input("branchDash").checked=active.dashed;
    for(const [field,key] of Object.entries(overrides)) input(field).checked=local?.[key] ?? input(key).checked;
  }
  inspect();
  report();
}
function update() {
  const y=lat+Math.sin(tick/22)*.00021;
  const a={143:"reg-a",label:"Registration A",5:110,...geography(y+.00088,lon+.0012,"a")};
  const b={143:"reg-b",label:"Registration B",5:40,...geography(y-.00152,lon+.00125,"b")};
  const alternatives=removed?[a]:reversed?[b,a]:[a,b];
  for (let i=0;i<2;i++) {
    amend.options[i+1].textContent="Amendment "+i+" · "+(alternatives[i]?.label ?? "unavailable");
    amend.options[i+1].disabled=!alternatives[i];
  }
  if (Number(amend.value)>=alternatives.length) {
    amend.value="-1";
    scene.setAmendLS(-1);
  }
  send({sourceId:"demo",name:id,klv:{
    2:Date.UTC(2026,0,1)+tick*400,5:heading,6:0,7:0,
    13:lat+.00065*Math.sin(tick/22),14:lon-.0039+.00032*Math.cos(tick/22),
    15:mode==="flat"?310:2220,sensorAltitudeReference:"ellipsoid",
    25:1870,frameCenterElevationReference:"MSL",...geography(y,lon,"root"),101:alternatives
  },geoRegistration:{
    // B explicitly authorizes reuse of offsets. Its host record wins over the matching MSID.
    branches:removed?[]:[{id:"reg-b",label:b.label,klv:b,inheritedOffsetsValid:true}]
  }});
  el("packet").textContent=removed?"Root + Tag 98 amendment":"Tag 98 corrections · host override for B";
  if (!initialized) {
    initialized=true;
    restoreHistory();
    scene.configureModel(id,{...presentationDefaults,vmtiStyle:{markerSize:14,width:2.5}});
    scene.configureGeoRegistration(id,initialComparison);
  }
  refresh();
}
async function surface(next:string,url?:string) {
  const revision=++providerRevision;
  ready=false;
  el("errors").textContent="";
  await scene.configureMap({offline:true,terrainUrl:url});
  if (revision!==providerRevision) return;
  mode=next;
  if (mode==="ridge") viewer.terrainProvider=hills;
  globe.material=mode==="ridge"?contours:undefined;
  el("note").textContent=mode==="ridge"?"Synthetic contours every 20 m. Terrain heights use the ellipsoid.":
    mode==="flat"?"Flat reference surface at 0 m.":"Terrain URL supplied by the host.";
  update();
  ready=true;
  camera("oblique");
}
el("terrain").onchange=event=>{
  const next=(event.target as HTMLSelectElement).value;
  el("provider").hidden=next!=="custom";
  if (next!=="custom") void surface(next);
};
el("provider").onsubmit=e=>{e.preventDefault();void surface("custom",(el("url") as HTMLInputElement).value);};
el("modelView").onchange=inspect;
el("inspect").ontoggle=el("raw").ontoggle=inspect;
amend.onchange=()=>{scene.setAmendLS(Number(amend.value));refresh();};
el("partial").onclick=()=>{
  paused=true;el("pause").textContent="Resume";
  heading=(heading+15)%360;
  send({klv:{5:heading}});
  el("packet").textContent="Only root Tag 5 sent · "+heading+"°. Amendments and detections retained.";
  refresh();
};
el("pause").onclick=()=>{paused=!paused;el("pause").textContent=paused?"Resume":"Pause";report();};
el("reverse").onclick=()=>{reversed=!reversed;update();};
el("remove").onclick=()=>{removed=!removed;el("remove").textContent=removed?"Restore B":"Remove B";update();};
el("reset").onclick=()=>{
  clearSelection();
  tick=0;paused=removed=reversed=single=false;
  heading=75;amend.value="-1";scene.setAmendLS(-1);
  el("remove").textContent="Remove B";el("pause").textContent="Pause";
  (el("stylePanel") as HTMLDetailsElement).open=false;
  scene.configureGeoRegistration(id,null);
  scene.configureGeoVmti(id,null);
  scene.configureGeoRegistration(id,initialComparison);
  (el("modelView") as HTMLSelectElement).value="effective";
  restoreHistory();
  for(const item of document.querySelectorAll<HTMLInputElement>("aside input:is([type=checkbox],[type=range]):not(#history input,#branches input,#styleOptions input,#legend,#vmti input,#diagnostics input)")){
    item.checked=item.defaultChecked;item.value=item.defaultValue;item.dispatchEvent(new Event("input"));
  }
  (el("terrain") as HTMLSelectElement).value="ridge";el("provider").hidden=true;
  void surface("ridge");
};
for(const b of document.querySelectorAll<HTMLButtonElement>("[data-view]")) b.onclick=()=>camera(b.dataset.view!);
for(const input of document.querySelectorAll<HTMLInputElement>("aside input:is([type=checkbox],[type=range]):not(#history input,#branches input,#styleOptions input,#legend,#vmti input,#diagnostics input)")) {
  const output=input.nextElementSibling;
  const show=()=>{if(output)output.textContent=input.id==="fillOpacity"?Math.round(+input.value*100)+"%":input.value+" px";};
  show();
  input.oninput=()=>{show();scene.configureGroundOverlays(id,{[input.id]:input.type==="checkbox"?input.checked:+input.value});refresh();};
}
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-mode]")) {
  button.onclick=()=>{
    const mode=button.dataset.mode as GeoRegistrationOptions["mode"];
    const settings=scene.getGeoRegistrationOptions(id)!;
    const hidden=mode==="all" && settings.branchId && !settings.branches?.includes(settings.branchId);
    change({mode,...(hidden?{branchId:"original"}:{})});
  };
}
input("legend").onchange=()=>change({legend:input("legend").checked});
el("frustum").onchange=e=>change({frustum:(e.target as HTMLSelectElement).value as GeoRegistrationOptions["frustum"]});
input("branchColor").onchange=()=>style({color:input("branchColor").value});
input("branchDash").onchange=()=>style({dashed:input("branchDash").checked});
for(const [field,key] of Object.entries(overrides)) input(field).onchange=()=>style({[key]:input(field).checked});
el("inherit").onclick=()=>style(null);
void surface("ridge");
const timer=setInterval(()=>{if(!paused&&ready){tick++;update();}else report();},400);
window.addEventListener("pagehide",()=>{clearInterval(timer);scene.destroy();},{once:true});
