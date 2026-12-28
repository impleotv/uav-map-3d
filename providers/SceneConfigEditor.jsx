import React, { useState } from "react";
import { openIon } from "./client.mjs";

export function SceneConfigEditor({
  value,
  onChange,
  assets = [],
  busy = false,
  error = "",
  onRegisterFolder,
  onSave,
  onCancel,
}) {
  const [folder, setFolder] = useState(""),
    [kind, setKind] = useState("terrain"),
    [registering, setRegistering] = useState(false),
    [folderError, setFolderError] = useState("");
  const update = (patch) => {
    const next = { ...value, ...patch };
    if (next.ion) {
      next.ion = { ...next.ion };
      delete next.ion.accessToken;
    }
    onChange(next);
  };
  const disabled = busy || registering;
  const register = async () => {
    setRegistering(true);
    setFolderError("");
    try {
      await onRegisterFolder(kind, folder);
      setFolder("");
    } catch (error) {
      setFolderError(String(error));
    } finally {
      setRegistering(false);
    }
  };
  return (
    <div className="uav3d-editor">
      <fieldset disabled={disabled}>
        <label>
          <input
            type="checkbox"
            checked={!!value.offline}
            onChange={(e) => update({ offline: e.target.checked })}
          />{" "}
          Offline mode
        </label>
        <label className="uav3d-wide">
          Imagery
          <select
            value={value.ion?.googlePhotorealistic ? "google" : value.imageryMode || "auto"}
            onChange={(e) => {
              const mode = e.target.value;
              update({
                imageryMode: mode === "google" ? value.imageryMode : mode,
                ion: { ...value.ion, googlePhotorealistic: mode === "google", bingAerial: mode === "bing" },
              });
            }}
          >
            <option value="auto">Automatic</option>
            <option value="earth">Open Earth</option>
            <option value="satellite">Satellite</option>
            <option value="map">Map</option>
            <option value="custom">Custom imagery</option>
            <option value="bing">Bing Aerial</option>
            <option value="google">Google 3D</option>
          </select>
        </label>
        {["worldTerrain", "osmBuildings"].map((key) => (
          <label key={key}>
            <input
              type="checkbox"
              disabled={
                !!value.offline ||
                !!value.ion?.googlePhotorealistic ||
                value.imageryMode === "earth" ||
                (key === "worldTerrain" && value.imageryMode === "auto")
              }
              checked={!!value.ion?.[key] || (key === "worldTerrain" && value.imageryMode === "auto")}
              onChange={(e) => update({ ion: { ...value.ion, [key]: e.target.checked } })}
            />
            {key === "worldTerrain" ? "Cesium World Terrain" : "OSM Buildings"}
          </label>
        ))}
        <button type="button" onClick={() => void openIon()}>
          Manage Cesium ion tokens
        </button>
      </fieldset>
      <p className="uav3d-map-help">
        Automatic uses Bing Aerial and World Terrain with a token, or Open Earth without one. Token changes take
        effect immediately.
      </p>
      <details className="uav3d-section">
        <summary>Advanced terrain and imagery</summary>
        <fieldset disabled={disabled}>
          <p className="uav3d-map-help">Custom imagery uses your own tile server or local tile folder.</p>
          <p className="uav3d-map-help">
            Offline mode uses chosen folders or your local tile server. It does not fall back to online imagery.
          </p>
          {[["terrain", "Terrain"], ...(value.imageryMode === "custom" ? [["imagery", "Imagery"]] : [])].map(
            ([kind, label]) => (
              <React.Fragment key={kind}>
                <label className="uav3d-wide">
                  {label} source
                  <select
                    value={value[`${kind}AssetId`] || ""}
                    onChange={(e) => update({ [`${kind}AssetId`]: e.target.value })}
                  >
                    <option value="">{kind === "terrain" ? "Ellipsoid / server URL" : "Server URL"}</option>
                    {assets
                      .filter((asset) => asset.kind === kind)
                      .map((asset) => (
                        <option key={asset.id} value={asset.id}>
                          {asset.name}
                        </option>
                      ))}
                  </select>
                </label>
                {!value[`${kind}AssetId`] && (
                  <label className="uav3d-wide">
                    {label} server URL
                    <input
                      placeholder={
                        kind === "terrain"
                          ? "http://localhost:8000/terrain/"
                          : "http://localhost:8000/{z}/{x}/{y}.png"
                      }
                      value={value[`${kind}Url`] || ""}
                      onChange={(e) => update({ [`${kind}Url`]: e.target.value })}
                    />
                  </label>
                )}
              </React.Fragment>
            ),
          )}
          {value.imageryMode === "custom" && (
            <>
              <label>
                Imagery layout
                <select
                  value={value.imageryScheme || "xyz"}
                  onChange={(e) => update({ imageryScheme: e.target.value })}
                >
                  <option value="xyz">XYZ</option>
                  <option value="tms">TMS</option>
                </select>
              </label>
              <label>
                Imagery projection
                <select
                  value={value.imageryProjection || "mercator"}
                  onChange={(e) => update({ imageryProjection: e.target.value })}
                >
                  <option value="mercator">Web Mercator</option>
                  <option value="geographic">Geographic (2 × 1 root tiles)</option>
                </select>
              </label>
              <label>
                Tile image format
                <select
                  value={value.imageryExtension || "png"}
                  onChange={(e) => update({ imageryExtension: e.target.value })}
                >
                  {["png", "jpg", "jpeg", "webp"].map((ext) => (
                    <option key={ext} value={ext}>
                      {ext.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Maximum imagery level
                <input
                  type="number"
                  min="0"
                  max="24"
                  value={value.imageryMaxLevel ?? 19}
                  onChange={(e) =>
                    update({ imageryMaxLevel: e.target.value === "" ? "" : Number(e.target.value) })
                  }
                />
              </label>
              <label className="uav3d-wide">
                Imagery attribution
                <input
                  value={value.imageryAttribution || ""}
                  onChange={(e) => update({ imageryAttribution: e.target.value })}
                />
              </label>
            </>
          )}
        </fieldset>
        {onRegisterFolder && (
          <fieldset className="uav3d-folder" disabled={disabled}>
            <legend>Register a local folder</legend>
            <label>
              Folder type
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="terrain">Cesium terrain</option>
                <option value="imagery">Imagery tiles</option>
              </select>
            </label>
            <label>
              Folder path
              <input
                placeholder="Absolute path on this computer"
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
              />
            </label>
            <button type="button" disabled={!folder.trim()} onClick={() => void register()}>
              Register folder
            </button>
          </fieldset>
        )}
        {folderError && <p role="alert">{folderError}</p>}
      </details>
      {(error || sceneConfigError(value)) && <p role="alert">{error || sceneConfigError(value)}</p>}
      <div className="uav3d-actions">
        <button type="button" disabled={disabled || !!sceneConfigError(value)} onClick={onSave}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" disabled={disabled} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function sceneConfigError(value) {
  if (
    value.imageryMaxLevel !== undefined &&
    (!Number.isInteger(value.imageryMaxLevel) ||
      Number(value.imageryMaxLevel) < 0 ||
      Number(value.imageryMaxLevel) > 24)
  )
    return "Imagery maximum level must be between 0 and 24.";
  return "";
}
