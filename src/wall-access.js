import { distance, nearestOnSegment } from "./site.js";
import { firingDistances, troopRoutes } from "./wall-designs.js";
import { wallLayout, wallSections } from "./wall-layout.js";

const link = (a, b) => {
  a.neighbors.add(b);
  b.neighbors.add(a);
};

function pointAlong(start, end, t) {
  return { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t };
}

export function wallAccess(plan) {
  const runs = [];
  const towers = plan.pieces.filter(piece => piece.type === "stone-tower" || piece.type === "timber-tower");
  const gates = plan.pieces.filter(piece => piece.type === "gate");
  const layout = wallLayout(plan.pieces);
  for (const wall of plan.pieces) {
    if (!wall.design) continue;
    const length = distance(wall.start, wall.end);
    const spans = wallSections(wall, gates.filter(gate => gate.wallId === wall.id), layout.byWall.get(wall.id));
    for (const route of troopRoutes(wall.design)) {
      for (const { from, to } of spans) {
        const start = pointAlong(wall.start, wall.end, from / length);
        const end = pointAlong(wall.start, wall.end, to / length);
        runs.push({
          ...route, start, end, length: to - from, wallId: wall.id,
          firingPoints: route.firing ? firingDistances(from, to).map(at => pointAlong(wall.start, wall.end, at / length)) : []
        });
      }
    }
  }

  const endpoints = runs.flatMap(run => [{ position: run.start, run }, { position: run.end, run }]);
  const joinPoints = new Map();
  const towerNodes = new Map();
  const entryNodes = layout.entrances.map(entrance => ({
    ...entrance, position: entrance.foot, climbPosition: entrance.position, level: 0, neighbors: new Set()
  }));
  for (const run of runs) {
    const knots = [];
    const add = (position, at, connection) => {
      knots.push({ position, level: run.level, baseId: run.wallId, at, connection, neighbors: new Set() });
    };
    for (const endpoint of endpoints) {
      if (endpoint.run.type !== run.type || (run.type === "hallway" && Math.abs(endpoint.run.level - run.level) > 2)) continue;
      const projection = nearestOnSegment(endpoint.position, run.start, run.end);
      if (distance(endpoint.position, projection) <= .8) add(projection, projection.t, endpoint);
    }
    for (const tower of towers) {
      const deck = tower.type === "stone-tower" ? 31 : 22;
      if (run.level > deck + 1) continue;
      const projection = nearestOnSegment(tower.position, run.start, run.end);
      if (distance(tower.position, projection) > 7) continue;
      if (!towerNodes.has(tower.id)) towerNodes.set(tower.id, { position: tower.position, level: deck, baseId: tower.id, neighbors: new Set() });
      add(projection, projection.t, towerNodes.get(tower.id));
    }

    for (const entry of entryNodes) {
      if (entry.wallId !== run.wallId) continue;
      if (run.type === "hallway" && !run.entry) continue;
      const doorway = run.type === "hallway" ? entry.doorPosition : entry.climbPosition;
      const projection = nearestOnSegment(doorway, run.start, run.end);
      if (distance(doorway, projection) > .8) continue;
      if (run.type === "hallway") {
        const landing = { position: entry.climbPosition, level: run.level, baseId: run.wallId, neighbors: new Set() };
        link(entry, landing);
        add(projection, projection.t, landing);
      } else {
        add(projection, projection.t, entry);
      }
    }

    knots.sort((a, b) => a.at - b.at);
    for (const [index, node] of knots.entries()) {
      if (index) link(knots[index - 1], node);
      if (node.connection.neighbors) {
        link(node, node.connection);
      } else {
        const neighbor = joinPoints.get(node.connection);
        if (neighbor) link(node, neighbor);
        else joinPoints.set(node.connection, node);
      }
    }
  }

  const visited = new Set();
  const patrols = [];
  for (const tower of [...towerNodes.values(), ...entryNodes]) {
    if (visited.has(tower)) continue;
    const tour = [tower];
    const stack = [{ node: tower, neighbors: tower.neighbors.values() }];
    visited.add(tower);
    while (stack.length) {
      const { neighbors } = stack.at(-1);
      const next = neighbors.next();
      if (next.done) {
        stack.pop();
        if (stack.length) tour.push(stack.at(-1).node);
      } else if (!visited.has(next.value)) {
        const node = next.value;
        visited.add(node);
        tour.push(node);
        stack.push({ node, neighbors: node.neighbors.values() });
      }
    }
    if (tour.length > 2) patrols.push(tour.map(({ position, level, baseId }) => ({ position, level, baseId })));
  }
  return { runs, towers: [...towerNodes.values()], entrances: layout.entrances, patrols };
}
