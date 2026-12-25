import {
  Color,
  CustomHeightmapTerrainProvider,
  GeographicTilingScheme,
  Rectangle,
  SingleTileImageryProvider,
  type Viewer,
} from "cesium";

// Shared, deterministic offline test site. Distances in km in a small local patch.
const rectangle = Rectangle.fromDegrees(6.76, 46.16, 7.44, 46.64);
const scale = 180 / Math.PI;
const xy = (lon: number, lat: number) => [(lon * scale - 7.1) * 77, (lat * scale - 46.4) * 111];
const river = (y: number) => 1.25 * Math.sin(y * 0.67) + 0.4 * Math.sin(y * 1.35);
function hash(i: number, j: number) {
  const n = Math.imul(i, 73856093) ^ Math.imul(j, 19349663);
  return (Math.imul(n ^ (n >>> 13), 1274126177) >>> 0) / 4294967296;
}

function noise(x: number, y: number) {
  const i = Math.floor(x),
    j = Math.floor(y);
  let u = x - i,
    v = y - j;
  u = u * u * (3 - 2 * u);
  v = v * v * (3 - 2 * v);
  return (
    (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) +
    (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v
  );
}

function height(x: number, y: number) {
  const edge = Math.max(Math.abs(x), Math.abs(y));
  if (edge > 25) return 0;
  const fade = Math.min(1, (25 - edge) / 5);
  const d = Math.max(0, Math.abs(x - river(y)) - 0.35);
  const valley = Math.min(1, d * 0.22 + Math.max(0, y - 11) * 0.15);
  const warp = noise(x * 0.87, y * 0.87);
  let ridges = 0,
    frequency = 0.22,
    amplitude = 1020;
  for (let i = 0; i < 6; i++) {
    const r = 1 - Math.abs(noise((x + warp) * frequency, (y + warp * 0.4) * frequency) * 2 - 1);
    ridges += amplitude * r * r;
    frequency *= 2.13;
    amplitude *= 0.49;
  }
  return (
    fade * (240 + Math.min(d * 35, 55) + valley * valley * (450 + ridges + 600 * noise(x * 0.15, y * 0.19)))
  );
}

// Make a relief chart from the same elevation function used for Cesium's mesh.
export async function loadRelief(viewers: Viewer[]) {
  const canvas = document.createElement("canvas");
  const size = 2048,
    ctx = canvas.getContext("2d")!;
  canvas.width = canvas.height = size;
  const pixels = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++)
      heights[j * size + i] = height((i / size - 0.5) * 52.36, (0.5 - j / size) * 53.28);
  const colors = [
    [0, 85, 121, 84],
    [300, 139, 162, 105],
    [500, 82, 121, 83],
    [1050, 54, 87, 68],
    [1550, 101, 122, 99],
    [1900, 132, 134, 120],
    [2450, 151, 150, 143],
    [2650, 218, 224, 226],
    [3100, 248, 248, 245],
  ];
  let seed = 11;
  for (let j = 0; j < size; j++) {
    const y = (0.5 - j / size) * 53.28;
    for (let i = 0; i < size; i++) {
      const k = j * size + i,
        x = (i / size - 0.5) * 52.36,
        elevation = heights[k];
      const water = y < 12 && Math.abs(x - river(y)) < 0.14 + 0.055 * Math.sin(y * 2);
      const a =
        elevation >= colors.at(-1)![0]
          ? colors.length - 1
          : Math.max(
              1,
              colors.findIndex((c) => c[0] >= elevation),
            );
      const low = colors[a - 1],
        high = colors[a],
        f = (elevation - low[0]) / (high[0] - low[0]);
      const slope = (heights[k + 1] ?? elevation) + (heights[k + size] ?? elevation) - 2 * elevation;
      seed = (seed * 16807) % 2147483647;
      const grain = (seed / 2147483647 - 0.5) * 18;
      const fields = hash(Math.floor(x * 4.1 + y), Math.floor(y * 3.5 - x)) - 0.5;
      const light = 1 + 0.38 * Math.tanh(slope / 32) + (elevation < 310 ? fields * 0.48 : 0);
      for (let n = 0; n < 3; n++) {
        const land = (low[n + 1] + f * (high[n + 1] - low[n + 1])) * light + grain;
        pixels.data[k * 4 + n] = water ? [44, 124, 149][n] + grain * 0.28 : land;
      }
      pixels.data[k * 4 + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!)));
  const url = URL.createObjectURL(blob);
  const scheme = new GeographicTilingScheme();
  try {
    await Promise.all(
      viewers.map(async (viewer) => {
        const provider = await SingleTileImageryProvider.fromUrl(url, {rectangle});
        if (viewer.isDestroyed()) return;
        viewer.scene.globe.baseColor = Color.fromCssColorString("#526f70");
        viewer.imageryLayers.addImageryProvider(provider);
        viewer.terrainProvider = new CustomHeightmapTerrainProvider({
          tilingScheme: scheme,
          width: 33,
          height: 33,
          callback: (x, y, l) => {
            const tile = scheme.tileXYToRectangle(x, y, l);
            const values = new Float32Array(33 * 33);
            if (Rectangle.intersection(tile, rectangle)) {
              for (let j = 0; j <= 32; j++)
                for (let i = 0; i <= 32; i++) {
                  const [east, north] = xy(
                    tile.west + (i * tile.width) / 32,
                    tile.north - (j * tile.height) / 32,
                  );
                  values[j * 33 + i] = height(east, north);
                }
            }
            return values;
          },
        });
        viewer.scene.requestRender();
      }),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
