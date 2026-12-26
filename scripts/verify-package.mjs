import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync} from "node:fs";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../",import.meta.url));
const npm = process.env.npm_execpath;
if (!npm) throw new Error("Run via npm run verify:package");
const require = createRequire(import.meta.url);
const run = (script,args,cwd=root) => {
  const result=spawnSync(process.execPath,[script,...args],{cwd,encoding:"utf8",maxBuffer:16*1024*1024});
  if (result.error || result.status!==0) throw new Error(result.error?.message || result.stderr || result.stdout);
  return result.stdout;
};
run(npm,["run","build"]);
mkdirSync(path.join(root,".cache"),{recursive:true});
const consumer=mkdtempSync(path.join(root,".cache","consumer-"));
const [packed]=JSON.parse(run(npm,["pack","--json","--pack-destination",consumer]));
const names=new Set(packed.files.map(file=>file.path));
const skillRoot="skills/uav-map-3d";
const guides=["README.md","INTEGRATION.md","RENDERER.md","REACT.md","HOWTO.md"];
const skillDocs=["SKILL.md","references/setup.md","references/platforms-and-targets.md","references/pilot.md",
  "references/geography.md","references/history.md","references/map-configuration.md","references/react.md"];
const bundledDocs=[...guides,...skillDocs.map(name=>`${skillRoot}/${name}`)];
for(const name of bundledDocs)
  assert.ok(names.has(name),`Missing packed skill/documentation file ${name}`);
assert.ok(names.has("CHANGELOG.md"), "Missing packed CHANGELOG.md");
for (const name of ["pilot","pilotCamera","pilotSettings","pilotHud","CesiumEnvironment","video","videoRenderer","vmtiShader","sensorProfile"]) {
  for (const ext of ["js","d.ts"]) assert.ok(names.has(`dist/${name}.${ext}`));
}
for (const ext of ["mjs","d.mts"]) assert.ok(names.has(`dist/videoReports.${ext}`));
assert.ok(names.has("dist/react/PilotViewEditor.js"), "Missing packed PilotViewEditor");
assert.ok(names.has("dist/react/PilotViewEditor.d.ts"), "Missing PilotViewEditor types");
assert.ok(names.has("dist/react/MapEditor.js"), "Missing packed MapEditor");
assert.ok(names.has("dist/react/theme.css"), "Missing packed editor theme stylesheet");
for(const name of ["dist/react/index.js","dist/react/index.d.ts","dist/react/PresentationEditor.js","dist/react/ModelPreview.js","dist/react/types.d.ts","dist/react/presentation.css","dist/index.js","dist/index.d.ts","dist/geoPresentation.d.ts","dist/GroundOverlay.js","dist/HistoryLayer.js","dist/historyData.js","dist/historyHeatmap.js","dist/geo-core/index.js","dist/geo-core/index.d.ts","dist/decodedPlatform.js","dist/GeoVmtiLayer.js","dist/GeoDiagnosticsLayer.js","dist/geoDiagnostics.js","dist/models.d.mts","dist/orientation.d.mts","dist/vite.mjs","dist/vite.d.mts","dist/styles.css","assets/geoid/NOTICE.txt","assets/geoid/egm96_15.gtx","NOTICE.md"])
  assert.ok(names.has(name),`Missing packed file ${name}`);
assert.ok(![...names].some(name=>name.startsWith("src/") || name.startsWith("test/")));
writeFileSync(path.join(consumer,"package.json"),JSON.stringify({private:true,type:"module"}));
const {peerDependencies} = JSON.parse(readFileSync(path.join(root,"package.json"),"utf8"));
run(npm,["install","--ignore-scripts","--no-audit","--no-fund",path.join(consumer,packed.filename),`cesium@${peerDependencies.cesium}`],consumer);
writeFileSync(path.join(consumer,"check-decoded.mjs"),`
import {DecodedGeoResolver} from "@impleotv-pm/uav-map-3d/geo-core";
import assert from "node:assert/strict";
const source=new DecodedGeoResolver("offline");
source.update({klv:{23:41,24:-105,101:[{143:"reg-a",98:{},23:42}]}});
assert.deepEqual(source.resolve().model.branches.map(b=>b.id),["original","reg-a"]);
`);
run("check-decoded.mjs",[],consumer);
mkdirSync(path.join(consumer,"sample"));
// Compile the actual bundled Markdown examples, so documentation cannot drift
// independently of a separate, hand-maintained example fixture.
const installed=path.join(consumer,"node_modules/@impleotv-pm/uav-map-3d");
const skillExamples=[];
for(const doc of bundledDocs) {
  const content=readFileSync(path.join(installed,doc),"utf8");
  const skill=doc.startsWith(`${skillRoot}/`);
  for(const [,href] of content.matchAll(/\[[^\]\n]+\]\(([^)]+)\)/g)) {
    if(/^https?:/.test(href)) continue;
    const [file,fragment]=href.split("#");
    const target=file ? path.posix.join(path.posix.dirname(doc),file) : doc;
    assert.ok(names.has(target) && (!skill || target.startsWith(`${skillRoot}/`)),
      `Unbundled reference: ${doc} -> ${href}`);
    if(fragment) {
      const headings=readFileSync(path.join(installed,target),"utf8").matchAll(/^#{1,6} (.+)$/gm);
      const anchors=Array.from(headings,([,title])=>title.trim().toLowerCase().replace(/[^\w -]/g,"").replaceAll(" ","-"));
      assert.ok(anchors.includes(fragment),`Missing heading: ${doc} -> ${href}`);
    }
  }
  // Other guides also include fragments that depend on surrounding application code.
  if(!skill && doc!=="INTEGRATION.md") continue;
  for(const [index,match] of [...content.matchAll(/^```(ts|tsx)\r?\n([\s\S]*?)^```/gm)].entries()) {
    const [,extension,code]=match;
    skillExamples.push({name:`skill-${path.basename(doc,".md")}-${index}.${extension}`,code,extension});
  }
}
assert.ok(skillExamples.some(example=>example.extension==="ts"),"Missing renderer skill examples");
assert.ok(skillExamples.some(example=>example.extension==="tsx"),"Missing React skill example");
for(const example of skillExamples.filter(example=>example.extension==="ts"))
  writeFileSync(path.join(consumer,"sample",example.name),example.code);
writeFileSync(path.join(consumer,"sample/skill-renderer.html"),`<!doctype html>
<html><head><title>Skill renderer example</title></head><body>
<div id="scene" style="width:100%;height:480px"></div>
<script type="module">
import {mountScene} from './skill-setup-0.ts';
import {updateAircraft} from './skill-platforms-and-targets-0.ts';
import {applyOfflineMap} from './skill-map-configuration-0.ts';
import {startComparison} from './skill-geography-0.ts';
import {loadHistory} from './skill-history-0.ts';
const mounted=mountScene(document.querySelector('#scene'));
const remove=updateAircraft(mounted.scene);
const stop=startComparison(mounted.scene,"survey",console.log);
loadHistory(mounted.scene,"survey");
applyOfflineMap(mounted.scene).catch(console.error);
window.addEventListener('pagehide',()=>{stop();remove();mounted.dispose();},{once:true});
</script></body></html>`);
for(const name of ["index.html","main.ts","assets.d.ts","terrain.html","terrain.ts","terrain.css"]) copyFileSync(path.join(root,"sample",name),path.join(consumer,"sample",name));
writeFileSync(path.join(consumer,"vite.config.mjs"),'import {fileURLToPath} from "node:url";\nimport {uavMap3dAssets} from "@impleotv-pm/uav-map-3d/vite";\nexport default {base:"./",plugins:[uavMap3dAssets()],build:{rollupOptions:{input:["index.html","skill-renderer.html","terrain.html"].map(name=>fileURLToPath(new URL("./sample/"+name,import.meta.url)))}}};\n');
writeFileSync(path.join(consumer,"tsconfig.json"),JSON.stringify({compilerOptions:{target:"ES2022",module:"ESNext",moduleResolution:"Bundler",strict:true,noEmit:true,skipLibCheck:true,lib:["ES2022","DOM"]},include:["sample/**/*.ts"]}));
run(path.join(path.dirname(require.resolve("typescript/package.json")),"bin/tsc"),["-p","tsconfig.json"],consumer);
const vite=path.join(path.dirname(require.resolve("vite/package.json")),"bin/vite.js");
run(vite,["build","sample","--config","vite.config.mjs"],consumer);
const output=path.join(consumer,"sample","dist");
assert.ok(existsSync(path.join(output,"skill-renderer.html")));
assert.ok(existsSync(path.join(output,"terrain.html")));
for(const name of ["index.html","cesium/LICENSE.md","cesium/ThirdParty.json","cesium/ThirdParty.extra.json","cesium/Workers/createGeometry.js","cesium/ThirdParty/draco_decoder.wasm","cesium/ThirdParty/basis_transcoder.wasm","cesium/Widgets/widgets.css","cesium/Assets/approximateTerrainHeights.json","scene/geoid/NOTICE.txt"])
  assert.ok(existsSync(path.join(output,name)),`Missing consumer asset ${name}`);
assert.equal(createHash("sha256").update(readFileSync(path.join(output,"scene/geoid/egm96_15.gtx"))).digest("hex"),"c02a6eb70a7a78efebe5adf3ade626eb75390e170bb8b3f36136a2c28f5326a0");
for(const preset of ["uav","helicopter","quadcopter","camera"]) {
  const filename=path.join(output,`scene/models/${preset}.gltf`);
  const model=JSON.parse(readFileSync(filename));
  assert.equal(model.asset.version,"2.0");
  for(const item of [...model.buffers??[],...model.images??[]]) if(item.uri && !item.uri.startsWith("data:"))
    assert.ok(existsSync(path.resolve(path.dirname(filename),item.uri)));
}
console.log(`Packed package, declarations and standalone consumer assets verified: ${consumer}`);

// The renderer-only consumer does not install the optional React peer.
assert.ok(!existsSync(path.join(consumer,"node_modules/react")));
run(npm,["install","--ignore-scripts","--no-audit","--no-fund","react@19.3.0","react-dom@19.3.0","@types/react@19.3.0","@types/react-dom@19.3.0"],consumer);
for(const example of skillExamples.filter(example=>example.extension==="tsx"))
  writeFileSync(path.join(consumer,"sample",example.name),example.code);
writeFileSync(path.join(consumer,"sample/skill-react-main.tsx"),`import {createRoot} from "react-dom/client";
import {Settings} from "./skill-react-0";
const root=createRoot(document.getElementById("settings")!);
root.render(<Settings publicBase={document.baseURI} themeMode="light" onSave={() => {}} />);
window.addEventListener("pagehide",()=>root.unmount(),{once:true});
`);
writeFileSync(path.join(consumer,"sample/skill-react.html"),'<!doctype html><html><head><title>Skill React example</title></head><body><div id="settings"></div><script type="module" src="./skill-react-main.tsx"></script></body></html>');
for(const name of ["presentation.html","presentation.tsx","pilot.html","pilot.tsx","pilot.css","pilotTerrain.ts"]) copyFileSync(path.join(root,"sample",name),path.join(consumer,"sample",name));
writeFileSync(path.join(consumer,"sample/map-contract.ts"),`import {MapEditor, mapConfigError, type MapEditorProps} from "@impleotv-pm/uav-map-3d/react";
import type {MapConfig} from "@impleotv-pm/uav-map-3d";
const value: MapConfig = {ion:{accessToken:"",worldTerrain:true,osmBuildings:true,bingAerial:true,googlePhotorealistic:true}};
const props: MapEditorProps = {value,onChange:()=>{}};
export const contract = {MapEditor, props, error:mapConfigError(value)};
`);
writeFileSync(path.join(consumer,"tsconfig.json"),JSON.stringify({compilerOptions:{target:"ES2022",module:"ESNext",moduleResolution:"Bundler",jsx:"react-jsx",strict:true,noEmit:true,skipLibCheck:true,lib:["ES2022","DOM"]},include:["sample/**/*.ts","sample/**/*.tsx"]}));
run(path.join(path.dirname(require.resolve("typescript/package.json")),"bin/tsc"),["-p","tsconfig.json"],consumer);
writeFileSync(path.join(consumer,"vite.config.mjs"),'import {fileURLToPath} from "node:url";\nimport {uavMap3dAssets} from "@impleotv-pm/uav-map-3d/vite";\nexport default {base:"./",plugins:[uavMap3dAssets()],build:{rollupOptions:{input:["presentation.html","skill-react.html","pilot.html"].map(name=>fileURLToPath(new URL("./sample/"+name,import.meta.url)))}}};\n');
run(vite,["build","sample","--config","vite.config.mjs"],consumer);
assert.ok(existsSync(path.join(output,"pilot.html")));
assert.ok(existsSync(path.join(output,"presentation.html")));
assert.ok(existsSync(path.join(output,"skill-react.html")));
console.log("Optional React consumer types and production UI build verified.");
console.log("Guide links, integration examples and bundled renderer/React skill examples verified against the packed library.");
