import { CAMPAIGN_SITES } from "./campaign-sites.js";

export const SITE = Object.freeze({ width: 960, height: 650 });
export const RIVER_LEVEL = 19;
const valleyBoulders = [
  { x: 121, y: 211, radius: 12 }, { x: 121, y: 395, radius: 10 },
  { x: 621, y: 453, radius: 13 }, { x: 803, y: 284, radius: 15 },
  { x: 457, y: 521, radius: 10 }, { x: 271, y: 549, radius: 9 },
  { x: 528, y: 113, radius: 10 }, { x: 795, y: 562, radius: 11 },
  { x: 109, y: 587, radius: 9 }, { x: 708, y: 118, radius: 8 }
];

const hills = [
  [282, 245, 129, 98, 154, -.35], [346, 138, 42, 64, 77, .48], [172, 321, 49, 79, 68, .28],
  [697, 232, 106, 129, 178, .33], [801, 353, 57, 100, 94, -.4], [520, 576, 77, 136, 61, .24],
  [133, 566, 46, 94, 101, -.23], [720, -90, 105, 175, 100, .24], [-60, 134, 59, 111, 148, .5],
  [1060, 451, 66, 104, 131, -.44], [380, 798, 38, 174, 90, .23]
].map(([x, y, rise, width, length, tilt]) =>
  ({ x, y, rise, width, length, cos: Math.cos(tilt), sin: Math.sin(tilt) }));

export function elevationAt(point) {
  if (activeSite) return coastalElevation(point);
  const { x, y } = point;
  let height = 18 + 4 * Math.sin(x / 47 + y / 28) + 3 * Math.sin(x / 27 - y / 63);
  for (const hill of hills) {
    const dx = x - hill.x;
    const dy = y - hill.y;
    const along = (dx * hill.cos + dy * hill.sin) / hill.width;
    const across = (dy * hill.cos - dx * hill.sin) / hill.length;
    height += hill.rise * Math.exp(-.5 * (along ** 2 + across ** 2));
  }
  const outside = Math.max(-x, x - SITE.width, -y, y - SITE.height);
  const foothills = 60 + 48 * Math.sin(x / 205 + y / 248) + 35 * Math.cos(y / 164 - x / 283);
  height += smoothstep((outside - 205) / 420) * foothills;
  const bankDistance = waterEdgeDistance(point, 54);
  if (bankDistance < 0) return RIVER_LEVEL + Math.max(bankDistance, -9) * .68 - .35;
  const blend = Math.min(bankDistance / 54, 1);
  const bankBlend = blend * (2 - blend);
  return RIVER_LEVEL + (Math.max(24, height) - RIVER_LEVEL) * bankBlend;
}

export function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function nearestOnSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared)) : 0;
  return { x: start.x + t * dx, y: start.y + t * dy, t };
}

function smoothPath(anchors) {
  const path = [];
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[Math.max(0, i - 1)];
    const b = anchors[i];
    const c = anchors[i + 1];
    const d = anchors[Math.min(anchors.length - 1, i + 2)];
    const segments = Math.max(8, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / 5));
    for (let j = 0; j < segments; j++) {
      const t = j / segments;
      const [x, y] = b.map((value, axis) =>
        .5 * (2 * value + (-a[axis] + c[axis]) * t
          + (2 * a[axis] - 5 * value + 4 * c[axis] - d[axis]) * t * t
          + (-a[axis] + 3 * value - 3 * c[axis] + d[axis]) * t * t * t));
      path.push({ x, y });
    }
  }
  const [x, y] = anchors.at(-1);
  return [...path, { x, y }];
}

const valleyWaterways = [
  { width: 20, path: smoothPath([[1027, -1820], [815, -1300], [759, -890], [644, -419], [616, -255], [575, -115], [555, -15], [513, 80], [439, 153], [512, 211], [538, 269], [490, 336], [557, 369], [538, 408], [458, 429], [363, 417], [325, 450], [269, 509], [202, 558], [216, 610], [171, 666], [144, 750], [77, 900], [37, 1070], [97, 1345], [-169, 1660], [-255, 2070]]) },
  { width: 10, path: smoothPath([[-1660, 482], [-1200, 382], [-795, 398], [-410, 320], [-250, 366], [-121, 388], [-15, 420], [56, 433], [92, 479], [147, 481], [192, 515], [202, 558]]) }
];

const valleyRoad = smoothPath([[660, 1850], [642, 1430], [562, 1068], [511, 900], [440, 739], [435, 662], [417, 596], [380, 524], [365, 473], [369, 424], [353, 376], [326, 344], [355, 299], [392, 246], [407, 181], [421, 122], [458, 58], [475, -12], [453, -119], [485, -250], [494, -417], [451, -750], [580, -1140], [524, -1610]]);

export let activeSite = null;
export let WATERWAYS = valleyWaterways;
export let BOULDERS = valleyBoulders;
export let SUPPLY_ROAD = valleyRoad;
export let ROADS = [valleyRoad];
const channelCell = 128;
const channelSearch = 96;
let channels = indexChannels(valleyWaterways);
let marshes = [];
let landforms = [];

export function selectTerrain(id) {
  activeSite = CAMPAIGN_SITES[id] ?? null;
  WATERWAYS = activeSite ? (activeSite.rivers ?? []).map(({ width, path }) => ({ width, path: smoothPath(path) })) : valleyWaterways;
  BOULDERS = activeSite ? activeSite.rocks.map(([x,y,radius]) => ({ x,y,radius })) : valleyBoulders;
  ROADS = activeSite ? activeSite.roads.map(smoothPath) : [valleyRoad];
  SUPPLY_ROAD = ROADS[0];
  channels = indexChannels(WATERWAYS);
  marshes = (activeSite?.marshes ?? []).map(outline => {
    const vertices = outline.map(([x, y]) => ({ x, y }));
    return {
      vertices, left: Math.min(...vertices.map(point => point.x)), right: Math.max(...vertices.map(point => point.x)),
      top: Math.min(...vertices.map(point => point.y)), bottom: Math.max(...vertices.map(point => point.y))
    };
  });
  landforms = (activeSite?.relief ?? []).map(([x, y, rise, width, depth, shelf, tilt]) =>
    ({ x, y, rise, width, depth, shelf, cos: Math.cos(tilt), sin: Math.sin(tilt) }));
}

function indexChannels(waterways) {
  const edges = waterways.flatMap(({ path, width }) =>
  path.slice(1).map((end, index) => {
    const start = path[index];
    const radius = width / 2;
    return {
      start, end, radius,
      west: Math.min(start.x, end.x) - radius,
      east: Math.max(start.x, end.x) + radius,
      north: Math.min(start.y, end.y) - radius,
      south: Math.max(start.y, end.y) + radius
    };
  }));
  const cells = new Map();
  for (const edge of edges) {
    const left = Math.floor((edge.west - channelSearch) / channelCell);
    const right = Math.floor((edge.east + channelSearch) / channelCell);
    const top = Math.floor((edge.north - channelSearch) / channelCell);
    const bottom = Math.floor((edge.south + channelSearch) / channelCell);
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
      const key = x + ":" + y;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(edge);
    }
  }
  return { edges, cells };
}

export function waterEdgeDistance(point, limit) {
  let closest = Math.min(limit, shoreDistance(point));
  const { x, y } = point;
  const key = Math.floor(x / channelCell) + ":" + Math.floor(y / channelCell);
  const nearby = limit <= channelSearch ? channels.cells.get(key) ?? [] : channels.edges;
  for (const channel of nearby) {
    const padding = Math.max(0, closest);
    if (x < channel.west - padding || x > channel.east + padding
      || y < channel.north - padding || y > channel.south + padding) continue;
    const gap = distance(point, nearestOnSegment(point, channel.start, channel.end)) - channel.radius;
    closest = Math.min(closest, gap);
  }
  return closest;
}

export function isOnMap({ x, y }, margin = 0) {
  return x >= margin && x <= SITE.width - margin && y >= margin && y <= SITE.height - margin;
}

export function isInWater(point, clearance = 0) {
  return waterEdgeDistance(point, clearance) < clearance || marshEdgeDistance(point, clearance + 1) < clearance;
}

export function firstBoulderNear(point, clearance = 0) {
  return BOULDERS.find(boulder => distance(boulder, point) < boulder.radius + clearance);
}


export function terrainVariation(x, y) {
  return .52 * Math.sin(x * .032 + y * .022) * Math.cos(y * .038 - x * .014)
    + .31 * Math.sin(x * .071 - y * .037) + .17 * Math.sin(x * .101 + y * .088);
}

export function shoreDistance(point) {
  if (!activeSite) return Infinity;
  const { axis, side, base, wave, head } = activeSite.coast;
  const cross = axis === "x" ? point.y : point.x;
  const coast = base + wave * (.68 * Math.sin(cross / 88) + .32 * Math.sin(cross / 31)
    + .14 * Math.sin(cross / 14 + .7) + .06 * Math.sin(cross / 6.2))
    + head[1] * Math.exp(-(((cross - head[0]) / head[2]) ** 2));
  return (point[axis] - coast) * side;
}

export function marshEdgeDistance(point, limit = 24) {
  let closest = limit;
  for (const { vertices, left, right, top, bottom } of marshes) {
    const reach = limit + 10;
    if (point.x < left - reach || point.x > right + reach || point.y < top - reach || point.y > bottom + reach) continue;
    const x = point.x + terrainVariation(point.x, point.y) * 10;
    const y = point.y + terrainVariation(point.x + 49, point.y - 85) * 8;
    const warped = { x, y };
    let inside = false;
    let gap = Infinity;
    for (let index = 0; index < vertices.length; index++) {
      const from = vertices[index];
      const to = vertices[(index + 1) % vertices.length];
      if ((from.y > y) !== (to.y > y) && x < from.x + (to.x - from.x) * (y - from.y) / (to.y - from.y)) inside = !inside;
      gap = Math.min(gap, distance(warped, nearestOnSegment(warped, from, to)));
    }
    closest = Math.min(closest, inside ? -gap : gap);
  }
  return closest;
}

function smoothstep(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function coastalElevation(point) {
  const { x, y } = point;
  const shore = shoreDistance(point);
  const water = waterEdgeDistance(point, 90);
  if (water < 0) return RIVER_LEVEL + Math.max(-26, water * .51);
  const base = 22 + 1.1 * Math.sin(x / 41 + y / 46) + .86 * Math.sin(y / 23 - x / 37);
  const warpX = terrainVariation(x * .55, y * .55) * 24;
  const warpY = terrainVariation(x * .52 - 93, y * .52 + 47) * 21;
  let relief = 0;
  for (const form of landforms) {
    const dx = x - form.x + warpX;
    const dy = y - form.y + warpY;
    const along = (dx * form.cos + dy * form.sin) / form.width;
    const across = (dy * form.cos - dx * form.sin) / form.depth;
    const radial = along * along + across * across;
    const falloff = form.shelf > .5 ? smoothstep((1.2 - Math.sqrt(radial)) / (1.2 - form.shelf)) : Math.exp(-radial);
    relief += form.rise * falloff;
  }
  const escarpment = activeSite.escarpment;
  if (escarpment) {
    const { length, foreshore, crest, inland, rise } = escarpment;
    const contour = shore + 13 * terrainVariation(x * .48 - 31, y * .48);
    const along = (y - activeSite.focus.y) / length;
    const reach = Math.exp(-((along * (along < 0 ? 1.22 : .82)) ** 4));
    const seaFace = smoothstep((contour - foreshore) / (crest - foreshore));
    const inlandShoulder = 1 - smoothstep((contour - crest - 42) / (inland - crest));
    relief += rise * reach * seaFace * inlandShoulder;
  }
  const ridge = activeSite.ridge;
  if (ridge) {
    const along = (x - ridge.begin) * (ridge.direction ?? 1);
    const across = y - ridge.head - along * ridge.slope;
    const length = along >= 0 ? ridge.length : ridge.length * .45;
    relief = Math.max(relief, ridge.height * Math.exp(-((along / length) ** 2 + (across / ridge.width) ** 2)));
  }
  const coastalRise = activeSite.coast.beach;
  const rise = smoothstep(shore / coastalRise) * (water < shore ? smoothstep(water / 30) : 1);
  const terrain = RIVER_LEVEL + (base - RIVER_LEVEL) * smoothstep(water / 8) + relief * rise;
  const marsh = marshEdgeDistance(point);
  const tidal = RIVER_LEVEL + (1.9 + .62 * Math.sin(x / 28 - y / 17)) * smoothstep(water / 12);
  return terrain + (tidal - terrain) * (1 - smoothstep((marsh + 7) / 22));
}

export function terrainAt(point, height) {
  if (!activeSite) return isInWater(point) ? "river" : "grass";
  const shore = shoreDistance(point);
  if (shore < 0) return "sea";
  if (waterEdgeDistance(point, 0) < 0) return "river";
  if (marshEdgeDistance(point, 1) < 0) return "marsh";
  const elevation = height ?? coastalElevation(point);
  if (shore < activeSite.coast.beach && elevation < 44) return "beach";
  const east = coastalElevation({ x: point.x + 4, y: point.y });
  const west = coastalElevation({ x: point.x - 4, y: point.y });
  const south = coastalElevation({ x: point.x, y: point.y + 4 });
  const north = coastalElevation({ x: point.x, y: point.y - 4 });
  return Math.hypot(east - west, south - north) > 6.5 && elevation > 28 ? "cliff" : "grass";
}
