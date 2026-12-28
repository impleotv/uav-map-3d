# UAV Map 3D

Render aircraft, camera footprints and detections over Cesium terrain in a browser.
Feed the scene normalized platform data, decoded KLV or version 1 geographic
snapshots. Compare multiple registrations, inspect VMTI selections and correction
measurements, and display flight paths, historical coverage and heatmaps.
The renderer works independently of React and the 2D map.

| Task | Guide |
| --- | --- |
| Choose a data source and manage its lifetime | [Host integration](INTEGRATION.md) |
| Connect telemetry and amendments | [Native platforms](RENDERER.md#native-platforms) · [Decoded KLV](RENDERER.md#decoded-klv-input) |
| Compare footprints and debug corrections | [Ground overlays](RENDERER.md#geographic-ground-overlays) · [Comparison](RENDERER.md#registration-comparison) · [Diagnostics](RENDERER.md#registration-diagnostics) |
| Connect detections and review the display | [Geographic VMTI](RENDERER.md#geographic-vmti) · [Events and effective model](RENDERER.md#effective-presentation-and-events) |
| Render the terrain ahead of the aircraft | [Pilot View](RENDERER.md#pilot-view) · [Host example](INTEGRATION.md#pilot-view-integration) · [HUD editor](REACT.md#pilot-view-settings) |
| Replay a survey | [Terrain history](RENDERER.md#terrain-history) |
| Build a settings UI | [React controls](REACT.md#registration-controls) |
| Run the examples or install the agent skill | [Walkthrough](HOWTO.md#try-the-examples) · [Skill installation](HOWTO.md#skills) |

## Install

Configure the `@impleotv-pm` scope for GitHub Packages
(`https://npm.pkg.github.com`) and authenticate with `read:packages`.
Keep credentials outside dependency URLs. Install the renderer and its
Cesium peer together.

```sh
npm install @impleotv-pm/uav-map-3d@^0.8.0 cesium@1.148.1
```

Keep a single Cesium instance. When using an older release, check the
installed exports and declarations before using newer APIs.

### Test a local checkout

Run the following in the library checkout with Node 22.21+ (22.x) or Node 24+.

```sh
npm ci
npm pack
```

To try Pilot View locally, run `npm run sample` and open `/pilot.html`.
The example shows a forward-facing Cesium camera and a separate 3D map of
the same synthetic valley. Both work offline from platform telemetry.

Copy the reported archive to your application as `uav-map-3d.tgz`, then run

```sh
npm install ./uav-map-3d.tgz cesium@1.148.1
```

## Vite integration

```js
import {defineConfig} from "vite";
import {uavMap3dAssets} from "@impleotv-pm/uav-map-3d/vite";
export default defineConfig({base:"./",plugins:[uavMap3dAssets()]});
```

The plugin serves assets during development and emits `scene/` and `cesium/`
directories in production. Optional `scenePath` and `cesiumPath` select distinct
relative output directories. Vite's deployment base is supported.

```ts
import {Scene, type Platform} from "@impleotv-pm/uav-map-3d";
import {presentationDefaults} from "@impleotv-pm/uav-map-3d/models";
import "@impleotv-pm/uav-map-3d/styles.css";

const scene = new Scene(document.querySelector<HTMLElement>("#scene")!, {
  assetBaseUrl: new URL("scene/",document.baseURI).href,
  cesiumBaseUrl: new URL("cesium/",document.baseURI).href,
  onSelect: id => console.log("Selected",id),
  onError: console.error,
});
const platform: Platform = {
  id:"aircraft-1",sourceId:"feed-1",name:"Aircraft 1",timestamp:null,
  position:{latitude:32,longitude:34.8,height:1000,reference:"ellipsoid"},
  attitude:{heading:90,pitch:0,roll:0},
  sensor:{heading:0,pitch:-60,roll:0},
  fov:{horizontal:35,vertical:25},frameCenter:null,range:null,
  targetLocation:{latitude:32,longitude:34.806,height:125,reference:"msl"},
};
scene.upsertPlatforms([platform]);
scene.select(platform.id);
scene.setCameraMode("follow");
// When unmounting: scene.destroy();
```

Give the container a nonzero width and height. Import the stylesheet explicitly;
the JavaScript entry can also be imported by Node-based tests without loading CSS
or creating a viewer. Renderer construction requires a browser with WebGL.
Call `scene.viewer.resize()` after changing container dimensions.

`upsertPlatforms` adds or updates supplied IDs; it does not remove omitted IDs.
`targetLocation` is the normalized MISB ST 0601 tags 40–42 location. It draws a
default-enabled red crosshair and dashed line from the platform. Use
`configureModel(id, {...presentationDefaults, showTarget:false})` to hide it, or set
`targetStyle` to change its shared color, line width, and crosshair size.
Call `removePlatform(id)` or `resetSource(sourceId)` explicitly. Each Scene owns
its platforms and selection. Multiple viewers in one page must use the same
`cesiumBaseUrl`, because Cesium's resource base is process-wide.

## Georegistration and terrain

The snippets below are independent. Use the `scene` created above and the
matching platform ID for `id`. Configure layers once per platform, then update
their data as frames arrive.

Run `npm run sample` and open **Georegistration and terrain** at `/terrain.html`.
The demo uses Cesium alone. Its synthetic ridges, contour shading and aircraft assets
run locally without an ion token. Start in **All** to compare the three terrain
footprints. Pause playback, choose Registration B, change its style and switch to
**Corrected**. Remove and restore B to check stable selection. Switch between the
hills and the ellipsoid or lower the camera to see ridge occlusion.

For native platforms, opt into enhanced ground rendering after adding the platform.

```ts
scene.upsertPlatforms([platform]);
scene.configureGroundOverlays(platform.id, {
  footprints: true, fill: true, fillOpacity: 0.10, outlineWidth: 3,
  contrast: true, frameCenters: true, markerSize: 18, centerLine: true
});
```

A host can also provide a version 1 `GeoPresentationModel` directly. This plain
data contract accepts snapshots from `uav-map` and requires no second viewer.
The existing `PresentationModel` continues to configure aircraft appearance.

```ts
import type { Scene, GeoPresentationModel } from "@impleotv-pm/uav-map-3d";

function displayRegistration(scene: Scene, snapshot: GeoPresentationModel) {
  scene.setPresentationModel(snapshot);
  const id = snapshot.platformId;
  const branches = scene.getGeoRegistrationBranches(id);
  if (snapshot.mode === "all" && branches.some(b => b.id === "reg-a" && b.visible)) {
    scene.setGeoRegistrationBranch(id, "reg-a");
  }
}
```

By default a snapshot displays one branch at a time. For simultaneous comparison,
attach a snapshot with all desired branches visible and configure the platform once.

```ts
scene.configureGeoRegistration(id, {
  mode: "all", branches: ["reg-a", "reg-b"], legend: true, frustum: "original",
  styles: { "reg-b": { color: "#3B82F6", fillOpacity: 0.14 } }
});
scene.setGeoRegistrationBranch(id, "reg-b"); // Focus B while keeping both visible
```

`scene.configureGeoRegistration(id, null)` restores single-branch selection.
`scene.clearPresentationModel(id)` restores native graphics. See
[registration comparison](RENDERER.md#registration-comparison) for advanced
configuration, callbacks and lifecycle.

### Decoded KLV in Cesium

Pass decoded fields directly to the scene. The first update creates the platform.
This example draws two centers and uses the same relative corners around each.

```ts
scene.updatePlatformData("UAV-1", {
  sourceId: "camera-1",
  klv: {
    5: 75, 6: 0, 7: 0, 13: 32.09, 14: 34.78, 15: 950,
    sensorAltitudeReference: "ellipsoid",
    23: 32.085, 24: 34.782,
    26: .001, 27: -.001, 28: .001, 29: .001,
    30: -.001, 31: .001, 32: -.001, 33: -.001,
    74: {targets: [{targetId: 101, classification: "Truck", confidence: 87, 10: .0001, 11: .0002}]},
    101: [{143: "reg-a", label: "Registration A", 98: {}, 5: 110, 23: 32.086, 24: 34.784}]
  }
});
scene.configureGeoRegistration("UAV-1", {mode: "all", vmti: {labels: true}});
scene.updatePlatformData("UAV-1", {klv: {5: 90}});
scene.setAmendLS(0);  // Aircraft heading 110 degrees, both registrations still visible.
scene.setAmendLS(-1); // Root heading 90 degrees.
```

In the terrain demo, pause playback and compare the decoded input with the
presentation model. Select Amendment 0 and reverse the order. The heading
follows the index while the registration colors follow their IDs. Return to
Root and try a heading-only update to check that geography is retained.

See [decoded KLV input](RENDERER.md#decoded-klv-input) for field mapping,
replacement rules and source changes. Existing native and snapshot integrations
can keep their current APIs.

### Registration diagnostics in Cesium

The [terrain demo](HOWTO.md#try-the-examples) compares a circular uncertainty region
with an oriented ellipse. Pause playback and click a numbered point to inspect
its image coordinates and geographic position. Hover over an arrow to see the
horizontal displacement. Toggle each diagnostic independently, or switch to
**Corrected** to inspect one branch at a time.

To opt in after attaching a version 1 snapshot, configure each platform once.

```ts
scene.configureGeoRegistration(id, {
  mode: "all",
  diagnostics: {
    correspondences: true, correctionVectors: true,
    measurements: true, uncertainty: true
  }
});
const records = scene.getGeoRegistrationDiagnostics(id);
```

Points emit `uavmap:correspondence-select`. Use `{ diagnostics: null }` to remove
diagnostic graphics while retaining the current comparison and target settings.
See [registration diagnostics](RENDERER.md#registration-diagnostics) for data,
units and event fields.

### Terrain history

In the terrain demo, expand **Flight history** and toggle the cyan path,
violet footprint coverage and heatmap independently. Adjust **Lookback** to
replay a shorter survey or **Heat radius** to change the density display.
Use **Clear history** and **Reload samples** to replace just the historical
data. **Presentation model → Flight history** shows the effective collections.

After creating a platform, enable history once. The scene can consume the
history in an existing version 1 snapshot or receive direct replacement data.

```ts
scene.configureHistory(id, { path: true, areas: true, heatmap: true });
scene.updatePlatformHistory(id, {
  path: [[41.10, -104.86, 2200], [41.11, -104.85, 2210]],
  altitudeReference: "ellipsoid",
  areas: [[41.108, -104.853], [41.108, -104.847],
          [41.105, -104.847], [41.105, -104.853]],
  heatmap: [[41.106, -104.85, 0.8], [41.1062, -104.8501, 0.6]]
});
scene.configureHistory(id, { areas: false }); // Keep the path and heatmap.
```

The host supplies history and chooses the time window. All three layers
follow the terrain. The third heatmap coordinate is intensity. See
[terrain history](RENDERER.md#terrain-history) for visibility, precedence and
style options. Existing applications keep their display until they opt in.

### Single-view VMTI and display inspection

After the first decoded packet or geographic snapshot, enable geographic
targets independently of registration comparison.

```ts
scene.configureGeoVmti(id, { labels: true, boundaries: true });
const source = scene.getPresentationModel(id);
const display = scene.getEffectivePresentationModel(id);
const availability = scene.getGeoRegistrationBranches(id);
```

In the [terrain demo](HOWTO.md#try-the-examples), select **Single view** and choose
an amendment under **Aircraft telemetry**. Toggle **Show targets** and compare
**Effective display** with **Source snapshot** under **Presentation model**.
Inspect the available and displayed counts under **Branch descriptors**.
Open **Registration events** to see changes as you switch back to **Comparison**.

Native detections remain the default. Use `scene.configureGeoVmti(id, null)`
to resume them in the active view. See [effective presentation and events](RENDERER.md#effective-presentation-and-events)
for the display fields and DOM event payloads.

### Geographic VMTI in Cesium

In the [terrain example](HOWTO.md#try-the-examples), pause and click a truck marker or
a van boundary. Expand **Selection event** to inspect the payload. Target 101
appears in three registrations. Target 202 has only a geographic perimeter.
Toggle classification, confidence, boxes and labels in **VMTI detections**.

After attaching a geographic snapshot, opt in once per platform.

```ts
scene.configureGeoRegistration(id, {
  mode: "all",
  vmti: { enabled: true, centroids: true, boundingBoxes: true, boundaries: true,
          labels: true, classification: true, confidence: false, tooltips: true }
});
```

Supply `onVmtiSelect` in the `Scene` constructor or listen for
`uavmap:vmti-select` on the viewer container. Omit `vmti` on initial setup to
keep native `targetFrame` rendering. Pass `{ vmti: null }` to restore it later.
See [geographic VMTI](RENDERER.md#geographic-vmti) for visibility and selection
behavior.

## Host-managed providers

Use `onManageToken` in the React map editors for host-managed credentials. The `providers` export includes the application editor, credential client and abortable surface adapter. Bind the host with `connectIon` before calling `applySurface`. Supply a per-view endpoint, abort signal and Open Earth installer. Keep token values out of saved drafts. Automatic resolves an explicitly authorized token for Bing and World Terrain or falls back to Open Earth. The host supplies local data, branding artwork, the bounded raster proxy and user consent.

The applications retain synchronized source copies under `src/ion` for compatibility with the published 0.13.0 package. From this checkout, run `node scripts/sync-providers.mjs` to compare them or add `--write` after editing the canonical files. Coordinate the dependency update after publishing a new renderer version.

## Optional Cesium online content

Pass a Cesium ion token with access to the selected assets:

```ts
await scene.configureMap({
  ion: {
    accessToken: "YOUR_CESIUM_ION_TOKEN",
    worldTerrain: true,
    osmBuildings: true,
    bingAerial: true,
    googlePhotorealistic: false, // Optional Google Photorealistic 3D Tiles
  },
});
// Disable online layers and return to the ellipsoid globe:
await scene.configureMap({offline: true});
```

All four options default to off and can be selected independently. Each call
replaces the map configuration. Custom `terrainUrl` and `imageryUrl` take
precedence over the corresponding ion options. `offline: true` suppresses ion
content; the host must ensure any explicit URLs point to local resources.
The viewer disables the evaluation token. Pass authorized credentials per scene. Use a
browser token restricted to the required assets and application URLs; the
renderer does not persist it. Service failures are reported through `onError`
and do not prevent other layers from loading. Cesium credits remain visible.

World Terrain (asset 1), OSM Buildings (96188), and Bing Aerial (2) require
Cesium ion access and applicable asset entitlements. Coverage and resolution
vary by location. Buildings are a visual layer; sensor footprints and target
projection continue to intersect the terrain surface, not building roofs.

`googlePhotorealistic: true` loads Google Photorealistic 3D Tiles (asset
2275207) using the same token. Enable this asset in the user's ion account and
grant the token access. Once loaded, Google hides the visible globe and OSM
buildings to avoid overlapping surfaces; disabling it restores the configured
map. Offline mode disables Google as well. Initialization failure keeps the
configured map visible. Sensor projections still use the existing terrain or
ellipsoid calculations, not Google's mesh; ground overlays can be obscured by
the photorealistic surface. Standard provider credits are retained.

## Public entry points

All subpaths are relative to `@impleotv-pm/uav-map-3d`. The package ships ES
modules and TypeScript declarations.

| Import | Exports and purpose |
| --- | --- |
| Package root | `Scene`, `DecodedGeoResolver`, platform, configuration, geographic model, history and event types, defaults and normalizers for frustum, target and VMTI styles |
| `/geo-core` | Shared decoded geography resolver and types without a viewer or Cesium runtime |
| `/models` | Presets, layered presentation defaults, validation, names and URL resolution without Cesium |
| `/orientation` | `modelOrientation` for Cesium model previews |
| `/react` | `PresentationEditor`, `PresentationPanel`, `GeoRegistrationEditor`, `MapEditor`, `SceneConfigEditor`, lazy `ModelPreview`, validators and props |
| `/styles.css`, `/react/styles.css` | Scene and widget styles, scoped editor styles respectively |
| `/vite` | Node-only `uavMap3dAssets` plugin |
| `/assets/*`, `/package.json` | Model presets, EGM96 geoid data and package metadata |

The host resolves custom model URLs; `modelAssetId` is an opaque host identifier.
The host also owns binary KLV decoding, live/stale state, playback, persistence,
provider selection, offline access policy and user interface. Standard Cesium
credits are retained; any product branding belongs to its host application.
See [RENDERER.md](RENDERER.md) for camera, geometry, units and validity semantics.

## Optional React configuration UI

Install React 18 or 19 in the host application. The root renderer does not import
React; only the `/react` entry requires it. See [REACT.md](REACT.md) for controlled
values, model imports, preview customization, and styling.

## Other bundlers and static hosting

Bundle the JavaScript and stylesheet with your normal application toolchain.
Copy this package's `assets/` contents to `assetBaseUrl`. Copy Cesium's
`Build/Cesium/{Assets,Workers,ThirdParty,Widgets}` folders to `cesiumBaseUrl`, and
copy its `LICENSE.md`, `ThirdParty.json` and `ThirdParty.extra.json` there too.
Serve JS, CSS, JSON and WASM with their corresponding content types. URLs must
end with `/`; all resources can be hosted locally. No ion account or CDN is
required. Offline hosts must supply local imagery/terrain or leave them unset.

## Development and verification

After `npm ci`, use `npm run sample` for local development. See the
[example walkthrough](HOWTO.md#try-the-examples) for the native scene,
georegistration and terrain example, and React preview.

```sh
npm test
npm run typecheck
npm run sample:build
npm run verify:package
```

`verify:package` installs the archive into an isolated consumer under `.cache/`.
It checks the bundled guides, skill links, TypeScript examples, public imports
and emitted resources. It builds the renderer samples without React, then adds
React and builds the editor examples. Use `npm run sample:preview` to serve the
production sample build.

The shared resolver is checked in so standalone builds work. When developing
alongside `uav-map`, run `npm run geo:check` to compare against the sibling
checkout. Edit the upstream `packages/uav-map-control/src/geo-core` sources,
then run `npm run geo:sync` here and review the generated changes. Both commands
accept an alternative source directory after `--`.

## Release

See [release setup](HOWTO.md#release) for credentials and preview commands.

Use Conventional Commits for new changes.

- `feat: add terrain mode` → minor release, under Features.
- `fix: correct camera heading` → patch release, under Bug Fixes.
- `chore: update tooling` → Maintenance entry, with no release on its own.
- `feat!: change scene API` or a `BREAKING CHANGE:` footer → major release.

Scopes such as `fix(camera): ...` are supported. Documentation, refactoring,
tests, build and CI changes are also listed without triggering a version bump.
The highest applicable bump wins. Nonconventional messages are omitted unless
they carry a recognized breaking-change footer. Existing historical entries
are preserved. For a maintenance-only release or an explicit override, use
`make release VERSION=patch` or specify an explicit next version.

The preview shows the version, grouped notes and planned commands without
changing files or publishing; it uses local history, so fetch tags first if
needed. The release requires a clean working tree, updates the package version,
lockfile and [CHANGELOG.md](CHANGELOG.md), then runs tests, type checks and
packed-consumer verification. After validation it commits the release, creates
`v<version>`, pushes the branch and tags atomically, publishes to GitHub Packages,
and creates a GitHub release.
The package tarball and full changelog are attached, and the changelog is included
inside the package. GitHub release notes use the generated entry. No version is
released automatically when there are only maintenance changes.

If a release fails, inspect the local commit/tag, GitHub draft and published
package version before retrying;
do not move a published tag. See release-it's
[recovery options](https://github.com/release-it/release-it/blob/main/docs/github-releases.md#update-the-latest-release)
for completing an existing release without incrementing again.

Without Make, use `npm run release` or `npm run release -- --preview`, optionally
adding a version/bump argument. Consumers can use a semver range from GitHub
Packages and commit their generated lockfiles. Source uses
`UNLICENSED` metadata; asset/dependency notices are in [NOTICE.md](NOTICE.md).

## VMTI source selection

Call `scene.setVmtiSourceControlEnabled(true)` to enable the compact built-in
selector. The sample mounts the same control in a custom toolbar. Choose
Root, a detector from an ST 0601 amendment, or All sources. The initial
selection is Root. The selector appears when amendments are discovered.

Use `scene.setVmtiSourceTheme('light')` or `scene.setVmtiSourceTheme('dark')` to style both VMTI pickers without resetting the selection. Pass a palette such as `{mode: 'light', surface: '#f5f7fa', text: '#202d3b', input: '#ffffff', border: '#8497a8'}` for custom colors. Omit the argument to inherit the host `--uav3d-*` theme variables, with dark defaults.

See [VMTI source integration](INTEGRATION.md#vmti-source-integration) for
decoded packets, normalized target frames and synchronization with Leaflet.

## Video projection

Open [the video sample](https://github.com/impleotv/uav-map-3d/blob/v0.10.0/sample/video.html) at `/video.html` with `npm run sample`.
It draws a moving numbered grid from a canvas. Zoom to see the requested image
size change. See [Video overlay](RENDERER.md#video-overlay) for provider integration.
