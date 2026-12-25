# Cesium renderer reference

Use the public `Scene` API and types from the package root. See
[asset setup](README.md#vite-integration) and [host integration](INTEGRATION.md)
for a complete starting point. Choose [native platforms](#native-platforms),
[decoded KLV](#decoded-klv-input) or [geographic snapshots](#geographic-ground-overlays).
[Terrain history](#terrain-history) works with all three.

## Native platforms

The following assumes a mounted container, a nonempty `Platform[]` and a resolved
`ModelConfig`. A local terrain URL is optional.

```ts
import {Scene} from "@impleotv-pm/uav-map-3d";
import "@impleotv-pm/uav-map-3d/styles.css";

const scene = new Scene(container, {
  assetBaseUrl: new URL("scene/", document.baseURI).href,
  cesiumBaseUrl: new URL("cesium/", document.baseURI).href,
  onError: console.error,
});
scene.upsertPlatforms(platforms);
scene.configureModel(platforms[0].id, modelConfig);
await scene.configureMap({ terrainUrl: "http://localhost:8000/terrain/" });
scene.select(platforms[0].id);
scene.setCameraMode("follow");
// Call scene.destroy() when the viewer unmounts.
```

Native positions use named `latitude` and `longitude` in degrees and height
in meters. Geographic model and history tuples are latitude first. A third
heatmap component is intensity. An omitted native height reference means WGS84 ellipsoid. `msl` means EGM96 MSL and requires the
bundled geoid grid. The renderer does not fabricate missing position or attitude.
The caller supplies validity as nullable groups and timestamp as a string or null.
Source reset and removal are explicit; the renderer does not own a playback clock.

Platform heading is clockwise from true north, pitch positive nose up, roll
positive right wing down. Sensor angles use the same forward/right/down axes
relative to the platform. Composition uses rotation matrices, not addition of
Euler angles. Model offsets use those body axes and never change sensor geometry.
glTF presets are +X forward, +Y up, +Z right before Cesium's Y-up conversion.
The entity orientation accounts for Cesium's additional Z-forward conversion:
after both loader conversions the authored nose is +Y, right is +X, and up is +Z.
Heading, pitch, and roll rotate these anatomical axes together. Model alignment
is composed in the body frame and does not affect sensor orientation.

`configureModel`, `removePlatform`, `resetSource`, `select`, `setCameraMode`, and
`fitAll` do not alter other platforms' input or video playback. IDs must be unique
within a scene. Model scale is physical; minimum pixel sizing keeps distant
platforms readable, so the on-screen model is not a measurement of aircraft size.

Negative platform heights are valid. On an ellipsoid-only map, a platform below
the surface is displayed at an approximate height above the target ground plane
when a ground reference is available. The same offset is applied to the frustum
origin; source telemetry is retained unchanged. If target elevation is missing,
reported target latitude/longitude and slant range can estimate the lower ground
intersection. Missing or inconsistent range does not invent an altitude.
Configured terrain continues to use the actual geodetic platform position.

Ground positions (`frameCenter` and `frameCorners`) may omit `height`; their
latitude/longitude still supplies a displayed ground location. These positions
do not imply a known elevation or a complete sensor orientation.

`targetLocation` independently carries the normalized MISB ST 0601 tags 40–42
crosshair location. It is not inferred from `frameCenter` or VMTI detections.
The host supplies `reference:"msl"` or `"ellipsoid"` for a reported height;
the renderer uses that 3D height and requires the geoid grid for MSL. Without
height, it places the crosshair on the loaded terrain or ellipsoid. Valid target
coordinates can show a marker without a platform position; the dashed connecting
line appears when a platform position is available. Hidden, stale, invalid, or
removed targets leave no displayed target graphics.

`configureModel(id, config)` accepts `showTarget` (default true) and partial
`targetStyle`. Color (`#RRGGBB`, default `#ff0000`) applies to both graphics;
line width defaults to 2 pixels and accepts 0.5–10; crosshair size defaults to
24 screen pixels and accepts 8–128. The crosshair stroke stays 2 pixels.
`defaultTargetStyle` and `normalizeTargetStyle` are exported from the root and
`/models` entries. The editor offers these settings in its Target tab.

`configureModel(id, config)` also accepts `vmtiStyle` for that platform's VMTI
detections. `reportedColor` and `estimatedColor` take `#RRGGBB` colors. `width`
sets boundary thickness (0.5–10 pixels) and `markerSize` sets the size of point
detections (3–24 pixels). Omitted properties use green reported detections,
amber estimated detections, 2-pixel lines, and 7-pixel markers. Existing
detections update when their style changes, including while telemetry is paused.
The root and `/models` entries export `defaultVmtiStyle` and `normalizeVmtiStyle`.

Set `showVmtiId: true` in the platform model to display persistent IDs on
native `targetFrame` detections, including projected boxes and points. It
defaults to `false`, and IDs are still available on hover. For geographic
snapshots, set `labels` in `configureGeoVmti` or `configureGeoRegistration`.

`configureFrustum({rays, groundOutline})` updates all existing and future platform
lines without resetting telemetry. Each style accepts `color` (`#RRGGBB`), `width`
(0.5–10 pixels), and `opacity` (0–1). Omitted values use defaults; invalid values
throw without changing the current style. Persistence belongs to the host.

## Camera and terrain

Sensor mode uses `sensorCamera.mjs` to smooth camera position, quaternion
orientation with a frame-rate-independent 600 ms response. Lens tangents use
a separate 120 ms response so zoom stays responsive.
The camera settles at the latest sample without extrapolation. Selection/mode changes,
render gaps over one second, and position jumps over 10 km snap to the new pose.
Wheel input and `zoomSensor(factor)` adjust relative focal length (0.25–16×);
`resetSensorZoom()` restores telemetry FOV. Zoom does not alter telemetry or
footprints. Sensor input is removed when the viewer is destroyed.

`platformMotion.mjs` eases each entity's displayed position and model quaternion
with a 600 ms response, independently of the Sensor camera. Follow tracks the
eased entity; Free orbit does not change the camera. Rays start at the displayed
platform. `groundMotion.mjs` eases center/corner ground points with the same 600 ms
response in every mode. Rays, outline and fill share the displayed corner objects.
Intermediate points are projected onto loaded terrain/the ellipsoid so they do
not cut under the surface. Targets retain semantic corner indices; missing points
clear immediately and newly available points start at their reported position.
Ground easing continues even for stationary platforms and settles without extrapolation.
Raw entry positions and sensor axes remain unchanged. First placement, gaps over
one second, and jumps over 10 km snap; missing position clears the eased pose.

Reported `frameCenter` and optional four `frameCorners` take precedence for the
displayed ground footprint. Their latitude/longitude is projected onto the map
surface (loaded terrain, or the ellipsoid) so a flat globe does not visually
displace an elevated target. This display projection never changes sensor-camera
orientation or platform altitude. In ellipsoid-only mode, Sensor view translates
its camera by the same displacement as the reported frame center (or slant-range
endpoint). This preserves sensor roll and angular FOV while viewing the flat map
near the reported target, rather than overshooting elevated ground. Status marks
this viewpoint as approximate. Configured terrain uses the actual sensor position.
Without reported corners, FOV rays intersect configured terrain. In ellipsoid
mode they use a local plane at the reported frame-center elevation, or at the
slant-range endpoint when available, before projecting to the map surface.
Without either reference they use an analytic ellipsoid intersection. These
estimates are marked approximate. Frame-center-only metadata produces a direction
line, not a complete sensor camera. EGM96 interpolation is an approximation of
the vertical datum, not a replacement for local survey corrections.

`test/fixtures/truck.json` contains normalized geometry derived from the first KLV
packet of `Truck.ts` (PID 258, PTS 120.221056). The regression check verifies that
its 1,867 m MSL ground target is not extrapolated to a sea-level intersection.

The host resolves asset URLs and enforces offline provider selection for explicit
URLs. Optional `configureMap({ion: {accessToken, worldTerrain, osmBuildings,
bingAerial, googlePhotorealistic}})` enables online Cesium content; all flags default to false.
`offline: true` suppresses ion content. Explicit terrain/imagery URLs take
precedence, and each call replaces the previous map configuration. No ion
account is required for local content. Serve Cesium Assets, Workers, ThirdParty, and Widgets at
`cesiumBaseUrl`; serve preset models and the EGM96 grid at `assetBaseUrl`.

Run `npm run sample` for the standalone
10-platform/500-target/10-Hz example. IDs change every ten seconds to exercise
pool reuse; the target checkbox exercises visibility. It reports update and
render timing, active/allocated slots and browser heap where available.
It uses bundled resources and no network map provider.

## Pilot View

Import `PilotView` from `@impleotv-pm/uav-map-3d/pilot`. It renders a synthetic
view of the terrain and 3D content ahead of the aircraft. A platform position
and attitude suffice. The camera ignores payload orientation, sensor FOV,
model alignment, footprint data and map camera controls. See the
[host example](INTEGRATION.md#pilot-view-integration).

Create `new PilotView(container, options)` in a sized element. Use the map's
`assetBaseUrl`, `cesiumBaseUrl`, `onError` and [map settings](#camera-and-terrain).
Optional properties include `config` (a partial `PilotConfig`), `targetFrameRate`,
`onZoom(factor)` and `onStatus(message)`. An empty status clears the warning.
The view owns a separate Cesium viewer. The host can use `viewer` and
`googlePhotorealistic` for lighting, credits and branding as in the map.

| Operation | Behavior |
| --- | --- |
| `await configureMap(config)` | Replace terrain, imagery, buildings and 3D tiles using the same provider precedence and offline rules as `Scene`. Call only when map settings change. |
| `setSample(sample)` | Supply one complete platform snapshot. The next draw uses the newest pose for the camera and HUD. |
| `configure(config)` | Replace pilot settings, filling omitted fields from defaults. Invalid settings throw and preserve the prior view. Read a copy via `configuration`. |
| `setZoom(factor)` | Set a temporary focal length multiplier from 0.25 to 16. The wheel also changes `zoomFactor`. Use 1 to reset. |
| `setTraffic(aircraft)` | Replace other visible aircraft using `id`, `position`, `attitude`, `model` and optional `stale`. Send after the selected sample. Uses physical model scale and excludes the selected ID. |
| `resetSource()` | Clear pose, time, instruments and traffic while retaining settings and providers. |
| `resize()`, `suspend()`, `resume()` | Recompute the projection for a visible viewport, stop the render loop while hidden and resume with current data. |
| `destroy()` | Remove handlers, dispose the viewer and remove the overlay. Safe to repeat. |

### Aircraft samples

Supply a `PilotSample` with opaque live `id`, optional `generation`, `timestamp`
(string or null), `position`, `attitude` and `timing`. The timestamp is preserved
verbatim, including nanosecond strings. Supply latitude and longitude in
degrees, height in meters with `reference: "ellipsoid"` (default) or `"msl"`,
and true heading clockwise from north, pitch positive nose up and roll positive
right wing down in degrees. Use null for an unavailable position or attitude.
The view clears invalid poses and waits for the EGM96 grid for MSL input.
Negative heights remain valid. A surface warning never moves the aircraft.

- Use `timing: "display"` for existing interpolated packets. The camera takes
  their pose directly. Set `timing: "raw"` for sparse measurements to ease
  Earth-fixed position and interpolate orientation along the shortest arc.
  `smoothingMs` is the time constant, default 100 ms, range 0–2000. Zero
  disables smoothing. Motion stops at the latest measurement.
- Set `paused: true` when paused or stepping. Set `discontinuity: true` on
  the first sample after seeking, looping or changing rate. An identity or
  generation change resets the pose automatically.
- The host determines freshness. Set `stale: true` to freeze the last view
  for this identity, hide the instruments and show a warning. Reset on expiry
  or removal. A paused sample stays valid until the host changes it.
- Optional `motion` fields use m/s. Supply fresh `groundSpeed`, `trueAirspeed`,
  `indicatedAirspeed` and `verticalSpeed` (positive climb) as available.
  The flight path marker also needs compatible `northVelocity` and
  `eastVelocity`. It disappears at negligible speed or behind the camera.

### Optics and instruments

The default `lens` has a 24 mm `focalLength` and 36 mm `imageWidth`, yielding
73.74° horizontal FOV. Use `horizontalFov(lens)` and
`focalLengthForFov(degrees, imageWidth)` to convert. Horizontal coverage is
preserved across resize, including portrait orientation. Specify `mount`
displacements in meters along the aircraft's `forward`, `right` and `down`
axes. Mount `yaw`, `pitch` and `roll` rotate the fixed camera in degrees.
Positive yaw points right. A pitch of −10° points below the nose.

Choose `hud.template` from `"flight"` (tapes and ladder), `"classic"` (green
boxed readouts) and `"minimal"` (compact marks and edge values). Small views
automatically simplify the symbology. The horizon indicates local level and
may differ from the mountain skyline. The nose and velocity markers use the
same projection as the terrain. Set `enabled`, `opacity` (0–1), `scale`,
`stroke`, `outline`, `color` and `accent` independently of terrain and warnings.
Empty colors use the template defaults. Instruments have individual toggles.

The host can also pass `calculatedMotion` in m/s for the same platform and
sample. Set `hud.motionSource` to `"auto"` (default), `"reported"` or
`"calculated"`. Auto prefers reported data and uses estimates for gaps, a
zero ground speed or zero horizontal vector with at least 3 m/s estimated
movement, and a zero vertical speed with at least 1.5 m/s estimated climb
or descent. For sustained discrepancies, hosts can set `preferGroundSpeed`,
`preferVerticalSpeed` or `preferTrack` on `calculatedMotion`. Auto uses these
hints for nonzero readings only when the corresponding estimates are finite.
The HUD uses north and east from the same source. The ≈ symbol
marks estimated ground and vertical speeds. IAS and TAS remain reported only.

The default `hud.speedSource` is `"auto"`, preferring IAS, then TAS, then GS.
Explicit `"IAS"`, `"TAS"` and `"GS"` show a dash for missing measurements.
`hud.secondaryGS` defaults to true and adds available ground speed alongside
airspeed. Both ground readouts follow `motionSource`. Airspeed always comes
from telemetry and does not affect the flight path marker.
Aviation units are knots, feet MSL and feet per minute. With `hud.units` set to
`"metric"`, set `hud.metricSpeedUnit` to `"m/s"` (default) or `"km/h"` for GS,
IAS and TAS. Vertical speed stays in m/s and altitudes stay in meters.
The setting affects display only. MSL readings require the geoid. Optional `agl` shows an
estimate from loaded terrain under the aircraft, hidden over the ellipsoid
and Google photorealistic tiles. All altitude readings use the platform
reference point before camera displacement.

## Native VMTI

`Platform.targetFrame` optionally supplies a frame key, its own geometry and
normalized targets (ID, geographic center/boundary, unit-UV box/centroid).
`generation` separates source lifetimes. `configureTargets({visible})` defaults
to true; host configuration owns persistence. `targetStats` exposes collection
counts and cumulative CPU timings for diagnostics. The host determines detection
freshness. Use [geographic VMTI](#geographic-vmti) for branch-aware selection,
classification and geographic boundaries.

`targetGeometry.mjs` solves one homography in a local tangent frame per footprint,
rejects non-convex/degenerate corners, and samples each outline edge in four
segments. A half-metre surface offset reduces depth flicker. `TargetLayer.mjs`
owns pooled Cesium polyline/point collections and one tooltip; no target entities,
per-target callbacks, or remote terrain requests are added. Pixel targets share
the displayed footprint smoothing when geometry agrees; their separate packet
geometry uses the same response otherwise. Reported locations need no aircraft.

Preset geometry is original Impleo artwork generated by
`scripts/generate_scene_models.py`. EGM96 provenance is in
`assets/geoid/NOTICE.txt`. Default Cesium branding, data-provider and model
credits remain visible.


## Per-platform appearance

`configureModel(id, config)` also accepts `showVmtiTargets` and partial `frustum`
styles. Omitted values use the scene defaults. Resolved host presentation settings
can override each platform independently; use `resolvePresentation` to merge
legacy globals, global presentation, source defaults, and platform settings.
Changing these values redraws the current data immediately, including while
paused. Hidden targets are removed from picking and framing, and reappear from
the current target frame when enabled. Footprint fill retains its fixed opacity
and uses that platform's footprint color. Stale geometry stays gray.

## Decoded KLV input

`scene.updatePlatformData(id, update: DecodedPlatformUpdate)` creates or updates
a platform using the same geographic resolver as the 2D control. Supply decoded
objects in `update.klv`. The optional fields `name`, `sourceId`, `generation` and
`stale` describe the stream. The initial source ID defaults to the platform ID.
See the [working example](README.md#decoded-klv-in-cesium).

| Decoded tags | Use |
| --- | --- |
| 2 | Timestamp, preserving the supplied units |
| 5 through 7, 13 through 15 | Heading, pitch, roll and aircraft latitude, longitude, height |
| 16 through 21 | Horizontal and vertical FOV, relative sensor heading, pitch, roll and slant range |
| 23 through 25 | Frame center latitude, longitude and optional elevation |
| 26 through 33 or 82 through 89 | Four pairs of center-relative offsets or absolute corners in degrees |
| 40 through 42 | Independent reported target location and optional elevation |
| 74 | Decoded geographic VMTI |
| 98, 101, 143 | Registration diagnostics, amendments and stable metadata identity |

Provide complete angle triples and an aircraft position with height in meters.
Use `sensorAltitudeReference`, `frameCenterElevationReference` and
`targetElevationReference` for vertical references. Native placement accepts
`MSL` and `ellipsoid` and follows the existing ellipsoid default otherwise.
The model preserves reported references and uses unknown for unspecified heights.
Ground overlays can be displayed without an aircraft position.

### Updates and amendments

- Omitted fields persist. Supplied amendments, VMTI, registration diagnostics
  and `geoRegistration.branches` each replace their previous collection.
  Send `{klv: {101: [], 74: null}, geoRegistration: {branches: []}}` to clear
  amendments, VMTI and host branches together. Use `{klv: null, geoRegistration: null}`
  to discard both metadata inputs.
- Sibling and nested amendments inherit parent fields. Suppress individual
  fields with null or a zero-length value. Automatic corrections require a
  decoded Tag 98 object and valid changed geography. Use stable MSIDs or
  named amendment keys. Supply IDs for ambiguous anonymous alternatives.
- A host can also supply `geoRegistration: {branches: [{id, label, klv}]}`.
  The host record wins over the automatic branch with the same ID.
  In comparison, inherited absolute target positions do not qualify as
  corrections. Set `inheritedOffsetsValid: true` on a host branch only when
  its inherited offsets are valid relative to the corrected center.
- `scene.setAmendLS(index)` selects telemetry across decoded streams by
  zero-based top-level amendment index, including non-geographic amendments.
  The default -1 and unavailable indices use root telemetry. Reordering changes
  which record occupies an index. With comparison configured, the aircraft,
  sensor, physical rays and reported target follow telemetry independently
  of branch visibility. Without comparison a selected amendment also drives
  the single geographic view.
- Initially the scene shows Original. After the first packet call
  `configureGeoRegistration(id, {mode: "all", vmti: {}})` once to compare
  branches and display geographic detections. Diagnostics are opt-in.
  Pass `null` as the options to return to single-branch display.

A previously supplied native platform can provide fallback telemetry for the
same source. `setPresentationModel` replaces decoded state with the supplied
snapshot. `clearPresentationModel` releases the resolver and overlays while
retaining the platform. Changing source ID or generation, resetting a source,
removing a platform or destroying the scene discards its decoded state.
Binary decoding and Report-on-Change reconstruction remain host responsibilities.

## Terrain history

History is opt-in per platform. Call `configureHistory(id, {})` after creating
the platform with `upsertPlatforms` or `updatePlatformData`. A version 1
snapshot from the 2D control supplies `history.path`, `history.areas` and
optional `history.heatmap`. Native and decoded streams can also receive direct
updates. No snapshot, active position or comparison mode is required for
direct history. The host records samples and determines retention.

| Scene method | Behavior |
| --- | --- |
| `configureHistory(id, options)` | Merge `HistoryOptions` and nested style overrides. Pass `null` to turn off all history and reset local options while retaining data. |
| `getHistoryOptions(id)` | Return detached local options or `undefined` when disabled. |
| `updatePlatformHistory(id, patch)` | Replace supplied collections together using `PlatformHistoryUpdate`. Omitted collections persist. |
| `updatePlatformPath(id, path)` | Replace the path with at least two latitude-first vertices. |
| `updatePlatformArea(id, areas)` | Replace coverage with one ring or an array of separate rings. Each ring needs three distinct vertices and nonzero area. Closing vertices are optional. |
| `updatePlatformHeatmap(id, points)` | Replace weighted geographic samples. |
| `getPlatformHistory(id)` | Read detached `GeoHistory` including effective layer switches, data and styles. Returns `undefined` if no history is attached. |
| `clearPlatformHistory(id)` | Empty all three local collections without changing display settings. |

Each direct collection overrides the matching source collection until released.
An empty array keeps the layer empty across new snapshots. Pass `null` for that
collection to follow the source again. Invalid direct data throws before any
collection is replaced. Invalid source geometry is skipped. A replacement
snapshot replaces its own history. Clearing the snapshot leaves direct history
intact. Platform removal, source or generation changes and scene destruction
release all related history.

```ts
scene.configureHistory(id, {
  path: true, areas: false, heatmap: true,
  pathStyle: { color: "#39DCEB", weight: 4 },
  areaStyle: { color: "#B9A3FF", fillOpacity: 0.14 },
  heatmapStyle: { radiusMeters: 80, max: 3, opacity: 0.8 }
});
scene.updatePlatformPath(id, [[41, -105, 2000], [41.001, -105, 2010]]);
scene.updatePlatformHeatmap(id, [[41, -105, 0.4], [41, -105.0001, 1]]);
scene.configureHistory(id, { areas: true });
scene.updatePlatformPath(id, null); // Follow snapshot path again.
```

Omitted switches initially follow the snapshot's `visible` flags. Direct
collections default to visible once history is enabled. Set a switch to
`undefined` to release a visibility override. Hiding a platform hides all of
its history. Styles inherit snapshot values unless overridden. Path and area
styles accept CSS colors, width in pixels via `weight`, `opacity` and a
`dashArray` that selects Cesium's dashed stroke. Coverage also supports
`fillColor` and `fillOpacity`.

Path and coverage vertices use `[latitude, longitude, altitudeMeters?]`.
The data retains the optional height and `altitudeReference` while the
drawings follow the ground. A `GeoHeatmapPoint` uses
`[latitude, longitude, intensity?]`. Intensity is nonnegative, defaults to
one and contributes nothing at zero. The local density raster sums weighted
samples within a smoothing radius measured in meters. `HeatmapStyle` defaults
to a 75 m radius, saturation at `max: 1` and opacity 0.77. The fixed-size
raster uses a local distance approximation intended for regional surveys.
It places a transparent texture on terrain without adding an imagery provider.
On devices without ground primitive support the fallback samples loaded terrain
for outlines and colored density points and omits coverage fills.

`getPresentationModel` preserves source data. Before history is configured
or updated locally, the effective model keeps the snapshot's original history
fields for compatibility. Use `getPlatformHistory(id)` to see the initially
disabled display switches. Refresh history controls after host writes. History
changes have no dedicated DOM event.

After local history configuration
or updates, `getEffectivePresentationModel` includes the resolved history for
snapshot-backed platforms. Explicit `fitAll()` includes displayed history.
History updates and layer toggles leave the camera alone. Changing registrations
or amendments never appends, recomputes or erases recorded samples.

## Geographic ground overlays

The opt-in overlay uses the scene's Cesium globe and terrain provider. Without
`configureGroundOverlays`, `setPresentationModel` or `updatePlatformData`, existing platform graphics
keep their normal appearance. Attach the geographic snapshot after adding the
native platform. Aircraft motion, attitude, sensor viewpoint, physical corner
rays and `targetLocation` remain driven by native telemetry. Native
`targetFrame` is the default detection source. Snapshot targets are opt-in.
Snapshot diagnostics are available for inspection and optional rendering.

| Scene method | Behavior |
| --- | --- |
| `setPresentationModel(model)` | Copy and replace the version 1 snapshot for an existing platform. Invalid IDs, unsupported versions and malformed branch collections are reported via `onError`. |
| `getPresentationModel(id)` | Return a detached copy of the input or `undefined`. Local overrides remain separate. |
| `getEffectivePresentationModel(id)` | Return the detached [effective display](#effective-presentation-and-events) or `undefined`. |
| `getGeoRegistrationBranches(id)` | Return branch descriptors with source visibility, selection, geometry validity, colors, target availability and target source. Returns an empty array without a snapshot. |
| `configureGeoVmti(id, options)` | Select geographic targets for the current view, including single-view operation. Pass `null` to restore native detections. |
| `getGeoVmtiOptions(id)` | Return a detached copy of active geographic target overrides, or `undefined` for native detections. |
| `setGeoRegistrationBranch(id, branchId)` | Set the single-branch choice in All mode or the focus in local comparison. The ID survives reorder, disappearance and restoration. |
| `configureGroundOverlays(id, options)` | Patch the per-platform overlay controls, including on native platforms without snapshots. |
| `clearPresentationModel(id)` | Remove snapshot, local selection and display overrides. Resume native rendering. |

Without local comparison, Legacy uses the visible legacy branch. Original uses the root. Corrected follows
the snapshot's visible correction. All starts with Original and renders one visible
branch by stable ID. A missing or hidden choice removes its overlay and reports
`Registration unavailable` through `onStatus`. It does not substitute a different
correction. Changing a source or generation discards per-platform overlay state,
as do removal, source reset and scene destruction.

### Registration comparison

After attaching a snapshot, call `scene.configureGeoRegistration(id, options)`.
This patches one platform's local settings. Subsequent snapshots retain them.
Use an All snapshot with every desired branch marked `visible`. A local mode
cannot expose a branch hidden or omitted by the source. The aircraft and its
sensor camera keep their native pose in every mode.

| `GeoRegistrationOptions` field | Default | Behavior |
| --- | --- | --- |
| `mode` | `"all"` | `"original"` shows the root, `"corrected"` shows one correction, and `"all"` shows the root plus enabled corrections. |
| `branchId` | Original in All | Focus by stable ID. Corrected initially picks the first visible correction sorted by ID if no correction was chosen. A missing chosen ID stays unavailable until restored. |
| `branches` | `null` | Allow all visible corrections in All, or pass an array of IDs. An empty list leaves only Original. A new array replaces the previous one. |
| `legend` | `true` | Include this platform in the collapsible Cesium legend. Swatches show branch colors and line styles. Missing geometry and unavailable choices are identified. |
| `frustum` | `"original"` | Keep native corner rays, hide them with `"off"`, or draw dashed connections to `"selected"` or `"all"` displayed footprint corners. These connections are visual aids. |
| `diagnostics` | Omitted | Enable [registration diagnostics](#registration-diagnostics). Use `null` to remove them independently. |
| `vmti` | Omitted | Native detections by default. Pass `{}` to enable [geographic VMTI](#geographic-vmti), or `null` to resume native detections. |
| `styles` | `{}` | Patch a `GeoBranchStyle` by branch ID. A null entry removes that branch's overrides. |

`GeoBranchStyle` accepts the [ground overlay options](#groundoverlayoptions)
plus `dashed`. Branch settings override common local options and snapshot defaults.
The fallback palette starts with dashed orange for Original and solid green,
blue and purple for corrections. Colors stay associated with IDs across reorder.
Control the aircraft-to-center line separately with `centerLine`. For example,
to draw only the ground graphics, use `frustum: "off"` and disable `centerLine`
with `configureGroundOverlays`.

```ts
scene.configureGeoRegistration(id, {
  mode: "all", branches: null, branchId: "reg-b", frustum: "selected",
  styles: {
    original: { dashed: true, fill: false },
    "reg-b": { color: "#3B82F6", outlineWidth: 4, markerSize: 22 }
  }
});
scene.configureGeoRegistration(id, { mode: "corrected" }); // B alone
scene.configureGeoRegistration(id, { styles: { "reg-b": null } });
```

`getGeoRegistrationOptions(id)` returns a detached `GeoRegistrationSettings`
or `undefined` when comparison is inactive. For each `GeoRegistrationDescriptor`
returned by `getGeoRegistrationBranches(id)`, `visible` comes from the source,
`selected` identifies focus and `shown` includes local filtering and platform
visibility. Check `footprintShown` and `centerShown` for actual layer availability.
Terrain may still occlude the graphics. Use `fitAll()` for explicit camera framing.

### Effective presentation and events

`getPresentationModel(id)` preserves the version 1 input. Use
`getEffectivePresentationModel(id)` to inspect the local display. Both return
detached data and return `undefined` without a geographic snapshot. The exported
`EffectiveGeoPresentationModel` retains source coordinates, history and target
records, including those on hidden branches. Its mode, branch visibility,
layer switches, colors and styles reflect local configuration. A single choice
from an All snapshot resolves to Original or Corrected. A selected decoded
amendment outside comparison uses Legacy.

Common footprint and center switches live in `layers`. Each
`EffectiveGeoPresentationBranch` includes its own resolved `ground` settings,
`selected`, `footprintShown`, `centerShown` and `targetsShown`. Shown counts
describe enabled graphics, which terrain and the camera can still obscure.
Native `targetFrame` detections remain separate.

`getGeoRegistrationBranches(id)` reports the following per branch.

| Field | Meaning |
| --- | --- |
| `targets` | Unique target IDs with usable geographic data, including on hidden branches |
| `targetsShown` | Targets with at least one displayed part, counted once per ID |
| `targetSource` | `reported`, `inherited-offsets`, `inherited` or `unavailable` |
| `footprintEnabled`, `centerEnabled`, `targetsEnabled` | Layer switches before applying branch visibility and geometry availability |

The comparison legend lists missing enabled layers separately from layers turned
off by the user. Both registration events bubble from the viewer container and
cross shadow roots. Each existing callback receives an independent copy.
Choose one notification channel for each handler.

| DOM event | Scene callback | Exported detail |
| --- | --- | --- |
| `uavmap:georegistration-change` | `onGeoRegistrationChange` | `GeoRegistrationChangeDetail` with `platformId`, comparison `options` or `undefined`, and optional single-view `branchId`, `vmti` and common `ground` overrides |
| `uavmap:georegistration-branches` | `onGeoRegistrationBranches` | `GeoRegistrationBranchesDetail` with `platformId` and `branches` |

Settings or selection changes and descriptor changes trigger their respective
notifications. Coordinate-only movement with unchanged descriptors produces
no repeated events. Clearing or removing a configured platform resets its
settings and reports an empty branch list.

```ts
import type { GeoRegistrationBranchesDetail } from "@impleotv-pm/uav-map-3d";

scene.viewer.container.addEventListener("uavmap:georegistration-branches", event => {
  const { platformId, branches } = (event as CustomEvent<GeoRegistrationBranchesDetail>).detail;
  for (const b of branches) {
    console.log(platformId, b.id, b.targetsShown, b.targets, b.targetSource);
  }
});
```

### Registration diagnostics

Call `scene.configureGeoRegistration(id, { diagnostics: {} })` once to follow
`snapshot.layers.diagnostics`. A local `GeoDiagnosticsOptions` field overrides
its snapshot flag. Unspecified flags default to off when absent from both.
Patches merge, an explicit `undefined` restores inheritance for a field and
`diagnostics: null` removes the local diagnostics configuration. Existing
applications that omit the option keep their current appearance.

| Flag | Display |
| --- | --- |
| `correspondences` | Numbered ground markers with hover details and selection events. Long or nonnumeric point IDs use a display index while the tooltip and event retain the ID. |
| `correctionVectors` | Terrain-following arrows from original to corrected centers, numbered corners and explicitly matched target positions. Hover for the reported distance. |
| `measurements` | Center shift labels and a per-branch legend summary with algorithm, point count, center shift, mean and maximum corner shifts and reported uncertainty when available. |
| `uncertainty` | Dashed circles and oriented ellipses around frame centers and individual points. These remain independent of marker visibility. |

Supply each branch's own `diagnostics` record with the same `branchId`.
The public `GeoRegistrationDiagnostics` type describes the normalized shape.
The version 1 input still accepts the earlier loose record arrays.
`scene.getGeoRegistrationDiagnostics(id)` returns detached, validated records
including hidden branches. The original input remains available through
`getPresentationModel(id)`.

```ts
import type { GeoRegistrationDiagnostics } from "@impleotv-pm/uav-map-3d";

const diagnostics: GeoRegistrationDiagnostics = {
  branchId: "reg-a", branchLabel: "Registration A", algorithm: "Affine fit",
  center: [41.10388, -104.84825],
  uncertainty: { semiMajorMeters: 65, semiMinorMeters: 24, orientationDegrees: 35 },
  correspondences: [{
    id: "7", latitude: 41.104, longitude: -104.849, row: 180, column: 324,
    elevationMeters: 1840, uncertainty: { radiusMeters: 12 }
  }],
  displacements: [{
    kind: "center", from: [41.103, -104.84945], to: [41.10388, -104.84825], meters: 140.4
  }]
};
```

- `CorrespondencePoint` carries geographic degrees and optional pixel row and
  column, elevation and uncertainty. Image coordinates are metadata only.
- `RegistrationDisplacement` uses latitude-first endpoints and a horizontal
  distance in meters. For `corner` supply the corner number from 1 through 4.
  For `target` supply both `originalId` and `correctedId`. Target arrows require
  a reported target source and enabled VMTI visibility. Matching IDs alone never
  produce a vector. A zero shift can be measured without drawing an arrow.
- The renderer uses supplied center and corner statistics. When missing,
  it can use the center record and aggregate four distinct corner distances.
  These values describe the horizontal shift, independent of slope and camera.
- `RegistrationUncertainty` accepts a radius or positive semiaxes in meters with
  orientation clockwise from geographic north. The renderer samples a local
  east/north ellipse and drapes it on the terrain. No confidence level is assumed.
  Zero radii and invalid shapes produce no outline.
- Only shown branches of a visible, current platform draw diagnostics. A new
  snapshot replaces its records. Removed geometry and pick handlers are cleared.
  Depth testing keeps graphics behind ridges occluded. Without ground primitive
  support, outlines and arrows sample loaded heights and fills are omitted.

Point clicks emit one bubbling, composed `uavmap:correspondence-select` event on
the viewer container. The optional `SceneOptions.onCorrespondenceSelect` callback
receives its own copy. Use one channel for each handler. The
`CorrespondenceSelectionDetail` contains `platformId`, `branchId`, `branchLabel`,
`id`, `latitude` and `longitude`, plus available `row`, `column`, `elevationMeters`,
`uncertainty` and `algorithm`. Point clicks preserve camera and aircraft selection.

### Geographic VMTI

After the first decoded update or external snapshot, opt into geographic
VMTI for the current view. This works without enabling local comparison.

```ts
scene.configureGeoVmti(id, { boundaries: true, labels: true });
scene.setAmendLS(0);  // Follow the first amendment on decoded streams.
const display = scene.getEffectivePresentationModel(id);
scene.configureGeoVmti(id, { enabled: false }); // Hide geographic detections.
scene.configureGeoVmti(id, null); // Resume the current native frame.
```

In single view, targets follow the selected source branch. A decoded amendment
uses its effective local set, including suppression and inherited positions.
Inherited detections carry their own provenance. In comparison, the same
method patches `configureGeoRegistration(id, { vmti: options })`. Comparison
continues to use its own branch and inheritance rules. Each platform retains
its single-view settings while comparison is active. Passing `null` to
`configureGeoRegistration` restores them. Applications that never selected
geographic detections for single view resume the native frame as before.

Geographic VMTI suppresses native `targetFrame` graphics even when disabled
or empty. Missing branches, stale platforms, invalid geometry and explicit
suppression clear obsolete graphics. Source changes and snapshot removal
release both sets of preferences.

| `GeoVmtiOptions` | Meaning |
| --- | --- |
| `enabled` | Local display switch. False hides all snapshot targets and keeps the source selected. |
| `centroids`, `boundingBoxes`, `boundaries` | Independently show reported centers, dashed geographic rectangles and solid geographic perimeters. |
| `labels` | Show target ID and optional name. A shape vertex anchors text when the center is absent. |
| `classification`, `confidence` | Append class and detection confidence to the label. Class confidence is a separate tooltip field. |
| `tooltips` | Show target metadata on hover. Defaults to true. Selection works with tooltips off. |

Omitted fields initially follow `snapshot.layers.vmti` except for tooltips.
Later calls merge settings. Set a field to `undefined` to remove its override.
The snapshot master flag, source branch visibility and validity, platform
visibility, `showVmtiTargets` and `scene.configureTargets({ visible: false })`
take precedence. Comparison colors follow the registration. Legacy snapshots
retain individual target colors. Use the model's `vmtiStyle` for line width and
marker size. The legend and `getGeoRegistrationBranches(id)` report
`targetsShown` per branch, counting a detection once across its parts.
`targetStats` continues to describe the native primitive collections.

Provide latitude-first coordinates and a stable target ID within each branch.
Supply a rectangle as four perimeter corners and a boundary as a single ring of
at least three distinct vertices. Closing duplicates are optional. Invalid
parts are skipped independently. The scene uses the supplied provenance and
geography without projecting pixels or copying detections across branches.
Terrain depth testing applies to labels, markers and shapes. On devices without
ground primitive support, outlines follow sampled terrain and fills are omitted.

Click a marker, label, box or boundary to receive one `uavmap:vmti-select`
event on the viewer container. The event bubbles and crosses shadow roots.
The optional `SceneOptions.onVmtiSelect(detail)` callback receives an independent
copy of the same `VmtiSelectionDetail`. Use one channel per handler. Target
clicks leave platform selection and camera mode alone.

```ts
import type { VmtiSelectionDetail } from "@impleotv-pm/uav-map-3d";

container.addEventListener("uavmap:vmti-select", event => {
  const { detail } = event as CustomEvent<VmtiSelectionDetail>;
  console.log(detail.platformId, detail.branchId, detail.targetId, detail.provenance);
});
```

Example selection for a detection with a reported center

```json
{
  "platformId": "UAV-1", "branchId": "reg-a", "branchLabel": "Registration A",
  "targetId": "101", "provenance": "amended-reported",
  "classification": "Truck", "classificationConfidence": 92, "confidence": 87,
  "latitude": 41.10463, "longitude": -104.84961, "timestamp": 1767225600000
}
```

Optional values are omitted when unavailable. A supplied `label` and a valid
`boundary` are included. A label anchor never creates latitude or longitude
in the payload. Selection describes the clicked snapshot, even as playback
continues.

### GroundOverlayOptions

Local values override snapshot visibility and styling. The platform's master
visibility still applies. Invalid local sizes, colors or opacity throw.

| Option | Default | Meaning |
| --- | --- | --- |
| `footprints`, `fill`, `contrast` | true | Outline and associated fill, fill visibility, contrasting border |
| `outlineWidth` | 3 | Outline width in pixels, 1–12 |
| `fillOpacity` | 0.10 | Polygon opacity, 0–1 |
| `frameCenters`, `centerLine` | true | Center marker and optional line from the displayed aircraft |
| `markerSize` | 18 | Crosshair size in pixels, 8–128 |
| `color` | Branch or native style | Six-digit hex color for the overlay |

Provide four perimeter corners or a ring closed by repeating the first corner.
Latitude comes first. A missing or invalid center clears the center independently
of the footprint. The overlay can display reported ground geometry without a
usable aircraft position. The aircraft-to-center line requires both endpoints.
A branch switch snaps immediately. Motion within a branch uses existing easing.

The outline and translucent fill conform to Cesium terrain. On devices without
ground primitive support, an 8 by 8 mesh samples loaded heights and approximates
the surface. Very sharp terrain can intersect this fallback mesh. The renderer
uses ellipsoid height zero where elevation is unavailable and refreshes after
terrain tiles load, including while telemetry is paused. Reported heights retain
their original references. Depth testing remains enabled, so a ridge can hide
distant edges and the marker. Buildings and photorealistic meshes are outside
the terrain surface contract.

Use `fitAll()` to frame visible overlays. Changing snapshots or styles does not
request camera movement.

## Video overlay

Open `/video.html` with `npm run sample` to inspect a rotating perspective grid.
After adding a platform, call `scene.configureVideoOverlay(id, {enabled:true,
opacity:0.8,corners})`. Supply four complete reported positions in image order
(upper left, upper right, lower right, lower left). Omit the corners to use the
current platform's reported corners. Refresh the configuration when they change.
Set `edgeFeather` to a fraction of each image dimension to fade opacity inward
from the edges. It defaults to 0. For a 2% fade, pass `0.02`.

`SceneOptions.onVideoDemand` receives the platform ID, visibility and suggested
pixel dimensions. Width tiers run from 160 to 960 pixels. Stop delivery at zero
width. The host owns the decoder, timing, and matching of images to corners.
Call `scene.updateVideoFrame(id, {image, frameId, timestamp, corners})` once per
matched frame. The image can be a canvas, an unflipped ImageBitmap or a ready
video element. The upload is synchronous. A host may close its bitmap after
the call. The optional `aspectRatio` overrides the image's width/height ratio
for demand estimation. `onVideoStatus` reports playing, waiting or invalid.

The image defines a projective mapping in a local tangent plane. It drapes over
loaded terrain using a 16 × 16 mesh. Relief inside the footprint is approximate.
The layer does not project onto buildings or photorealistic 3D Tiles. Video
replaces the normal ground fill, using its matched corners for the outline and
rays. Camera smoothing is unchanged. Use `clearVideoFrame(id)` to discard stale
imagery, or configure with `{enabled:false}` to release the layer completely.
Removing the platform or replacing its generation also releases the layer.
