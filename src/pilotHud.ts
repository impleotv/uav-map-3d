import {flightPath, pitchMark, projectDirection, type CameraFrame, type PilotEstimate, type PilotMotion} from "./pilotCamera.js";
import type {PilotHud} from "./pilotSettings.js";

export interface PilotReadings {
  motion: PilotMotion;
  calculatedMotion?: PilotEstimate;
  msl?: number;
  agl?: number;
}

// Keep north and east together. Mixing a reported component with an
// estimated one can rotate the marker during a turn.
export function resolveMotion({motion, calculatedMotion: estimate}: PilotReadings, mode: PilotHud["motionSource"]) {
  const only = mode === "calculated";
  const auto = mode === "auto";
  const moving = (estimate?.groundSpeed ?? 0) >= 3;
  const useSpeed = only || (auto && (
    motion.groundSpeed == null || (motion.groundSpeed === 0 && moving) ||
    (motion.groundSpeed !== 0 && estimate?.preferGroundSpeed === true && Number.isFinite(estimate.groundSpeed))
  ));
  const useClimb = only || (auto && (
    motion.verticalSpeed == null ||
    (motion.verticalSpeed === 0 && Math.abs(estimate?.verticalSpeed ?? 0) >= 1.5) ||
    (motion.verticalSpeed !== 0 && estimate?.preferVerticalSpeed === true && Number.isFinite(estimate.verticalSpeed))
  ));
  const useTrack = only || (auto && (
    motion.northVelocity == null || motion.eastVelocity == null ||
    (motion.northVelocity === 0 && motion.eastVelocity === 0 && moving) ||
    ((motion.northVelocity !== 0 || motion.eastVelocity !== 0) && estimate?.preferTrack === true &&
      Number.isFinite(estimate.northVelocity) && Number.isFinite(estimate.eastVelocity))
  ));
  const track = useTrack ? estimate : motion;
  return {
    ...motion,
    groundSpeed: useSpeed ? estimate?.groundSpeed : motion.groundSpeed,
    verticalSpeed: useClimb ? estimate?.verticalSpeed : motion.verticalSpeed,
    northVelocity: track?.northVelocity,
    eastVelocity: track?.eastVelocity,
    estimatedSpeed: useSpeed && estimate?.groundSpeed != null,
    estimatedClimb: useClimb && estimate?.verticalSpeed != null,
  };
}

export function instruments(data: PilotReadings, hud: PilotHud) {
  const {msl, agl} = data;
  const motion = resolveMotion(data, hud.motionSource);
  const aviation = hud.units === "aviation";
  const kmh = !aviation && hud.metricSpeedUnit === "km/h";
  const speedFactor = aviation ? 3600 / 1852 : kmh ? 3.6 : 1;
  const convert = (v?: number | null) =>
    v != null && Number.isFinite(v) && v >= 0 ? v * speedFactor : undefined;
  const speeds = {
    IAS: convert(motion.indicatedAirspeed),
    TAS: convert(motion.trueAirspeed),
    GS: convert(motion.groundSpeed),
  };
  const speedSource = hud.speedSource !== "auto" ? hud.speedSource :
    speeds.IAS != null ? "IAS" : speeds.TAS != null ? "TAS" : "GS";
  const vertical = motion.verticalSpeed;
  const height = (v?: number) =>
    v != null && Number.isFinite(v) ? v * (aviation ? 1 / 0.3048 : 1) : undefined;
  return {
    motion,
    speedSource,
    speed: speeds[speedSource],
    secondaryGS: hud.secondaryGS && speedSource !== "GS" ? speeds.GS : undefined,
    altitude: height(msl),
    agl: height(agl),
    vertical:
      vertical != null && Number.isFinite(vertical) ? vertical * (aviation ? 60 / 0.3048 : 1) : undefined,
    speedUnit: aviation ? "KT" : kmh ? "KM/H" : "M/S",
    speedInterval: aviation ? 10 : kmh ? 20 : 5,
    altitudeUnit: aviation ? "FT" : "M",
    verticalUnit: aviation ? "FPM" : "M/S",
  };
}

const rad = Math.PI / 180;
const headingText = (degrees: number) => String((Math.round(degrees) + 360) % 360).padStart(3, "0");
const number = (v?: number) => (v == null ? "—" : String(Math.round(v)));

/** Draw in logical pixels. Scale the typography independently of the optical geometry. */
export function drawPilotHud(
  ctx: CanvasRenderingContext2D,
  frame: CameraFrame,
  data: PilotReadings,
  hud: PilotHud,
) {
  const {width: w, height: h} = frame;
  ctx.clearRect(0, 0, w, h);
  if (!hud.enabled || hud.opacity === 0) return;
  const classic = hud.template === "classic";
  const minimal = hud.template === "minimal" || w < 520 || h < 320;
  const color = hud.color || (classic ? "#a6ff72" : "#ffffff");
  const accent = hud.accent || (classic || minimal ? color : "#6ef3ff");
  const size = Math.min(
    w / (minimal ? 425 : 730),
    h / (minimal ? 245 : 420),
    Math.min(1.6, Math.max(0.8, Math.min(w / 1000, h / 570))) * hud.scale,
  );
  const mid = w / 2,
    y = h / 2;
  const ink = "rgba(5,14,23,.88)";
  const values = instruments(data, hud);
  ctx.save();
  ctx.globalAlpha = hud.opacity;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.textBaseline = "middle";
  const line = (points: number[], shade = color, thickness = hud.stroke) => {
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    if (hud.outline) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = (thickness + 1.65) * size;
      ctx.stroke();
    }
    ctx.strokeStyle = shade;
    ctx.lineWidth = thickness * size;
    ctx.stroke();
  };
  const label = (text: string, x: number, top: number, font = 14, shade = color, maxWidth = w) => {
    ctx.textAlign = "center";
    ctx.font = "600 " + Math.max(10, font * size) + "px ui-monospace, Menlo, Consolas, monospace";
    if (hud.outline) {
      ctx.lineWidth = 2.5 * size;
      ctx.strokeStyle = ink;
      ctx.strokeText(text, x, top, maxWidth);
    }
    ctx.fillStyle = shade;
    ctx.fillText(text, x, top, maxWidth);
  };
  const box = (x: number, top: number, width: number, height: number, edge = false) => {
    ctx.beginPath();
    ctx.roundRect(x - width / 2, top - height / 2, width, height, (edge ? 6 : 9) * size);
    ctx.fillStyle = classic ? "rgba(6,19,12,.34)" : edge ? "rgba(7,20,30,.48)" : "rgba(7,20,30,.36)";
    ctx.fill();
    if (edge) {
      ctx.lineWidth = hud.stroke * size;
      ctx.strokeStyle = accent;
      ctx.stroke();
    }
  };
  // Clip attitude marks before they reach the tapes, heading and credit band.
  const headingY = minimal ? Math.max(19, h * 0.08) : h * 0.065;
  const readoutY = h - Math.max(42, h * 0.13);
  const inset = w * (minimal ? 0.04 : 0.19);
  const top = minimal ? (hud.heading ? headingY + 17 * size : 0) : h * 0.25;
  const bottom = minimal ? readoutY - 16 * size : h * 0.79;
  const fits = (point: {x: number; y: number}, dx: number, dy: number) =>
    point.x > inset + dx && point.x < w - inset - dx && point.y > top + dy && point.y < bottom - dy;
  ctx.save();
  ctx.beginPath();
  ctx.rect(inset, top, w - 2 * inset, Math.max(0, bottom - top));
  ctx.clip();
  for (let i = -85; i <= 85; i += 5) {
    if (i === 0 ? !hud.horizon : minimal || !hud.ladder) continue;
    const mark = pitchMark(frame, i);
    if (!mark || (i !== 0 && (mark.y < h * 0.29 || mark.y > h * 0.75))) continue;
    ctx.save();
    ctx.translate(mark.x, mark.y);
    ctx.rotate(mark.angle);
    const gap = 26 * size,
      length = Math.min(w * 0.24, (i === 0 ? (minimal ? 65 : 165) : i % 10 === 0 ? 86 : 63) * size);
    if (i < 0) ctx.setLineDash([6 * size, 5 * size]);
    for (const sign of [-1, 1]) {
      line([sign * gap, 0, sign * length, 0], color, i === 0 ? hud.stroke + 0.5 : hud.stroke);
      if (i !== 0) {
        line([sign * length, 0, sign * length, Math.sign(i) * 6 * size]);
        label(String(i), sign * (length + 22 * size), 0);
      }
    }
    ctx.restore();
  }
  const nose = projectDirection(frame, frame.nose);
  if (hud.horizon && nose && fits(nose, 24 * size, 8 * size)) {
    ctx.save();
    ctx.translate(nose.x, nose.y);
    ctx.scale(size, size);
    line([-22, 0, -6, 0, 0, 6, 6, 0, 22, 0], accent, 2.5 / size);
    ctx.restore();
  }
  const path = hud.flightPath && flightPath(frame, values.motion);
  if (path && fits(path, 18 * size, 14 * size)) {
    const {x, y} = path,
      r = 7 * size;
    const circle: number[] = [];
    for (let i = 0; i <= 32; i++)
      circle.push(x + r * Math.cos((i * Math.PI) / 16), y + r * Math.sin((i * Math.PI) / 16));
    line(circle);
    line([x - 2.3 * r, y, x - r, y]);
    line([x + r, y, x + 2.3 * r, y]);
    line([x, y - r, x, y - 1.8 * r]);
  }
  ctx.restore();

  if (hud.bank && !minimal) {
    const radius = Math.min(h * 0.29, 170 * size);
    const base = h * 0.166 + radius;
    const point = (deg: number, r: number) => [mid + Math.sin(deg * rad) * r, base - Math.cos(deg * rad) * r];
    const arc: number[] = [];
    for (let i = -45; i <= 45; i += 1) {
      arc.push(...point(i, radius));
      if (i % 10 === 0 || Math.abs(i) === 45)
        line([...point(i, radius), ...point(i, radius - (i % 30 === 0 ? 13 : 7) * size)]);
    }
    line(arc);
    const angle = Math.max(-45, Math.min(45, frame.roll / rad));
    line(
      [
        ...point(angle - 3, radius + 13 * size),
        ...point(angle, radius + 2 * size),
        ...point(angle + 3, radius + 13 * size),
      ],
      accent,
      2,
    );
    if (Math.abs(frame.roll / rad) > 45)
      label(Math.round(frame.roll / rad) + "°", mid, base - radius + 25 * size, 15, accent);
  }
  if (hud.heading) {
    const heading = frame.heading / rad;
    const cy = headingY;
    if (!minimal) {
      const step = Math.min(9 * size, w * 0.009);
      for (let i = Math.ceil((heading - 25) / 5) * 5; i <= heading + 25; i += 5) {
        const x = mid + (i - heading) * step;
        if (Math.abs(x - mid) < (i % 10 === 0 ? 65 : 46) * size) continue;
        line([x, cy + 14 * size, x, cy + (i % 10 === 0 ? 4 : 9) * size]);
        if (i % 10 === 0) label(headingText(i), x, cy - 6 * size);
      }
    }
    box(mid, cy, 82 * size, 29 * size, !minimal);
    label(headingText(heading) + "°T", mid, cy, 18, accent);
  }

  const tape = (left: boolean, value: number | undefined, title: string, interval: number) => {
    const x = left ? w * 0.088 : w * 0.912;
    const width = Math.min(w * 0.15, 106 * size);
    if (hud.template === "flight" && value != null) {
      const spacing = h * 0.068;
      // Fade the scale into the terrain, keeping contrast near the current reading.
      const tint = ctx.createLinearGradient(0, y - h * 0.25, 0, y + h * 0.25);
      tint.addColorStop(0, "rgba(7,20,30,0)");
      tint.addColorStop(0.5, "rgba(7,20,30,.22)");
      tint.addColorStop(1, "rgba(7,20,30,0)");
      ctx.fillStyle = tint;
      // Keep the readout fill uniform where it crosses the tape.
      const halfBox = 18 * size;
      const span = h * 0.25 - halfBox;
      ctx.fillRect(x - width * 0.43, y - h * 0.25, width * 0.86, span);
      ctx.fillRect(x - width * 0.43, y + halfBox, width * 0.86, span);
      const firstTick = Math.ceil(value / interval - 3.5);
      for (let i = 0; i <= 7; i++) {
        const tick = firstTick + i;
        if (tick > value / interval + 3.5) break;
        const p = tick * interval,
          cy = y + (value / interval - tick) * spacing;
        if (Math.abs(cy - y) < 23 * size || (left && p < 0)) continue;
        const edge = x + (left ? 1 : -1) * width * 0.43;
        line([edge, cy, edge + (left ? -1 : 1) * 10 * size, cy]);
        label(String(p), x, cy, 14);
      }
    }
    label(title, x, y - (classic ? 35 * size : h * 0.28), 13);
    box(x, y, width, 36 * size, true);
    label(number(value), x, y, 22, accent);
  };
  const gsName = values.motion.estimatedSpeed ? "GS≈" : "GS";
  const speedName = values.speedSource === "GS" ? gsName : values.speedSource;
  const secondary = hud.speed && values.secondaryGS != null &&
    gsName + " " + number(values.secondaryGS) + " " + values.speedUnit;
  const speedLabel = speedName + " " + values.speedUnit;
  const heightLabel = "MSL " + values.altitudeUnit;
  const vs = values.vertical;
  const vertical =
    (values.motion.estimatedClimb ? "VS ≈" : "VS ") +
    (vs != null && vs > 0 ? "+" : "") +
    (vs == null ? "—" : vs.toFixed(hud.units === "metric" ? 1 : 0)) +
    " " +
    values.verticalUnit;
  const agl = "AGL ≈" + number(values.agl) + " " + values.altitudeUnit;
  if (!minimal) {
    if (hud.speed) tape(true, values.speed, speedLabel, values.speedInterval);
    if (secondary) label(secondary, w * 0.088, classic ? y + 36 * size : h * 0.81, 13, color, w * 0.16);
    if (hud.altitude) tape(false, values.altitude, heightLabel, hud.units === "metric" ? 50 : 100);
    if (hud.verticalSpeed) label(vertical, w * 0.912, h * 0.81, 13);
    if (hud.agl && values.agl != null) label(agl, w * 0.912, h * 0.86, 13);
  } else {
    const items = [
      hud.speed && speedName + " " + number(values.speed) + " " + values.speedUnit,
      secondary,
      hud.verticalSpeed && vertical,
      hud.altitude && "MSL " + number(values.altitude) + " " + values.altitudeUnit,
      hud.agl && values.agl != null && agl,
    ].filter((s): s is string => !!s);
    const cy = readoutY;
    for (let i = 0; i < items.length; i++) {
      const x = ((i + 0.5) * w) / items.length;
      const width = Math.min(w / items.length - 3, (items[i].length * 9 + 16) * size);
      box(x, cy, width, 26 * size);
      // The minimum font size can otherwise push a long speed label into the next PiP readout.
      const font = Math.min(15, w / items.length / (size * (items[i].length + 1) * 0.64));
      label(items[i], x, cy, font, color, width - 4 * size);
    }
  }
  ctx.restore();
}
