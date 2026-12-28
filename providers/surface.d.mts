export function applySurface(
  view: unknown,
  map: unknown,
  endpoint: () => unknown,
  signal: AbortSignal,
  installEarth: (viewer: unknown, endpoint: unknown, signal: AbortSignal) => Promise<void>,
): Promise<void>;
