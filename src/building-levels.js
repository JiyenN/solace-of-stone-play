import { distance, nearestOnSegment } from "./site.js";

export function wallWidth(wall) {
  return wall.design?.width ?? (wall.type === "stone-wall" ? 6.2 : 4.6);
}

export function wallHeight(wall) {
  return wall.design?.height ?? (wall.type === "stone-wall" ? 13.8 : 11);
}

export function hardpointFootprint(piece, hostWall) {
  switch (piece.type) {
    case "keep": return { width: 31.8, depth: 30.6, angle: 0 };
    case "stone-tower": return { width: 19.8, depth: 19.8, angle: 0 };
    case "timber-tower": return { width: 16.8, depth: 16.8, angle: 0 };
    case "gate": return { width: 17.4, depth: Math.max(8, hostWall ? wallWidth(hostWall) : 0), angle: piece.facing };
  }
  return null;
}

export function groundUnder(position, width, depth, angle, heightAt) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const nx = Math.max(1, Math.ceil(width / 3));
  const ny = Math.max(1, Math.ceil(depth / 3));
  let low = Infinity;
  let high = -Infinity;
  for (let col = 0; col <= nx; col++) {
    const x = (col / nx - .5) * width;
    for (let row = 0; row <= ny; row++) {
      const y = (row / ny - .5) * depth;
      const level = heightAt({ x: position.x + x * cos - y * sin, y: position.y + x * sin + y * cos });
      low = Math.min(low, level);
      high = Math.max(high, level);
    }
  }
  return { low, high };
}

function wallGround(wall, heightAt) {
  const { start, end } = wall;
  return groundUnder({ x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, distance(start, end),
    wallWidth(wall) + 1.5, Math.atan2(end.y - start.y, end.x - start.x), heightAt);
}

export const MAX_WALL_FOUNDATION = 18;
const MAX_WALL_GROUND_OVERLAP = 3;

export function wallBaseAt(wall, point, fallback) {
  if (!wall.grade) return fallback;
  const { t } = nearestOnSegment(point, wall.start, wall.end);
  return wall.grade.start + (wall.grade.end - wall.grade.start) * t;
}

export function gradeWall(plan, wall, heightAt, match) {
  const { start, end } = wall;
  const length = distance(start, end);
  const side = { x: -(end.y - start.y) / length, y: (end.x - start.x) / length };
  const half = wallWidth(wall) / 2 + .7;
  const crossSection = point => [-half, 0, half].map(offset =>
    heightAt({ x: point.x + side.x * offset, y: point.y + side.y * offset }));
  const attached = point => plan.pieces.findLast(piece => piece.start &&
    distance(point, nearestOnSegment(point, piece.start, piece.end)) < .05);
  const crest = (piece, point) => wallBaseAt(piece, point, piece.grade?.start ?? buildingBase(piece, heightAt)) + wallHeight(piece);
  const endpoint = (point, join) => join ? crest(join, point) - wallHeight(wall) : Math.max(...crossSection(point)) + .35;
  const previous = attached(start);
  const last = match && !previous ? plan.pieces.findLast(piece => piece.start) : null;
  const from = last ? crest(last, last.end) - wallHeight(wall) : endpoint(start, previous);
  const to = match ? from : endpoint(end, attached(end));
  wall.grade = { start: from, end: to };

  let high = false;
  const samples = Math.ceil(length / 2);
  for (let index = 0; index <= samples; index++) {
    const t = index / samples;
    const point = { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t };
    const base = from + (to - from) * t;
    const ground = crossSection(point);
    if (Math.max(...ground) > base + MAX_WALL_GROUND_OVERLAP) {
      return "The wall cuts through more than " + MAX_WALL_GROUND_OVERLAP + " ft of terrain. Split it into smaller sections.";
    }
    if (base - Math.min(...ground) > MAX_WALL_FOUNDATION) high = true;
  }
  return high ? "The foundation is too high. Split the wall into smaller sections." : undefined;
}

// Old plans store absolute wall grades. Lift a joined run as a unit if the revised ground covers it.
export function clearBuriedWallGrades(pieces, joints, heightAt) {
  const graded = pieces.filter(piece => piece.grade);
  if (!graded.length) return pieces;

  const runs = new Map(pieces.filter(piece => piece.start).map(wall => [wall.id, new Set([wall.id])]));
  for (const joint of joints) {
    const linked = new Set(joint.walls.flatMap(({ id }) => [...runs.get(id)]));
    for (const id of linked) runs.set(id, linked);
  }

  const lifts = new Map();
  for (const wall of graded) {
    const { start, end } = wall;
    const segments = Math.ceil(distance(start, end) / 4);
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const width = wallWidth(wall) + 1.5;
    const run = runs.get(wall.id);
    for (let index = 0; index <= segments; index++) {
      const t = index / segments;
      const point = { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t };
      const { high } = groundUnder(point, 0, width, angle, heightAt);
      const buried = high - (wall.grade.start + (wall.grade.end - wall.grade.start) * t) - MAX_WALL_GROUND_OVERLAP;
      if (buried > (lifts.get(run) ?? .15)) lifts.set(run, buried + .35);
    }
  }
  if (!lifts.size) return pieces;
  return pieces.map(piece => {
    const lift = lifts.get(runs.get(piece.id));
    if (!piece.grade || !lift) return piece;
    return { ...piece, grade: { start: piece.grade.start + lift, end: piece.grade.end + lift } };
  });
}

export function buildingBase(piece, heightAt, hostWall) {
  if (piece.grade) return piece.grade.start;
  const footprint = hardpointFootprint(piece, hostWall);
  if (!footprint) return wallGround(piece, heightAt).high + .3;
  const { width, depth, angle } = footprint;
  return groundUnder(piece.position, width, depth, angle, heightAt).high + .3;
}

export function buildingLevels(pieces, wallJoints, heightAt) {
  const walls = new Map(pieces.filter(piece => piece.start).map(piece => [piece.id, piece]));
  const result = new Map(pieces.map(piece => [piece.id, {
    base: buildingBase(piece, heightAt, walls.get(piece.wallId)), wall: piece.start ? piece : null, junctions: []
  }]));
  const neighbors = new Map([...walls.keys()].map(id => [id, new Set()]));
  for (const joint of wallJoints) {
    const [first, ...others] = joint.walls;
    for (const { id } of others) {
      neighbors.get(first.id).add(id);
      neighbors.get(id).add(first.id);
    }
  }

  const connectedTowers = new Map();
  for (const piece of pieces) {
    if (piece.type !== "stone-tower" && piece.type !== "timber-tower") continue;
    const wall = [...walls.values()].find(wall =>
      distance(piece.position, nearestOnSegment(piece.position, wall.start, wall.end)) < .6);
    if (!wall) continue;
    if (!connectedTowers.has(wall.id)) connectedTowers.set(wall.id, []);
    connectedTowers.get(wall.id).push(piece.id);
  }

  const visited = new Set();
  for (const id of walls.keys()) {
    if (visited.has(id)) continue;
    visited.add(id);
    const component = [id];
    for (const member of component) {
      for (const next of neighbors.get(member)) {
        if (!visited.has(next)) {
          visited.add(next);
          component.push(next);
        }
      }
    }
    const connected = [...component, ...component.flatMap(wallId => connectedTowers.get(wallId) ?? [])];
    const base = Math.max(...connected.map(pieceId => result.get(pieceId).base));
    if (!component.some(wallId => walls.get(wallId).grade)) {
      for (const pieceId of connected) result.get(pieceId).base = base;
    }
  }

  for (const piece of pieces) {
    if (piece.type !== "gate") continue;
    const host = walls.get(piece.wallId);
    if (host) {
      result.get(piece.id).gate = { width: wallWidth(host), top: wallBaseAt(host, piece.position, result.get(host.id).base) + wallHeight(host) };
    }
  }

  for (const joint of wallJoints) {
    const connected = joint.walls.map(({ id }) => walls.get(id));
    const [first, ...others] = connected;
    const mixed = others.some(piece => piece.type !== first.type || piece.design?.face !== first.design?.face
      || wallWidth(piece) !== wallWidth(first) || wallHeight(piece) !== wallHeight(first)
      || piece.design?.roof !== first.design?.roof);
    const decks = connected.map(piece => {
      const level = wallBaseAt(piece, joint.position, result.get(piece.id).base) + wallHeight(piece);
      return { piece, level };
    }).sort((a, b) => a.level - b.level);
    const low = decks[0];
    const high = decks.at(-1);
    const stepped = high.level - low.level > .45;
    if (!mixed && !joint.turns && !stepped) continue;
    const owner = Math.min(...connected.map(piece => piece.id));
    const base = result.get(owner).base;
    const bottom = Math.min(...connected.map(piece => wallBaseAt(piece, joint.position, result.get(piece.id).base)));
    const top = stepped ? low.level : high.level;
    const stairEnd = distance(joint.position, low.piece.start) > distance(joint.position, low.piece.end)
      ? low.piece.start : low.piece.end;
    const widest = Math.max(...connected.map(wallWidth));
    const roofed = connected.filter(piece => piece.design?.roof && piece.design.roof !== "none")
      .sort((a, b) => wallHeight(b) - wallHeight(a))[0];
    const walkways = connected.map(piece => piece.design?.walkway === true || !piece.design);
    result.get(owner).junctions.push({
      position: joint.position, radius: widest / 2 * 1.12 + .65,
      bottom: bottom - base,
      height: top - base + (walkways.some(Boolean) ? .35 : 0),
      stairs: stepped ? {
        toward: stairEnd, high: high.level - base + .35, low: low.level - base + .35,
        width: Math.min(wallWidth(low.piece), wallWidth(high.piece)) * .68,
        material: low.piece.design?.face ?? (low.piece.type === "timber-wall" ? "timber" : "stone"),
        core: low.piece.design?.core === "solid" ? null : low.piece.design?.core
      } : null,
      depth: Math.max(...connected.map(piece => piece.design?.foundation ?? 2.2)),
      material: mixed ? "stone" : first.design?.face ?? (first.type === "timber-wall" ? "timber" : "stone"),
      roof: roofed ? { material: roofed.design.roof, eave: wallBaseAt(roofed, joint.position, result.get(roofed.id).base) - base + wallHeight(roofed) + 6.8 } : null
    });
  }

  return result;
}
