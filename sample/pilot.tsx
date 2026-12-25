import React, {useEffect, useRef, useState} from "react";
import {createRoot} from "react-dom/client";
import {Cartesian3, HeadingPitchRange} from "cesium";
import {Scene} from "@impleotv-pm/uav-map-3d";
import {
  PilotView,
  pilotError,
  type PilotConfig,
  type PilotDraft,
  type PilotSample,
} from "@impleotv-pm/uav-map-3d/pilot";
import {PilotViewEditor} from "@impleotv-pm/uav-map-3d/react";
import "@impleotv-pm/uav-map-3d/styles.css";
import "./pilot.css";
import {loadRelief} from "./pilotTerrain";

function flight(
  time: number,
  bank: number,
  pitch: number,
  paused: boolean,
  display: boolean,
  missing: boolean,
): PilotSample {
  const north = 52,
    east = 15 * Math.cos(time * 0.032);
  const altitude = 1810 + 40 * Math.sin(time * 0.08);
  return {
    id: "survey",
    generation: "1",
    timestamp: String(Math.round(time * 1e9)),
    position: {
      latitude: 46.4 + ((time - 120) * north) / 111000,
      longitude: 7.1 + 0.0061 * Math.sin(time * 0.032),
      height: altitude,
    },
    attitude: missing
      ? null
      : {heading: (360 + (Math.atan2(east, north) * 180) / Math.PI) % 360, pitch, roll: bank},
    timing: display ? "display" : "raw",
    paused,
    motion: {
      groundSpeed: Math.hypot(north, east),
      verticalSpeed: 3.2 * Math.cos(time * 0.08),
      northVelocity: north,
      eastVelocity: east,
    },
  };
}

function Demo() {
  const host = useRef<HTMLDivElement>(null),
    map = useRef<HTMLDivElement>(null);
  const pilot = useRef<PilotView | null>(null);
  const [draft, setDraft] = useState<PilotDraft>({});
  const [paused, setPaused] = useState(false),
    [missing, setMissing] = useState(false);
  const [roll, setRoll] = useState(12),
    [pitch, setPitch] = useState(-6),
    [rate, setRate] = useState(0);
  const [zoom, setZoom] = useState(1),
    [message, setMessage] = useState("");
  const [edit, setEdit] = useState(false);
  const [ready, setReady] = useState(false);
  const controls = useRef({paused, missing, roll, pitch, rate});
  const refresh = useRef(true);
  const error = pilotError(draft);
  useEffect(() => {
    const options = {
      cesiumBaseUrl: new URL("cesium/", document.baseURI).href,
      assetBaseUrl: new URL("scene/", document.baseURI).href,
      onError: setMessage,
    };
    const view = (pilot.current = new PilotView(host.current!, {...options, onZoom: setZoom}));
    const scene = new Scene(map.current!, options);
    let raf = 0,
      last = performance.now(),
      then = -Infinity,
      time = 36,
      running = true;
    const tick = (now: number) => {
      const c = controls.current;
      const prev = last;
      last = now;
      if (!c.paused) time = (time + Math.min(0.1, (now - prev) / 1000)) % 240;
      if (refresh.current || (!c.paused && (!c.rate || now - then >= 1000 / c.rate - 0.1))) {
        const s = flight(time, c.roll, c.pitch, c.paused, !c.rate, c.missing);
        s.discontinuity = time < 0.11;
        view.setSample(s);
        scene.upsertPlatforms([
          {
            ...s,
            sourceId: "offline",
            name: "Survey 01",
            sensor: null,
            fov: null,
            range: null,
            frameCenter: null,
          },
        ]);
        if (then === -Infinity || time < 0.11) {
          scene.viewer.camera.lookAt(
            Cartesian3.fromDegrees(7.1, 46.4, 600),
            new HeadingPitchRange(0.1, -1.22, 19300),
          );
        }
        refresh.current = false;
        then = now;
      }
      raf = requestAnimationFrame(tick);
    };
    Promise.all([scene.configureMap({offline: true}), view.configureMap({offline: true})])
      .then(() => loadRelief([scene.viewer, view.viewer]))
      .then(() => {
        if (!running) return;
        setReady(true);
        tick(performance.now());
      })
      .catch((e) => setMessage(String(e)));
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      scene.destroy();
      view.destroy();
      pilot.current = null;
    };
  }, []);
  useEffect(() => {
    controls.current = {paused, roll, pitch, rate, missing};
    refresh.current = true;
  }, [paused, roll, pitch, rate, missing]);
  useEffect(() => {
    if (!error) pilot.current?.configure(draft as PilotConfig);
  }, [draft, error]);
  return (
    <main data-uav3d-theme="dark">
      <header>
        <svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M2 17h8l5 5 5-5h8M5 12a11 11 0 0 1 20 0M15 3v5" />
        </svg>
        <h1>Pilot View</h1>
        <span>Survey 01 · Synthetic</span>
        <div className="modes">
          {(["flight", "minimal", "classic"] as const).map((template) => (
            <button
              key={template}
              aria-pressed={(draft.hud?.template ?? "flight") === template}
              onClick={() => setDraft({...draft, hud: {...draft.hud, template}})}
            >
              {template}
            </button>
          ))}
        </div>
        <button className="settings" onClick={() => setEdit(!edit)} aria-expanded={edit}>
          {edit ? "Close settings" : "Settings"}
        </button>
      </header>
      <div className="layout">
        <div className="primary">
          <div className="viewport" ref={host} />
          {!ready && <div className="loading">Preparing terrain…</div>}
          <div className="bar">
            <button className="play" onClick={() => setPaused(!paused)}>
              {paused ? "Resume" : "Pause"}
            </button>
            <label>
              Telemetry
              <select value={rate} onChange={(e) => setRate(+e.target.value)}>
                <option value="0">Interpolated</option>
                <option value="10">10 Hz raw</option>
                <option value="5">5 Hz raw</option>
              </select>
            </label>
            <button onClick={() => pilot.current?.setZoom(1)} title="Reset zoom">
              {zoom.toFixed(2)}×
            </button>
            <label>
              <input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} />
              Missing attitude
            </label>
          </div>
        </div>
        <section>
          <div className="sectionTitle">
            3D map <span>Offline terrain</span>
          </div>
          <div className="map" ref={map} />
          <div className="sliders">
            <div className="sectionTitle">Platform attitude</div>
            <label>
              Roll <output>{roll}°</output>
              <input type="range" min="-60" max="60" value={roll} onChange={(e) => setRoll(+e.target.value)} />
            </label>
            <label>
              Pitch <output>{pitch}°</output>
              <input
                type="range"
                min="-35"
                max="35"
                value={pitch}
                onChange={(e) => setPitch(+e.target.value)}
              />
            </label>
            <button
              onClick={() => {
                setRoll(0);
                setPitch(0);
              }}
            >
              Level aircraft
            </button>
          </div>
          {edit && (
            <aside>
              <div className="sectionTitle">
                Pilot settings <button onClick={() => setDraft({})}>Reset</button>
              </div>
              <PilotViewEditor value={draft} onChange={setDraft} />
            </aside>
          )}
        </section>
      </div>
      {(message || error) && <div role="alert">{error || message}</div>}
    </main>
  );
}
createRoot(document.getElementById("app")!).render(<Demo />);
