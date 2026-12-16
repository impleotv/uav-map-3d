import {Scene} from "@impleotv-pm/uav-map-3d";
import "@impleotv-pm/uav-map-3d/styles.css";
import {Cartesian3} from "cesium";

const el=(id:string)=>document.getElementById(id)!;
const scene=new Scene(el("scene"),{
  assetBaseUrl:new URL("scene/",document.baseURI).href,
  cesiumBaseUrl:new URL("cesium/",document.baseURI).href,
  onError:e=>el("error").textContent=e,
  onVideoDemand:d=>el("status").textContent=d.visible?d.width+" × "+d.height:"Offscreen"
});
const image=document.createElement("canvas");
image.width=960; image.height=540;
const ctx=image.getContext("2d")!;
const input=(id:string)=>el(id) as HTMLInputElement;
let frame=0;
function draw() {
  const angle=frame*0.003;
  const corners=[[-0.6,0.48],[0.6,0.48],[1,-0.48],[-1,-0.48]].map(([x,y])=>({
    latitude:32+0.003*(x*Math.sin(angle)+y*Math.cos(angle)),
    longitude:34+0.0035*(x*Math.cos(angle)-y*Math.sin(angle))
  }));
  if(!frame) {
    scene.upsertPlatforms([{id:"test",sourceId:"test",name:"Synthetic",timestamp:null,position:null,attitude:null,
      sensor:null,fov:null,frameCenter:null,range:null,frameCorners:corners}]);
    scene.viewer.camera.setView({destination:Cartesian3.fromDegrees(34,32,1280)});
  }
  ctx.fillStyle="#146957";ctx.fillRect(0,0,960,540);
  ctx.strokeStyle="#9dd9c9";ctx.lineWidth=2;
  for(let y=0;y<540;y+=60) for(let x=0;x<960;x+=60) ctx.strokeRect(x,y,60,60);
  ctx.fillStyle="#ff984f";ctx.fillRect(frame*5%960,0,14,540);
  ctx.fillStyle="white";ctx.font="bold 64px sans-serif";
  ctx.fillText("1",18,72);ctx.fillText("2",895,72);ctx.fillText("3",895,517);ctx.fillText("4",18,517);
  ctx.fillText("FRAME "+frame,255,294);
  scene.configureVideoOverlay("test",{enabled:true,opacity:Number(input("alpha").value)/100,corners});
  scene.updateVideoFrame("test",{image,corners,frameId:String(frame),timestamp:String(frame*40)});
}
draw();
input("alpha").oninput=draw;
setInterval(()=>{if(input("play").checked){frame++;draw();}},40);
