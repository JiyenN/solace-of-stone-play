import { wallBaseAt } from "./building-levels.js";
import * as THREE from "../vendor/three/three.module.js";
import { distance } from "./site.js";

const colors = { hallway: "#72ddd0", walkway: "#f1bd58" };
const dot = new THREE.SphereGeometry(1, 7, 5);
const guardMaterial = new THREE.MeshBasicMaterial({ color: "#fff5ce", depthTest: false, depthWrite: false });
const entryMaterial = new THREE.MeshBasicMaterial({ color: "#ffaa82", depthTest: false, depthWrite: false });
const linksMaterial = new THREE.MeshBasicMaterial({ color: "#decaa0", depthTest: false, depthWrite: false });
const routePaint = Object.fromEntries(Object.entries(colors).map(([type, color]) => [type, {
  line: new THREE.LineBasicMaterial({ color, opacity: .9, transparent: true, depthTest: false, depthWrite: false }),
  dot: new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false })
}]));

function point3d(point, altitude) {
  return new THREE.Vector3(point.x, altitude + .8, point.y);
}

function interpolate(start, end, t) {
  return { x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t };
}

function marker(group, point, material, radius) {
  const mesh = new THREE.Mesh(dot, material);
  mesh.position.copy(point);
  mesh.scale.setScalar(radius);
  mesh.renderOrder = 7;
  group.add(mesh);
  return mesh;
}

export function drawWallAccess(group, access, heightAt, construction) {
  const altitude = (point, level, baseId) => {
    const structure = construction.get(baseId);
    if (!structure) return heightAt(point) + level;
    return (structure.wall ? wallBaseAt(structure.wall, point, structure.base) : structure.base) + level;
  };
  for (const run of access.runs) {
    const level = altitude(run.start, run.level, run.wallId);
    const points = [point3d(run.start, level), point3d(run.end, altitude(run.end, run.level, run.wallId))];
    const path = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), routePaint[run.type].line);
    path.userData.ownGeometry = true;
    path.renderOrder = 6;
    group.add(path);
    for (const point of run.firingPoints) marker(group, point3d(point, altitude(point, run.level, run.wallId)), routePaint[run.type].dot, 1.25);
  }
  for (const tower of access.towers) marker(group, point3d(tower.position, altitude(tower.position, tower.level, tower.baseId)), linksMaterial, 2.25);

  for (const entrance of access.entrances) {
    marker(group, point3d(entrance.foot, heightAt(entrance.foot)), entryMaterial, 2.2);
  }

  const walkers = access.patrols.map(route => {
    const tour = route.map(node => ({ position: node.position, level: altitude(node.position, node.level, node.baseId) }));
    const legs = [];
    let length = 0;
    for (let i = 1; i < tour.length; i++) {
      const from = tour[i - 1];
      const to = tour[i];
      const span = Math.hypot(distance(from.position, to.position), to.level - from.level);
      if (span < .01) continue;
      legs.push({ from, to, span, start: length });
      length += span;
    }
    return { length, legs, mesh: marker(group, point3d(tour[0].position, tour[0].level), guardMaterial, 2.15) };
  });

  return elapsed => {
    for (const { length, legs, mesh } of walkers) {
      if (!length) continue;
      const at = (elapsed * 12) % length;
      const leg = legs.find(item => at < item.start + item.span);
      const progress = (at - leg.start) / leg.span;
      const position = interpolate(leg.from.position, leg.to.position, progress);
      const level = THREE.MathUtils.lerp(leg.from.level, leg.to.level, progress);
      mesh.position.copy(point3d(position, level + 1));
    }
    return walkers.length > 0;
  };
}
