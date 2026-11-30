import * as THREE from "../vendor/three/three.module.js";
import { groundUnder, wallBaseAt, wallWidth } from "./building-levels.js";
import { distance } from "./site.js";

const material = new THREE.MeshStandardMaterial({ color: "#8d8471", roughness: .97, side: THREE.DoubleSide });
const cube = new THREE.BoxGeometry(1, 1, 1);
const octagon = new THREE.CylinderGeometry(1, 1, 1, 8);

export function addFooting(group, shape, point, size, top, bottom, rotation = 0) {
  const mesh = new THREE.Mesh(shape === "octagon" ? octagon : cube, material);
  mesh.position.set(point.x, (top + bottom) / 2, point.y);
  mesh.rotation.y = rotation;
  mesh.scale.set(size.width, top - bottom, size.depth);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.userData.material = material;
  group.add(mesh);
  return mesh;
}

export function addPad(group, footprint, heightAt, { x = 0, y = 0, shape = "box", top = .01 } = {}) {
  const cos = Math.cos(footprint.angle);
  const sin = Math.sin(footprint.angle);
  const position = { x: group.position.x + x * cos - y * sin, y: group.position.z + x * sin + y * cos };
  const ground = groundUnder(position, footprint.width, footprint.depth, footprint.angle, heightAt);
  const bottom = Math.min(top - 1, ground.low - group.position.y - 1.4);
  const size = shape === "octagon" ? { width: footprint.width / 2, depth: footprint.depth / 2 } : footprint;
  return addFooting(group, shape, { x, y }, size, top, bottom, shape === "octagon" ? Math.PI / 8 : 0);
}

export function addWallFooting(root, wall, spans, heightAt) {
  const { start, end } = wall;
  const length = distance(start, end);
  const dx = (end.x - start.x) / length;
  const dy = (end.y - start.y) / length;
  const half = wallWidth(wall) / 2 + .7;
  const burial = wall.design?.foundation ?? 2.2;
  const positions = [];
  const indices = [];
  for (const { from, to } of spans) {
    const sections = Math.ceil((to - from) / 3);
    const first = positions.length / 3;
    for (let index = 0; index <= sections; index++) {
      const along = from + (to - from) * index / sections;
      for (const side of [-half, half]) {
        const x = dx * along - dy * side;
        const y = dy * along + dx * side;
        const top = wallBaseAt(wall, { x: start.x + dx * along, y: start.y + dy * along }, root.position.y) - root.position.y;
        const lower = heightAt({ x: start.x + x, y: start.y + y }) - root.position.y - burial;
        positions.push(x, Math.min(top - burial, lower), y, x, top, y);
      }
      if (!index) continue;
      const n = first + index * 4;
      indices.push(n - 4, n, n - 3, n - 3, n, n + 1,
        n - 3, n + 1, n - 1, n - 1, n + 1, n + 3,
        n - 1, n + 3, n - 2, n - 2, n + 3, n + 2,
        n - 2, n + 2, n - 4, n - 4, n + 2, n);
    }
    const last = first + sections * 4;
    indices.push(first, first + 1, first + 2, first + 2, first + 1, first + 3,
      last, last + 2, last + 1, last + 2, last + 3, last + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.userData.material = material;
  mesh.userData.ownGeometry = true;
  root.add(mesh);
}
