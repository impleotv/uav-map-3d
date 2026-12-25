/** Physical quantities use mm (optics), meters (mount) and degrees (angles). */
export interface PilotLens {
  focalLength: number;
  imageWidth: number;
}
export interface PilotMount {
  forward: number;
  right: number;
  down: number;
  yaw: number;
  pitch: number;
  roll: number;
}
export interface PilotHud {
  enabled: boolean;
  template: "flight" | "minimal" | "classic";
  units: "aviation" | "metric";
  metricSpeedUnit: "m/s" | "km/h";
  motionSource: "auto" | "reported" | "calculated";
  speedSource: "auto" | "GS" | "IAS" | "TAS";
  secondaryGS: boolean;
  opacity: number;
  scale: number;
  stroke: number;
  outline: boolean;
  color: string;
  accent: string;
  horizon: boolean;
  ladder: boolean;
  heading: boolean;
  bank: boolean;
  speed: boolean;
  altitude: boolean;
  verticalSpeed: boolean;
  agl: boolean;
  flightPath: boolean;
}
export interface PilotSettings {
  lens: PilotLens;
  mount: PilotMount;
  hud: PilotHud;
  smoothingMs: number;
}

export type PilotConfig = {
  lens?: Partial<PilotLens>;
  mount?: Partial<PilotMount>;
  hud?: Partial<PilotHud>;
  smoothingMs?: number;
};

export const pilotDefaults: Readonly<PilotSettings> = Object.freeze({
  lens: Object.freeze({focalLength: 24, imageWidth: 36}),
  mount: Object.freeze({forward: 0, right: 0, down: 0, yaw: 0, pitch: 0, roll: 0}),
  hud: Object.freeze({
    enabled: true,
    template: "flight",
    units: "aviation",
    metricSpeedUnit: "m/s",
    speedSource: "auto",
    secondaryGS: true,
    motionSource: "auto",
    opacity: 0.92,
    scale: 1,
    stroke: 1.5,
    outline: true,
    color: "",
    accent: "",
    horizon: true,
    ladder: true,
    heading: true,
    bank: true,
    speed: true,
    altitude: true,
    verticalSpeed: true,
    agl: false,
    flightPath: true,
  }),
  smoothingMs: 100,
});

export function horizontalFov({imageWidth, focalLength}: PilotLens): number {
  if (![imageWidth, focalLength].every((v) => Number.isFinite(v) && v > 0))
    throw new RangeError("Image width and focal length must be positive.");
  const angle = (360 / Math.PI) * Math.atan(imageWidth / (2 * focalLength));
  if (!(angle > 0 && angle < 180)) throw new RangeError("Invalid lens field of view.");
  return angle;
}

export function focalLengthForFov(degrees: number, imageWidth = 36): number {
  if (!(
    degrees > 0 &&
    degrees < 180 &&
    Number.isFinite(degrees) &&
    imageWidth > 0 &&
    Number.isFinite(imageWidth)
  ))
    throw new RangeError("Horizontal FOV must be between 0° and 180° with a positive image width.");
  return imageWidth / (2 * Math.tan((degrees * Math.PI) / 360));
}

/** Later overrides win field by field. Keep draft values editable until validation. */
export function resolvePilotSettings(...layers: (PilotConfig | undefined)[]): PilotSettings {
  const result = {
    lens: {...pilotDefaults.lens},
    mount: {...pilotDefaults.mount},
    hud: {...pilotDefaults.hud},
    smoothingMs: pilotDefaults.smoothingMs,
  };
  for (const layer of layers) {
    if (layer === undefined) continue;
    if (!layer || typeof layer !== "object" || Array.isArray(layer))
      throw new TypeError("Invalid pilot settings.");
    if (layer.smoothingMs !== undefined) result.smoothingMs = layer.smoothingMs;
    for (const group of ["lens", "mount", "hud"] as const) {
      const patch = layer[group];
      if (patch === undefined) continue;
      if (!patch || typeof patch !== "object" || Array.isArray(patch))
        throw new TypeError("Invalid pilot " + group);
      for (const [key, value] of Object.entries(patch)) {
        if (value !== undefined && Object.hasOwn(result[group], key))
          Object.assign(result[group], {[key]: value});
      }
    }
  }
  return result;
}

export function validatePilotSettings(settings: PilotSettings): void {
  horizontalFov(settings.lens);
  const {hud, mount, smoothingMs} = settings;
  if (!Number.isFinite(smoothingMs) || smoothingMs < 0 || smoothingMs > 2000)
    throw new RangeError("Smoothing must be between 0 and 2000 ms.");
  for (const value of Object.values(mount)) {
    if (!Number.isFinite(value)) throw new RangeError("Enter valid mount offsets.");
  }
  if ([mount.pitch, mount.roll, mount.yaw].some((v) => Math.abs(v) > 360))
    throw new RangeError("Mount angles must be between −360° and 360°.");
  if (
    !["flight", "minimal", "classic"].includes(hud.template) ||
    !["auto", "reported", "calculated"].includes(hud.motionSource) ||
    !["auto", "GS", "IAS", "TAS"].includes(hud.speedSource) ||
    !["aviation", "metric"].includes(hud.units) ||
    !["m/s", "km/h"].includes(hud.metricSpeedUnit)
  )
    throw new RangeError("Invalid HUD template, speed source or units.");
  for (const [key, value] of Object.entries(pilotDefaults.hud)) {
    if (typeof hud[key as keyof PilotHud] !== typeof value) throw new TypeError("Invalid HUD " + key);
  }
  if (!(
    hud.opacity >= 0 &&
    hud.opacity <= 1 &&
    hud.scale >= 0.5 &&
    hud.scale <= 2 &&
    hud.stroke >= 0.5 &&
    hud.stroke <= 5
  ))
    throw new RangeError("Invalid HUD opacity, scale or line width.");
  if ([hud.color, hud.accent].some((v) => v !== "" && !/^#[\da-f]{6}$/i.test(v)))
    throw new RangeError("Use a six-digit hex HUD color or the template default.");
}

type DraftFields<T> = {[K in keyof T]?: T[K] extends number ? number | "" : T[K]};
export interface PilotDraft {
  lens?: DraftFields<PilotLens>;
  mount?: DraftFields<PilotMount>;
  hud?: DraftFields<PilotHud>;
  smoothingMs?: number | "";
}

export function pilotError(value: PilotDraft): string {
  try {
    validatePilotSettings(resolvePilotSettings(value as PilotConfig));
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}
