import {
  buildModuleUrl,
  Credit,
  CreditDisplay,
  EllipsoidTerrainProvider,
  Ion,
  IonImageryProvider,
  TileMapServiceImageryProvider,
} from "cesium";
import { releaseFailedEndpoints } from "./retry.mjs";
import { showImageryCredits } from "./credits.mjs";
import { effectiveToken, notice, promptIon, watchIon } from "./client.mjs";

Ion.defaultAccessToken = "";

function local(url) {
  if (!url) return "";
  try {
    const { hostname: h, protocol, origin } = new URL(url, location.href);
    if (
      /^https?:$/.test(protocol) &&
      (origin === location.origin ||
        h === "localhost" ||
        h === "[::1]" ||
        h.endsWith(".local") ||
        /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(h))
    )
      return url;
  } catch {
    /* Unusable local URL */
  }
  return "";
}

function brand(viewer) {
  if (!viewer?.creditDisplay) return;
  CreditDisplay.cesiumCredit = undefined;
  const container = viewer.creditDisplay.container;
  if (!container.querySelector(".stview-map-logo")) {
    const logo = document.createElement("img");
    logo.src = new URL("scene/impleo-logo.png", document.baseURI).href;
    logo.alt = "Impleo";
    logo.className = "stview-map-logo";
    container.prepend(logo);
  }
  container.classList.add("impleo-credits");
}

// One lifetime per map preference, one abortable attempt per credential revision.
// A transport error must never resolve a different account.
export async function applySurface(instance, map, endpoint, signal, installEarth) {
  if (signal.aborted) return;
  const { viewer } = instance;
  brand(viewer);
  const google = !!map.ion?.googlePhotorealistic;
  const automatic = !google && map.imageryMode === "auto";
  const earth = !google && (map.openEarth || map.imageryMode === "earth");
  const bing = !google && (automatic || map.imageryMode === "bing");
  const primary = google || bing;
  const wanted = primary || (!earth && (map.ion?.worldTerrain || map.ion?.osmBuildings));
  let current;
  signal.addEventListener(
    "abort",
    () => {
      current?.abort();
      document.getElementById("ion-notice")?.remove();
    },
    { once: true },
  );
  const retry = () =>
    void run().catch(() => {
      if (!signal.aborted) notice("Map unavailable.", retry);
    });
  const offline = () =>
    void run("local").catch(() => {
      if (!signal.aborted) notice("Local map unavailable.", retry);
    });
  async function run(force) {
    if (signal.aborted) return;
    current?.abort();
    const attempt = (current = new AbortController());
    if (!force) document.getElementById("ion-notice")?.remove();
    const stopped = () => attempt.signal.aborted || viewer?.isDestroyed?.();
    const warn = (text) => {
      if (!stopped()) notice(text, retry, offline);
    };
    const clear = () => instance.configureMap({ offline: true });
    await clear();
    if (stopped()) return;
    if (force === "local" || map.offline || navigator.onLine === false) {
      const grid = map.localGrid || map;
      const imageryUrl = local(map.localImageryUrl || (map.imageryMode === "custom" && map.imageryUrl));
      const terrainUrl = local(map.terrainUrl);
      if (imageryUrl || terrainUrl)
        await instance.configureMap({ ...grid, offline: true, imageryUrl, terrainUrl, ion: undefined });
      if (!stopped() && viewer?.imageryLayers) {
        const overview = await TileMapServiceImageryProvider.fromUrl(
          buildModuleUrl("Assets/Textures/NaturalEarthII"),
          { credit: new Credit("Natural Earth", true) },
        );
        if (!stopped()) viewer.imageryLayers.addImageryProvider(overview, 0);
      }
      return;
    }
    async function open() {
      if (stopped()) return;
      try {
        await clear();
        if (stopped()) return;
        await installEarth(
          viewer,
          {
            ...endpoint(),
            missing: () => {
              if (stopped()) return;
              warn("Open Earth coverage unavailable. Using local data and the bundled overview.");
              offline();
            },
          },
          attempt.signal,
        );
      } catch {
        if (stopped()) return;
        warn("Open Earth unavailable. Using local data and the bundled overview.");
        offline();
      }
    }
    if (force === "earth") return open();
    let accessToken = "";
    try {
      if (wanted) accessToken = await effectiveToken();
      if (stopped()) return;
      if (wanted && !accessToken) void promptIon(!automatic, offline, attempt.signal);
    } catch {
      warn("Credential unavailable. Using token-free layers.");
    }
    if (stopped()) return;
    if (earth || (primary && !accessToken)) return open();
    const ion = accessToken
      ? {
          accessToken,
          bingAerial: bing,
          googlePhotorealistic: google,
          worldTerrain: !google && (automatic || !!map.ion?.worldTerrain),
          osmBuildings: !google && !!map.ion?.osmBuildings,
        }
      : undefined;
    const fail = () => {
      if (bing) releaseFailedEndpoints(IonImageryProvider);
      if (stopped()) return;
      warn("Map provider unavailable. Using Open Earth.");
      void run("earth").catch(offline);
    };
    try {
      await instance.configureMap({
        ...map,
        ion,
        imageryUrl: primary ? "" : map.imageryUrl,
        terrainUrl: automatic || google ? "" : map.terrainUrl,
      });
      if (stopped() || !viewer?.imageryLayers) return;
      const imagery = viewer.imageryLayers.length ? viewer.imageryLayers.get(0).imageryProvider : undefined;
      if (bing || map.imageryAttribution) showImageryCredits(imagery);
      const tiles = instance.googlePhotorealistic;
      if (tiles) tiles.showCreditsOnScreen = true;
      if (instance.osmBuildings) instance.osmBuildings.showCreditsOnScreen = true;
      if ((google && !tiles) || (!google && !imagery)) return fail();
      if (ion?.worldTerrain && viewer.terrainProvider instanceof EllipsoidTerrainProvider)
        warn("Terrain unavailable. Keeping imagery with the ellipsoid.");
      if (ion?.osmBuildings && !instance.osmBuildings) warn("Buildings unavailable. Keeping imagery and terrain.");
      let errors = [];
      const remove = (tiles?.tileFailed || imagery?.errorEvent)?.addEventListener((error) => {
        const now = Date.now();
        errors = errors.filter((t) => now - t < 8000);
        errors.push(now);
        if ([401, 403].includes(error?.error?.statusCode) || errors.length >= 6) queueMicrotask(fail);
      });
      if (remove) attempt.signal.addEventListener("abort", remove, { once: true });
    } catch {
      fail();
    }
  }
  if (!map.offline && wanted) watchIon(retry, signal);
  if (!map.offline) {
    window.addEventListener("offline", offline);
    signal.addEventListener("abort", () => window.removeEventListener("offline", offline), { once: true });
  }
  await run();
}
