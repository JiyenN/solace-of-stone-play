import { distance, firstBoulderNear, isInWater, isOnMap, nearestOnSegment } from "./site.js";

export const TROOPS_PER_COMPANY = 30;
export const COMPANY_TYPES = {
  foot: { label: "Infantry", description: "30 soldiers" },
  archers: { label: "Archers", description: "30 archers" },
  engines: { label: "Siege engines", description: "2 trebuchets and 1 tower or ram" }
};
export const DEFAULT_COMPANIES = { foot: 4, archers: 3, engines: 3 };

const interpolate = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const cross = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

function clearLine(point, target, site) {
  return !site.wallPieces.some(wall => wall.id !== target.wallId
    && cross(wall.start, wall.end, point) * cross(wall.start, wall.end, target.center) < -1e-5
    && cross(point, target.center, wall.start) * cross(point, target.center, wall.end) <= 0);
}

export function attackBand(site) {
  const cells = [];
  const joints = new Map();
  const clear = p => isOnMap(p, 12) && !isInWater(p, 12) && !firstBoulderNear(p, 8);
  for (const target of site.sections) {
    const length = distance(target.start, target.end);
    const count = Math.max(1, Math.ceil(length / 15));
    for (const side of target.outside ? [target.outside] : [-1, 1]) {
      const across = { x: -(target.end.y - target.start.y) / length * side, y: (target.end.x - target.start.x) / length * side };
      for (let i = 0; i < count; i++) {
        const wallStart = interpolate(target.start, target.end, i / count);
        const wallEnd = interpolate(target.start, target.end, (i + 1) / count);
        const offset = MIN_DEPTH.foot / SIEGE_SCALE;
        const away = (p) => ({ x: p.x + across.x * offset, y: p.y + across.y * offset });
        const start = away(wallStart);
        const end = away(wallEnd);
        const center = interpolate(start, end, .5);
        if (![start, center, end].every(clear) || !clearLine(center, target, site)) continue;
        const cell = { id: cells.length, targetId: target.id, side, start, end, center, wallStart, wallEnd, length: length / count, across,
          offset, corners: [] };
        cells.push(cell);
        if (target.outside) {
          if (i === 0) recordJoint(wallStart, cell);
          if (i === count - 1) recordJoint(wallEnd, cell);
        }
      }
    }
  }
  for (const links of joints.values()) {
    // Join neighboring outside faces around a closed corner, keeping the arc off obstructed ground.
    if (links.length !== 2) continue;
    const [a, b] = links;
    const angle = Math.atan2(a.cell.across.y, a.cell.across.x);
    const other = Math.atan2(b.cell.across.y, b.cell.across.x);
    const turn = Math.atan2(Math.sin(other - angle), Math.cos(other - angle));
    if (Math.abs(turn) < .08) continue;
    const steps = 2 * Math.ceil(Math.abs(turn) * Math.max(a.cell.offset, b.cell.offset) / 26);
    const path = Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps;
      const heading = angle + t * turn;
      const radius = a.cell.offset + (b.cell.offset - a.cell.offset) * t;
      return { x: a.at.x + Math.cos(heading) * radius, y: a.at.y + Math.sin(heading) * radius };
    });
    const mid = path[Math.floor(steps / 2)];
    if (!path.every(clear) || !clearLine(mid, site.sections[a.cell.targetId], site)
      || !clearLine(mid, site.sections[b.cell.targetId], site)) continue;
    a.cell.corners.push({ next: b.cell.id, path: path.slice(0, steps / 2 + 1) });
    b.cell.corners.push({ next: a.cell.id, path: path.slice(steps / 2).reverse() });
  }
  return cells;

  function recordJoint(at, cell) {
    const key = Math.round(at.x * 10) + "," + Math.round(at.y * 10);
    if (!joints.has(key)) joints.set(key, []);
    joints.get(key).push({ at, cell });
  }
}

export function hitAttackBand(cells, point) {
  let hit = null;
  let nearest = 12;
  for (const cell of cells) {
    let gap = distance(point, nearestOnSegment(point, cell.start, cell.end));
    for (const { path } of cell.corners) {
      for (let i = 1; i < path.length; i++) gap = Math.min(gap, distance(point, nearestOnSegment(point, path[i - 1], path[i])));
    }
    if (gap < nearest) {
      nearest = gap;
      hit = cell;
    }
  }
  return hit;
}

export const SIEGE_SCALE = 5;
export const COMPANY_DEPTH = 20;
const GAP = 20;
const MIN_DEPTH = { foot: 500, archers: 600, engines: 700 };
const WORLD_LIMIT = 220;
export const emptyCompanies = () => ({ foot: 0, archers: 0, engines: 0 });

export function wallFace(cell) {
  return cell.targetId + ":" + cell.side;
}

export function stackFor(cells, cell) {
  return { cells: cells.filter(item => wallFace(item) === wallFace(cell)), companies: emptyCompanies() };
}

export const companyCount = roster => Object.values(roster).reduce((n, count) => n + count, 0);
export const unusedCompanies = (roster, regions) => Object.fromEntries(Object.keys(COMPANY_TYPES)
  .map(type => [type, roster[type] - regions.reduce((n, region) => n + region.companies[type], 0)]));

export function layoutStack(region) {
  const [face] = region.cells;
  const tangent = { x: face.across.y, y: -face.across.x };
  const along = p => p.x * tangent.x + p.y * tangent.y;
  const ends = region.cells.flatMap(cell => [cell.wallStart, cell.wallEnd]).sort((a, b) => along(a) - along(b));
  const length = distance(ends[0], ends.at(-1));
  const center = interpolate(ends[0], ends.at(-1), .5);
  const width = Math.max(18, length);
  const at = (depth, lateral = 0) => ({
    x: center.x + face.across.x * depth / SIEGE_SCALE + tangent.x * lateral,
    y: center.y + face.across.y * depth / SIEGE_SCALE + tangent.y * lateral
  });
  const clear = p => isOnMap(p, 5) && !isInWater(p, 4) && !firstBoulderNear(p, 1);
  const lines = [];
  const ranks = [];
  const trenches = [];
  let next = MIN_DEPTH.foot;
  let blocked = null;
  for (const type of Object.keys(COMPANY_TYPES)) {
    const count = region.companies[type];
    if (!count) continue;
    const minimum = Math.max(next, MIN_DEPTH[type]);
    const room = count * COMPANY_DEPTH;
    let start = minimum;
    // Move the entire line back to dry ground, maintaining the gap and the depth of each rank.
    for (; start <= minimum + 160 && (start + room) / SIEGE_SCALE <= WORLD_LIMIT; start += COMPANY_DEPTH) {
      const dry = Array.from({ length: count }, (_, i) => start + i * COMPANY_DEPTH + COMPANY_DEPTH / 2)
        .every(depth => [-.48, -.24, 0, .24, .48].every(side => clear(at(depth, width * side))));
      if (dry) break;
    }
    if (start > minimum + 160 || (start + room) / SIEGE_SCALE > WORLD_LIMIT) {
      blocked = type;
      break;
    }
    lines.push({ type, start, count });
    trenches.push({
      start: at(start, -width / 2), end: at(start, width / 2), center: at(start), across: face.across, width: 3
    });
    for (let i = 0; i < count; i++) {
      const depth = start + (i + .5) * COMPANY_DEPTH;
      const rankCenter = at(depth);
      const deployment = type === "engines"
        ? { throwing: at(depth, -width * .22), breaching: at(depth + 3, width * .29) }
        : { [type]: rankCenter };
      ranks.push({
        company: type, center: rankCenter, start: at(depth, -width / 2), end: at(depth, width / 2),
        targetId: face.targetId, across: face.across,
        formation: {
          width, depth: COMPANY_DEPTH / SIEGE_SCALE, deployment,
          contactAim: at(0, length * (type === "engines" ? .13 + ((i + .5) / count - .5) * .4 : ((i + .5) / count - .5) * .68))
        },
        share: {
          foot: Number(type === "foot"), archers: Number(type === "archers"),
          throwing: type === "engines" ? 2 / 3 : 0, breaching: type === "engines" ? 1 / 3 : 0
        }
      });
    }
    next = start + room + GAP;
  }
  const rear = ranks.at(-1);
  if (rear) {
    const supplyCamp = at(next + GAP);
    if (clear(supplyCamp)) rear.camp = supplyCamp;
  }
  return { lines, ranks, trenches, blocked };
}

export function armyFront(regions, layouts = regions.map(layoutStack)) {
  return {
    trenches: layouts.flatMap(layout => layout.trenches),
    sectors: layouts.flatMap(({ ranks }, regionId) => ranks.map(rank => ({ ...rank, regionId })))
  };
}

export function botRegions(cells, random = Math.random) {
  const faces = [...new Map(cells.map(cell => [wallFace(cell), cell])).values()];
  if (!faces.length) return [];
  const first = Math.floor(random() * faces.length);
  for (const companies of [
    { foot: 3, archers: 2, engines: 2 },
    { foot: 2, archers: 1, engines: 1 },
    { foot: 1, archers: 0, engines: 0 }
  ]) {
    for (let i = 0; i < faces.length; i++) {
      const stack = stackFor(cells, faces[(first + i) % faces.length]);
      stack.companies = companies;
      if (!layoutStack(stack).blocked) return [stack];
    }
  }
  return [];
}
