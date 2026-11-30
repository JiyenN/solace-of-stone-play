import * as THREE from "../vendor/three/three.module.js";
import { PIECES, towerCoverage } from "./rules.js";
import { distance } from "./site.js";
import { addDesignedWall, wallMaterials } from "./designed-wall.js";
import { buildingBase, groundUnder, hardpointFootprint, wallBaseAt, wallHeight, wallWidth } from "./building-levels.js";
import { addPad, addWallFooting } from "./foundations.js";
import { wallSections } from "./wall-layout.js";
import { addWallEntrance } from "./wall-entrances.js";

const boxShape = new THREE.BoxGeometry(1, 1, 1);
const octagon = new THREE.CylinderGeometry(1, 1.09, 1, 8);
const roofShape = new THREE.ConeGeometry(1, 1, 4);
const pierShape = new THREE.CylinderGeometry(1, 1, 1, 8);
const hipRoof = new THREE.ConeGeometry(1, 1, 8);
const markerShape = new THREE.RingGeometry(3.8, 5.2, 24);
markerShape.rotateX(-Math.PI / 2);

const matte = color => new THREE.MeshStandardMaterial({ color, roughness: .9, side: THREE.DoubleSide });
const stone = matte("#b6b5a2");
const trim = matte("#d5ccb3");
const timber = matte("#80563a");
const lighterTimber = matte("#a87249");
const slate = matte("#465958");
const iron = matte("#413c31");
const banner = matte("#a54137");
const draft = new THREE.MeshStandardMaterial({ color: "#76aa85", transparent: true, opacity: .62, depthWrite: false, side: THREE.DoubleSide });
const invalidDraft = new THREE.MeshStandardMaterial({ color: "#c65b47", transparent: true, opacity: .6, depthWrite: false, side: THREE.DoubleSide });
const selected = matte("#cfad61");
const removal = matte("#c8524c");
const damaged = matte("#765c49");
const validMarker = new THREE.MeshBasicMaterial({ color: "#e8f0c5", side: THREE.DoubleSide });
const invalidMarker = new THREE.MeshBasicMaterial({ color: "#e77762", side: THREE.DoubleSide });

function addPart(group, geometry, material, dimensions, x, y, z, rotation = 0) {
  const part = new THREE.Mesh(geometry, material);
  part.scale.set(...dimensions);
  part.position.set(x, y, z);
  part.rotation.y = rotation;
  part.castShadow = true;
  part.receiveShadow = true;
  part.userData.material = material;
  group.add(part);
  return part;
}

const box = (group, material, width, height, depth, x, y, z, rotation) =>
  addPart(group, boxShape, material, [width, height, depth], x, y, z, rotation);

function buildKeep(group) {
  box(group, stone, 24, 29, 21, 0, 13, 0);
  box(group, trim, 27, 2.4, 24, 0, 27, 0);
  box(group, slate, 15, 2, 13, 0, 28, 0);
  for (const x of [-11, 11]) {
    for (const z of [-10, 10]) {
      box(group, stone, 8.5, 34, 8.5, x, 15, z);
      box(group, trim, 9.6, 2.4, 9.6, x, 32, z);
      for (const dx of [-3.2, 3.2]) {
        for (const dz of [-3.2, 3.2]) box(group, trim, 2.6, 3, 2.6, x + dx, 34.5, z + dz);
      }
    }
  }
  box(group, iron, 5.6, 9, 1.2, 0, 3, 10.75);
  box(group, iron, 2, 4, 1.1, -7, 19, 10.75);
  box(group, iron, 2, 4, 1.1, 7, 19, 10.75);
  box(group, iron, .5, 10, .5, -3, 33, 0);
  box(group, banner, 5, 3.6, .35, -.55, 37, 0);
}

function buildTower(group, piece) {
  if (piece.type === "timber-tower") {
    box(group, timber, 14, 24, 14, 0, 10, 0);
    box(group, lighterTimber, 19, 5.3, 19, 0, 21, 0);
    addPart(group, roofShape, slate, [14.3, 7, 14.3], 0, 27, 0, Math.PI / 4);
    for (const x of [-6.4, 6.4]) {
      for (const z of [-6.4, 6.4]) box(group, lighterTimber, 1.8, 21, 1.8, x, 8.5, z);
    }
    return;
  }
  addPart(group, octagon, stone, [8.6, 33, 8.6], 0, 14.5, 0, Math.PI / 8);
  addPart(group, octagon, trim, [10.4, 3, 10.4], 0, 30, 0, Math.PI / 8);
  addPart(group, octagon, slate, [8.8, 1, 8.8], 0, 31.6, 0, Math.PI / 8);
  for (let index = 0; index < 8; index++) {
    const angle = index * Math.PI / 4;
    box(group, trim, 3, 4, 3.4, Math.cos(angle) * 8.3, 33, Math.sin(angle) * 8.3, -angle);
  }
}

function buildGate(group, root, piece, footprint, heightAt, gate) {
  const top = Math.max(13.2, (gate?.top ?? 0) - root.position.y);
  const { depth } = footprint;
  for (const x of [-6.3, 6.3]) {
    box(group, stone, 4.5, top + 1.5, depth, x, (top - 1.5) / 2, 0);
    box(group, trim, 5.4, 2.4, depth + .8, x, top - 1.2, 0);
  }
  const ground = groundUnder(piece.position, 9.3, 2.2, piece.facing, heightAt);
  const bottom = Math.min(-.65, ground.low - root.position.y - .5);
  box(group, timber, 9.3, 8.6 - bottom, 1.8, 0, (8.6 + bottom) / 2, 0);
  box(group, stone, 16, top - 8.6, depth - .4, 0, (top + 8.6) / 2, 0);
  box(group, trim, 16.4, .6, depth + .2, 0, top - .25, 0);
  for (const x of [-3, 0, 3]) box(group, lighterTimber, .65, 8.2 - bottom, .3, x, (8.2 + bottom) / 2, .95);
}

function addJunction(root, joint, heightAt) {
  const x = joint.position.x - root.position.x;
  const z = joint.position.y - root.position.z;
  const diameter = joint.radius * 2;
  const footing = { width: diameter + 1.1, depth: diameter + 1.1, angle: 0 };
  const pad = addPad(root, footing, heightAt, { x, y: z, shape: "octagon", top: joint.bottom + .01 });
  const buried = heightAt(joint.position) - root.position.y - joint.depth;
  if (pad.position.y - pad.scale.y / 2 > buried) {
    pad.scale.y = joint.bottom + .01 - buried;
    pad.position.y = (joint.bottom + .01 + buried) / 2;
  }
  const material = wallMaterials[joint.material];
  addPart(root, pierShape, material, [joint.radius, joint.height - joint.bottom, joint.radius], x, (joint.height + joint.bottom) / 2, z, Math.PI / 8);
  addPart(root, pierShape, joint.material === "timber" ? lighterTimber : trim,
    [joint.radius + .24, .52, joint.radius + .24], x, joint.height - .26, z, Math.PI / 8);
  if (joint.stairs) {
    const { toward, high, low, width, material: face, core } = joint.stairs;
    const length = distance(joint.position, toward);
    const dx = (toward.x - joint.position.x) / length;
    const dz = (toward.y - joint.position.y) / length;
    const rotation = -Math.atan2(dz, dx);
    const rise = high - low;
    const steps = Math.ceil(rise / .85);
    const run = Math.min(length * .75, rise * 1.55);
    for (let index = 0; index < steps; index++) {
      const progress = run * (index + .5) / steps;
      const y = high - rise * index / steps;
      const depth = y - low;
      box(root, wallMaterials[core] ?? wallMaterials[face], run / steps + .04, depth, width,
        x + dx * progress, low + depth / 2, z + dz * progress, rotation);
      box(root, wallMaterials[face], run / steps + .08, .18, width + .12,
        x + dx * progress, y - .09, z + dz * progress, rotation);
    }
  }
  if (joint.roof) {
    const { eave, material } = joint.roof;
    const height = eave - joint.height;
    if (height > 0) {
      for (const angle of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
        const r = joint.radius * .77;
        box(root, timber, .46, height, .46, x + r * Math.cos(angle), joint.height + height / 2, z + r * Math.sin(angle));
      }
    }
    const rise = material === "thatch" ? 3.8 : 2.35;
    addPart(root, hipRoof, wallMaterials[material], [joint.radius + .9, rise, joint.radius + .9],
      x, Math.max(eave, joint.height) + rise / 2, z, Math.PI / 8);
  }
}

function addWall(group, piece, gates, heightAt, layout, placement) {
  const { start, end, type } = piece;
  const length = distance(start, end);
  if (length < .1) return;
  const spans = wallSections(piece, gates, layout);
  addWallFooting(group, piece, spans, heightAt);
  if (piece.design) {
    const entrances = layout?.entrances ?? [];
    addDesignedWall(group, piece, spans, entrances, length);
    for (const entrance of entrances) addWallEntrance(group, entrance, piece.design, heightAt, piece);
  } else {
    const dx = (end.x - start.x) / length;
    const dz = (end.y - start.y) / length;
    const rotation = -Math.atan2(dz, dx);
    const isStone = type === "stone-wall";
    const width = wallWidth(piece);
    const height = wallHeight(piece);
    for (const { from, to, outside } of spans) {
      const center = (from + to) / 2;
      const riseAt = along => wallBaseAt(piece, { x: start.x + dx * along, y: start.y + dz * along }, group.position.y) - group.position.y;
      const body = box(group, isStone ? stone : timber, to - from, height, width,
        dx * center, height / 2 + riseAt(center), dz * center, rotation);
      const rise = riseAt(to) - riseAt(from);
      if (Math.abs(rise) > .001) {
        body.geometry = boxShape.clone();
        const vertices = body.geometry.attributes.position;
        for (let index = 0; index < vertices.count; index++) {
          vertices.setY(index, vertices.getY(index) + vertices.getX(index) * rise / height);
        }
        body.geometry.computeVertexNormals();
        body.userData.ownGeometry = true;
      }
      for (let progress = from + 3; progress < to - 2; progress += (isStone ? 10.5 : 6)) {
        const x = dx * progress;
        const z = dz * progress;
        for (const side of outside ? [outside] : [-1, 1]) {
          const offset = side * width * .315;
          box(group, isStone ? trim : lighterTimber, isStone ? 4.6 : 2.1, 2.8, width * .335,
            x - dz * offset, height + 1.15 + riseAt(progress), z + dx * offset, rotation);
        }
      }
    }
  }
  for (const joint of placement?.junctions ?? []) addJunction(group, joint, heightAt);
}

export function createStructure(piece, heightAt, gates = [], layout, placement) {
  const root = new THREE.Group();
  const { position } = piece;
  const gate = placement?.gate;
  const hostWall = gate ? { design: { width: gate.width } } : undefined;
  const base = placement?.base ?? buildingBase(piece, heightAt, hostWall);
  root.position.set(position.x, base, position.y);
  const kind = PIECES[piece.type].kind;
  if (kind === "wall") {
    addWall(root, piece, gates, heightAt, layout, placement);
    return root;
  }

  const body = new THREE.Group();
  root.userData.body = body;
  root.add(body);
  const footprint = hardpointFootprint(piece, hostWall);
  if (kind === "gate") {
    root.rotation.y = -piece.facing;
    for (const x of [-6.3, 6.3]) addPad(root, { ...footprint, width: 5.4 }, heightAt, { x });
    buildGate(body, root, piece, footprint, heightAt, gate);
  } else {
    addPad(root, footprint, heightAt, { shape: piece.type === "stone-tower" ? "octagon" : "box" });
    if (kind === "keep") buildKeep(body);
    else buildTower(body, piece);
  }
  return root;
}

export function colorStructure(group, mode) {
  const overrides = { selected, removal, damaged, draft, invalid: invalidDraft };
  group.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.material = overrides[mode] ?? mesh.userData.material;
    mesh.castShadow = mode !== "draft" && mode !== "invalid";
  });
}

export function placeMarker(position, heightAt, invalid) {
  const marker = new THREE.Mesh(markerShape, invalid ? invalidMarker : validMarker);
  marker.position.set(position.x, heightAt(position), position.y);
  return marker;
}

const arcFill = new THREE.MeshBasicMaterial({
  color: "#70478e", opacity: .25, transparent: true, side: THREE.DoubleSide, depthWrite: false
});
const draftFill = arcFill.clone();
draftFill.color.set("#8552aa");
draftFill.opacity = .35;
const invalidFill = draftFill.clone();
invalidFill.color.set("#b14842");
const outline = new THREE.LineBasicMaterial({ color: "#674281", opacity: .85, transparent: true, depthWrite: false });
const previewOutline = outline.clone();
previewOutline.color.set("#d9b1f7");
const invalidOutline = previewOutline.clone();
invalidOutline.color.set("#ea9a90");
const ringLine = new THREE.LineDashedMaterial({
  color: "#785298", opacity: .88, transparent: true, dashSize: 6, gapSize: 5, depthWrite: false
});

function line(group, samples, material) {
  const mesh = new THREE.Line(new THREE.BufferGeometry().setFromPoints(samples), material);
  mesh.userData.ownGeometry = true;
  mesh.computeLineDistances();
  mesh.renderOrder = 3;
  group.add(mesh);
}

export function createCoverage(tower, heightAt, mode = "") {
  const group = new THREE.Group();
  const { radius, start, end } = towerCoverage(tower);
  const position = tower.position;
  const sample = (r, angle) => {
    const x = position.x + r * Math.cos(angle);
    const z = position.y + r * Math.sin(angle);
    return new THREE.Vector3(x, heightAt({ x, y: z }), z);
  };

  const angleSteps = 36;
  const radiusSteps = Math.ceil(radius / 6);
  const positions = [];
  const indices = [];
  for (let row = 0; row <= radiusSteps; row++) {
    for (let col = 0; col <= angleSteps; col++) {
      const point = sample(radius * row / radiusSteps, start + (end - start) * col / angleSteps);
      positions.push(point.x, point.y, point.z);
      if (!row || !col) continue;
      const n = row * (angleSteps + 1) + col;
      indices.push(n, n - 1, n - angleSteps - 2, n, n - angleSteps - 2, n - angleSteps - 1);
    }
  }
  const wedgeShape = new THREE.BufferGeometry();
  wedgeShape.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  wedgeShape.setIndex(indices);
  const wedge = new THREE.Mesh(wedgeShape, mode === "invalid" ? invalidFill : mode === "draft" ? draftFill : arcFill);
  wedge.userData.ownGeometry = true;
  wedge.renderOrder = 2;
  group.add(wedge);

  line(group, Array.from({ length: 161 }, (_, index) => sample(radius, index * Math.PI / 80)), ringLine);
  const sectorLine = mode === "invalid" ? invalidOutline : mode === "draft" ? previewOutline : outline;
  const radialLine = angle => Array.from({ length: radiusSteps + 1 }, (_, index) => sample(radius * index / radiusSteps, angle));
  line(group, [
    ...radialLine(start),
    ...Array.from({ length: angleSteps + 1 }, (_, index) => sample(radius, start + (end - start) * index / angleSteps)),
    ...radialLine(end).reverse()
  ], sectorLine);
  return group;
}

export function disposeGroup(group) {
  group.traverse(object => {
    if (object.userData.ownGeometry) object.geometry.dispose();
  });
}
