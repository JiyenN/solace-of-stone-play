import { UNITS } from "./siege.js";
import { distance, firstBoulderNear, isInWater, isOnMap, nearestOnSegment } from "./site.js";

export const FORMATION_TYPES = {
  foot: { label: "Infantry", color: "#68b9ee", width: 5, minimum: 100 },
  archers: { label: "Archers", color: "#92c86c", width: 5, minimum: 120 },
  throwing: { label: "Throwing", color: "#edbf55", width: 20, minimum: 140 },
  breaching: { label: "Breaching", color: "#eb705d", width: 20, minimum: 140 }
};
export const DEFAULT_FORMATION = ["foot", "foot", "foot", "archers", "archers", "throwing", "breaching"];
export const COLUMN_WIDTH = 5;
const OFFSET = FORMATION_TYPES.foot.minimum;
const ROW_DEPTH = 4;
const ENGINE_ROW_DEPTH = 14;

const cross = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const offset = (p, direction, amount) => ({ x: p.x + direction.x * amount, y: p.y + direction.y * amount });
const dry = p => isOnMap(p, 4) && !isInWater(p, 3) && !firstBoulderNear(p, 1.2);

function inside(point, ring) {
  let enclosed = false;
  for (const [i, a] of ring.entries()) {
    const b = ring[(i + 1) % ring.length];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < a.x + (b.x - a.x) * (point.y - a.y) / (b.y - a.y)) enclosed = !enclosed;
  }
  return enclosed;
}

function hull(points) {
  const sorted = points.slice().sort((a, b) => a.x - b.x || a.y - b.y)
    .filter((point, i, list) => !i || distance(point, list[i - 1]) > .001);
  const chain = ordered => {
    const edge = [];
    for (const point of ordered) {
      while (edge.length >= 2 && cross(edge.at(-2), edge.at(-1), point) <= .001) edge.pop();
      edge.push(point);
    }
    return edge.slice(0, -1);
  };
  return [...chain(sorted), ...chain(sorted.toReversed())];
}

function outerPath(corners) {
  const path = [];
  const angles = corners.map((a, i) => {
    const b = corners[(i + 1) % corners.length];
    return Math.atan2(b.y - a.y, b.x - a.x) - Math.PI / 2;
  });
  for (const [i, point] of corners.entries()) {
    const previous = angles.at(i - 1);
    const turn = (angles[i] - previous + Math.PI * 2) % (Math.PI * 2);
    const steps = Math.max(1, Math.ceil(turn * OFFSET / COLUMN_WIDTH));
    for (let j = 0; j <= steps; j++) {
      const angle = previous + turn * j / steps;
      path.push(offset(point, { x: Math.cos(angle), y: Math.sin(angle) }, OFFSET));
    }
  }
  return [...path, path[0]];
}

function targetAt(point, sections, site) {
  const candidates = sections.flatMap(section => {
    if (section.outside && cross(section.start, section.end, point) * section.outside <= 0) return [];
    const aim = mix(nearestOnSegment(point, section.start, section.end), section.center, .05);
    return [{ section, aim, gap: distance(point, aim) }];
  }).sort((a, b) => a.gap - b.gap);
  return candidates.find(({ section, aim }) => !site.wallPieces.some(wall => wall.id !== section.wallId
    && cross(wall.start, wall.end, point) * cross(wall.start, wall.end, aim) < -1e-5
    && cross(point, aim, wall.start) * cross(point, aim, wall.end) <= 0));
}

export function outerSiegeBand(site) {
  const edges = site.sections.filter(section => section.outside
    || !site.enclosures.some(ring => inside(section.center, ring)));
  const outline = hull(edges.flatMap(section => [section.start, section.end]));
  if (outline.length < 2) return [];
  const path = outerPath(outline);
  const lengths = [0];
  for (let i = 1; i < path.length; i++) lengths.push(lengths.at(-1) + distance(path[i - 1], path[i]));
  let edge = 0;
  const at = along => {
    while (edge + 2 < path.length && lengths[edge + 1] < along) edge++;
    return mix(path[edge], path[edge + 1], (along - lengths[edge]) / (lengths[edge + 1] - lengths[edge]));
  };
  const cells = [];
  let start = path[0];
  const perimeter = lengths.at(-1);
  for (let along = 0; along < perimeter - .001; along += COLUMN_WIDTH) {
    const next = Math.min(perimeter, along + COLUMN_WIDTH);
    const end = at(next);
    const center = mix(start, end, .5);
    const span = distance(start, end);
    const across = { x: (end.y - start.y) / span, y: (start.x - end.x) / span };
    const target = next - along >= COLUMN_WIDTH - .001 && dry(center) ? targetAt(center, edges, site) : null;
    cells.push({ id: cells.length, start, end, center, across, targetId: target?.section.id, aim: target?.aim });
    start = end;
  }
  return cells;
}

export function pickBand(cells, point) {
  let nearest = 9;
  let chosen = null;
  for (const cell of cells) {
    const gap = distance(point, nearestOnSegment(point, cell.start, cell.end));
    if (gap >= nearest) continue;
    nearest = gap;
    chosen = cell;
  }
  return chosen;
}

export function formationRows(types) {
  const rows = [];
  const counts = Object.fromEntries(Object.keys(FORMATION_TYPES).map(type => [type, types.filter(item => item === type).length]));
  let front = OFFSET;
  for (const type of ["foot", "archers"]) {
    if (!counts[type]) continue;
    front = Math.max(front, FORMATION_TYPES[type].minimum);
    for (let index = 0; index < counts[type]; index++) {
      rows.push({ type, depth: front - OFFSET + ROW_DEPTH / 2, index });
      front += ROW_DEPTH;
    }
    front += ROW_DEPTH;
  }
  const rear = Math.max(front, FORMATION_TYPES.throwing.minimum) - OFFSET;
  for (const type of ["throwing", "breaching"]) {
    for (let index = 0; index < counts[type]; index++) rows.push({ type, depth: rear + index * ENGINE_ROW_DEPTH + ENGINE_ROW_DEPTH / 2, index });
  }
  return rows;
}

function paintedRuns(cells, painted) {
  const runs = [];
  let run;
  for (const cell of cells) {
    const template = painted.get(cell.id);
    if (!template || cell.targetId == null) {
      run = null;
      continue;
    }
    if (!run || run.template !== template) {
      run = { template, cells: [] };
      runs.push(run);
    }
    run.cells.push(cell);
  }
  return runs;
}

function rowUnits(cells, row, bothEngines) {
  const { type, depth } = row;
  const size = FORMATION_TYPES[type].width / COLUMN_WIDTH;
  const slots = Math.floor(cells.length / size);
  const shared = bothEngines && size > 1;
  const split = shared ? Math.ceil(slots / 2) : slots;
  const first = shared && type === "breaching" ? split * size : 0;
  const end = shared && type === "throwing" ? split * size : cells.length;
  const units = [];
  let i = first;
  while (i + size <= end) {
    const span = cells.slice(i, i + size);
    const positions = span.map(cell => ({
      cell, point: offset(cell.center, cell.across, depth)
    }));
    if (!positions.every(({ cell, point }) => dry(point)
      && dry(offset(cell.start, cell.across, depth)) && dry(offset(cell.end, cell.across, depth))
      && distance(point, cell.aim) <= UNITS.throwing.reach)) {
      i++;
      continue;
    }
    i += size;
    const middle = positions[Math.floor(size / 2)];
    const point = mix(positions[0].point, positions.at(-1).point, .5);
    units.push({
      point, target: middle.cell, cells: span, type, depth,
      start: offset(span[0].start, span[0].across, depth), end: offset(span.at(-1).end, span.at(-1).across, depth)
    });
  }
  return units;
}

export function formationLayout(cells, painted) {
  return paintedRuns(cells, painted).flatMap(({ template, cells }, regionId) => {
    const both = template.rows.some(row => row.type === "throwing") && template.rows.some(row => row.type === "breaching");
    return template.rows.map(row => ({ row, regionId, units: rowUnits(cells, row, both) })).filter(item => item.units.length);
  });
}

export function formationFront(cells, painted, layout = formationLayout(cells, painted)) {
  const sectors = [];
  const trenches = [];
  const lastLine = new Map(layout.map(line => [line.regionId, line]));
  const trenched = new Set();
  for (const line of layout) {
    const { row, regionId, units } = line;
    const { type, depth } = row;
    const groups = [];
    for (const unit of units) {
      const last = groups.at(-1);
      const prev = last?.at(-1);
      if (prev?.target.targetId === unit.target.targetId && prev.cells.at(-1).id + 1 === unit.cells[0].id) last.push(unit);
      else groups.push([unit]);
    }
    for (const group of groups) {
      const first = group[0];
      const middle = group[Math.floor(group.length / 2)];
      const last = group.at(-1);
      const center = middle.point;
      const across = middle.target.across;
      const width = group.length * FORMATION_TYPES[type].width;
      if (!trenched.has(regionId + ":" + type)) {
        const start = offset(first.start, across, -ROW_DEPTH / 2);
        const end = offset(last.end, across, -ROW_DEPTH / 2);
        trenches.push({ start, end, center: mix(start, end, .5), across, width: 3 });
      }
      const campPoint = offset(center, across, 14);
      sectors.push({
        company: type, center, start: first.start, end: last.end, targetId: middle.target.targetId, across, regionId,
        unitCount: group.length, slots: group.map(unit => unit.point),
        camp: line === lastLine.get(regionId) && dry(campPoint) ? campPoint : null,
        formation: { width, depth: ROW_DEPTH, deployment: { [type]: center }, contactAim: middle.target.aim },
        share: Object.fromEntries(Object.keys(FORMATION_TYPES).map(kind => [kind, Number(kind === type)]))
      });
    }
    trenched.add(regionId + ":" + type);
  }
  return { sectors, trenches };
}

export function botFormation(cells, random = Math.random, army = null) {
  const usable = cells.filter(cell => cell.targetId != null);
  if (!usable.length) return new Map();
  const start = Math.floor(random() * usable.length);
  const candidateCenters = [...usable.slice(start), ...usable.slice(0, start)];
  if (army) candidateCenters.sort((a, b) => army.targetScore(b.targetId) - army.targetScore(a.targetId));

  function findFormation(types, centers, width, available, occupied = new Map()) {
    const template = { rows: formationRows(types), color: "#edc348" };
    for (const center of centers) {
      for (let span = width; span >= 20; span -= 15) {
        const line = cells.filter(cell => cell.targetId != null && !occupied.has(cell.id)
          && distance(cell.center, center.center) < span / 2);
        const painted = new Map(line.map(cell => [cell.id, template]));
        const front = formationLayout(cells, painted);
        if (types.includes("throwing") && !front.some(({ row }) => row.type === "throwing")) break;
        const crew = front.reduce((count, { row, units }) =>
          count + units.length * (FORMATION_TYPES[row.type].width === 20 ? 6 : 1), 0);
        if (front.length && crew <= available) return { center, crew, painted };
        if (!army) break;
      }
    }
    return null;
  }

  const total = army?.manpower ?? Infinity;
  const width = army ? army.width + Math.min(32, Math.max(0, total - 76)) : 140;
  if (army?.spread) {
    const main = findFormation(army.ranks, candidateCenters, width, Math.floor(total * .68));
    if (main) {
      const otherFlank = candidateCenters.filter(center => distance(center.center, main.center.center) > 125);
      const screen = findFormation(["foot", "archers"], otherFlank, 65, total - main.crew, main.painted);
      if (screen) return new Map([...main.painted, ...screen.painted]);
    }
  }
  for (const types of [army?.ranks ?? DEFAULT_FORMATION, ["foot", "archers"], ["foot"]]) {
    const result = findFormation(types, candidateCenters, width, total);
    if (!result) continue;
    const reserve = total - result.crew;
    if (army && total >= 106 && reserve >= 18) {
      const support = candidateCenters.filter(center => distance(center.center, result.center.center) >= 90);
      const screen = findFormation(["foot", "archers"], support, Math.min(75, reserve * 2.5), reserve, result.painted);
      if (screen) return new Map([...result.painted, ...screen.painted]);
    }
    return result.painted;
  }
  return new Map();
}
