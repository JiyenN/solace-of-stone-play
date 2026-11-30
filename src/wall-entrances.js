import { wallBaseAt } from "./building-levels.js";
import * as THREE from "../vendor/three/three.module.js";
import { ENTRY_DOOR_OFFSET, troopRoutes } from "./wall-designs.js";

const cube = new THREE.BoxGeometry(1, 1, 1);
const matte = color => new THREE.MeshStandardMaterial({ color, roughness: .88 });
const wood = matte("#8f6344");
const darkWood = matte("#5f412e");
const stone = matte("#a59c85");
const stoneTrim = matte("#c3b398");

export function addWallEntrance(root, entry, design, heightAt, wall) {
  const { position, foot, interior, level, method } = entry;
  const side = design.width / 2;
  const base = wallBaseAt(wall, position, root.position.y);
  const toe = heightAt(foot) - base;
  const footOffset = (foot.x - position.x) * interior.x + (foot.y - position.y) * interior.y;
  const angle = Math.atan2(interior.x, interior.y);
  const across = { x: interior.y, y: -interior.x };

  function box(material, width, height, depth, x, y, z) {
    const part = new THREE.Mesh(cube, material);
    part.position.set(position.x - root.position.x + across.x * x + interior.x * z,
      base - root.position.y + y,
      position.y - root.position.z + across.y * x + interior.y * z);
    part.rotation.y = angle;
    part.scale.set(width, height, depth);
    part.castShadow = part.receiveShadow = true;
    part.userData.material = material;
    root.add(part);
  }

  const crown = design.batter ? side * .84 : side;
  if (method === "ladder") {
    const climb = Math.max(.2, level + .8 - toe);
    for (const x of [-1.1, 1.1]) box(darkWood, .42, climb, .45, x, toe + climb / 2, side + .8);
    for (let y = toe + 1; y < level + .65; y += 1.25) {
      box(wood, 2.2, .28, .45, 0, y, side + .8);
    }
    box(wood, 2.6, .4, side - crown + 1.4, 0, level, (side + crown) / 2 + .4);
  } else if (method === "external") {
    const steps = Math.max(3, Math.ceil((level - toe) / .95));
    const run = footOffset - crown;
    for (let index = 0; index < steps; index++) {
      const progress = (index + 1) / steps;
      const z = footOffset - run * (index + .5) / steps;
      const y = THREE.MathUtils.lerp(toe, level, progress);
      const tread = { x: position.x + interior.x * z, y: position.y + interior.y * z };
      const floor = Math.min(y - .65, heightAt(tread) - base - .7);
      box(stone, 4.4, y - floor, run / steps + .12, 0, (floor + y) / 2, z);
      box(stoneTrim, 4.55, .22, run / steps + .17, 0, y - .05, z);
    }
  } else {
    const bottom = Math.min(toe - 1, -1);
    const tower = level + 2.7;
    const left = -2.5;
    const right = ENTRY_DOOR_OFFSET + 2.1;
    const doorHalf = 1.3;
    const middle = (left + right) / 2;
    for (const x of [left, right]) box(stone, .72, tower - bottom, 4.8, x, (tower + bottom) / 2, side + 1.25);
    const facade = (a, b) => box(stone, b - a, tower - bottom, .65, (a + b) / 2, (tower + bottom) / 2, side + 3.58);
    facade(left, ENTRY_DOOR_OFFSET - doorHalf);
    facade(ENTRY_DOOR_OFFSET + doorHalf, right);
    const lintel = Math.min(tower - .3, toe + 5);
    box(stone, doorHalf * 2, tower - lintel, .65, ENTRY_DOOR_OFFSET, (tower + lintel) / 2, side + 3.58);
    box(stoneTrim, right - left + 1, .65, 5.15, middle, tower, side + 1.25);
    box(stoneTrim, 3.05, .45, .45, ENTRY_DOOR_OFFSET, lintel, side + 3.65);
    for (let y = toe + .8, step = 0; y < level; y += .8, step++) {
      const turns = step % 4;
      const x = turns < 2 ? -1.1 : 1.1;
      const z = side + (turns === 0 || turns === 3 ? 2.5 : .55);
      box(stoneTrim, 2.15, .24, 1.75, x, y, z);
    }
  }

  for (const route of troopRoutes(design).filter(route => route.type === "hallway").slice(0, 1)) {
    const face = design.batter ? side * (1 - .16 * (route.level + 2.3) / design.height) : side;
    for (const jamb of [-1.5, 1.5]) box(stoneTrim, .32, 4.55, .56,
      ENTRY_DOOR_OFFSET + jamb, route.level + 2.25, face);
    box(stoneTrim, 3.25, .38, .64, ENTRY_DOOR_OFFSET, route.level + 4.6, face);

    const landing = method === "external"
      ? THREE.MathUtils.lerp(footOffset, crown, THREE.MathUtils.clamp((route.level - toe) / Math.max(.1, level - toe), 0, 1))
      : side + (method === "ladder" ? .95 : 2.15);
    box(method === "ladder" ? wood : stoneTrim, ENTRY_DOOR_OFFSET + 2.8, .42, 2.25,
      ENTRY_DOOR_OFFSET / 2, route.level - .21, landing);
    const bridge = Math.max(.6, landing - face);
    box(method === "ladder" ? wood : stoneTrim, 2.8, .42, bridge + .4,
      ENTRY_DOOR_OFFSET, route.level - .21, face + bridge / 2);
  }
}
