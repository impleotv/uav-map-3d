# Pilot View

Use `PilotView` for a synthetic view from the aircraft. It uses platform
attitude and a fixed camera mount. For a payload camera driven by sensor
angles and field of view, use the [map's sensor mode](platforms-and-targets.md).

## Mount one viewer per surface

Follow [Setup](setup.md) for asset hosting and the Cesium peer. Mount in a
sized browser element. The host selects the source, labels the view as
synthetic and controls the playback clock.

```ts
import type {MapConfig} from "@impleotv-pm/uav-map-3d";
import {PilotView, type PilotSample} from "@impleotv-pm/uav-map-3d/pilot";
import "@impleotv-pm/uav-map-3d/styles.css";

export function mountPilot(host: HTMLElement, base: string, map: MapConfig) {
  const view = new PilotView(host, {
    assetBaseUrl: new URL("scene/", base).href,
    cesiumBaseUrl: new URL("cesium/", base).href,
    onError: console.error,
    config: {hud: {template: "minimal"}},
  });
  void view.configureMap(map).catch(console.error);
  const observer = new ResizeObserver(() => view.resize());
  observer.observe(host);
  return {
    view,
    present(sample: PilotSample | null) {
      if (sample) view.setSample(sample);
      else view.resetSource();
    },
    dispose() {
      observer.disconnect();
      view.destroy();
    },
  };
}
```

Pass an absolute deployment base ending in `/`. Share the saved map
configuration across open viewers. Each owns its own providers. Call
`configureMap` only for provider changes. Apply [pilot settings](react.md#pilot-settings)
with `configure` and temporary magnification with `setZoom` (1 resets it).

## Bind the selected sample

- Resolve follow or lock before sending a complete `PilotSample`. Give each
  live stream and PID a unique `id`, change `generation` on restart, and
  preserve the timestamp as a string or `null`. Send other aircraft with
  `setTraffic` after the selected sample.
- Supply latitude, longitude and true heading in degrees, pitch positive
  nose up and roll positive right wing down. Heights are meters. Specify
  `reference: "msl"` for MSL and verify the EGM96 grid loads. Use `null`
  for missing position or attitude. A zero coordinate or angle can be valid.
- Choose `timing: "display"` for interpolated frames or `"raw"` for sparse
  measurements. Use `paused` for paused or stepped frames, `discontinuity`
  after a seek, loop or rate change, and `stale` to freeze the last pose
  and hide instruments. Reset the source when the platform expires.
- Send fresh reported values in `motion` and synchronized estimates in
  `calculatedMotion`, all in m/s. Reset host estimates on discontinuities.
  Keep north and east velocity together and use positive vertical speed
  for climb. Auto mode can fill gaps in ground and vertical speed. The HUD
  marks estimates with ≈. IAS and TAS require reported values.

## Check the handoff

Switch from picture-in-picture to a separate window during playback and
while paused. Restore the selected source, zoom and current sample. Suspend
hidden viewers and resume them when visible. Stop subscriptions before
disposal. Check the smallest viewport with live provider credits. Keep the
links clear of instruments and exclude them from drag and resize gestures.
