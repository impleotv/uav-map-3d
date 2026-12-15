import {amendAliases,geographicVmtiReports,vmtiReportsIn,type VmtiReport} from "./geo-core/vmtiSources.js";
import {DecodedGeoResolver, coordinateNumber, validPoint} from "./geo-core/index.js";
import type {DecodedGeoUpdate, GeoCoordinate} from "./geo-core/index.js";
import type {Platform, Position} from "./types.js";

export interface DecodedPlatformUpdate extends DecodedGeoUpdate {
  sourceId?:string;
  generation?:string;
  name?:string;
  stale?:boolean;
}

function reference(value:unknown):Position["reference"] {
  switch (typeof value==="string" && value.trim().toLowerCase()) {
    case "msl": return "msl";
    case "ellipsoid": return "ellipsoid";
  }
}

const ground=([latitude,longitude]:GeoCoordinate)=>({latitude,longitude});

/** Keep native fallback telemetry separate from effective fields of any previously selected amendment. */
export class DecodedPlatform {
  readonly resolver:DecodedGeoResolver;
  reports:VmtiReport[]=[];
  private center:Record<string,unknown>={};
  native:Platform;
  constructor(id:string, sourceId:string, generation?:string, native?:Platform) {
    this.resolver=new DecodedGeoResolver(id);
    this.native=native ?? {id,sourceId,generation,name:id,timestamp:null,position:null,
      attitude:null,sensor:null,fov:null,frameCenter:null,range:null};
  }

  update(input:DecodedPlatformUpdate) {
    const {klv,geoRegistration,name,stale}=input;
    this.resolver.update({klv,geoRegistration});
    if (klv === null) { this.center={}; this.reports=[]; }
    else if (klv) {
      for (const tag of ['23','24']) if (tag in klv) this.center[tag]=klv[tag];
      if (vmtiReportsIn(klv).sources.length || amendAliases.some(k=>k in klv))
        this.reports=geographicVmtiReports(klv,this.center);
    }
    this.native={...this.native,name:name ?? this.native.name,stale:stale ?? this.native.stale};
  }

  resolve(amendIndex:number, comparison:boolean) {
    const base=this.native;
    const {klv,model,frame,supplied}=this.resolver.resolve(amendIndex,comparison || amendIndex===-1,base.name);
    const has=(...keys:string[])=>keys.some(k=>supplied.includes(k));
    const number=(tag:string)=>coordinateNumber(klv[tag]);
    const rotation=(h:string,p:string,r:string)=>{
      const heading=number(h),pitch=number(p),roll=number(r);
      return [heading,pitch,roll].every(Number.isFinite)?{heading,pitch,roll}:null;
    };
    const data:Platform={...base};
    if (has("2")) data.timestamp=model.timestamp===undefined?null:String(model.timestamp);
    if (has("13","14","15")) {
      const {position,altitude}=model.platform;
      data.position=position && altitude ? {...ground(position),height:altitude.meters,reference:reference(altitude.reference)} : null;
    }
    if (has("5","6","7")) data.attitude=rotation("5","6","7");
    if (has("18","19","20")) data.sensor=rotation("18","19","20");
    if (has("16","17")) {
      const horizontal=number("16"),vertical=number("17");
      data.fov=horizontal>0 && horizontal<180 && vertical>0 && vertical<180?{horizontal,vertical}:null;
    }
    if (has("21")) data.range=Number.isFinite(number("21")) && number("21")>0?number("21"):null;
    if (has("23","24","25")) {
      data.frameCenter=frame.center ? {...ground(frame.center),height:frame.centerElevation?.meters,
        reference:reference(frame.centerElevation?.reference)} : null;
      data.frameCenterOffEarth=!frame.center;
    }
    if (has("26","27","28","29","30","31","32","33","82","83","84","85","86","87","88","89")) {
      data.frameCorners=frame.footprint?.slice(0,4).map(ground) ?? null;
      data.frameCornersOffEarth=frame.footprint?undefined:[true,true,true,true];
    }
    if (has("40","41","42")) {
      const latitude=number("40"),longitude=number("41"),height=number("42");
      data.targetLocation=validPoint(latitude,longitude)?{latitude,longitude,
        height:Number.isFinite(height)?height:undefined,reference:reference(klv.targetElevationReference)}:null;
    }
    return {data,model};
  }
}
