import {Color, Material, PolylineCollection, PointPrimitiveCollection, LabelCollection, Cartesian2,
  HorizontalOrigin, VerticalOrigin, ScreenSpaceEventType} from "cesium";
import {diagnosticHit} from "./GeoDiagnosticsLayer.js";
import {vmtiHit} from "./GeoVmtiLayer.js";
import {footprintProjection,placeTarget,targetSurfacePoints} from "./targetGeometry.mjs";
import {smoothGroundGeometry,equalGroundGeometry} from "./groundMotion.mjs";
import {defaultVmtiStyle} from "./vmtiStyle.mjs";

// Picking may compile shaders and read pixels even if the pointer misses.
const hoverDelayMs = 100;
const cancelEvents = ["pointerleave","pointercancel","pointerdown","wheel"];
const styleKeys = Object.keys(defaultVmtiStyle);
export class TargetLayer {
  /** @param {import("cesium").Viewer} viewer
   * @param {((detail:import("./geoPresentation.js").VmtiSelectionDetail)=>void)=} onVmtiSelect
   * @param {((detail:import("./geoPresentation.js").CorrespondenceSelectionDetail)=>void)=} onCorrespondenceSelect */
  constructor(viewer,onVmtiSelect,onCorrespondenceSelect) {
    this.geoPlatforms=new Set();
    const handler=viewer.screenSpaceEventHandler;
    if(handler) {
      const left=ScreenSpaceEventType.LEFT_CLICK;
      const previous=handler.getInputAction(left);
      const click=event=>{
        const picked=this.geoPlatforms.size || this.items.size ? this.pick(event.position) : null;
        const vmti=this.visible && (vmtiHit(picked) ?? (picked?.vmti && picked.selection ? {detail:picked.selection} : null));
        const diagnostic=diagnosticHit(picked);
        const data=vmti?.detail ?? diagnostic?.point;
        if(!data) {
          if(!diagnostic)return previous?.(event);
          return;
        }
        const type=vmti?"uavmap:vmti-select":"uavmap:correspondence-select";
        viewer.container.dispatchEvent(new CustomEvent(type,{detail:structuredClone(data),bubbles:true,composed:true}));
        const select=vmti?onVmtiSelect:onCorrespondenceSelect;
        select?.(structuredClone(data));
      };
      handler.setInputAction(click,left);
      this.restoreClick=()=>{
        if(handler.getInputAction(left)!==click)return;
        if(previous)handler.setInputAction(previous,left);
        else handler.removeInputAction(left);
      };
    }
    this.viewer=viewer;this.visible=true;this.frames=new Map();this.items=new Map();this.free=[];
    this.lines=viewer.scene.primitives.add(new PolylineCollection());
    this.points=viewer.scene.primitives.add(new PointPrimitiveCollection());
    this.surfaceRevision=0;
    this.metrics={updates:0,projectionMs:0,surfaceMs:0,positionMs:0};
    if(typeof document!=="undefined") {
      this.tooltip=document.createElement("div");
      this.tooltip.className="scene-target-tooltip";this.tooltip.hidden=true;
      Object.assign(this.tooltip.style,{position:"fixed",pointerEvents:"none",zIndex:"1000",background:"#14202fee",color:"white",padding:"6px 9px",borderRadius:"4px",font:"12px system-ui",maxWidth:"min(340px, 85vw)",whiteSpace:"pre-line",overflowWrap:"anywhere"});
      viewer.container.appendChild(this.tooltip);
      this.leave=()=>{
        if(!this.pointer)return;
        clearTimeout(this.hoverTimer);
        this.pointer=null;this.hoverKey=null;this.geoHover=null;this.tooltip.hidden=true;
      };
      this.move=event=>{
        if(event.buttons || event.pointerType==="touch" || !this.hasHoverTargets())return this.leave();
        if(this.pointer?.x===event.clientX && this.pointer.y===event.clientY)return;
        this.leave();
        this.pointer={x:event.clientX,y:event.clientY};
        this.hoverTimer=setTimeout(()=>this.hover(),hoverDelayMs);
      };
      viewer.canvas.addEventListener("pointermove",this.move);
      for(const type of cancelEvents)viewer.canvas.addEventListener(type,this.leave,{passive:true});
    }
  }
  hasHoverTargets() {
    return this.geoPlatforms.size>0 || (this.visible && this.items.size>0);
  }
  pick(position) {
    return this.resolvePick(position,this.viewer.scene.pick(position)?.id);
  }
  resolvePick(position,top) {
    // Prefer selectable detections and points over our translucent fills, vectors and rays.
    const diagnostic=diagnosticHit(top);
    if(this.geoPlatforms.size && !diagnostic?.point &&
        (diagnostic || (typeof top?.id==="string" && /:graphic:(geo-|line-)/.test(top.id)))) {
      const stack=this.viewer.scene.drillPick(position,12);
      const hit=stack.find(p=>(this.visible && vmtiHit(p.id)) || diagnosticHit(p.id)?.point)
        ?? stack.find(p=>diagnosticHit(p.id));
      if(hit)return hit.id;
    }
    return top;
  }
  async hover() {
    const pointer=this.pointer;
    if(!pointer||!this.tooltip||!this.hasHoverTargets())return;
    const {canvas,scene}=this.viewer,rect=canvas.getBoundingClientRect();
    // Account for CSS scaling during resize. Tooltips use screen coordinates.
    const position=new Cartesian2((pointer.x-rect.left)*(rect.width?canvas.clientWidth/rect.width:1),
      (pointer.y-rect.top)*(rect.height?canvas.clientHeight/rect.height:1));
    let detail;
    try {
      const top=(scene.pickAsync ? await scene.pickAsync(position) : scene.pick(position))?.id;
      // Moving, leaving or destroying the layer invalidates this result.
      if(this.pointer!==pointer||!this.hasHoverTargets())return;
      detail=this.resolvePick(position,top);
    } catch {
      // A pending readback can time out or lose its WebGL context.
      if(this.pointer===pointer)this.leave?.();
      return;
    }
    if(detail?.vmti && (!this.visible || !this.items.has(detail.key)))return;
    this.geoHover=diagnosticHit(detail) || (this.visible && vmtiHit(detail)) ? detail:null;
    this.hoverKey=detail?.key??null;
    if(this.geoHover){this.refreshGeoTooltip();return;}
    this.tooltip.hidden=!detail?.vmti;
    if(detail?.vmti) {
      this.tooltip.textContent=`Target ${detail.prefix??""}${detail.targetId} · ${detail.source} · ${detail.description}`;
      this.tooltip.style.left=`${Math.max(0,Math.min(this.pointer.x+12,window.innerWidth-360))}px`;
      this.tooltip.style.top=`${Math.min(this.pointer.y+12,window.innerHeight-70)}px`;
    }
  }
  setGeoTargets(id,active) {
    if(active)this.geoPlatforms.add(id);
    else this.geoPlatforms.delete(id);
    this.refreshGeoTooltip();
  }
  refreshGeoTooltip() {
    if(!this.geoHover || !this.tooltip || !this.pointer)return;
    const info=diagnosticHit(this.geoHover)?.tooltip ?? (this.visible && vmtiHit(this.geoHover)?.tooltip);
    this.tooltip.hidden=!info;
    if(!info){this.geoHover=null;return;}
    this.tooltip.textContent=info;
    const {offsetWidth:w,offsetHeight:h}=this.tooltip;
    this.tooltip.style.left=Math.max(0,Math.min(this.pointer.x+12,window.innerWidth-w-6))+"px";
    this.tooltip.style.top=Math.max(0,Math.min(this.pointer.y+12,window.innerHeight-h-6))+"px";
  }
  configure({visible=true}={}) {
    if(typeof visible!=="boolean")throw new Error("Target visibility must be a boolean");
    if(this.visible===visible)return;
    this.visible=visible;this.lines.show=visible;this.points.show=visible;
    if(this.labels)this.labels.show=visible;
    this.leave?.();
    if(visible)for(const [id,state] of this.frames)this.draw(id,state);
    this.viewer.scene.requestRender();
  }
  invalidateSurface(){this.surfaceRevision++;}
  /** @param {{platformId:string,sourceKey:string,sourceLabel:string,prefix:string,color?:string}} [report] */
  upsert(id,source,generation,frame,corners,project,shared=false,style=defaultVmtiStyle,showIds=false,report=undefined,projection=undefined) {
    const platformId=id;
    if(report)id=JSON.stringify([id,report.sourceKey]);
    if(!frame?.targets.length){this.removeFrame(id);return;}
    let state=this.frames.get(id);
    const next={corners:corners||[]};
    if(state?.generation!==generation){this.removeFrame(id);state=null;}
    const changed=!state||state.projection!==projection||state.frame!==frame||!equalGroundGeometry(state.targetGround,next)||
      state.revision!==this.surfaceRevision||state.source!==source||state.showIds!==showIds||
      state.report?.color!==report?.color||state.report?.prefix!==report?.prefix||state.report?.sourceLabel!==report?.sourceLabel||
      (state.style!==style&&styleKeys.some(key=>state.style[key]!==style[key]));
    if(!state)state={generation,ground:undefined};
    Object.assign(state,{platformId,report,frame,source,project,shared,targetGround:next,revision:this.surfaceRevision,style,showIds});
    state.projection=projection;
    state.ground=projection?next:smoothGroundGeometry(state.ground,next,0,project);
    this.frames.set(id,state);
    if(changed&&this.visible){this.draw(id,state);this.viewer.scene.requestRender();}
  }
  tick(elapsed,sharedCorners) {
    if(!this.visible)return;
    for(const [id,state] of this.frames) {
      if(state.projection) continue;
      const shared=state.shared?sharedCorners(state.platformId):null;
      const ground=shared?{corners:shared}:smoothGroundGeometry(state.ground,state.targetGround,elapsed,state.project);
      if(!equalGroundGeometry(ground,state.ground)) {
        state.ground=ground;this.draw(id,state);
        this.viewer.scene.requestRender();
      }
    }
  }
  draw(id,state) {
    const start=performance.now(),mapping=state.projection??footprintProjection(state.ground?.corners);
    const {reportedColor,estimatedColor,width,markerSize}=state.style;
    const wanted=new Set();
    // Retire first so new IDs in a replacement frame can reuse existing slots.
    const nextKeys=new Set(state.frame.targets.map(t=>JSON.stringify([id,state.generation,t.id])));
    for(const [key,item] of this.items)if(item.owner===id&&!nextKeys.has(key))this.release(key,item);
    for(const target of state.frame.targets) {
      const placement=placeTarget(state.projection && target.box?{box:target.box}:target,mapping);
      if(!placement)continue;
      const key=JSON.stringify([id,state.generation,target.id]);wanted.add(key);
      let item=this.items.get(key);
      if(!item) {
        item=this.free.pop()||{line:this.lines.add({show:false}),point:this.points.add({show:false,outlineColor:Color.BLACK,outlineWidth:1})};
        item.owner=id;this.items.set(key,item);
      }
      const surfaceStart=performance.now();
      const positions=targetSurfacePoints(placement,state.project);
      this.metrics.surfaceMs+=performance.now()-surfaceStart;
      const detail={vmti:true,key,targetId:target.id,source:state.source,description:placement.description};
      item.line.id=detail;item.point.id=detail;
      if(state.report) {
        const {platformId,sourceKey,sourceLabel,prefix}=state.report;
        detail.source=state.source+" · "+sourceLabel;
        detail.prefix=prefix;
        detail.selection={platformId,sourceKey,sourceLabel,prefix,targetId:target.id,branchId:"original",branchLabel:sourceLabel,
          provenance:sourceKey==="root"?"original-reported":"amended-reported"};
      }
      const color=state.report?.color ?? (placement.estimated?estimatedColor:reportedColor);
      if(item.estimated!==placement.estimated||item.color!==color) {
        const fill=Color.fromCssColorString(color);
        item.line.material=placement.estimated
          ?Material.fromType("PolylineDash",{color:fill,dashLength:4})
          :Material.fromType("Color",{color:fill});
        item.point.color=fill;item.estimated=placement.estimated;item.color=color;
      }
      if(item.line.width!==width)item.line.width=width;
      if(item.point.pixelSize!==markerSize)item.point.pixelSize=markerSize;
      item.line.show=placement.closed;item.point.show=!placement.closed;
      const positionStart=performance.now();
      if(placement.closed)item.line.positions=positions;else item.point.position=positions[0];
      if(state.showIds) {
        this.labels??=this.viewer.scene.primitives.add(new LabelCollection());
        item.label??=this.labels.add({
          font:"12px system-ui",showBackground:true,backgroundColor:Color.fromCssColorString("#14202fee"),
          backgroundPadding:new Cartesian2(5,3),horizontalOrigin:HorizontalOrigin.CENTER,
          verticalOrigin:VerticalOrigin.BOTTOM,pixelOffset:new Cartesian2(0,-6),
        });
        item.label.show=true;item.label.position=positions[0];
        item.label.text=(state.report?.prefix??"")+target.id;item.label.id=detail;
      } else if(item.label) {
        item.label.show=false;
      }
      this.metrics.positionMs+=performance.now()-positionStart;
    }
    for(const [key,item] of this.items)if(item.owner===id&&!wanted.has(key))this.release(key,item);
    this.metrics.updates++;this.metrics.projectionMs+=performance.now()-start;
    if(this.tooltip&&this.hoverKey) {
      const hovered=this.items.get(this.hoverKey)?.line.id;
      this.tooltip.hidden=!hovered;
      if(hovered)this.tooltip.textContent=`Target ${hovered.prefix??""}${hovered.targetId} · ${hovered.source} · ${hovered.description}`;
    }
  }
  release(key,item){
    item.line.show=false;item.point.show=false;item.line.id=undefined;item.point.id=undefined;
    if(item.label){item.label.show=false;item.label.id=undefined;}
    this.items.delete(key);this.free.push(item);
  }
  retain(id,keys) {
    for(const [owner,state] of this.frames)
      if(state.platformId===id&&!keys.includes(state.report?.sourceKey))this.removeFrame(owner);
  }
  remove(id){this.retain(id,[]);}
  removeFrame(id) {
    const hadFrame=this.frames.delete(id);
    for(const [key,item] of this.items)if(item.owner===id)this.release(key,item);
    if(this.tooltip && !this.geoHover)this.tooltip.hidden=true;
    if(!this.frames.size){this.lines.removeAll();this.points.removeAll();this.labels?.removeAll();this.free=[];}
    if(hadFrame)this.viewer.scene.requestRender();
  }
  get stats(){return {...this.metrics,active:this.visible?this.items.size:0,allocated:this.items.size+this.free.length};}
  framingPoints() {
    if(!this.visible)return [];
    return Array.from(this.items.values()).flatMap(item=>item.line.show?item.line.positions:[item.point.position]);
  }
  destroy() {
    this.restoreClick?.();
    this.geoPlatforms.clear();
    if(this.move){
      this.leave();
      this.viewer.canvas.removeEventListener("pointermove",this.move);
      for(const type of cancelEvents)this.viewer.canvas.removeEventListener(type,this.leave);
    }
    this.tooltip?.remove();this.frames.clear();this.items.clear();this.free=[];
    this.viewer.scene.primitives.remove(this.lines);this.viewer.scene.primitives.remove(this.points);
    if(this.labels)this.viewer.scene.primitives.remove(this.labels);
  }
}
