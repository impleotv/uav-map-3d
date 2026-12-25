import React, {useState} from "react";
import {focalLengthForFov, horizontalFov, resolvePilotSettings} from "../pilotSettings.js";
import "./presentation.css";

const instruments = {
  horizon: "Horizon",
  ladder: "Pitch ladder",
  heading: "Heading",
  bank: "Bank scale",
  speed: "Speed",
  altitude: "MSL altitude",
  verticalSpeed: "Vertical speed",
  agl: "Estimated AGL",
  flightPath: "Flight path",
};

/** @param {import("./types.js").PilotViewEditorProps} props */
export function PilotViewEditor({value, onChange, busy = false}) {
  const {lens, mount, hud, smoothingMs} = resolvePilotSettings(value);
  const [angleDraft, setAngleDraft] = useState(null);
  const update = (section, patch) => onChange({...value, [section]: {...value[section], ...patch}});
  const number = (label, v, change, props = {}) => (
    <label>
      {label}
      <input
        type="number"
        step="any"
        value={v}
        required
        {...props}
        onChange={(e) => change(e.target.value === "" ? "" : e.target.valueAsNumber)}
      />
    </label>
  );
  const toggle = (key, label) => (
    <label className="uav3d-check" key={key}>
      <input type="checkbox" checked={hud[key]} onChange={(e) => update("hud", {[key]: e.target.checked})} />
      {label}
    </label>
  );
  const select = (key, label, items) => (
    <label>
      {label}
      <select value={hud[key]} onChange={(e) => update("hud", {[key]: e.target.value})}>
        {Object.entries(items).map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
  let fov = "";
  try {
    fov = Number(horizontalFov(lens).toFixed(3));
  } catch {
    /* Incomplete lens draft. */
  }
  return (
    <div className="uav3d-editor uav3d-pilot-editor">
      <fieldset disabled={busy}>
        <legend>Camera</legend>
        {number("Focal length (mm)", lens.focalLength, (v) => update("lens", {focalLength: v}), {min: 0})}
        {number("Image width (mm)", lens.imageWidth, (v) => update("lens", {imageWidth: v}), {min: 0})}
        {number(
          "Horizontal FOV (°)",
          angleDraft ?? fov,
          (v) => {
            setAngleDraft(v);
            if (v > 0 && v < 180 && lens.imageWidth > 0)
              update("lens", {focalLength: focalLengthForFov(v, lens.imageWidth)});
          },
          {min: 0, max: 180, onBlur: () => setAngleDraft(null)},
        )}
        {number("Raw smoothing (ms)", smoothingMs, (v) => onChange({...value, smoothingMs: v}), {
          min: 0,
          max: 2000,
        })}
        <div className="uav3d-pilot-presets">
          {[16, 24, 35, 50, 85].map((focalLength) => (
            <button
              type="button"
              key={focalLength}
              aria-pressed={lens.focalLength === focalLength}
              onClick={() => update("lens", {focalLength})}
            >
              {focalLength} mm
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Fixed mount</legend>
        {Object.entries(mount).map(([key, v]) => {
          const angle = ["yaw", "pitch", "roll"].includes(key);
          const label = key[0].toUpperCase() + key.slice(1) + (angle ? " (°)" : " (m)");
          return (
            <React.Fragment key={key}>
              {number(label, v, (x) => update("mount", {[key]: x}), angle ? {min: -360, max: 360} : {})}
            </React.Fragment>
          );
        })}
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Head-up display</legend>
        {toggle("enabled", "Show HUD")}
        {select("template", "Template", {flight: "Flight", minimal: "Minimal", classic: "Classic"})}
        {select("units", "Units", {aviation: "Aviation", metric: "Metric"})}
        {hud.units === "metric" &&
          select("metricSpeedUnit", "Horizontal speed unit", {"m/s": "m/s", "km/h": "km/h"})}
        {select("motionSource", "Ground motion and climb", {
          auto: "Auto",
          reported: "Reported only",
          calculated: "Calculated only",
        })}
        {select("speedSource", "Speed source", {
          auto: "Auto (IAS → TAS → GS)",
          IAS: "Indicated airspeed",
          TAS: "True airspeed",
          GS: "Ground speed",
        })}
        {hud.speedSource !== "GS" && toggle("secondaryGS", "Show ground speed with airspeed")}
        <label>
          Opacity · {Math.round(hud.opacity * 100)}%
          <input
            aria-label="HUD opacity"
            type="range"
            min="0"
            max="100"
            value={Math.round(hud.opacity * 100)}
            onChange={(e) => update("hud", {opacity: e.target.valueAsNumber / 100})}
          />
        </label>
        {number("Scale", hud.scale, (v) => update("hud", {scale: v}), {min: 0.5, max: 2, step: 0.05})}
        {number("Stroke (px)", hud.stroke, (v) => update("hud", {stroke: v}), {min: 0.5, max: 5, step: 0.1})}
        {["color", "accent"].map((key) => (
          <label key={key}>
            {key === "color" ? "Primary color" : "Accent color"}
            <input
              type="color"
              value={
                hud[key] ||
                (hud.template === "classic"
                  ? "#a6ff72"
                  : key === "accent" && hud.template === "flight"
                    ? "#6ef3ff"
                    : "#ffffff")
              }
              onChange={(e) => update("hud", {[key]: e.target.value})}
            />
          </label>
        ))}
        <button type="button" onClick={() => update("hud", {color: "", accent: ""})}>
          Restore template colors
        </button>
        {toggle("outline", "Outline")}
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Instruments</legend>
        {Object.entries(instruments).map(([key, label]) => toggle(key, label))}
      </fieldset>
    </div>
  );
}
