import {Color} from "cesium";
import {geographicBoundary} from "./geo-core/vmti.js";
import {validCoordinate} from "./geoPresentation.js";
import type {GeoCoordinate,GeoHeatmapPoint,GeoHistory,GeoStyle,HeatmapStyle,HistoryOptions,PlatformHistoryUpdate} from "./geoPresentation.js";

export const historyKeys=["path","areas","heatmap"] as const;
export type HistoryKey=typeof historyKeys[number];
type Overrides={path?:GeoCoordinate[];areas?:GeoCoordinate[][];heatmap?:GeoHeatmapPoint[];altitudeReference?:string};

const valid=(p:GeoCoordinate)=>validCoordinate(p) && p.length<=3 && (p[2]===undefined || Number.isFinite(p[2]));
const sample=(p:GeoHeatmapPoint)=>valid(p) && (p[2]===undefined || p[2]>=0);
const ring=(points:GeoCoordinate[])=>Array.isArray(points) && points.every(valid) && !!geographicBoundary(points);
const path=(points:GeoCoordinate[])=>Array.isArray(points) && points.length!==1 && points.every(valid);
const range=(n:number|undefined,min:number,max:number)=>n===undefined || (Number.isFinite(n) && n>=min && n<=max);
const color=(c?:string)=>c===undefined || (typeof c==="string" && !!Color.fromCssColorString(c));
const object=(value:unknown)=>!!value && typeof value==="object" && !Array.isArray(value);
const validStyle=(s:GeoStyle)=>object(s) && color(s.color) && color(s.fillColor) &&
  range(s.weight,.1,32) && range(s.opacity,0,1) && range(s.fillOpacity,0,1) &&
  (s.dashArray===undefined || typeof s.dashArray==="string" || (Array.isArray(s.dashArray) && s.dashArray.every(Number.isFinite)));
const validHeat=(s:HeatmapStyle)=>object(s) && range(s.opacity,0,1) && range(s.radiusMeters,1,1000000) &&
  range(s.max,Number.MIN_VALUE,Number.MAX_VALUE);

export function mergeHistoryOptions(previous:HistoryOptions|undefined,patch:HistoryOptions) {
  if(!object(patch) || historyKeys.some(k=>patch[k]!==undefined && typeof patch[k]!=="boolean") ||
      (patch.pathStyle!==undefined && !validStyle(patch.pathStyle)) ||
      (patch.areaStyle!==undefined && !validStyle(patch.areaStyle)) ||
      (patch.heatmapStyle!==undefined && !validHeat(patch.heatmapStyle))) throw Error("Invalid history options");
  const next={...previous,...structuredClone(patch)};
  for(const key of ["pathStyle","areaStyle","heatmapStyle"] as const) {
    if(patch[key]) next[key]={...previous?.[key],...next[key]};
  }
  return next;
}

/** Replace complete collections only after validating the whole update. */
export function mergeHistoryData(previous:Overrides,patch:PlatformHistoryUpdate):Overrides {
  if(!object(patch)) throw Error("Invalid platform history");
  const next={...previous};
  const {path:route,areas,heatmap,altitudeReference}=patch;
  if(route!==undefined) {
    if(route!==null && !path(route)) throw Error("Invalid history path");
    next.path=route===null?undefined:structuredClone(route);
  }
  if(areas!==undefined) {
    if(areas===null) delete next.areas;
    else {
      if(!Array.isArray(areas)) throw Error("Invalid history areas");
      const rings=areas.length && !Array.isArray(areas[0]?.[0]) ? [areas as GeoCoordinate[]] : areas as GeoCoordinate[][];
      if(!rings.every(ring)) throw Error("Invalid coverage ring");
      next.areas=structuredClone(rings);
    }
  }
  if(heatmap!==undefined) {
    if(heatmap!==null && (!Array.isArray(heatmap) || !heatmap.every(sample))) throw Error("Invalid heatmap samples");
    next.heatmap=heatmap===null?undefined:structuredClone(heatmap);
  }
  if(altitudeReference!==undefined) {
    if(altitudeReference!==null && typeof altitudeReference!=="string") throw Error("Invalid altitude reference");
    next.altitudeReference=altitudeReference?.trim() || undefined;
  }
  return next;
}

function lineStyle(defaults:GeoStyle,source?:GeoStyle,local?:GeoStyle) {
  const style:GeoStyle={...defaults};
  for(const patch of [source,local]) {
    if(patch && validStyle(patch)) {
      for(const [key,value] of Object.entries(patch)) {
        if(value!==undefined && ["color","fillColor","opacity","fillOpacity","weight","dashArray"].includes(key))
          Object.assign(style,{[key]:value});
      }
    }
  }
  return style;
}

export function resolveHistory(source:GeoHistory|undefined,local:Overrides,options:HistoryOptions|undefined,visible:boolean) {
  const enabled=(key:HistoryKey)=>visible && !!options &&
    (options[key] ?? (local[key]!==undefined || source?.[key]?.visible===true));
  const route=local.path ?? source?.path?.coordinates ?? [];
  const rings=local.areas ?? source?.areas?.coordinates;
  const samples=local.heatmap ?? source?.heatmap?.coordinates;
  const pathStyle=source?.path?.style,areaStyle=source?.areas?.style,heatStyle=source?.heatmap?.style;
  const points=Array.isArray(samples)?samples.filter(sample):[];
  const heat={...(heatStyle && validHeat(heatStyle) ? heatStyle : {}),...options?.heatmapStyle};
  const style={radiusMeters:heat.radiusMeters ?? 75,opacity:heat.opacity ?? .77,max:heat.max ?? 1};
  return {
    altitudeReference:local.altitudeReference ?? source?.altitudeReference ?? "unknown",
    path:{visible:enabled("path"),coordinates:path(route)?route:[],
      style:lineStyle({color:"#39DCEB",weight:3,opacity:.96},pathStyle,options?.pathStyle)},
    areas:{visible:enabled("areas"),coordinates:Array.isArray(rings)?rings.filter(ring):[],
      style:lineStyle({color:"#B9A3FF",weight:1.5,opacity:.75,fillOpacity:.11},areaStyle,options?.areaStyle)},
    heatmap:{visible:enabled("heatmap"),coordinates:points,style}
  };
}
