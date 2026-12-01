export const DEFAULT_SITE_LAT = 40.584;
export const DEFAULT_SITE_LON = 67.351;

/**
 * Parses a geographic coordinate input string accepting both '.' and ',' decimal separators.
 * Returns null if the input is incomplete, non-numeric, or outside [min, max].
 */
export function parseCoordinateInput(raw: string, min: number, max: number): number | null {
  const normalized = raw.trim().replace(/,/g, ".");
  if (!normalized || normalized === "-" || normalized === "." || normalized === "-.") {
    return null;
  }
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < min || value > max) {
    return null;
  }
  return value;
}

export function formatCoordinateValue(value: number): string {
  return Number.isFinite(value) ? String(Number(value.toFixed(6))) : "";
}
