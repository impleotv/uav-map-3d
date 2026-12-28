// Cesium 1.148 also caches rejected ion imagery endpoint promises. A retry
// or restored override must be able to request the same endpoint again.
// Keep successful Bing sessions and never evict a newer request.
export function releaseFailedEndpoints(Provider) {
  const cache = Provider?._endpointCache;
  for (const [key, request] of Object.entries(cache ?? {})) {
    request?.catch?.(() => {
      if (cache[key] === request) delete cache[key];
    });
  }
}
