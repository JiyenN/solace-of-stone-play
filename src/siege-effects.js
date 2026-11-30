import * as THREE from "../vendor/three/three.module.js";

const box = new THREE.BoxGeometry(1, 1, 1);
const round = new THREE.IcosahedronGeometry(1, 0);
const wheel = new THREE.CylinderGeometry(1, 1, 1, 10);
const tint = new THREE.Color();
const normal = new THREE.Vector3(1, 0, 0);
const cast = new THREE.Vector3();
const pose = new THREE.Object3D();
const point = new THREE.Vector3();
const seed = (n) => {
  const noise = Math.sin(n * 12.9898 + 78.233) * 43758.5453123;
  return noise - Math.floor(noise);
};

export function createSiegeEffects(parent) {
  const matte = new THREE.MeshStandardMaterial({ roughness: .9 });
  const glow = new THREE.MeshBasicMaterial({ color: "white", toneMapped: false });
  const mist = new THREE.MeshBasicMaterial({ color: "white", transparent: true, opacity: .23, depthWrite: false });
  const make = (geometry, material, capacity) => {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    parent.add(mesh);
    return mesh;
  };
  let planks = make(box, matte, 1600);
  let heads = make(round, matte, 420);
  let tires = make(wheel, matte, 120);
  let flashes = make(round, glow, 180);
  let clouds = make(round, mist, 150);
  const meshes = () => [planks, heads, tires, flashes, clouds];

  function grow(mesh, needed) {
    if (mesh.instanceMatrix.count >= needed) return mesh;
    const index = parent.children.indexOf(mesh);
    const replacement = make(mesh.geometry, mesh.material, Math.max(needed, mesh.instanceMatrix.count * 2));
    parent.remove(mesh);
    mesh.dispose();
    // Keep transparent smoke after the opaque meshes when the buffers grow.
    parent.children.pop();
    parent.children.splice(index, 0, replacement);
    return replacement;
  }

  function stamp(mesh, position, size, color, yaw = 0, pitch = 0, roll = 0) {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    pose.position.copy(position);
    pose.scale.set(...size);
    pose.rotation.set(pitch, yaw, roll, "YXZ");
    pose.updateMatrix();
    mesh.setMatrixAt(mesh.count, pose.matrix);
    mesh.setColorAt(mesh.count, tint.set(color));
    mesh.count++;
  }

  function beam(mesh, from, to, width, color) {
    cast.subVectors(to, from);
    if (cast.lengthSq() < 1e-5) return;
    pose.position.copy(from).lerp(to, .5);
    pose.scale.set(cast.length(), width, width);
    pose.quaternion.setFromUnitVectors(normal, cast.normalize());
    pose.updateMatrix();
    if (mesh.count >= mesh.instanceMatrix.count) return;
    mesh.setMatrixAt(mesh.count, pose.matrix);
    mesh.setColorAt(mesh.count, tint.set(color));
    mesh.count++;
  }

  function part(mesh, base, yaw, x, y, z, size, color, pitch = 0, roll = 0) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    point.set(base.x + x * c + z * s, base.y + y, base.z - x * s + z * c);
    stamp(mesh, point, size, color, yaw, pitch, roll);
  }

  function soldier(at, yaw, jersey, type, cycle = 0, fallen = false, swing = 0) {
    const armor = type === "archers" ? "#a68b61" : "#929a93";
    if (fallen) {
      part(planks, at, yaw, .1, .28, 0, [2.4, .47, .9], jersey);
      part(heads, at, yaw, 1.55, .3, 0, [.37, .36, .37], armor);
      part(heads, at, yaw, -.15, .06, .13, [1.9, .06, .91], "#4e2925");
      return;
    }
    const step = Math.sin(cycle) * (cycle ? .62 : 0);
    part(planks, at, yaw, step / 3, .58, -.25, [.31, 1.1, .36], "#474137", 0, step);
    part(planks, at, yaw, -step / 3, .58, .25, [.31, 1.1, .36], "#474137", 0, -step);
    const bob = Math.abs(step) * .22;
    part(planks, at, yaw, 0, 1.53 + bob, 0, [.53, 1.13, 1.05], jersey, 0, -Math.abs(step) * .25);
    part(heads, at, yaw, .08, 2.38 + bob, 0, [.43, .46, .42], armor);
    if (type === "archers") {
      part(planks, at, yaw, .30, 1.66 + bob, -.54, [.14, 1.55, .13], "#92704b", .25);
    } else {
      part(planks, at, yaw, .43, 1.49 + bob, -.2, [.21, 1.14, .79], armor, .11, -.16);
      if (swing > 0) {
        const chop = 1.04 - swing * 1.85;
        const reach = .66 + swing * .42;
        part(planks, at, yaw, reach * .61, 1.41 + bob + swing * .49, .53, [.56, .22, .21], jersey, 0, chop);
        part(planks, at, yaw, reach + .53, 1.63 + bob + swing * .42, .55, [1.25, .11, .16], "#dbd4bd", 0, chop);
        if (swing > .91) part(flashes, at, yaw, reach + 1.06, 1.62, .55, [.27, .33, .23], "#ffdaa1");
      }
    }
  }

  function cart(at, yaw, motion, load) {
    const wood = "#705135";
    const trim = "#9a7645";
    part(planks, at, yaw, 0, 1.24, 0, [6.8, .38, 3.7], wood);
    for (const x of [-2.35, 2.35]) for (const z of [-1.9, 1.9]) {
      part(tires, at, yaw, x, .93, z, [1, .38, 1], "#4a4336", Math.PI / 2);
      part(planks, at, yaw, x, .93, z * 1.11, [1.45, .19, .15], trim, 0, motion);
    }
    for (let i = 0; i < Math.ceil(load * 5); i++) {
      part(planks, at, yaw, i % 2 * .4, 1.55 + Math.floor(i / 3) * .34, -1.26 + i % 3 * 1.14, [5.9, .29, .48],
        i % 2 ? "#b98d55" : trim);
    }
    if (load <= .98) return;
    part(planks, at, yaw, 4.55, 1.06, 0, [3.7, .21, .25], wood);
    for (const z of [-.9, .9]) {
      part(planks, at, yaw, 6.35, 1.1, z, [2.4, 1.02, .92], "#8f7552");
      part(heads, at, yaw, 7.55, 1.38, z, [.53, .52, .44], "#a88a62");
      for (let j = 0; j < 4; j++) {
        const step = Math.sin(motion * 1.8 + j * Math.PI / 2) * .26;
        part(planks, at, yaw, 5.58 + (j % 2) * 1.48, .49, z + (j < 2 ? -.25 : .25), [.28, .93, .27], "#68513a", 0, step);
      }
    }
  }

  function engine(at, yaw, type, motion, phase, height = 0, footprint = 1, assembly = 1) {
    const rise = Math.min(1, Math.max(0, (assembly - .22) / .72));
    const timber = (mesh, base, yaw, x, y, z, [width, height, depth], color, pitch, roll) => {
      if (y > 2 && !rise) return;
      const building = y > 2 ? rise : 1;
      part(mesh, base, yaw, x * footprint, Math.min(y, 1.55) + Math.max(0, y - 1.55) * building, z * footprint,
        [width * footprint, height * building, depth * footprint], color, pitch, roll);
    };
    const wood = "#69482f";
    const grain = "#a47548";
    const iron = "#494540";
    const platform = type === "tower" ? [9, .95, 7] : [10.8, .8, 5.6];
    timber(planks, at, yaw, 0, 1.55, 0, platform, wood);
    for (const x of [-3.65, 3.65]) {
      for (const z of [-3, 3]) {
        timber(tires, at, yaw, x, 1.34, z, [1.3, .55, 1.3], iron, Math.PI / 2);
        timber(planks, at, yaw, x, 1.35, z * 1.08, [1.9, .27, .18], grain, 0, motion);
      }
    }
    if (type === "throwing") {
      for (const side of [-1, 1]) {
        for (const slant of [-1, 1]) {
          timber(planks, at, yaw, slant * 1.4, 4.4, side * 2, [.65, 6.25, .62], grain, 0, slant * -.48);
        }
      }
      if (assembly < .76) return;
      const arm = phase === null ? .24 : .24 + Math.sin(Math.min(1, phase / .7) * Math.PI) * 1.3;
      timber(planks, at, yaw, Math.cos(arm) * 2, 6.9 + Math.sin(arm) * 2, 0, [12.7, .56, .54], wood, 0, arm);
      timber(planks, at, yaw, -3.6 * Math.cos(arm), 6.6 - 3.6 * Math.sin(arm), 0, [2.3, 1.9, 2.55], iron);
    } else if (type === "tower") {
      const top = Math.max(9, height);
      timber(planks, at, yaw, 0, top * .5 + 1, 0, [6.2, top - 1.8, 5.9], wood);
      for (const y of [3.7, top * .48, top - 1]) {
        timber(planks, at, yaw, 0, y, 0, [7.4, .55, 6.55], grain);
      }
      timber(planks, at, yaw, 0, top + .2, 0, [7.5, .68, 6.55], grain);
      if (assembly < .87) return;
      const lowered = phase !== null;
      timber(planks, at, yaw, lowered && footprint < 1 ? 2.5 / footprint : 3.85, top + .31, 0,
        [lowered && footprint < 1 ? 2.8 / footprint : 3.7, .29, 3.75], wood, 0, lowered ? 0 : .72);
    } else {
      const strike = phase === null ? 0 : Math.sin(phase * Math.PI * 2) * 1.8;
      for (const x of [-3.7, 3.7]) {
        for (const z of [-2.2, 2.2]) timber(planks, at, yaw, x, 2.9, z, [.52, 3.5, .52], grain);
      }
      if (assembly < .70) return;
      for (const side of [-1, 1]) {
        timber(planks, at, yaw, 0, 4.6, side * 1.2, [10.3, .32, 2.75], wood, side * .39);
      }
      timber(planks, at, yaw, strike, 2.4, 0, [11.1, .69, .7], grain);
      timber(planks, at, yaw, 5.35 + strike, 2.4, 0, [.88, .82, .82], iron);
    }
  }

  function ladder(from, to, yaw) {
    const a = new THREE.Vector3(Math.sin(yaw) * .8, 0, Math.cos(yaw) * .8);
    beam(planks, from.clone().add(a), to.clone().add(a), .22, "#9b7245");
    beam(planks, from.clone().sub(a), to.clone().sub(a), .22, "#9b7245");
    const count = Math.ceil(from.distanceTo(to) / 1.3);
    for (let i = 1; i <= count; i++) {
      const rung = from.clone().lerp(to, i / count);
      beam(planks, rung.clone().add(a), rung.clone().sub(a), .14, "#a57a53");
    }
  }

  function arrows(from, to, time, count, index) {
    if (time < 0 || time > 1.8) return;
    const span = from.distanceTo(to);
    for (let i = 0; i < count; i++) {
      const n = index * 23 + i;
      const progress = (time - seed(n) * .58) / (.55 + span / 190);
      if (progress <= 0 || progress >= 1) continue;
      const spread = (seed(n + 3) - .5) * 18;
      const trail = t => {
        t = Math.max(0, t);
        const p = from.clone().lerp(to, t);
        p.x += spread * (.4 + .6 * t);
        p.z += (seed(n + 5) - .5) * 12 * t;
        p.y += Math.sin(Math.PI * t) * Math.min(39, 6 + span * .24);
        return p;
      };
      beam(planks, trail(progress - .038), trail(progress), .13, "#f5deb0");
    }
  }

  const fires = [];
  function fire(at, time, heat, phase) {
    fires.push({ point: { x: at.x, y: at.z, height: at.y }, strength: heat });
    for (let i = 0; i < 12; i++) {
      const n = phase * 13 + i;
      const flicker = (time * (1.6 + seed(n)) + seed(n + 1)) % 1;
      const radius = (1 - flicker) * (.5 + seed(n + 5) * 1.1) * heat;
      const p = at.clone().add(new THREE.Vector3((seed(n + 3) - .5) * 4, flicker * 6 * heat, (seed(n + 2) - .5) * 3));
      stamp(flashes, p, [radius, radius * 1.9, radius], i % 3 ? "#e56a29" : "#ffc365", 0, flicker);
    }
    for (let i = 0; i < 10; i++) {
      const n = phase * 11 + i;
      const drift = (time * .59 + i / 10) % 1;
      const p = at.clone().add(new THREE.Vector3(drift * 14 + seed(n) * 3, 3 + drift * 32, drift * 7));
      const radius = (1.2 + drift * 3.1) * heat;
      stamp(clouds, p, [radius * 1.3, radius, radius], i % 2 ? "#433f3b" : "#656059", drift);
    }
  }

  function stain(at, size, face) {
    stamp(heads, at, face == null ? [size * 1.22, .035, size * .68] : [size * .72, size * .82, .1], "#402623", face ?? 0);
  }

  function dust(at, time, amount) {
    for (let i = 0; i < 12; i++) {
      const drift = (time * .64 + i / 12) % 1;
      const radius = (.46 + drift * 1.22) * amount;
      const p = at.clone().add(new THREE.Vector3((seed(i + 171) - .5) * 13, drift * 4, (seed(i + 198) - .5) * 8));
      stamp(clouds, p, [radius * 1.9, radius, radius * 1.2], "#aa8961", i + drift);
    }
  }

  function camp(at, yaw, time, index) {
    for (let i = 0; i < 7; i++) {
      const x = -5.5 + seed(index * 8 + i) * 14;
      const z = 4 + seed(index * 11 + i + 1) * 5;
      if (i < 4) part(planks, at, yaw + i * .32, x, .9, z, [2.0, 1.75, 2.3], "#816140");
      else part(tires, at, yaw, x, 1.15, z, [1.02, 2.3, 1.02], "#805838", i % 2 ? .3 : Math.PI / 2);
    }
    for (let i = 0; i < 7; i++) {
      const angle = i * Math.PI * 2 / 7;
      part(heads, at, yaw, Math.cos(angle) * 1.45, .25, Math.sin(angle) * 1.36, [.53, .32, .5], "#676057");
    }
    part(planks, at, yaw, 0, .24, 0, [1.9, .4, .42], "#523a27", 0, .12);
    part(planks, at, yaw + 1.3, 0, .27, 0, [2.1, .4, .45], "#6a4931", 0, -.2);
    fire(at, time, .45, index + 447);
    for (let i = 0; i < 2; i++) {
      const walk = time * .42 + i * 2.7 + index;
      const p = at.clone().add(new THREE.Vector3(Math.cos(walk) * 4.6, 0, Math.sin(walk) * 3.2));
      soldier(p, -walk, "#876044", "foot", time * 4.2 + i);
    }
  }

  return {
    soldier, engine, cart, arrows, fire, dust, stain, ladder, camp, fires,
    reset(companies, targets) {
      fires.length = 0;
      planks = grow(planks, 1600 + companies * 195);
      heads = grow(heads, 420 + companies * 48);
      tires = grow(tires, companies * 17);
      const fireCapacity = companies * 4 + targets * 2;
      flashes = grow(flashes, fireCapacity * 12);
      clouds = grow(clouds, fireCapacity * 10);
      for (const mesh of meshes()) mesh.count = 0;
    },
    finish() {
      for (const mesh of meshes()) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  };
}
