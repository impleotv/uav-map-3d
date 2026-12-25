import test from "node:test";
import assert from "node:assert/strict";
import {JSDOM} from "jsdom";
import React, {act} from "react";
import {createServer} from "vite";
import {resolvePresentation} from "../dist/models.mjs";

test("shared editors retain tab drafts, validate hidden fields and own preview lifetime",async()=>{
  const dom=new JSDOM('<div id="root"></div>',{url:"http://localhost"});
  for(const key of ["window","document","HTMLElement","HTMLInputElement","Event","MouseEvent","KeyboardEvent"])globalThis[key]=dom.window[key];
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  globalThis.previewLifecycle={mounts:0,unmounts:0};
  const {createRoot}=await import("react-dom/client");
  const root=createRoot(document.getElementById("root"));
  const server=await createServer({configFile:false,server:{middlewareMode:true,ws:false},optimizeDeps:{noDiscovery:true},appType:"custom",plugins:[{
    name:"preview-lifecycle-fixture",enforce:"pre",load(id){
      if(id.replaceAll("\\","/").endsWith("/dist/react/ModelPreview.js"))return 'import React,{useEffect} from "react";export default function Preview(){useEffect(()=>{globalThis.previewLifecycle.mounts++;return()=>{globalThis.previewLifecycle.unmounts++;};},[]);return React.createElement("div",{"data-preview":true},"Preview");}';
    }
  }]});
  const render=async element=>{await act(async()=>{root.render(element);});};
  const click=async element=>{assert.ok(element);await act(async()=>element.click());};
  const button=text=>[...document.querySelectorAll("button")].find(node=>node.textContent===text);
  const input=async(node,value)=>{await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(node,value);
    node.dispatchEvent(new Event("input",{bubbles:true}));
  });};
  try {
    const {PresentationEditor,PresentationPanel,SceneConfigEditor,PilotViewEditor}=await server.ssrLoadModule("/dist/react/index.js");
    let value=resolvePresentation(),busy=false,saveCount=0,resetCount=0,renderAppearanceTab;
    const view=()=>React.createElement(PresentationPanel,{choices:[{key:"a",label:"A"}],selectedKey:"a",onSelect(){},onSave:()=>saveCount++,onReset:()=>resetCount++,onClose(){},saveDisabled:!!value.frustum?.rays&&value.frustum.rays.width===""},React.createElement(PresentationEditor,{value,onChange:next=>{value=next;root.render(view());},busy,renderAppearanceTab,assetBaseUrl:"http://localhost/scene/",cesiumBaseUrl:"http://localhost/cesium/"}));
    await render(view());
    // Allow the lazy module to finish without relying on a renderer or network.
    for(let i=0;i<20&&!document.querySelector("[data-preview]");i++)await act(async()=>{await new Promise(resolve=>setTimeout(resolve,10));});
    assert.equal(globalThis.previewLifecycle.mounts,1);
    assert.deepEqual([...document.querySelectorAll('[role="tab"]')].map(node=>node.textContent),["Model","Target","VMTI","Frustum"]);
    await click(button("Target"));
    await click(document.querySelector('[role="tabpanel"]:not([hidden]) input[type="checkbox"]'));
    assert.equal(value.showTarget,false);
    await input(document.querySelector('[aria-label="Target crosshair size"]'),"");
    assert.match(document.querySelector('[role="alert"]').textContent,/crosshair size/);
    await click(button("VMTI"));
    assert.match(document.querySelector('[role="alert"]').textContent,/crosshair size/);
    await click(button("Target"));
    await click(button("Reset target appearance"));
    assert.equal(value.targetStyle.crosshairSize,24);
    assert.equal(value.showTarget,false);
    await click(button("VMTI"));
    assert.equal(globalThis.previewLifecycle.unmounts,1);
    assert.equal(document.querySelector("[data-preview]"),null);
    await click(document.querySelector('#'+CSSescape(document.querySelector('[role="tab"][aria-selected="true"]').getAttribute('aria-controls'))+' input'));
    assert.equal(value.showVmtiTargets,false);
    await input(document.querySelector('[aria-label="VMTI line thickness"]'),"");
    assert.match(document.querySelector('[role="alert"]').textContent,/VMTI line thickness/);
    await click(button("Reset VMTI appearance"));
    assert.equal(value.vmtiStyle.width,2);
    await click(button("Frustum"));
    assert.deepEqual([...document.querySelectorAll('[role="tabpanel"]:not([hidden]) summary')].map(node=>node.textContent),["Footprint","Aircraft-to-ground lines"]);
    const details=document.querySelector('[role="tabpanel"]:not([hidden]) details');
    await click(details.querySelector("summary"));assert.equal(details.open,false);
    await input(document.querySelector('[aria-label="Aircraft-to-ground lines thickness"]'),"");
    assert.equal(value.frustum.rays.width,"");
    await click(button("VMTI"));
    assert.match(document.querySelector('[role="alert"]').textContent,/thickness/);
    assert.equal(button("Save").disabled,true);
    await click(button("Frustum"));
    assert.equal(details.open,false,"section state survives tab switches");
    await click(button("Reset frustum appearance"));
    assert.equal(value.frustum.rays.width,1);assert.equal(value.showVmtiTargets,false);
    await click(button("Save"));assert.equal(saveCount,1);
    await click(button("Use source settings"));assert.equal(resetCount,1);
    await act(async()=>button("Frustum").dispatchEvent(new KeyboardEvent("keydown",{key:"Home",bubbles:true})));
    assert.equal(button("Model").getAttribute("aria-selected"),"true");
    assert.equal(document.activeElement,button("Model"));
    busy=true;await render(view());
    assert.ok([...document.querySelectorAll("fieldset")].every(fieldset=>fieldset.disabled));
    renderAppearanceTab=tab=>React.createElement("p",null,`Host ${tab} controls`);
    await render(view());
    await click(button("VMTI"));
    assert.equal(document.querySelector('[role="tabpanel"]:not([hidden])').textContent,"Host vmti controls");
    assert.equal(document.querySelector('[aria-label="VMTI line thickness"]'),null);

    const patches=[];
    const geoRegistration={
      value:{mode:"all",legend:true,frustum:"original",branches:null},
      branches:["original","reg-a"].map(id=>({id,label:id,visible:true,shown:true,selected:id==="reg-a",
        validity:{footprints:true,center:true},color:"#00ff00",dashed:false,footprintShown:true,centerShown:true})),
      onChange:patch=>patches.push(patch)
    };
    await render(React.createElement(PresentationEditor,{value,onChange(){},geoRegistration,showPreview:false}));
    await click(button("Georegistration"));
    const [legend,branch,dashed]=document.querySelectorAll('.uav3d-registration-editor input[type="checkbox"]');
    await click(legend);
    await click(branch);
    await click(dashed);
    await click(button("Reset branch style"));
    assert.deepEqual(patches,[{legend:false},{branches:[],branchId:"original"},
      {styles:{"reg-a":{dashed:true}}},{styles:{"reg-a":null}}]);
    await click(document.querySelector(".uav3d-registration-editor details input"));
    assert.deepEqual(patches.at(-1),{vmti:{}});
    geoRegistration.value.vmti={enabled:true};
    await render(React.createElement(PresentationEditor,{value,onChange(){},geoRegistration,showPreview:false}));
    const vmti=document.querySelector(".uav3d-registration-editor details select");
    await act(async()=>{vmti.value="false";vmti.dispatchEvent(new Event("change",{bubbles:true}));});
    assert.deepEqual(patches.at(-1),{vmti:{enabled:false}});
    const diagnostics=document.querySelector(".uav3d-registration-editor details:last-child");
    await click(diagnostics.querySelector("input"));
    assert.deepEqual(patches.at(-1),{diagnostics:{}});
    geoRegistration.value.diagnostics={};
    await render(React.createElement(PresentationEditor,{value,onChange(){},geoRegistration,showPreview:false}));
    const vectors=diagnostics.querySelectorAll("select")[1];
    await act(async()=>{vectors.value="true";vectors.dispatchEvent(new Event("change",{bubbles:true}));});
    assert.deepEqual(patches.at(-1),{diagnostics:{correctionVectors:true}});
    await render(React.createElement(PresentationEditor,{value,onChange(){},showPreview:false}));
    assert.equal(button("Georegistration"),undefined);
    assert.equal(button("Model").getAttribute("aria-selected"),"true");

    const extraTabs=[{key:"video",label:"Video",content:"Host video controls"}];
    await render(React.createElement(PresentationEditor,{value,onChange(){},extraTabs,showPreview:false}));
    await click(button("Video"));
    assert.equal(document.querySelector('[role="tabpanel"]:not([hidden])').textContent,"Host video controls");
    await render(React.createElement(PresentationEditor,{value,onChange(){},showPreview:false}));
    assert.equal(button("Model").getAttribute("aria-selected"),"true");

    let pilot={mount:{pitch:-10}};
    const pilotTab=()=>React.createElement(PresentationEditor,{value,onChange(){},showPreview:false,
      extraTabs:[{key:"pilot",label:"Pilot View",content:React.createElement(PilotViewEditor,{
        value:pilot,onChange:next=>{pilot=next;root.render(pilotTab());}
      })}]});
    await render(pilotTab());
    await click(button("Pilot View"));
    await click(button("50 mm"));
    assert.equal(pilot.lens.focalLength,50);
    const fov=[...document.querySelectorAll("label")].find(label=>label.textContent==="Horizontal FOV (°)").querySelector("input");
    assert.equal(fov.value,"39.598");
    await input(fov,"90");
    assert.ok(Math.abs(pilot.lens.focalLength-18)<1e-8);
    await input(document.querySelector('[aria-label="HUD opacity"]'),"0");
    assert.equal(pilot.hud.opacity,0);
    assert.equal(pilot.mount.pitch,-10);
    assert.equal(pilot.hud.template,undefined,"editing one field preserves inherited settings");

    const unitSelect=unit=>document.querySelector(`option[value="${unit}"]`)?.parentElement;
    const changeUnit=async unit=>act(async()=>{
      const field=unitSelect(unit);
      field.value=unit;
      field.dispatchEvent(new Event("change",{bubbles:true}));
    });
    assert.equal(unitSelect("km/h"),undefined);
    assert.equal(unitSelect("IAS").value,"auto");
    await changeUnit("TAS");
    assert.equal(pilot.hud.speedSource,"TAS");
    const secondary=()=>[...document.querySelectorAll("label")].find(l=>l.textContent.includes("Show ground speed"))?.querySelector("input");
    assert.equal(secondary().checked,true);
    await act(async()=>secondary().click());
    assert.equal(pilot.hud.secondaryGS,false);
    await changeUnit("GS");
    assert.equal(secondary(),undefined);
    await changeUnit("IAS");
    assert.equal(secondary().checked,false);
    await changeUnit("metric");
    assert.equal(unitSelect("km/h").value,"m/s");
    await changeUnit("km/h");
    assert.equal(pilot.hud.metricSpeedUnit,"km/h");
    await changeUnit("aviation");
    assert.equal(unitSelect("km/h"),undefined);
    await changeUnit("metric");
    assert.equal(unitSelect("km/h").value,"km/h");
    assert.equal(pilot.hud.opacity,0);

    let closed=false;
    await render(React.createElement(PresentationPanel,{choices:[{key:"a",label:"A"}],selectedKey:"a",onSelect(){},onSave(){},
      onClose:()=>{closed=true;},saveIcon:React.createElement("span",{"data-save-icon":true}),
      closeIcon:React.createElement("span",{"data-close-icon":true}),closeLabel:"Cancel"}));
    assert.ok(button("Save").querySelector("[data-save-icon]"));
    assert.ok(button("Cancel").querySelector("[data-close-icon]"));
    await click(button("Cancel"));
    assert.equal(closed,true);

    let config={imageryMode:"bing",ion:{accessToken:"token",bingAerial:true,worldTerrain:true}},saved;
    const map=()=>React.createElement(SceneConfigEditor,{value:config,onChange:next=>{config=next;root.render(map());},assets:[{id:"terrain",kind:"terrain",name:"Local terrain"}],onSave:()=>{saved=config;},onCancel(){},onRegisterFolder:async()=>{throw new Error("Folder unavailable");}});
    await render(map());
    assert.ok(document.querySelector('option[value="bing"]'));
    await click(document.querySelector('[aria-label="Remove Cesium ion token"]'));
    await click(button("Confirm removal"));
    assert.equal(config.ion.accessToken,"");assert.equal(config.imageryMode,"satellite");assert.equal(saved,undefined);
    assert.equal(document.querySelector('option[value="bing"]'),null);
    const terrainToggle=[...document.querySelectorAll("label")].find(node=>node.textContent==="Cesium World Terrain");
    assert.equal(terrainToggle.querySelector("input").disabled,true);
    assert.equal(terrainToggle.tabIndex,0);
    assert.match(terrainToggle.getAttribute("aria-description"),/access token/);
    await input(document.querySelector('input[type="password"]'),"replacement-token");
    assert.ok(document.querySelector('option[value="bing"]'));
    assert.equal(terrainToggle.querySelector("input").disabled,false);
    config={...config,imageryMode:"bing",ion:{...config.ion,bingAerial:true}};await render(map());
    await input(document.querySelector('input[type="password"]'),"   ");
    assert.equal(config.imageryMode,"satellite");assert.equal(config.ion.bingAerial,false);
    assert.equal(document.querySelector('option[value="bing"]'),null);
    await click(button("Save"));assert.equal(saved,config);
    await input(document.querySelector('input[placeholder="Absolute path on this computer"]'),"C:/tiles");
    await click(button("Register folder"));
    assert.match(document.querySelector('[role="alert"]').textContent,/Folder unavailable/);
    assert.equal(button("Save").disabled,false,"failed registration releases busy state");
  } finally {
    await act(async()=>root.unmount());await server.close();dom.window.close();
    delete globalThis.previewLifecycle;
  }
});

function CSSescape(value){return value.replace(/[^a-zA-Z0-9_-]/g,char=>`\\${char}`);}
