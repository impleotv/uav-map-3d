/** @type {Readonly<import("./types.js").VmtiStyle>} */
export const defaultVmtiStyle = Object.freeze({
  reportedColor: "#52e08a",
  estimatedColor: "#ffc04d",
  width: 2,
  markerSize: 7,
});

/** @param {Partial<import("./types.js").VmtiStyle>} [value]
 * @returns {import("./types.js").VmtiStyle} */
export function normalizeVmtiStyle(value) {
  const style = {...defaultVmtiStyle, ...value};
  const {reportedColor, estimatedColor, width, markerSize} = style;
  if (![reportedColor, estimatedColor].every(color => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color))) {
    throw new Error("VMTI colors must be six-digit hex colors.");
  }
  if (!Number.isFinite(width) || width < 0.5 || width > 10) {
    throw new Error("VMTI line thickness must be between 0.5 and 10 pixels.");
  }
  if (!Number.isFinite(markerSize) || markerSize < 3 || markerSize > 24) {
    throw new Error("VMTI marker size must be between 3 and 24 pixels.");
  }
  return style;
}
