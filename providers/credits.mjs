// Cesium assigns Bing a logo credit and computes the other credits by tile.
// Preserve its attribution regions and links, and keep them on screen.
const prepared = new WeakSet();
export function showImageryCredits(imagery) {
  if (!imagery || prepared.has(imagery)) return;
  prepared.add(imagery);
  if (imagery.credit) imagery.credit.showOnScreen = true;
  if (!imagery.getTileCredits) return;
  const get = imagery.getTileCredits.bind(imagery);
  imagery.getTileCredits = (...args) => {
    const credits = get(...args);
    for (const credit of credits || []) credit.showOnScreen = true;
    return credits;
  };
}
