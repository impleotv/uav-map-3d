# Geographic data and comparison

Start with a mounted [Scene](setup.md). Choose one geographic source per
platform. Keep the platform ID stable. Configure display options once per
source lifetime and send subsequent data updates without resetting options.

## Decoded stream

```ts
import type {Scene, VmtiSelectionDetail} from "@impleotv-pm/uav-map-3d";

export function startComparison(scene: Scene, id: string,
                                select: (target: VmtiSelectionDetail) => void) {
  const host = scene.viewer.container;
  const picked = (event: Event) => {
    const detail = (event as CustomEvent<VmtiSelectionDetail>).detail;
    if (detail.platformId === id) select(detail);
  };
  host.addEventListener("uavmap:vmti-select", picked);
  scene.updatePlatformData(id, {
    sourceId: "feed-2",
    klv: {
      23: 32.085, 24: 34.782,
      26: .001, 27: -.001, 28: .001, 29: .001,
      30: -.001, 31: .001, 32: -.001, 33: -.001,
      74: {targets: [{targetId: 101, 10: .0001, 11: .0002, confidence: 87}]},
      101: [{143: "a", 98: {}, 23: 32.086, 24: 34.784,
             74: {targets: [{targetId: 101, 10: .0002, 11: .0001}]}}]
    }
  });
  scene.configureGeoRegistration(id, {
    mode: "all", legend: true, branches: ["a"], frustum: "original",
    vmti: {centroids: true, boundingBoxes: true, boundaries: true,
           labels: true, classification: true, confidence: true, tooltips: true},
    diagnostics: {correspondences: true, correctionVectors: true,
                  measurements: true, uncertainty: true}
  });
  return () => {
    host.removeEventListener("uavmap:vmti-select", picked);
    scene.removePlatform(id);
  };
}
```

The first packet creates the platform. Ground overlays work without an
aircraft. For aircraft motion supply Tags 13–15 and 5–7. Use complete absolute
corners (82–89) or four offset pairs (26–33) relative to a valid center (23–24).

- Use `updatePlatformData(id, {klv: {5: heading}})` for a heading patch.
  Omitted fields persist. Supplied VMTI, amendment, diagnostic and host branch
  collections replace previous values. Clear expired data explicitly, e.g.
  `{klv: {74: null, 101: []}, geoRegistration: {branches: []}}`.
- Tag 101 supports nested and sibling amendments. Automatic corrections require
  Tag 98 and valid changed geography. Use MSIDs or named keys for stable IDs.
  Supply `geoRegistration: {branches: [{id, label, klv}]}` for explicit
  corrections. Host IDs take precedence on collision. Verify reference data
  before setting `inheritedOffsetsValid: true`. Inherited absolute detections
  cannot prove corrected positions.
- `setAmendLS(index)` is scene-wide and uses a zero-based top-level index
  (`-1` for root). It drives telemetry independently during comparison.
  Use stable IDs for geographic selection.
- For viewer-free processing, create a `DecodedGeoResolver` per platform
  lifetime from `@impleotv-pm/uav-map-3d/geo-core`. Call `update(packet)` and
  read `resolve().model`. The host owns binary decoding and expiry.

## Shared snapshot

Upsert the [native platform](platforms-and-targets.md) first. Attach a version 1
`GeoPresentationModel` with the same platform ID using `setPresentationModel`.
It replaces decoded state. A native update alone preserves the snapshot for
the same source lifetime. On expiry call `clearPresentationModel(id)`. Keep
aircraft appearance in the separate `PresentationModel`.

## Display and selection

- Single view defaults to one branch. Use `configureGeoVmti(id, {})` for
  geographic detections independently of comparison. In either view
  `{enabled: false}` hides them and `null` restores native detections.
  Check global `configureTargets`, platform `showVmtiTargets` and source flags.
- Compare only source-visible branches. In All mode `setGeoRegistrationBranch`
  focuses a branch. Use `configureGeoRegistration(id, {mode: "corrected"})`
  to isolate it. Pass `null` to restore single-view options.
- Supply per-branch diagnostics for points and uncertainty. Inspect
  `getGeoRegistrationDiagnostics(id)`. Do not invent missing correspondences.
- Read `getPresentationModel` for input, `getEffectivePresentationModel` for
  display and `getGeoRegistrationBranches` for source visibility, shown layers,
  selection and target counts. Refresh controls on `uavmap:georegistration-change`
  and `uavmap:georegistration-branches`. Coordinate motion alone can be silent.
- Key selections by platform and branch plus `targetId` for VMTI or `id` for
  `uavmap:correspondence-select`. Use DOM events or the corresponding scene
  callbacks (`onVmtiSelect`, `onCorrespondenceSelect`) once per action.
  Remove host listeners on teardown. See also [React](react.md) and [history](history.md).
