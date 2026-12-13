# Flight history over terrain

Use on any registered platform, including [native](platforms-and-targets.md)
and [decoded or snapshot-backed](geography.md) platforms. The host samples
telemetry, chooses a time window and supplies complete replacement collections.
Updating live geography never appends to history.

```ts
import type { Scene, PlatformHistoryUpdate } from "@impleotv-pm/uav-map-3d";

export function loadHistory(scene: Scene, id: string) {
  const samples: PlatformHistoryUpdate = {
    path: [[32.09, 34.78, 1000], [32.091, 34.781, 1010]],
    altitudeReference: "ellipsoid",
    areas: [[32.084, 34.781], [32.086, 34.781], [32.086, 34.783], [32.084, 34.783]],
    heatmap: [[32.085, 34.782, 0.8], [32.0851, 34.782, 0.6]]
  };
  scene.updatePlatformHistory(id, samples);
  scene.configureHistory(id, {
    path: true, areas: true, heatmap: true,
    heatmapStyle: {radiusMeters: 75, max: 1, opacity: 0.7}
  });
  return (show: boolean) => scene.configureHistory(id, {areas: show});
}
```

- Use latitude, longitude in degrees. The third path or coverage value is
  altitude in meters. The third heatmap value is nonnegative intensity.
  Drawings follow the terrain. Supply at least two path vertices and at
  least three distinct vertices per nonzero-area ring.
- For snapshot data alone, enable with `configureHistory(id, {})` to inherit
  source flags. Patch one visibility switch at a time. An explicit
  `undefined` restores inheritance. Use `configureHistory(id, null)` to
  disable all history and reset options while retaining samples.
- Replace one collection with `updatePlatformPath`, `updatePlatformArea` or
  `updatePlatformHeatmap`. In a combined patch, omitted collections persist.
  Direct data takes precedence over snapshots. An empty array keeps a layer
  empty across frames. A null collection releases that override.
  `clearPlatformHistory(id)` sets all three to empty arrays.
- Refresh controls after writes with `getHistoryOptions` and
  `getPlatformHistory`. Test that hiding coverage preserves the path,
  heatmap, live overlays and camera. Changing source or generation, removing
  the platform or destroying the scene releases the history.
