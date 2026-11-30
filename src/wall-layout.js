import { distance, firstBoulderNear, isInWater, isOnMap } from "./site.js";
import { ENTRANCES, ENTRY_DOOR_OFFSET, GATE_HALF_SPAN, galleryFloors, troopRoutes, wallSpans } from "./wall-designs.js";

const cache = new WeakMap();
const epsilon = 1e-5;
const cross = (ax, ay, bx, by) => ax * by - ay * bx;

function intersections(segments) {
  for (let i = 0; i < segments.length; i++) {
    const a = segments[i];
    for (let j = i + 1; j < segments.length; j++) {
      const b = segments[j];
      const divisor = cross(a.dx, a.dy, b.dx, b.dy);
      if (Math.abs(divisor) < epsilon) continue;
      const x = b.wall.start.x - a.wall.start.x;
      const y = b.wall.start.y - a.wall.start.y;
      const ta = cross(x, y, b.dx, b.dy) / divisor;
      const tb = cross(x, y, a.dx, a.dy) / divisor;
      if (Math.min(ta, tb) < -epsilon || Math.max(ta, tb) > 1 + epsilon) continue;
      if (ta > epsilon && ta < 1 - epsilon) a.cuts.push(ta);
      if (tb > epsilon && tb < 1 - epsilon) b.cuts.push(tb);
    }
  }
}

function constructGraph(walls) {
  const segments = walls.map(wall => ({
    wall, cuts: [0, 1], length: distance(wall.start, wall.end),
    dx: wall.end.x - wall.start.x, dy: wall.end.y - wall.start.y
  })).filter(item => item.length > epsilon);
  intersections(segments);
  const vertices = new Map();
  const edges = [];
  function vertexAt(segment, t) {
    const x = segment.wall.start.x + t * segment.dx;
    const y = segment.wall.start.y + t * segment.dy;
    const key = Math.round(x * 10000) + "," + Math.round(y * 10000);
    if (!vertices.has(key)) vertices.set(key, { x, y, outgoing: [] });
    return vertices.get(key);
  }

  function halfEdge(start, end) {
    const half = { start, end, face: null, angle: Math.atan2(end.y - start.y, end.x - start.x) };
    start.outgoing.push(half);
    return half;
  }

  for (const segment of segments) {
    segment.cuts.sort((a, b) => a - b);
    let last = segment.cuts[0];
    for (const t of segment.cuts.slice(1)) {
      if (t - last < epsilon) continue;
      const start = vertexAt(segment, last);
      const end = vertexAt(segment, t);
      const edge = { segment, from: last * segment.length, to: t * segment.length };
      const forward = halfEdge(start, end);
      const reverse = halfEdge(end, start);
      Object.assign(forward, { twin: reverse, edge, forward: true });
      Object.assign(reverse, { twin: forward, edge, forward: false });
      Object.assign(edge, { forward, reverse });
      edges.push(edge);
      last = t;
    }
  }
  for (const vertex of vertices.values()) {
    vertex.outgoing.sort((a, b) => a.angle - b.angle);
    vertex.outgoing.forEach((half, index) => { half.index = index; });
  }
  return edges;
}

function wallJunctions(edges) {
  const vertices = new Set(edges.flatMap(edge => [edge.forward.start, edge.forward.end]));
  const joints = [];
  for (const vertex of vertices) {
    const walls = [...new Set(vertex.outgoing.map(half => half.edge.segment.wall.id))];
    if (walls.length < 2) continue;
    const angle = vertex.outgoing[0].angle;
    const turns = vertex.outgoing.some(half => Math.abs(Math.sin(half.angle - angle)) > .04);
    joints.push({ position: { x: vertex.x, y: vertex.y }, walls: walls.map(id => ({ id })), turns });
  }
  return joints;
}

function nextAroundFace(half) {
  const out = half.end.outgoing;
  return out[(half.twin.index - 1 + out.length) % out.length];
}

function markFaces(edges) {
  for (const edge of edges) {
    for (const start of [edge.forward, edge.reverse]) {
      if (start.face) continue;
      const face = { enclosed: false };
      let twiceArea = 0;
      let current = start;
      do {
        current.face = face;
        twiceArea += cross(current.start.x, current.start.y, current.end.x, current.end.y);
        current = nextAroundFace(current);
      } while (current !== start);
      face.enclosed = twiceArea > 1;
    }
  }
}

const exposed = half => half.face.enclosed && !half.twin.face.enclosed;

function perimeters(edges) {
  const unvisited = new Set(edges.flatMap(edge => [edge.forward, edge.reverse]).filter(exposed));
  const loops = [];
  while (unvisited.size) {
    const first = [...unvisited].sort((a, b) =>
      a.start.x - b.start.x || a.start.y - b.start.y || a.angle - b.angle)[0];
    const loop = [];
    let half = first;
    while (half && unvisited.delete(half)) {
      loop.push(half);
      const out = half.end.outgoing;
      let index = half.twin.index;
      do {
        index = (index - 1 + out.length) % out.length;
        half = out[index];
      } while (!exposed(half));
    }
    if (half === first) loops.push(loop);
  }
  return loops;
}

function entranceRunKey(half) {
  const { design } = half.edge.segment.wall;
  if (!design || !design.walkway && !galleryFloors(design).length) return "";
  return design.entry + ":" + design.entrySpacing;
}

function entranceFoot(position, interior, width, method, height) {
  const offset = width / 2 + (method === "external" ? height * .82 + 1.5 : method === "internal" ? 4.5 : 2.4);
  return { x: position.x + interior.x * offset, y: position.y + interior.y * offset };
}

function entranceAt(half, fromStart, gates) {
  const { edge, forward } = half;
  const { wall, length, dx, dy } = edge.segment;
  const { design } = wall;
  const method = design.entry;
  const at = forward ? edge.from + fromStart : edge.to - fromStart;
  const direction = forward ? 1 : -1;
  const doorAt = at + direction * ENTRY_DOOR_OFFSET;
  const cornerClearance = 5;
  if (Math.min(at, doorAt) - edge.from < cornerClearance || edge.to - Math.max(at, doorAt) < cornerClearance
    || gates.some(gate => [at, doorAt].some(offset => Math.abs(gate.t * length - offset) < GATE_HALF_SPAN + 5))) return null;

  const pointAt = offset => ({ x: wall.start.x + dx * offset / length, y: wall.start.y + dy * offset / length });
  const position = pointAt(at);
  const doorPosition = pointAt(doorAt);
  const interior = { x: -dy * direction / length, y: dx * direction / length };
  const level = Math.max(...troopRoutes(design).map(route => route.level));
  const foot = entranceFoot(method === "internal" ? doorPosition : position, interior, design.width, method, level);
  if (!isOnMap(foot, 2) || isInWater(foot, 2) || firstBoulderNear(foot, 2)) return null;
  return { wallId: wall.id, method, position, foot, interior, at, doorAt, doorPosition, level, cost: ENTRANCES[method].cost, protection: ENTRANCES[method].protection };
}

function distributeEntrances(run, gatesByWall) {
  const layout = [];
  let total = 0;
  for (const half of run) {
    layout.push({ half, start: total });
    total += half.edge.to - half.edge.from;
  }
  const spacing = run[0].edge.segment.wall.design.entrySpacing;
  const count = Math.ceil(total / spacing);
  const interval = total / count;
  const result = [];
  for (let slot = 0; slot < count; slot++) {
    const center = (slot + .5) * interval;
    for (let shift = 0; shift <= interval / 2 - 1; shift += 2) {
      const entrance = (shift ? [-shift, shift] : [0]).map(offset => {
        const wanted = center + offset;
        const section = layout.findLast(item => item.start <= wanted);
        const wallId = section.half.edge.segment.wall.id;
        return entranceAt(section.half, wanted - section.start, gatesByWall.get(wallId) ?? []);
      }).find(Boolean);
      if (entrance) {
        result.push(entrance);
        break;
      }
    }
  }
  return result;
}

export function wallLayout(pieces) {
  const existing = cache.get(pieces);
  if (existing) return existing;
  const walls = pieces.filter(piece => piece.start && piece.end);
  const gatesByWall = new Map();
  for (const gate of pieces.filter(piece => piece.type === "gate")) {
    if (!gatesByWall.has(gate.wallId)) gatesByWall.set(gate.wallId, []);
    gatesByWall.get(gate.wallId).push(gate);
  }
  const edges = constructGraph(walls);
  markFaces(edges);
  const byWall = new Map(walls.map(wall => [wall.id, { sections: [], entrances: [] }]));
  for (const edge of edges) {
    const outside = exposed(edge.forward) ? -1 : exposed(edge.reverse) ? 1 : 0;
    byWall.get(edge.segment.wall.id).sections.push({ from: edge.from, to: edge.to, outside });
  }

  const entrances = [];
  const loops = perimeters(edges);
  for (const loop of loops) {
    const split = loop.findIndex((half, index) => entranceRunKey(half) !== entranceRunKey(loop.at(index - 1)));
    const ordered = split > 0 ? [...loop.slice(split), ...loop.slice(0, split)] : loop;
    let run = [];
    for (const half of ordered) {
      if (run.length && entranceRunKey(half) !== entranceRunKey(run[0])) {
        entrances.push(...distributeEntrances(run, gatesByWall));
        run = [];
      }
      if (entranceRunKey(half)) run.push(half);
    }
    if (run.length) entrances.push(...distributeEntrances(run, gatesByWall));
  }
  for (const entrance of entrances) byWall.get(entrance.wallId).entrances.push(entrance);
  const enclosures = loops.map(loop => loop.map(({ start }) => ({ x: start.x, y: start.y })));
  const result = { byWall, entrances, enclosures, joints: wallJunctions(edges), cost: entrances.reduce((total, entrance) => total + entrance.cost, 0) };
  cache.set(pieces, result);
  return result;
}

export function wallSections(wall, gates, layout) {
  const length = distance(wall.start, wall.end);
  const sections = layout?.sections ?? [{ from: 0, to: length, outside: 0 }];
  return wallSpans(gates, length).flatMap(([a, b]) => sections
    .map(({ from, to, outside }) => ({ from: Math.max(a, from), to: Math.min(b, to), outside }))
    .filter(({ from, to }) => to - from > .05));
}
