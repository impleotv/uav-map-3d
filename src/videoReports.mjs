const wrap = 2 ** 33;
const maxAge = 250 * 90; // one-sided hold
const maxSpan = 500 * 90; // allow irregular 5 Hz reports, never bridge a long outage
const historyMs = 15_000; // up to 10s of configured receiver buffering plus jitter
const limit = 2048;
const tick = n => Number.isInteger(n) && n >= 0 && n < wrap;
const distance = (pts, other) => (pts - other + wrap + wrap / 2) % wrap - wrap / 2;

function prune(map, now, remove) {
  for (const [key, entry] of map) {
    if (map.size <= limit && now - entry.at <= historyMs) break;
    remove?.(entry);
    map.delete(key);
  }
}

// Sort by the raw MPEG clock. Only the two neighbors of a picture can
// win, including the last/first pair at rollover. Equal PTS uses the newest
// sequence on either side. Keep invalidations in the geometry index.
class PtsIndex {
  entries = [];
  upper(pts) {
    let lo = 0, hi = this.entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.entries[mid].pts <= pts) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  add(report) {
    let i = this.upper(report.pts);
    while (i && this.entries[i-1].pts === report.pts && this.entries[i-1].sequence > report.sequence) i--;
    this.entries.splice(i, 0, report);
  }
  remove(report) {
    const i = this.entries.indexOf(report);
    if (i >= 0) this.entries.splice(i, 1);
  }
  neighbors(pts) {
    const list = this.entries;
    if (!list.length) return [];
    const i = this.upper(pts);
    const before = list.at(i - 1);
    const next = list[i] ?? list[0];
    return [before, list[this.upper(next.pts) - 1]];
  }
}

function interpolateCorners(before, after, fraction) {
  return before.map((a, i) => {
    const b = after[i];
    const latitude = a.latitude + fraction * (b.latitude - a.latitude);
    const delta = ((b.longitude - a.longitude + 540) % 360) - 180;
    const longitude = ((a.longitude + fraction * delta + 540) % 360) - 180;
    const corner = {latitude, longitude};
    // Heights are optional. Never combine MSL and ellipsoid elevations.
    if (a.reference === b.reference && Number.isFinite(a.height) && Number.isFinite(b.height)) {
      corner.height = a.height + fraction * (b.height - a.height);
      corner.reference = a.reference;
    }
    return corner;
  });
}

function cameraSample({position, attitude, sensor, frameCenter, range, fov}) {
  if (!position || !attitude || !sensor || !fov) return;
  return {position, orientation: {attitude, sensor}, frameCenter, range, fov};
}

// Keep the two rotations intact. The renderer composes platform and sensor
// axes before quaternion interpolation in the interpolated local frame.
function cameraAt(a, b = a, fraction = 0) {
  if (!a || !b || a.position.reference !== b.position.reference) return;
  const mix = (x, y) => x + fraction * (y - x);
  const point = (x, y) => fraction ? interpolateCorners([x], [y], fraction)[0] : x;
  return {
    position: point(a.position, b.position),
    before: a.orientation, after: b.orientation, fraction,
    fov: {horizontal: mix(a.fov.horizontal, b.fov.horizontal), vertical: mix(a.fov.vertical, b.fov.vertical)},
    frameCenter: a.frameCenter && b.frameCenter ? point(a.frameCenter, b.frameCenter) : null,
    range: a.range && b.range ? mix(a.range, b.range) : null,
  };
}

// Host adapters supply normalized geometry, camera fields and intact
// detection packets. A missing geometry field differs from invalidation.
export class VideoReports {
  constructor(holdTicks=maxAge) {
    this.holdTicks=holdTicks;
  }
  reports = new Map();
  geometry = new PtsIndex();
  detections = new PtsIndex();
  revision = 0;
  unindex = report => {
    if (report.corners !== undefined) this.geometry.remove(report);
    if (report.fields) this.detections.remove(report);
    this.revision++;
  };
  expire(now) {prune(this.reports, now, this.unindex);}
  /** @type {number|null} */
  pid = null;
  /** @type {number|null} */
  vmtiPid = null;
  reset() {
    this.reports.clear();
    this.geometry = new PtsIndex();
    this.detections = new PtsIndex();
    this.pid = this.vmtiPid = null;
    this.revision++;
  }

  /**
   * @param {{pts:number,sequence:number,pid:number,corners?:import("./types.js").GroundPosition[]|null,
   * decoded?:Partial<import("./types.js").Platform>,fields?:unknown,detections?:boolean}} report
   * @param {number} [at] monotonic arrival time in ms
   */
  add({pts, sequence, pid, corners, decoded, fields, detections}, at=performance.now()) {
    if ((!tick(pts) && pts !== -1) || !Number.isSafeInteger(sequence) || sequence < 0 ||
        !Number.isInteger(pid) || pid < 0 || pid > 8191) return;
    if (pts === -1 || (this.pid !== null && this.pid !== pid)) corners = undefined;
    if (corners && this.pid === null) {
      this.pid = pid;
      this.geometry.entries = this.geometry.entries.filter(r => r.pid === pid);
    }
    if (pts !== -1 && this.vmtiPid === null && detections) this.vmtiPid = pid;
    const prior = this.reports.get(sequence);
    if (prior) {
      this.unindex(prior);
      this.reports.delete(sequence);
    }
    const report = {at, pid, pts, sequence, corners, camera: corners && decoded ? cameraSample(decoded) : undefined,
      fields: pts !== -1 && pid === this.vmtiPid ? fields : undefined};
    this.reports.set(sequence, report);
    if (corners !== undefined) this.geometry.add(report);
    if (report.fields) this.detections.add(report);
    this.revision++;
    this.expire(at);
  }

  /** @param {number} pts
   * @returns {{age:number,sequence:number,pts:number,fields:unknown}|null} */
  presentation(pts, now=performance.now()) {
    if (!tick(pts) || this.vmtiPid === null) return null;
    this.expire(now);
    let best = null;
    for (const report of this.detections.neighbors(pts)) {
      const age = distance(pts, report.pts);
      // Independent timestamp rounding in remuxed TS can move the same
      // picture's report forward by one or two 90 kHz ticks (22 us).
      if (age < -2 || age > maxAge) continue;
      if (!best || Math.abs(age) < Math.abs(best.age) ||
          (Math.abs(age) === Math.abs(best.age) && (age > best.age || (age === best.age && report.sequence > best.sequence)))) {
        best = {age, sequence: report.sequence, pts: report.pts, fields: report.fields};
      }
    }
    return best;
  }

  /**
   * @param {number} pts MPEG presentation time in 90 kHz ticks
   * @returns {{pts:number,age:number,span?:number,sequence:number,corners:import("./types.js").GroundPosition[]|null,camera?:import("./types.js").VideoCamera}|null}
   */
  lookup(pts, now=performance.now()) {
    if (!tick(pts)) return null;
    let before, after;
    let age = Infinity, lead = Infinity;
    this.expire(now);
    for (const report of this.geometry.neighbors(pts)) {
      if (report.pid !== this.pid) continue;
      // Signed distance in the 33-bit MPEG clock, including rollover.
      const delta = distance(pts, report.pts);
      if (Math.abs(delta) > maxSpan) continue;
      if (delta >= 0) {
        if (delta < age || (delta === age && report.sequence > before.sequence)) {
          before = report;
          age = delta;
        }
      } else if (-delta < lead || (-delta === lead && report.sequence > after.sequence)) {
        after = report;
        lead = -delta;
      }
    }
    if (!before) return null;
    const hit = {corners: before.corners, pts: pts, age, sequence: before.sequence};
    if (age === 0) return {...hit, camera: cameraAt(before.camera)};
    const span = age + lead;
    if (before.corners && after?.corners && span <= maxSpan && this.consecutive(before, after, now)) {
      const fraction = age / span;
      hit.corners = interpolateCorners(before.corners, after.corners, fraction);
      hit.camera = after.camera && cameraAt(before.camera, after.camera, fraction);
      hit.span = span;
      return hit;
    }
    return age <= this.holdTicks ? {...hit, camera: cameraAt(before.camera)} : null;
  }

  // An absent sequence could be a closer report or an invalidation. Skip
  // only packets known to have no footprint on this PID.
  consecutive(before, after, now) {
    if (after.sequence <= before.sequence || after.sequence - before.sequence > limit) return false;
    for (let seq = before.sequence + 1; seq < after.sequence; seq++) {
      const report = this.reports.get(seq);
      if (!report || now - report.at > historyMs ||
          (report.pid === this.pid && report.corners !== undefined)) return false;
    }
    return true;
  }

}
