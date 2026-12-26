# Integrating UAV Map 3D

Start with the [asset and scene setup](README.md#vite-integration). Create one
`Scene` per mounted viewer and reuse it across telemetry updates. A host can
mix input paths across platforms. Choose one owner of geography per platform.

| What the host has | How to connect it | What creates the platform |
| --- | --- | --- |
| Normalized telemetry, optional `targetFrame` and `targetLocation` | `upsertPlatforms([platform])`, optionally `configureGroundOverlays(id, options)` | The upsert |
| Decoded KLV with amendments or host corrections | `updatePlatformData(id, packet)` | The first update |
| A version 1 `GeoPresentationModel` from another component or service | `upsertPlatforms([platform])`, then `setPresentationModel(snapshot)` | The upsert |

Use stable platform IDs unique within the scene. Keep the source ID and
generation stable during a stream. A change to either starts a new lifetime.
Apply initial display settings after the platform and its geographic data
exist. Reapply saved preferences on a new lifetime. Reapplying defaults on
every packet would overwrite user choices.

## Pilot View integration

Feed the [aircraft camera](RENDERER.md#pilot-view) the selected platform
from the same presentation snapshot used by the 3D map. The view can also
run on its own. Mount it inside a sized picture-in-picture element or a
separate window. Each surface owns its own viewer and graphics context.

```ts
import type {MapConfig} from "@impleotv-pm/uav-map-3d";
import {PilotView} from "@impleotv-pm/uav-map-3d/pilot";
import "@impleotv-pm/uav-map-3d/styles.css";

export function openPilot(container: HTMLElement, map: MapConfig) {
  const pilot = new PilotView(container, {
    assetBaseUrl: new URL("scene/", document.baseURI).href,
    cesiumBaseUrl: new URL("cesium/", document.baseURI).href,
    targetFrameRate: 30,
    config: {lens: {focalLength: 24}, hud: {template: "minimal", opacity: 0.9}},
    onError: console.error,
  });
  void pilot.configureMap(map).catch(console.error);
  pilot.setSample({
    id: "survey/stream-1/258", generation: "1", timestamp: "1234567890",
    timing: "display",
    position: {latitude: 46.4, longitude: 7.1, height: 3800, reference: "ellipsoid"},
    attitude: {heading: 4, pitch: -6, roll: 12},
    motion: {groundSpeed: 52, verticalSpeed: 1.5},
  });
  return pilot;
}
```

The host owns source selection and playback. Bind the live ID to a source,
stream instance and PID. Resolve follow or lock before calling `setSample`.
On removal, call `resetSource()`. Supply a new generation on restart and
flag the first sample after a seek with `discontinuity: true`. Use an
interpolated display snapshot when available, respecting empty arrays and
field expiry. Use `timing: "raw"` only for unfiltered measurements. No
decoded video frames, sensor geometry or model files are required.

### Synchronize the HUD with playback

Send one complete sample per displayed pose. Preserve the timestamp as a
string or use `null` when unavailable. Use `paused: true` for a pause or a
single step. Use `stale: true` to hold the last view and hide its instruments
until fresh telemetry arrives. Clear any host velocity history on a source
change, seek, loop or rate change.

Report speed and velocity in m/s in `motion`. Put estimates for the same
source and timestamp in `calculatedMotion`. For the flight path marker,
supply north and east velocity together with vertical speed (positive up).
In auto mode the HUD marks estimated ground speed and climb rate with ≈.
See [instrument settings](RENDERER.md#optics-and-instruments) for source
selection, units and altitude references. If showing other aircraft, call
`setTraffic` after `setSample` because a new identity clears traffic.

### Share map and pilot settings

Apply the complete saved `MapConfig` to each open `Scene` and `PilotView`
with `configureMap` when providers change. A host with a shared base-layer
picker can notify each surface after saving, then reload its settings.
Apply lighting directly to each viewer. Rebuilding providers for a lighting
or instrument edit interrupts tile loading.

Keep sparse settings per scope. The [React editor](REACT.md#pilot-view-settings)
can edit one layer at a time. Validate the draft with `pilotError` before
preview or save. `configure` replaces the current pilot settings, so pass the
resolved result on every edit and reapply the saved layers on Cancel.

```ts
import {resolvePilotSettings, type PilotConfig, type PilotView}
  from "@impleotv-pm/uav-map-3d/pilot";

export function applyPilotSettings(view: PilotView, defaults: PilotConfig,
  source?: PilotConfig, pid?: PilotConfig) {
  view.configure(resolvePilotSettings(defaults, source, pid));
}
```

Keep temporary wheel zoom separate from the saved lens. Use `onZoom` to
record the factor and `setZoom` to restore it when switching surfaces.
Avoid echoing an unchanged factor back into the callback.

### Size and dispose of each surface

Call `resize()` after the viewport changes size. Call `suspend()` while hidden
and `resume()` when visible. Stop host callbacks, disconnect resize observers
and call `destroy()` on unmount. Keep a clear synthetic-view label in the host,
including when the HUD is hidden.

Scope credit styling to the host wrapper around each viewer. For example,
apply `flight-surface` to the map and both pilot layouts and add `pip` to
the compact layout. These selectors target the Cesium 1.148.1 widget DOM.

```css
.flight-surface .cesium-viewer .cesium-widget-credits {
  font-size: var(--credit-size, 9px);
}
.flight-surface.pip { --credit-size: 8px; }
.flight-surface .cesium-credit-logoContainer img {
  display: block;
  max-width: 72px;
  height: auto;
}
```

Check the smallest supported size with provider content loaded. Allow
credits to wrap, keep all links readable and clickable, and exclude them
from host drag gestures. Recheck after a Cesium upgrade.

## Decoded metadata integration

The host decodes binary KLV, reconstructs Report-on-Change data, synchronizes
video and decides when measurements expire. Supply decoded values in degrees
and meters. This example starts a stream, adds a named correction, then sends
a heading-only update. The center and correction persist.

```ts
import type { Scene } from "@impleotv-pm/uav-map-3d";

export function startFeed(scene: Scene, id: string, generation: string) {
  scene.updatePlatformData(id, {
    sourceId: "camera-1", generation,
    klv: {
      5: 45, 6: 0, 7: 0, 13: 32.09, 14: 34.78, 15: 950,
      23: 32.085, 24: 34.782,
      101: [{143: "reg-a", 98: {}, 23: 32.086, 24: 34.784}]
    },
    geoRegistration: {
      branches: [{id: "reg-b", label: "Survey B", klv: {23: 32.084, 24: 34.783}}]
    }
  });
  scene.configureGeoRegistration(id, {mode: "all", legend: true});
  scene.updatePlatformData(id, {klv: {5: 90}});
}
```

- Automatic corrections need Tag 98 and changed, valid geography. Siblings
  and nested amendments inherit parent fields. Use decoded MSIDs, named keys
  or host IDs to keep choices stable across reordering. A host branch wins
  over an automatic correction with the same ID.
- Omitted fields persist. Supplied Tags 74, 98 and 101 and host branch lists
  replace their respective data. Send `{klv: {74: null, 101: []}, geoRegistration: {branches: []}}`
  when detections and corrections expire. To discard both metadata inputs,
  send `{klv: null, geoRegistration: null}`.
- `scene.setAmendLS(0)` selects the first top-level amendment across decoded
  streams. Use `-1` for root telemetry. In comparison mode this drives
  aircraft telemetry independently of geographic branch selection.

For preprocessing without a viewer, import `DecodedGeoResolver` from
`@impleotv-pm/uav-map-3d/geo-core`. Create one resolver per platform lifetime,
call `update(packet)`, then read `resolve().model`. See the
[decoded tag table and inheritance rules](RENDERER.md#decoded-klv-input).

## Geographic snapshot integration

A version 1 snapshot replaces the previous geographic source, including
any active decoded resolver. Native telemetry supplies aircraft motion and
sensor orientation. Refresh both inputs at their own cadence.

```ts
import type { GeoPresentationModel, Platform, Scene } from "@impleotv-pm/uav-map-3d";

export function applyFrame(
  scene: Scene, platform: Platform, snapshot?: GeoPresentationModel | null
) {
  if (snapshot && snapshot.platformId !== platform.id) {
    throw new Error("Snapshot and platform IDs must match");
  }
  scene.upsertPlatforms([platform]);
  if (snapshot === null) scene.clearPresentationModel(platform.id);
  else if (snapshot !== undefined) scene.setPresentationModel(snapshot);
}
```

Here an omitted snapshot means the host has no new geographic frame. An
explicit `null` signals expiry to this adapter. Clearing releases the overlay,
its comparison and single-view VMTI options, and any decoded resolver. The
native platform and directly supplied history remain available.

### Enabling simultaneous registrations

A snapshot initially displays one branch. Supply all desired branches as
visible upstream. Local options can narrow that set. Call the following once
after attaching the initial snapshot or receiving the first decoded packet.

```ts
import type { Scene } from "@impleotv-pm/uav-map-3d";

export function compare(scene: Scene, id: string) {
  scene.configureGeoRegistration(id, {
    mode: "all", branches: ["reg-a", "reg-b"], legend: true,
    frustum: "original", styles: {"reg-b": {color: "#3B82F6"}},
    vmti: {labels: true, boundaries: true, tooltips: true},
    diagnostics: {
      correspondences: true, correctionVectors: true,
      measurements: true, uncertainty: true
    }
  });
  scene.setGeoRegistrationBranch(id, "reg-b");
}
```

In All mode focus changes without hiding the other branches. Switch with
`configureGeoRegistration(id, {mode: "corrected"})` or `{mode: "original"}`.
Pass `null` as the options to return to single view. Keep branch selections
scoped to their stream. See [comparison options](RENDERER.md#registration-comparison)
and [controlled React integration](REACT.md#registration-controls).

### Connecting geographic detections

Use `configureGeoVmti(id, {})` in single view or comparison. The comparison
`vmti` option addresses the same settings for that view. An empty frame or
`{enabled: false}` keeps native detections suppressed. Pass `null` to resume
`targetFrame`. Global `configureTargets({visible: false})` and per-platform
`showVmtiTargets` also gate visibility. The reported ST 0601 target crosshair
has its own `showTarget` switch.

Supply geographic positions, offsets and boundaries. Inherited absolute
locations cannot establish a corrected position. Set `inheritedOffsetsValid`
only when the host has verified the reference. See
[geographic VMTI](RENDERER.md#geographic-vmti) for selection data and styles.

### Connecting registration diagnostics

Supply branch-specific correspondence and uncertainty data through decoded
registration metadata, host branches or the snapshot. Use
`getGeoRegistrationDiagnostics(id)` for validated records, including hidden
branches. Rendering switches do not generate missing correspondences or error
estimates. See [registration diagnostics](RENDERER.md#registration-diagnostics)
for point IDs, units and displacement calculations.

### Connecting terrain history

The host owns sampling and retention. Call `configureHistory(id, {})` once
to follow snapshot visibility. Direct collections override their snapshot
counterparts independently, including for native-only platforms.

```ts
import type { Scene } from "@impleotv-pm/uav-map-3d";

export function showSurvey(scene: Scene, id: string) {
  scene.updatePlatformHistory(id, {
    path: [[32.09, 34.78, 950], [32.091, 34.781, 960]],
    altitudeReference: "ellipsoid",
    areas: [[32.084, 34.781], [32.086, 34.781], [32.086, 34.783], [32.084, 34.783]],
    heatmap: [[32.085, 34.782, 0.6], [32.0851, 34.782, 0.8]]
  });
  scene.configureHistory(id, {path: true, areas: true, heatmap: true});
}
```

Use latitude first. The heatmap's third value is intensity. For each
collection, omission retains data, `[]` overrides with no samples and `null`
resumes the source. `clearPlatformHistory(id)` empties all three overrides.
`configureHistory(id, null)` disables display while retaining data.
See [terrain history](RENDERER.md#terrain-history) for individual methods and styles.

## Events and inspection

Choose a scene constructor callback or a bubbling, composed event on
`scene.viewer.container` for each action. Subscribing the same handler through
both channels would process a notification twice. Import the detail types
from the package root and filter by `platformId`.

| Event | Scene callback | Type of event.detail |
| --- | --- | --- |
| `uavmap:georegistration-change` | `onGeoRegistrationChange` | `GeoRegistrationChangeDetail` |
| `uavmap:georegistration-branches` | `onGeoRegistrationBranches` | `GeoRegistrationBranchesDetail` |
| `uavmap:vmti-select` | `onVmtiSelect` | `VmtiSelectionDetail` |
| `uavmap:correspondence-select` | `onCorrespondenceSelect` | `CorrespondenceSelectionDetail` |

Use the two registration events for settings and branch descriptors. They
can stay silent as coordinates move. Read current positions on the host's
frame clock. Match selections by platform, branch and target or point ID.

For target tooltips, let the pointer rest over the canvas. The renderer
delays hover picking for 100 ms and discards pending results when the
pointer moves or leaves. Avoid a second pick on every pointer move.
Click selection works independently of the tooltip.

| Question | Getter |
| --- | --- |
| What geography arrived? | `getPresentationModel(id)` |
| How do Cesium display overrides affect it? | `getEffectivePresentationModel(id)` |
| Which branches and targets are available or shown? | `getGeoRegistrationBranches(id)` |
| What history is attached, including native-only history? | `getPlatformHistory(id)` |

These reads return detached data. See [effective presentation and events](RENDERER.md#effective-presentation-and-events)
for the distinction between layer switches and available geometry.

## Compatibility

Existing native integrations can keep their current rendering path. The
`PresentationModel` appearance record is separate from `GeoPresentationModel`.
Use `resolvePresentation` from `@impleotv-pm/uav-map-3d/models` to layer
legacy scene settings, global presentation, source settings and platform
overrides in that order over library defaults. Pass the resolved configuration
to `configureModel`, which replaces the previous configuration. Preserve
missing fields, explicit `false` and zero opacity in stored records. The host
owns model URL resolution, folder registration, validation and persistence.

## Validation

Test a partial update, amendment reordering, explicit expiry and a source
change. Verify a click reaches the host once and disabling each history layer
leaves the others intact. Remove expired platforms with `removePlatform(id)`
or `resetSource(sourceId)`. Stop subscriptions, detach host listeners and call
`scene.destroy()` on unmount. See the [example walkthrough](HOWTO.md#try-the-examples)
and [packed-consumer checks](README.md#development-and-verification).

## VMTI source integration

The built-in control is opt-in. For decoded geographic detections, enable
`scene.setVmtiSourceControlEnabled(true)` and use `scene.updatePlatformData`
with decoded `klv`. For normalized input, supply `Platform.vmtiReports`.
Each report contains a source descriptor, geographic `targets` and an
optional normalized `frame` with that detector's geometry and image targets.
The original `targetFrame` input remains available for single-source hosts.

```js
import { Scene, geographicVmtiReports } from "@impleotv-pm/uav-map-3d";
const scene = new Scene(container, {
  ...options,
  onVmtiSourceChange({platformId, config}) {
    map.SetVmtiSourceConfig(platformId, config);
  }
});
scene.upsertPlatforms([{...platform, vmtiReports: geographicVmtiReports(packet)}]);
const detach = scene.mountVmtiSourceControl(toolbar, platform.id);
const state = scene.getVmtiSourceState(platform.id);
if (state) scene.setVmtiSourceConfig(platform.id, {...state.config, selection: "all"});
// Call detach() when the toolbar is removed.
```

For a custom decoder, `vmtiReportsIn(packet)` returns the source descriptors
and a map of decoded local sets by key. Normalize each frame independently.
Supply `vmtiSourceState` on the platform to use a shared catalog. Apply only
fresh reports and send an empty array to clear the frame. Supply all geographic
targets for geographic presentation and include them in the frame for mixed
geographic and projected rendering.

`getVmtiSourceState(id)` returns a detached snapshot. Select `root`, `all` or a
source key. Keys derived from unique Tag 143 values are stable. Positional
keys are session-only. `colorBySource`, `showPrefix` and per-source color
overrides are shared with the 2D control. Line widths follow the scene style.
Programmatic changes redraw without firing the callback. Use
`sourceKey` together with the original `targetId` in selection details.
Source selection affects detections independently of telemetry amendment
selection and geographic comparison.

## Timed video in sensor view

Import `VideoReports`, `VideoQueue` and `runSensorView` from the package's
`/video` entry. This entry can run in a player without importing Cesium.
The optional `/video-renderer` entry exports `warmVmtiShader` and `profileSensor`.
Dispose each helper before destroying its viewer.

Use one VideoReports instance per playback epoch. Supply normalized four-corner
geometry in image order, decoded camera fields, a numeric PID, a monotonically
increasing sequence and 33-bit 90 kHz PTS. Feed every sequence, including sparse
reports. Omit corners for unrelated reports and use null to invalidate a footprint.
Set detections on the first VMTI packet and supply intact packet fields, including
explicit empty updates. Use lookup(pts) for camera and geometry, and
presentation(pts) for the matching detector packet. Only the host decodes KLV,
resolves transport clocks and normalizes target coordinates.

Use VideoQueue for ready pictures. Its capacity bounds the backlog. The release
callback owns discarded pictures. Call reset on seek, source change and teardown.
Use the queue's shouldRender from runSensorView. In onBeforeVideoUpdate, shift
one picture, supply image, corners, camera, timestamp and vmtiReports in one
updateVideoFrame call, then release the image. An omitted vmtiReports uses the
live target feed. An empty array clears detections for that picture. The camera
timestamp is observable as sensorCameraTimestamp at postRender. Restore the normal
render loop by calling the function returned from runSensorView.

Use `performance.timeOrigin + performance.now()` for both `capturedAt` (when
the picture reached the host) and `readyAt` (when its geometry became available).
Use `sparse: true` for presentation-paced sparse geometry that needs lookahead.
By default the four-picture queue uses a 67–120 ms reserve, rising to
270–300 ms for sparse geometry. For presentation-paced files, opt in with
`new VideoQueue(release, superseded, "file")`. This mode holds up to six
ready pictures and uses 135–150 ms for dense metadata or 330–350 ms for
sparse geometry. Feed complete pictures while `length < capacity`.
Use `geometryDeadline(pts, capturedAt, sparse)` to limit lookahead for
unmatched pictures. The method predicts the deadline from the existing
90 kHz clock, leaves half a refresh for upload and returns milliseconds
on the same clock as `capturedAt`. It does not advance the queue.
The scheduler accounts for this reserve once, then follows original PTS steps.

For externally paced rendering, the optional fifth argument to `runSensorView`
returns the expected refresh interval in milliseconds (8–25). For example,
a 30000/1001 file with two opportunities per picture uses 1001/60 ms.
The animation callback and a backup timer share one deadline. The ready
callback receives the scheduled time. Keep using the picture's PTS for
camera and detection selection. Return zero or undefined to go back to
browser timing. Omit this argument for ordinary requestAnimationFrame use.
