import { wallBaseAt } from "./building-levels.js";
import * as THREE from "../vendor/three/three.module.js";
import { FINISHES, SLIT_HALF_WIDTH, firingDistances, wallSection } from "./wall-designs.js";

export const wallMaterials = Object.fromEntries(Object.entries(FINISHES).map(([name, finish]) => [
  name, new THREE.MeshStandardMaterial({ color: finish.color, roughness: .88, side: THREE.DoubleSide })
]));

function intervals(pattern, start, end) {
  if (pattern === "solid") return [[start, end]];
  if (pattern === "posts") return firingDistances(start, end).map(at => [at - .28, at + .28]);
  if (pattern === "merlons") {
    const lengths = [];
    for (let at = start; at + 2.4 < end; at += 7) lengths.push([at, Math.min(at + 3.7, end)]);
    return lengths;
  }
  const lengths = [];
  let from = start;
  for (const at of firingDistances(start, end)) {
    lengths.push([from, at - SLIT_HALF_WIDTH]);
    from = at + SLIT_HALF_WIDTH;
  }
  lengths.push([from, end]);
  return lengths;
}

function cutOpenings(spans, entrances, opening) {
  return entrances.reduce((result, entrance) => result.flatMap(([from, to]) => {
    const center = opening === "door" ? entrance.doorAt : entrance.at;
    const left = center - 1.65;
    const right = center + 1.65;
    if (left >= to || right <= from) return [[from, to]];
    return [[from, Math.min(to, left)], [Math.max(from, right), to]].filter(([a, b]) => b - a > .05);
  }), spans);
}

export function addDesignedWall(group, piece, spans, entrances, length) {
  const { end, start, design } = piece;
  const dx = (end.x - start.x) / length;
  const dz = (end.y - start.y) / length;
  const sectionsByMaterial = new Map();

  for (const { from: spanStart, to: spanEnd, outside } of spans) {
    for (const { points, pattern, material, entryGap } of wallSection(design, outside)) {
      if (material === "footing") continue;
      if (!sectionsByMaterial.has(material)) sectionsByMaterial.set(material, { positions: [], indices: [] });
      const { positions, indices } = sectionsByMaterial.get(material);
      const caps = THREE.ShapeUtils.triangulateShape(points.map(([x, y]) => new THREE.Vector2(x, y)), []);
      const sections = intervals(pattern, spanStart, spanEnd);
      for (const [from, to] of entryGap ? cutOpenings(sections, entrances, entryGap) : sections) {
        const columns = Math.max(1, Math.ceil((to - from) / 5));
        const firstVertex = positions.length / 3;
        const corners = points.length;
        for (let step = 0; step <= columns; step++) {
          const distance = from + (to - from) * step / columns;
          const x = dx * distance;
          const z = dz * distance;
          const rise = wallBaseAt(piece, { x: start.x + x, y: start.y + z }, group.position.y) - group.position.y;
          for (const [side, y] of points) positions.push(x - dz * side, y + rise, z + dx * side);
          if (!step) continue;
          const row = firstVertex + step * corners;
          for (let index = 0; index < corners; index++) {
            const next = (index + 1) % corners;
            indices.push(row + index, row - corners + index, row + next,
              row + next, row - corners + index, row - corners + next);
          }
        }
        const lastVertex = firstVertex + columns * corners;
        for (const [a, b, c] of caps) {
          indices.push(firstVertex + a, firstVertex + b, firstVertex + c, lastVertex + c, lastVertex + b, lastVertex + a);
        }
      }
    }
  }

  for (const [name, { positions, indices }] of sectionsByMaterial) {
    if (!positions.length) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, wallMaterials[name]);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.userData.material = wallMaterials[name];
    mesh.userData.ownGeometry = true;
    group.add(mesh);
  }
}
