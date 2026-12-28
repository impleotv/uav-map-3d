import {
  Viewer, Color, Cartesian3, buildModuleUrl, EllipsoidTerrainProvider, CesiumTerrainProvider,
  GeographicTilingScheme, WebMercatorTilingScheme, UrlTemplateImageryProvider, Cesium3DTileset,
  Ion, IonResource, IonImageryProvider, IonWorldImageryStyle,
} from "cesium";
import { readGeoidGrid } from "./geoid.mjs";
import type { GroundPosition, MapConfig, SceneOptions } from "./types.js";

export type EnvironmentOptions = Pick<SceneOptions, "assetBaseUrl" | "cesiumBaseUrl" | "onError">;

/** Shared provider lifecycle. Each view owns its primitives, credentials and generation. */
export abstract class CesiumEnvironment<T extends EnvironmentOptions> {
  readonly viewer: Viewer;
  protected destroyed = false;
  protected geoid: ((lat: number, lon: number) => number) | null = null;
  private mapGeneration = 0;
  private osmBuildings?: Cesium3DTileset;
  googlePhotorealistic?: Cesium3DTileset;

  protected constructor(container: HTMLElement, protected readonly options: T, selectionIndicator: boolean) {
    (buildModuleUrl as typeof buildModuleUrl & {setBaseUrl(url: string): void}).setBaseUrl(options.cesiumBaseUrl);
    Ion.defaultAccessToken = "";
    this.viewer = new Viewer(container, {
      baseLayer: false, baseLayerPicker: false, geocoder: false, animation: false,
      timeline: false, homeButton: false, navigationHelpButton: false,
      sceneModePicker: false, fullscreenButton: false, selectionIndicator,
      infoBox: false, requestRenderMode: true, maximumRenderTimeChange: Infinity,
      terrainProvider: new EllipsoidTerrainProvider(), shouldAnimate: false,
    });
    this.viewer.scene.globe.depthTestAgainstTerrain = true;
    this.viewer.scene.globe.baseColor = Color.fromCssColorString("#273f4b");
    this.viewer.scene.renderError.addEventListener((_scene, error) => this.error(`3D rendering failed: ${error.message}`));
    void fetch(new URL("geoid/egm96_15.gtx", options.assetBaseUrl)).then(r => {
      if (!r.ok) throw new Error("Geoid grid unavailable");
      return r.arrayBuffer();
    }).then(buffer => {
      if (this.destroyed) return;
      this.geoid = readGeoidGrid(buffer);
      this.geoidReady();
    }).catch(error => this.error(error.message + ". MSL positions cannot be displayed accurately."));
  }

  protected error(message: string) { if (!this.destroyed) this.options.onError?.(message); }
  protected abstract geoidReady(): void;
  protected abstract refreshSurface(): void;

  protected worldPosition(p: GroundPosition | null): Cartesian3 | undefined {
    if (!p || typeof p.height!=="number" || ![p.latitude,p.longitude,p.height].every(Number.isFinite) || Math.abs(p.latitude)>90 || Math.abs(p.longitude)>180) return;
    if (p.reference === "msl" && !this.geoid) return;
    const height = p.height + (p.reference === "msl" ? this.geoid!(p.latitude,p.longitude) : 0);
    return Cartesian3.fromDegrees(p.longitude,p.latitude,height);
  }

  async configureMap(config: MapConfig) {
    if (this.destroyed) return;
    const generation = ++this.mapGeneration;
    const current = () => !this.destroyed && generation === this.mapGeneration;
    const refresh = () => {
      this.refreshSurface();
      this.viewer.scene.requestRender();
    };
    // Each call replaces the configuration. Remove online content immediately,
    // including when switching offline while an earlier load is still pending.
    if (this.osmBuildings) this.viewer.scene.primitives.remove(this.osmBuildings);
    this.osmBuildings = undefined;
    if (this.googlePhotorealistic) this.viewer.scene.primitives.remove(this.googlePhotorealistic);
    this.googlePhotorealistic = undefined;
    this.viewer.scene.globe.show = true;
    this.viewer.terrainProvider = new EllipsoidTerrainProvider();
    this.viewer.imageryLayers.removeAll();
    refresh();
    const ion = config.offline ? undefined : config.ion;
    const accessToken = ion?.accessToken?.trim();
    const requested = ion && (ion.worldTerrain || ion.osmBuildings || ion.bingAerial || ion.googlePhotorealistic);
    if (requested && !accessToken) this.error("A Cesium ion access token is required for online map content.");
    const online = accessToken ? ion : undefined;
    const report = (message: string) => { if (current()) this.error(message); };
    // Keep independent services usable if another service is unavailable.
    await Promise.all([
      (async () => {
        try {
          const url = config.terrainUrl || (online?.worldTerrain
            ? await IonResource.fromAssetId(1, {accessToken}) : undefined);
          if (!url || !current()) return;
          const terrain = await CesiumTerrainProvider.fromUrl(url);
          if (!current()) return;
          terrain.errorEvent.addEventListener(() => report("Terrain tile unavailable."));
          this.viewer.terrainProvider = terrain;
          refresh();
        } catch { report("Terrain could not load. Check the URL or ion token and asset access. Using the ellipsoid globe."); }
      })(),
      (async () => {
        try {
          const provider = config.imageryUrl
            ? new UrlTemplateImageryProvider({url:config.imageryScheme==="tms" ? config.imageryUrl.replaceAll("{y}","{reverseY}") : config.imageryUrl,credit:config.imageryAttribution,maximumLevel:config.imageryMaxLevel??19,
              tilingScheme:config.imageryProjection==="geographic"?new GeographicTilingScheme():new WebMercatorTilingScheme()})
            : online?.bingAerial ? await IonImageryProvider.fromAssetId(IonWorldImageryStyle.AERIAL, {accessToken}) : undefined;
          if (!provider || !current()) return;
          if (provider.credit) provider.credit.showOnScreen = true;
          if (online?.bingAerial && !config.imageryUrl && provider.getTileCredits) {
            const tileCredits = provider.getTileCredits.bind(provider);
            provider.getTileCredits = (x,y,z) => {
              const credits = tileCredits(x,y,z);
              for (const credit of credits ?? []) credit.showOnScreen = true;
              return credits;
            };
          }
          provider.errorEvent.addEventListener(() => report("Imagery tile unavailable."));
          this.viewer.imageryLayers.addImageryProvider(provider);
          this.viewer.scene.requestRender();
        } catch { report("Imagery could not load. Check the URL or ion token and asset access."); }
      })(),
      (async () => {
        if (!online?.osmBuildings) return;
        try {
          const resource = await IonResource.fromAssetId(96188, {accessToken});
          if (!current()) return;
          const buildings = await Cesium3DTileset.fromUrl(resource,{showCreditsOnScreen:true});
          if (!current()) { buildings.destroy(); return; }
          buildings.tileFailed.addEventListener(() => report("OSM Buildings tile unavailable."));
          this.osmBuildings = this.viewer.scene.primitives.add(buildings);
          buildings.show = !this.googlePhotorealistic;
          this.viewer.scene.requestRender();
        } catch { report("OSM Buildings could not load. Check the ion token and asset access."); }
      })(),
      (async () => {
        if (!online?.googlePhotorealistic) return;
        try {
          // Resolve with this scene's token; the convenience factory uses a
          // global token/cache. The viewer has no geocoder.
          const resource = await IonResource.fromAssetId(2275207, {accessToken});
          if (!current()) return;
          const tiles = await Cesium3DTileset.fromUrl(resource, {enableCollision:true,showCreditsOnScreen:true});
          if (!current()) { tiles.destroy(); return; }
          tiles.tileFailed.addEventListener(() => report("Google Photorealistic 3D tile unavailable."));
          this.googlePhotorealistic = this.viewer.scene.primitives.add(tiles);
          // Google includes its own ground mesh. Preserve the globe object
          // for existing geometry calculations and later map restoration.
          this.viewer.scene.globe.show = false;
          if (this.osmBuildings) this.osmBuildings.show = false;
          this.viewer.scene.requestRender();
        } catch { report("Google Photorealistic 3D Tiles could not load. Enable the Google asset in Cesium ion and check your token's access. Keeping the configured map."); }
      })(),
    ]);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    ++this.mapGeneration;
    this.viewer.destroy();
  }
}
