---
name: uav-map-3d
description: Integrate @impleotv-pm/uav-map-3d in browser applications. Use for Cesium UAV scenes, Pilot View, aircraft HUDs, picture-in-picture, normalized telemetry, decoded KLV and amendments, geographic snapshots, terrain footprints, georegistration comparison and diagnostics, VMTI selection, flight paths, coverage, heatmaps, map providers and React configuration editors.
---

# UAV Map 3D integration

Build with the library's public package exports. The host owns binary decoding,
Report-on-Change reconstruction, source lifetimes, playback, synchronization,
persistence, file selection and asset URL resolution.

## Check the consumer first

Inspect the application's dependency manifest and lockfile, then the installed
`@impleotv-pm/uav-map-3d/package.json` and public declarations. Match Cesium to
the installed package's peer dependency and keep one Cesium instance. React is
optional and is needed only for the `/react` entry.

This skill follows the source revision with which it ships. A GitHub installation
can be newer than the consumer's library. Prefer the skill bundled with the
installed package when versions differ. Local snapshots can share a package
version, so also check the locked Git revision/archive and actual exports. Do not
assume a planned release exists or upgrade dependencies without the user's intent.

## Choose the relevant reference

- For dependencies, asset deployment, scene creation, and teardown, read
  [Setup](references/setup.md).
- For normalized telemetry, coordinates, footprints, camera modes, and detections,
  read [Platforms and targets](references/platforms-and-targets.md).
- For an aircraft camera, flight instruments, motion estimates or switching
  between picture-in-picture and a window, read [Pilot View](references/pilot.md).
- For decoded KLV, amendments, snapshots, comparison, diagnostics, geographic
  VMTI and events, read [Geography](references/geography.md).
- For terrain paths, historical footprints and heatmaps, read
  [History](references/history.md).
- For terrain, imagery, ion content, and offline behavior, read
  [Map configuration](references/map-configuration.md).
- For controlled configuration forms, light/dark themes, and model previews, read
  [React integration](references/react.md).

Read only the references needed for the task. Their examples use public imports
and require no library source checkout or other installed skills.

## Integration workflow

1. Reuse the host's framework, bundler, dependency pins, and data adapters.
2. Configure asset hosting and a nonzero scene container before constructing a
   `Scene` or `PilotView` in the browser. Preserve stylesheet imports.
3. Feed `PilotView.setSample` the selected aircraft pose. For a map, choose
   the data path per platform. Use `upsertPlatforms` for native
   telemetry, `updatePlatformData` for decoded fields, or attach a version 1
   snapshot to an existing platform with `setPresentationModel`. Configure
   layers after creation. Preserve partial updates and expire data explicitly.
4. Keep update, removal, selection, settings, and teardown operations explicit.
   Route renderer errors to the host's existing error display.
5. Verify the consumer's typecheck and production build. In a browser, check
   assets load under its deployment base, updates render, explicit removal works,
   and unmounting releases the viewer. For offline use, inspect network requests.

Use installed declarations as the authority. Avoid private source imports or
copying renderer implementations. Verify a source change resets selections,
target clicks reach the host once and history toggles preserve live geometry.
