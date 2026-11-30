import * as THREE from "../vendor/three/three.module.js";
import { BOULDERS, RIVER_LEVEL, SITE, ROADS, WATERWAYS, activeSite, distance, elevationAt, isInWater, marshEdgeDistance, nearestOnSegment, shoreDistance, terrainVariation, waterEdgeDistance } from "./site.js";
import { PIECES } from "./rules.js";

const relief = .78;
const waterHeight = RIVER_LEVEL * relief;
const hillColor = new THREE.Color("#75864b");
const valleyColor = new THREE.Color("#a3aa61");
const meadowColor = new THREE.Color("#8c9b58");
const sandColor = new THREE.Color("#cdb786");
const clayColor = new THREE.Color("#7e785c");
const cliffColor = new THREE.Color("#777366");
const undersea = new THREE.Color("#4c6770");
const marshGreen = new THREE.Color("#838757");
const step = 5;
const detailMargin = 230;
const horizonMargin = 3600;
const { clamp, smoothstep } = THREE.MathUtils;

export function addLandscape(scene) {
  const { mesh, heightAt, surfaceHeightAt, setTrenches } = createGround();
  scene.add(mesh);
  if (activeSite) {
    addSea(scene);
    addReeds(scene, heightAt);
  }
  addWater(scene);
  const roadMaterial = new THREE.MeshStandardMaterial({ color: "#c0a06c", roughness: 1, side: THREE.DoubleSide });
  const roads = ROADS.map(path => ribbon(path, 8.5, point => Math.max(heightAt(point), waterHeight) + .5, roadMaterial));
  scene.add(...roads);
  const forest = addForest(scene, surfaceHeightAt);
  for (const [index, rock] of BOULDERS.entries()) {
    const shape = new THREE.DodecahedronGeometry(1, 0);
    const stone = new THREE.Mesh(shape,
      new THREE.MeshStandardMaterial({ color: index % 2 ? "#8c8c76" : "#a5a191", roughness: .98 }));
    stone.position.set(rock.x, heightAt(rock) + 1.1, rock.y);
    stone.rotation.y = index * 1.57;
    stone.scale.set(rock.radius, rock.radius * .62, rock.radius * .84);
    stone.castShadow = true;
    stone.receiveShadow = true;
    scene.add(stone);
  }
  return {
    heightAt, surfaceHeightAt,
    updateTrenches(sectors, progress, pieces, traffic, time = 0) {
      const activity = Math.floor(time / 4) * 4;
      if (!setTrenches(sectors, progress, traffic, activity)) return false;
      for (const road of roads) {
        const vertices = road.geometry.attributes.position;
        for (let i = 0; i < vertices.count; i++) {
          const point = { x: vertices.getX(i), y: vertices.getZ(i) };
          vertices.setY(i, Math.max(surfaceHeightAt(point), waterHeight) + .5);
        }
        vertices.needsUpdate = true;
        road.geometry.computeVertexNormals();
      }
      forest(pieces ?? [], sectors, progress, activity);
      return true;
    },
    overlayHeightAt: point => Math.max(heightAt(point), waterHeight) + 1.4,
    updateForest: forest
  };
}

// Keep the survey and siege terrain at full resolution, then widen the grid toward the horizon.
function terrainAxis(span) {
  const distances = [];
  for (let reach = detailMargin, spacing = step; reach < horizonMargin;) {
    spacing = Math.min(85, spacing * 1.28);
    reach = Math.min(reach + spacing, horizonMargin);
    distances.push(reach);
  }
  const detailStart = distances.length;
  const detailEnd = detailStart + (span + detailMargin * 2) / step;
  const points = [
    ...distances.toReversed().map(distance => -distance),
    ...Array.from({ length: detailEnd - detailStart + 1 }, (_, index) => index * step - detailMargin),
    ...distances.map(distance => span + distance)
  ];
  return { points, detailStart, detailEnd, origin: detailStart + detailMargin / step };
}

function cellOnAxis(value, axis) {
  const { points, detailStart, detailEnd } = axis;
  if (value >= points[detailStart] && value < points[detailEnd]) {
    return Math.floor(value / step + axis.origin);
  }
  let low = 0;
  let high = points.length - 1;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (value < points[middle]) high = middle;
    else low = middle;
  }
  return low;
}

function createGround() {
  const east = terrainAxis(SITE.width);
  const south = terrainAxis(SITE.height);
  const cols = east.points.length - 1;
  const rows = south.points.length - 1;
  const stride = cols + 1;
  const heights = new Float32Array(stride * (rows + 1));
  const positions = new Float32Array(heights.length * 3);
  const colors = new Float32Array(positions.length);
  const indices = new Uint32Array(rows * cols * 6);
  const color = new THREE.Color();
  const materialColor = new THREE.Color();
  let triangleIndex = 0;

  for (let row = 0; row <= rows; row++) for (let col = 0; col <= cols; col++) {
    const x = east.points[col];
    const y = south.points[row];
    const index = row * stride + col;
    heights[index] = elevationAt({ x, y }) * relief;
    positions.set([x, heights[index], y], index * 3);
    if (row === rows || col === cols) continue;
    indices.set([index, index + stride, index + 1, index + stride, index + stride + 1, index + 1], triangleIndex);
    triangleIndex += 6;
  }

  for (let row = 0; row <= rows; row++) for (let col = 0; col <= cols; col++) {
    const point = { x: east.points[col], y: south.points[row] };
    const { x, y } = point;
    const index = row * stride + col;
    const level = heights[index] / relief;
    const noise = .13 * Math.sin(x / 36 - y / 44) + .08 * Math.cos(x / 13 + y / 25);
    const mottling = terrainVariation(x, y);
    const heightMix = clamp((level - 26) / 143 + noise, 0, 1);
    color.copy(valleyColor).lerp(meadowColor, heightMix).lerp(hillColor, heightMix ** 2);
    const bank = waterEdgeDistance(point, 16);
    if (activeSite) {
      const shore = shoreDistance(point);
      const beachWidth = activeSite.coast.beach * (1 + .26 * terrainVariation(x * .7, y * .7));
      const beach = smoothstep(shore, -3, 2) * (1 - smoothstep(shore, beachWidth * .64, beachWidth * 1.28))
        * (1 - smoothstep(level, 32, 49));
      const riverbank = (1 - smoothstep(bank, 0, 15)) * smoothstep(shore - bank, 2, 13);
      color.lerp(sandColor, Math.max(beach * .95, riverbank * .62));
      const wet = 1 - smoothstep(marshEdgeDistance(point), -9, 19);
      materialColor.copy(clayColor).lerp(marshGreen, .56 + mottling * .24);
      color.lerp(materialColor, wet * smoothstep(bank, -2, 2));

      // Color exposed rock from the actual mesh gradient so cliff faces fade into their grassy tops.
      const west = Math.max(0, col - 1);
      const right = Math.min(cols, col + 1);
      const north = Math.max(0, row - 1);
      const down = Math.min(rows, row + 1);
      const slopeX = (heights[row * stride + right] - heights[row * stride + west]) / (east.points[right] - east.points[west]);
      const slopeY = (heights[down * stride + col] - heights[north * stride + col]) / (south.points[down] - south.points[north]);
      const grade = Math.hypot(slopeX, slopeY) / relief;
      const stone = smoothstep(grade, .47 + mottling * .06, 1.27) * smoothstep(level, 25, 37);
      materialColor.copy(cliffColor).multiplyScalar(.97 + .08 * Math.sin(level * .31 + mottling * 2));
      color.lerp(materialColor, stone);
      color.lerp(undersea, 1 - smoothstep(bank, -8, 0));
    } else {
      const sand = clamp(1 - bank / 13, 0, 1);
      color.lerp(sandColor, Math.sqrt(sand) * .78);
    }
    color.multiplyScalar(1 + noise * .27 + mottling * .052);
    color.toArray(colors, index * 3);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;

  const surface = heights.slice();
  const baseColors = colors.slice();
  const soil = new THREE.Color("#675038");
  const mud = new THREE.Color("#534332");
  const worn = new THREE.Color();
  let previousSectors = null;
  let previousTraffic = null;
  let previousStage = 0;
  let previousActivity = 0;
  let footprint = [];
  let wornPaths = [];
  let altered = new Set();

  function rasterize(start, end, radius, extra) {
    const cells = [];
    const col0 = Math.max(east.detailStart, Math.floor((Math.min(start.x, end.x) - radius) / step + east.origin));
    const col1 = Math.min(east.detailEnd, Math.ceil((Math.max(start.x, end.x) + radius) / step + east.origin));
    const row0 = Math.max(south.detailStart, Math.floor((Math.min(start.y, end.y) - radius) / step + south.origin));
    const row1 = Math.min(south.detailEnd, Math.ceil((Math.max(start.y, end.y) + radius) / step + south.origin));
    for (let row = row0; row <= row1; row++) {
      for (let col = col0; col <= col1; col++) {
        const point = { x: east.points[col], y: south.points[row] };
        const closest = nearestOnSegment(point, start, end);
        const gap = distance(closest, point);
        if (gap >= radius) continue;
        cells.push({ index: row * stride + col, gap, t: closest.t, radius, ...extra });
      }
    }
    return cells;
  }

  function setTrenches(sectors, progress, traffic, activity) {
    const stage = Math.floor(progress * 20);
    if (!stage && !previousStage && !activity && !previousActivity) return false;
    const rebuilt = sectors !== previousSectors || traffic !== previousTraffic;
    if (!rebuilt && previousStage === stage && previousActivity === activity) return false;
    for (const index of altered) {
      surface[index] = heights[index];
      positions[index * 3 + 1] = heights[index];
      colors.set(baseColors.subarray(index * 3, index * 3 + 3), index * 3);
    }
    altered = new Set();
    if (rebuilt) {
      footprint = (sectors ?? []).flatMap(({ start, end, width }) =>
        rasterize(start, end, width ? width + 7 : 18.5, { cut: width ? width + 1 : 8.5 }));
      wornPaths = (traffic ?? []).flatMap(({ start, end, radius, since, advance }) =>
        rasterize(start, end, radius, { since, advance }));
    }
    const ground = new Map();
    for (const { index, gap, t, radius, cut } of footprint) {
      if (!stage || t > stage / 20) continue;
      const depth = Math.max(0, Math.min(4.6, (cut - gap) * .8));
      surface[index] = Math.min(surface[index], heights[index] - depth);
      positions[index * 3 + 1] = surface[index];
      ground.set(index, Math.max(ground.get(index) ?? 0, (1 - gap / radius) * .79));
    }
    for (const { index, gap, t, radius, since, advance } of wornPaths) {
      const elapsed = activity - since;
      if (elapsed <= 0 || advance && t > elapsed / advance) continue;
      const pressure = Math.min(1, elapsed / (advance ? 19 : 50)) * (1 - gap / radius);
      ground.set(index, Math.max(ground.get(index) ?? 0, pressure * .87));
    }
    for (const [index, pressure] of ground) {
      const tracks = (1 + Math.sin(index * 1.19)) * .065;
      worn.fromArray(baseColors, index * 3).lerp(surface[index] < heights[index] - 1.9 || pressure > .58 ? mud : soil,
        Math.min(1, pressure * (1 + tracks)));
      worn.toArray(colors, index * 3);
      altered.add(index);
    }
    if (rebuilt || previousStage !== stage) {
      geometry.attributes.position.needsUpdate = true;
      geometry.computeVertexNormals();
    }
    geometry.attributes.color.needsUpdate = true;
    previousSectors = sectors;
    previousTraffic = traffic;
    previousStage = stage;
    previousActivity = activity;
    return true;
  }

  function sample({ x, y }, levels) {
    const col = cellOnAxis(x, east);
    const row = cellOnAxis(y, south);
    const t = clamp((x - east.points[col]) / (east.points[col + 1] - east.points[col]), 0, 1);
    const u = clamp((y - south.points[row]) / (south.points[row + 1] - south.points[row]), 0, 1);
    const a = levels[row * stride + col];
    const b = levels[row * stride + col + 1];
    const c = levels[(row + 1) * stride + col];
    const d = levels[(row + 1) * stride + col + 1];
    if (t + u < 1) return a + (b - a) * t + (c - a) * u;
    return d + (c - d) * (1 - t) + (b - d) * (1 - u);
  }

  return { mesh, heightAt: point => sample(point, heights), surfaceHeightAt: point => sample(point, surface), setTrenches };
}

function ribbon(path, width, heightAt, material) {
  const positions = [];
  const indices = [];
  for (let index = 0; index < path.length; index++) {
    const previous = path[Math.max(0, index - 1)];
    const next = path[Math.min(path.length - 1, index + 1)];
    const tangent = Math.atan2(next.y - previous.y, next.x - previous.x);
    const offsetX = Math.sin(tangent) * width / 2;
    const offsetZ = -Math.cos(tangent) * width / 2;
    for (const sign of [-1, 1]) {
      const edge = { x: path[index].x + offsetX * sign, y: path[index].y + offsetZ * sign };
      positions.push(edge.x, heightAt(edge), edge.y);
    }
    const vertex = index * 2;
    if (index > 0) indices.push(vertex - 2, vertex - 1, vertex, vertex - 1, vertex + 1, vertex);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

function seededRandom(initial) {
  let seed = initial;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function addSea(scene) {
  const surface = new THREE.PlaneGeometry(SITE.width + horizonMargin * 2, SITE.height + horizonMargin * 2);
  surface.rotateX(-Math.PI / 2);
  const sea = new THREE.Mesh(surface, new THREE.MeshStandardMaterial({ color: "#507982", roughness: .44, metalness: .16 }));
  sea.position.set(SITE.width / 2, waterHeight, SITE.height / 2);
  sea.receiveShadow = true;
  scene.add(sea);

  const lines = [];
  const colors = [];
  const waveColor = new THREE.Color();
  const random = seededRandom(29481);
  for (let y = -1420; y < SITE.height + 1420; y += 29) for (let x = -1420; x < SITE.width + 1420; x += 37) {
    const start = { x: x + random() * 40, y: y + random() * 30 };
    const end = { x: start.x + 5 + random() * 17, y: start.y + 1 + random() * 2 };
    if (shoreDistance(start) >= -3 || shoreDistance(end) >= -3) continue;
    lines.push(new THREE.Vector3(start.x, waterHeight + .08, start.y), new THREE.Vector3(end.x, waterHeight + .08, end.y));
    waveColor.set("#a3c5b8").multiplyScalar(.54 + random() * .46);
    colors.push(waveColor.r, waveColor.g, waveColor.b, waveColor.r, waveColor.g, waveColor.b);
  }
  const ripples = new THREE.BufferGeometry().setFromPoints(lines);
  ripples.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  scene.add(new THREE.LineSegments(ripples, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .36 })));
}

function addReeds(scene, heightAt) {
  if (!activeSite.marshes?.length) return;
  const random = seededRandom(6387);
  const reeds = [];
  const spacing = 5.5;
  for (let y = -20; y < SITE.height + 20; y += spacing) for (let x = -20; x < SITE.width + 20; x += spacing) {
    const point = { x: x + random() * spacing, y: y + random() * spacing };
    const wet = 1 - smoothstep(marshEdgeDistance(point), -9, 12);
    const scattered = clamp(.61 + terrainVariation(point.x * .79, point.y * .82) * .58, .2, 1);
    if (random() >= wet * scattered || waterEdgeDistance(point, 1) < 0) continue;
    reeds.push({ ...point, height: 1.4 + random() * 3.8, tilt: random() - .5 });
  }
  const brush = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 4),
    new THREE.MeshStandardMaterial({ color: "#727047", roughness: 1 }), reeds.length);
  const stem = new THREE.Object3D();
  reeds.forEach((point, index) => {
    stem.position.set(point.x, heightAt(point) + point.height / 2, point.y);
    stem.scale.set(.43, point.height, .61);
    stem.rotation.z = point.tilt * .36;
    stem.updateMatrix();
    brush.setMatrixAt(index, stem.matrix);
  });
  brush.receiveShadow = true;
  scene.add(brush);
}

function addWater(scene) {
  const channelMaterial = activeSite ? null : new THREE.MeshStandardMaterial({
    color: "#467f88", roughness: .44, metalness: .12, side: THREE.DoubleSide
  });
  const current = new THREE.LineBasicMaterial({ color: "#b5ded0", transparent: true, opacity: .48 });
  for (const { path, width } of WATERWAYS) {
    if (channelMaterial) scene.add(ribbon(path, width + 2.4, () => waterHeight, channelMaterial));
    for (let index = 5; index < path.length - 4; index += 9) {
      const sway = Math.sin(index * 2.53) * width * .28;
      const points = path.slice(index, index + 3).map(({ x, y }) =>
        new THREE.Vector3(x + sway, waterHeight + .12, y));
      if (activeSite && points.some(point => shoreDistance({ x: point.x, y: point.z }) <= 0)) continue;
      scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), current));
    }
  }
}

function woodlandPoints() {
  const groves = [
    [111, 111, 96, 73, 37], [207, 52, 92, 53, 33], [73, 321, 69, 80, 30],
    [294, 575, 59, 60, 23], [787, 127, 120, 90, 61], [877, 388, 71, 114, 48],
    [676, 476, 96, 68, 38], [722, 602, 132, 61, 47], [533, 541, 55, 42, 19],
    [782, -59, 145, 83, 53], [1067, 385, 75, 216, 57], [-70, 149, 109, 156, 31],
    [88, 755, 171, 81, 42], [653, 734, 176, 81, 50]
  ];
  const random = seededRandom(23973);
  return (activeSite?.forests ?? groves).flatMap(([centerX, centerY, spreadX, spreadY, count]) => {
    const points = [];
    const candidates = activeSite ? Math.ceil(count * 2.6) : count;
    for (let index = 0; index < candidates; index++) {
      const angle = random() * Math.PI * 2;
      const radius = Math.sqrt(random()) * (activeSite ? 1.43 : 1);
      const x = centerX + Math.cos(angle) * radius * spreadX;
      const y = centerY + Math.sin(angle) * radius * spreadY;
      const tree = { x, y, size: 8 + random() * 16, spin: random() * 6.28, tint: random() };
      if (activeSite) {
        const growth = terrainVariation(x * .63, y * .63);
        const edge = radius + .27 * terrainVariation(x * .35 - 174, y * .52 + 79);
        const density = (1 - smoothstep(edge, .43, 1.33)) * clamp(.8 + growth * .57, .2, 1);
        if (random() >= density) continue;
        tree.size *= .82 + .25 * density;
      }
      if (!isInWater(tree, 6) && !ROADS.some(road => road.some(point => distance(tree, point) < 10))) points.push(tree);
    }
    return points;
  });
}

function addForest(scene, heightAt) {
  const trees = woodlandPoints();
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(.65, .9, 1, 5),
    new THREE.MeshStandardMaterial({ color: "#6b563e", roughness: 1 }), trees.length);
  const crown = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 6),
    new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: .96 }), trees.length * 2);
  const logs = new THREE.InstancedMesh(trunk.geometry, trunk.material, trees.length * 2);
  const cutWood = new THREE.InstancedMesh(new THREE.CircleGeometry(.54, 6),
    new THREE.MeshStandardMaterial({ color: "#c9a172", roughness: .93, side: THREE.DoubleSide }), trees.length);
  scene.add(trunk, crown, logs, cutWood);
  logs.castShadow = logs.receiveShadow = true;
  cutWood.receiveShadow = true;
  trunk.castShadow = crown.castShadow = true;
  crown.receiveShadow = true;
  const part = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const pine = new THREE.Color("#345a40");
  const fern = new THREE.Color("#66864e");
  const tint = new THREE.Color();

  function update(pieces, trenches = [], progress = 0, time = 0) {
    let count = 0;
    let felled = 0;
    const cutLines = trenches?.map(({ start, end }) => ({
      start, end: { x: THREE.MathUtils.lerp(start.x, end.x, progress), y: THREE.MathUtils.lerp(start.y, end.y, progress) }
    })) ?? [];
    for (const tree of trees) {
      const occupied = pieces.some(piece => {
        if (PIECES[piece.type].kind === "wall") {
          const radius = piece.design ? piece.design.width / 2 + 4 : 6;
          return distance(tree, nearestOnSegment(tree, piece.start, piece.end)) < radius;
        }
        return distance(tree, piece.position) < PIECES[piece.type].radius + 3;
      });
      if (occupied) continue;
      const base = heightAt(tree);
      const { x, y, size, spin } = tree;
      const clearing = 18 + Math.min(30, Math.max(0, time - 25) * .23);
      if (progress > 0 && cutLines.some(({ start, end }) => distance(tree, nearestOnSegment(tree, start, end)) < clearing)) {
        const length = size * .56;
        const tip = { x: x + Math.cos(spin) * length, y: y + Math.sin(spin) * length };
        const root = new THREE.Vector3(x, base + .47, y);
        const top = new THREE.Vector3(tip.x, heightAt(tip) + .38, tip.y);
        part.position.copy(root).lerp(top, .5);
        part.scale.set(.77, root.distanceTo(top), .77);
        part.quaternion.setFromUnitVectors(up, top.clone().sub(root).normalize());
        part.updateMatrix();
        logs.setMatrixAt(felled * 2, part.matrix);
        part.rotation.set(0, 0, 0);
        part.position.set(x, base + .65, y);
        part.scale.set(1, 1.3, 1);
        part.updateMatrix();
        logs.setMatrixAt(felled * 2 + 1, part.matrix);
        part.position.y = base + 1.31;
        part.rotation.x = -Math.PI / 2;
        part.scale.set(1.14, 1.14, 1.14);
        part.updateMatrix();
        cutWood.setMatrixAt(felled, part.matrix);
        felled++;
        continue;
      }
      part.rotation.set(0, spin, 0);
      part.scale.set(.54, size * .42, .54);
      part.position.set(x, base + size * .21, y);
      part.updateMatrix();
      trunk.setMatrixAt(count, part.matrix);
      for (const level of [0, 1]) {
        part.scale.setScalar(size * (level ? .24 : .31));
        part.scale.y = size * (level ? .62 : .65);
        part.position.y = base + size * (level ? .83 : .61);
        part.updateMatrix();
        crown.setMatrixAt(count * 2 + level, part.matrix);
        tint.copy(pine).lerp(fern, tree.tint * .75 + level * .12);
        crown.setColorAt(count * 2 + level, tint);
      }
      count++;
    }
    logs.count = felled * 2;
    cutWood.count = felled;
    logs.instanceMatrix.needsUpdate = cutWood.instanceMatrix.needsUpdate = true;
    if (felled) {
      logs.computeBoundingSphere();
      cutWood.computeBoundingSphere();
    }
    trunk.count = count;
    crown.count = count * 2;
    trunk.instanceMatrix.needsUpdate = crown.instanceMatrix.needsUpdate = true;
    crown.instanceColor.needsUpdate = true;
    trunk.computeBoundingSphere();
    crown.computeBoundingSphere();
  }

  update([]);
  return update;
}
