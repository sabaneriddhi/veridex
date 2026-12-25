/** The map's size in its own units. Everything on it is measured in these. */
export const MAP = { width: 975, height: 610 };
export type XY = { x: number; y: number };

const RAD = Math.PI / 180;

/** Albers equal-area projection: areas keep their true proportions. Angles are in degrees. */
function albers(meridian: number, origin: number, south: number, north: number, scale: number, at: XY) {
  const n = (Math.sin(south * RAD) + Math.sin(north * RAD)) / 2;
  const c = Math.cos(south * RAD) ** 2 + 2 * n * Math.sin(south * RAD);
  const radius = (latitude: number) => (scale * Math.sqrt(c - 2 * n * Math.sin(latitude * RAD))) / n;
  const middle = radius(origin);
  return (latitude: number, longitude: number): XY => {
    const angle = n * (longitude - meridian) * RAD;
    return { x: at.x + radius(latitude) * Math.sin(angle), y: at.y - middle + radius(latitude) * Math.cos(angle) };
  };
}

const lower48 = albers(-96, 38.7, 29.5, 45.5, 1300, { x: 487, y: 305 });
const alaska = albers(-154, 58.5, 55, 65, 455, { x: 115, y: 566 });
const hawaii = albers(-157, 20.5, 8, 18, 1300, { x: 285, y: 570 });
const puertoRico = albers(-66.4, 18.2, 8, 18, 1300, { x: 900, y: 580 });

/**
 * Where a point goes on the map. Alaska, Hawaii and Puerto Rico are moved in beside the other states, and
 * Alaska is shrunk, as on most US maps. Null for anywhere the map does not show, such as Guam.
 */
export function project(latitude: number, longitude: number): XY | null {
  // Alaska's last islands are past the date line.
  if (latitude > 50 && (longitude < -129 || longitude > 170)) return alaska(latitude, longitude > 0 ? longitude - 360 : longitude);
  if (latitude > 18 && latitude < 23 && longitude > -161 && longitude < -154) return hawaii(latitude, longitude);
  if (latitude > 17.5 && latitude < 19 && longitude > -68 && longitude < -65.1) return puertoRico(latitude, longitude);
  if (latitude > 24 && latitude < 50 && longitude > -125 && longitude < -66) return lower48(latitude, longitude);
  return null;
}
