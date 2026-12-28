# Changelog

## [0.14.0](https://github.com/impleotv/uav-map-3d/compare/v0.13.0...v0.14.0) (2026-12-28)

### Features

* Support host-managed Cesium credentials, fallback layers and attribution ([963ee55](https://github.com/impleotv/uav-map-3d/commit/963ee5599cb7a5b11ba63ed7cea73c3389af7d48))

## [0.13.0](https://github.com/impleotv/uav-map-3d/compare/v0.12.0...v0.13.0) (2026-12-26)

### Features

* Add Cesium Pilot View with a configurable flight HUD and optimize map picking ([6ce828c](https://github.com/impleotv/uav-map-3d/commit/6ce828c68d19d7ac30189207570811323c3e8baa))

### Documentation

* cover Pilot View playback, HUD settings and credit sizing in the integration guide and skill ([9a929fb](https://github.com/impleotv/uav-map-3d/commit/9a929fb41a7cc646a7fffcb8072c51fd3282c6f5))

## [0.12.0](https://github.com/impleotv/uav-map-3d/compare/v0.11.0...v0.12.0) (2026-12-18)

### Features

* Share PTS-driven video rendering and sensor pacing ([de087ee](https://github.com/impleotv/uav-map-3d/commit/de087ee7871b24398427acfa4ea960f5dfb701f2))

## 0.12.0-rc.6

- Add an optional monotonic deadline for coalesced sensor animation callbacks. Other views retain browser timing.

## 0.12.0-rc.5

- Add a six-picture file playback mode and a PTS-based deadline for waiting on geometry. Live defaults are unchanged.

## 0.12.0-rc.4

- Pace up to four ready video frames from original PTS and adapt presentation delay to measured picture and KLV jitter.

## 0.12.0-rc.2

- Share video PTS interpolation, timed sensor poses, image-space detections, bounded presentation and renderer diagnostics.
- Reuse flat-ground video geometry, keep the video outline on the mesh and support opaque draws.



## [0.11.0](https://github.com/impleotv/uav-map-3d/compare/v0.10.0...v0.11.0) (2026-12-16)

### Features

* share video edge feather and presentation controls ([1edb334](https://github.com/impleotv/uav-map-3d/commit/1edb3345effd27925b26c4f66f4b79b364e1d899))

## [0.10.0](https://github.com/impleotv/uav-map-3d/compare/v0.9.1...v0.10.0) (2026-12-16)

### Features

* **video:** project matched frames over reported footprints and signal adaptive image demand ([fb73ceb](https://github.com/impleotv/uav-map-3d/commit/fb73ceb1c64045d2bacfe23c1e6ed2b4f223814d))

## [0.9.1](https://github.com/impleotv/uav-map-3d/compare/v0.9.0...v0.9.1) (2026-12-15)

### Bug Fixes

* **vmti:** inherit toolbar colors and support live selector themes ([37cc950](https://github.com/impleotv/uav-map-3d/commit/37cc95053b28428536d00d23c53a9ad7c50b0058))

## [0.9.0](https://github.com/impleotv/uav-map-3d/compare/v0.8.1...v0.9.0) (2026-12-15)

### Features

* **vmti:** synchronize geographic and projected detector sources per platform ([780f157](https://github.com/impleotv/uav-map-3d/commit/780f1571b52d9718f8e0ae3a96310bbd398b4fea))

## [0.8.1](https://github.com/impleotv/uav-map-3d/compare/v0.8.0...v0.8.1) (2026-12-13)

### Features

* show IDs for projected VMTI targets ([8d55748](https://github.com/impleotv/uav-map-3d/commit/8d55748b586ff30eea619f579a818cde3093fa6b))

## [0.8.0](https://github.com/impleotv/uav-map-3d/compare/v0.7.0...v0.8.0) (2026-12-13)

### Features

* compare terrain registrations, inspect geographic VMTI and display flight history ([54d2885](https://github.com/impleotv/uav-map-3d/commit/54d2885791174174d12f401681b0dcfb8c12a507))

## [0.7.0](https://github.com/impleotv/uav-map-3d/compare/v0.6.0...v0.7.0) (2026-12-11)

### Features

* support Cesium 1.148.1 and per-platform VMTI appearance ([1a4d0af](https://github.com/impleotv/uav-map-3d/commit/1a4d0afec9fb71950b5be7d699a053c80546b01d))

## [0.6.0](https://github.com/impleotv/uav-map-3d/compare/v0.5.0...v0.6.0) (2026-11-11)

### Features

* upgrade supported Cesium version to 1.147 ([eaedfd9](https://github.com/impleotv/uav-map-3d/commit/eaedfd968e016ee8c263c2fda4cd712277d6d5a9))

### Maintenance

* ver0.5.0 ([a116c3b](https://github.com/impleotv/uav-map-3d/commit/a116c3ba2338c69787309d48e1119c07d3a78c4d))

## [0.5.0](https://github.com/impleotv/uav-map-3d/compare/v0.4.1...v0.5.0) (2026-09-30)

### Features

* Add Target presentation ([d2506d7](https://github.com/impleotv/uav-map-3d/commit/d2506d78fec02f1cb2652dcee7759ebf8d3844fa))

### Maintenance

* Update scripts ([a1e735d](https://github.com/impleotv/uav-map-3d/commit/a1e735d3e81acbe053b46f9e909be0f6cf6696f2))
* ver0.4.1 ([ea31883](https://github.com/impleotv/uav-map-3d/commit/ea31883d8cb291bd108f7de506293588abdef939))

## [0.4.1](https://github.com/impleotv/uav-map-3d/compare/v0.4.0...v0.4.1) (2026-09-27)

### Bug Fixes

* support light and dark configuration themes ([f816473](https://github.com/impleotv/uav-map-3d/commit/f816473d28429737f4db9872f52222f8e6bbc8b1))

### Maintenance

* update HOWTO ([3bbcb40](https://github.com/impleotv/uav-map-3d/commit/3bbcb40df77630eab65156b190a40a4994040d78))

### Tests

* provide host theme in packaged skill example ([ecb71de](https://github.com/impleotv/uav-map-3d/commit/ecb71de96d1c886aa646feca37aebda8c1de84bf))

## [0.4.0](https://github.com/impleotv/uav-map-3d/compare/v0.2.0...v0.4.0) (2026-09-27)

### Features

* Add skills ([ca9f342](https://github.com/impleotv/uav-map-3d/commit/ca9f3429d867efd8de52037df1db6ef73f8e48a5))

### Maintenance

* Add ion token ([47918a8](https://github.com/impleotv/uav-map-3d/commit/47918a8a8264471eae4583b24e41b64a70505bb1))

### Documentation

* prepare skills release and preserve release history ([1d5c1c9](https://github.com/impleotv/uav-map-3d/commit/1d5c1c940c3b569575a8abefa7131e9524dab827))

## [0.3.0](https://github.com/impleotv/uav-map-3d/compare/v0.2.0...v0.3.0) (2026-09-26)

### Features

* add optional ion map layers and configuration controls ([6e5fe17](https://github.com/impleotv/uav-map-3d/commit/6e5fe17593457855ae72a1f4abb0b2dce818b8ac))

## [0.2.0](https://github.com/impleotv/uav-map-3d/releases/tag/v0.2.0) - 2026-09-26

- Add reusable React presentation editor and model preview ([231e202](https://github.com/impleotv/uav-map-3d/commit/231e202))

## [0.1.0](https://github.com/impleotv/uav-map-3d/releases/tag/v0.1.0) - 2026-09-26

- Extract framework-neutral UAV 3D renderer and runtime assets ([dd002fd](https://github.com/impleotv/uav-map-3d/commit/dd002fd))
