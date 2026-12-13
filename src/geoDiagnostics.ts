import {validCoordinate} from "./geoPresentation.js";
import type {CorrespondencePoint, GeoPresentationBranch, GeoRegistrationDiagnostics,
  RegistrationDisplacement, RegistrationUncertainty} from "./geoPresentation.js";

const nonnegative=(n:unknown):n is number=>typeof n==="number" && Number.isFinite(n) && n>=0;
const identifier=(s:unknown):s is string=>typeof s==="string" && !!s.trim();
const fields=(value:unknown)=>value && typeof value==="object" ? value as Record<string,unknown> : undefined;

function uncertainty(value:unknown):RegistrationUncertainty|undefined {
  const shape=fields(value);
  if (!shape) return;
  if ("radiusMeters" in shape) return nonnegative(shape.radiusMeters)?{radiusMeters:shape.radiusMeters}:undefined;
  const {semiMajorMeters,semiMinorMeters,orientationDegrees}=shape;
  if (nonnegative(semiMajorMeters) && nonnegative(semiMinorMeters) && semiMajorMeters>=semiMinorMeters &&
      semiMinorMeters>0 && typeof orientationDegrees==="number" && Number.isFinite(orientationDegrees)) {
    return {semiMajorMeters,semiMinorMeters,orientationDegrees};
  }
}

/** Only use a branch's own diagnostic records. Never infer matches from array order or equal target IDs. */
export function readDiagnostics(branch:GeoPresentationBranch):GeoRegistrationDiagnostics|undefined {
  const raw=branch.diagnostics;
  if (!raw || raw.branchId!==branch.id) return;
  const result:GeoRegistrationDiagnostics={branchId:branch.id,branchLabel:branch.label,correspondences:[],displacements:[]};
  if (identifier(raw.algorithm)) result.algorithm=raw.algorithm;
  if (identifier(raw.algorithmVersion)) result.algorithmVersion=raw.algorithmVersion;
  const centerPosition=raw.center===undefined && branch.validity.center?branch.center:raw.center;
  if (validCoordinate(centerPosition)) result.center=centerPosition;
  const shape=uncertainty(raw.uncertainty);
  if (shape) result.uncertainty=shape;

  const ids=new Set<string>();
  for (const item of Array.isArray(raw.correspondences)?raw.correspondences:[]) {
    const p=fields(item);
    if (!p || !identifier(p.id) || ids.has(p.id) || typeof p.latitude!=="number" ||
        typeof p.longitude!=="number" || !validCoordinate([p.latitude,p.longitude])) continue;
    ids.add(p.id);
    const point:CorrespondencePoint={id:p.id,latitude:p.latitude,longitude:p.longitude};
    if (nonnegative(p.row) && nonnegative(p.column)) {point.row=p.row;point.column=p.column;}
    if (typeof p.elevationMeters==="number" && Number.isFinite(p.elevationMeters)) point.elevationMeters=p.elevationMeters;
    const ellipse=uncertainty(p.uncertainty);
    if (ellipse) point.uncertainty=ellipse;
    result.correspondences.push(point);
  }
  if (branch.id==="original") return result;
  const seen=new Set<string>();
  for (const item of Array.isArray(raw.displacements)?raw.displacements:[]) {
    const d=fields(item) as Partial<RegistrationDisplacement>|undefined;
    if (!d || !validCoordinate(d.from) || !validCoordinate(d.to) || !nonnegative(d.meters)) continue;
    const {kind,from,to,meters,corner,originalId,correctedId}=d;
    let vector:RegistrationDisplacement;
    if (kind==="center") vector={kind,from,to,meters};
    else if (kind==="corner" && corner && Number.isInteger(corner) && corner>=1 && corner<=4) {
      vector={kind,from,to,meters,corner};
    } else if (kind==="target" && branch.targetSource==="reported" && identifier(originalId) && identifier(correctedId)) {
      vector={kind,from,to,meters,originalId,correctedId};
    } else continue;
    const key=JSON.stringify([kind,vector.corner,vector.originalId,vector.correctedId]);
    if (!seen.has(key)) result.displacements.push(vector);
    seen.add(key);
  }
  const center=raw.centerDisplacementMeters ?? result.displacements.find(d=>d.kind==="center")?.meters;
  if (nonnegative(center)) result.centerDisplacementMeters=center;
  const corners=result.displacements.filter(d=>d.kind==="corner").map(d=>d.meters);
  const mean=raw.meanCornerDisplacementMeters ?? (corners.length===4?corners.reduce((a,b)=>a+b)/4:undefined);
  const max=raw.maxCornerDisplacementMeters ?? (corners.length===4?Math.max(...corners):undefined);
  if (nonnegative(mean)) result.meanCornerDisplacementMeters=mean;
  if (nonnegative(max)) result.maxCornerDisplacementMeters=max;
  return result;
}

export const meters=(n:number)=>n>0 && n<.05?"<0.1 m":n.toFixed(1)+" m";
export const describeShape=(s:RegistrationUncertainty)=>"radiusMeters" in s ? meters(s.radiusMeters)+" radius" :
  meters(s.semiMajorMeters)+" × "+meters(s.semiMinorMeters)+" · "+s.orientationDegrees.toFixed(1)+"° CW from north";

export function measurements(data:GeoRegistrationDiagnostics) {
  const lines:string[]=[];
  const name=[data.algorithm,data.algorithmVersion].filter(Boolean).join(" ");
  const count=data.correspondences.length;
  if (name || count) lines.push([name,count?count+(count===1?" point":" points"):""].filter(Boolean).join(" · "));
  if (data.centerDisplacementMeters!==undefined) lines.push("Center shift "+meters(data.centerDisplacementMeters));
  const corners=[];
  if (data.meanCornerDisplacementMeters!==undefined) corners.push("mean "+meters(data.meanCornerDisplacementMeters));
  if (data.maxCornerDisplacementMeters!==undefined) corners.push("max "+meters(data.maxCornerDisplacementMeters));
  if (corners.length) lines.push("Corners "+corners.join(" · "));
  if (data.uncertainty) lines.push("Uncertainty "+describeShape(data.uncertainty));
  return lines;
}
