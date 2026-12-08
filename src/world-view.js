import * as THREE from "../vendor/three/three.module.js";
import { createCamera } from "./camera.js";
import { addLandscape } from "./landscape.js";
import { PIECES } from "./rules.js";
import { wallLayout } from "./wall-layout.js";
import { createSiegeEffects } from "./siege-effects.js";
import { createSiegeAudio } from "./siege-audio.js";
import { chargeCry, proximity, siegeCues } from "./siege-cues.js";
import { drawSiege } from "./siege-view.js";
import { DAY_LENGTH, trenchProgress } from "./siege.js";
import { distance, nearestOnSegment } from "./site.js";
import { buildingBase, buildingLevels, wallBaseAt, wallHeight, wallWidth } from "./building-levels.js";
import { drawWallAccess } from "./access-view.js";
import { colorStructure, createCoverage, createStructure, disposeGroup, placeMarker } from "./structures.js";

function clearGroup(group) {
  disposeGroup(group);
  group.clear();
}

export function createWorldView(canvas, cameraChanged) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#cbd8ca");
  scene.fog = new THREE.Fog("#cbd8ca", 625, 1360);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const sky = new THREE.HemisphereLight("#e7eff0", "#72754b", 1.75);
  scene.add(sky);
  const dayColor = scene.background.clone();
  const nightColor = new THREE.Color("#243552");
  const duskColor = new THREE.Color("#bf947c");
  const warmLight = new THREE.Color("#fff1cf");
  const lowLight = new THREE.Color("#9bacdf");
  const sun = new THREE.DirectionalLight("#fff1cf", 2.1);
  sun.position.set(63, 420, 610);
  sun.target.position.set(450, 40, 325);
  sun.castShadow = true;
  Object.assign(sun.shadow.camera, { near: 30, far: 1300, left: -620, right: 620, top: 620, bottom: -620 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 1.2;
  sun.shadow.bias = -.0001;
  scene.add(sun, sun.target);

  const terrainGroup = new THREE.Group();
  scene.add(terrainGroup);
  let landscape = addLandscape(terrainGroup);
  const controls = createCamera(point => landscape.heightAt(point));
  const structures = new THREE.Group();
  const coverage = new THREE.Group();
  const previews = new THREE.Group();
  const accessGroup = new THREE.Group();
  const siegeGroup = new THREE.Group();
  const effectsGroup = new THREE.Group();
  const effects = createSiegeEffects(effectsGroup);
  scene.add(structures, coverage, previews, accessGroup, siegeGroup, effectsGroup);
  const built = new Map();
  let construction = new Map();
  const keys = new Set();
  const raycaster = new THREE.Raycaster();
  const normalized = new THREE.Vector2();
  const probe = new THREE.Vector3();
  let currentPieces = null;
  let breachedWalls = [];
  let breachSignature = "";
  const towerFlags = new THREE.Group();
  scene.add(towerFlags);
  const mastShape = new THREE.CylinderGeometry(.16, .18, 5.6, 5);
  const clothShape = new THREE.PlaneGeometry(4.9, 2.25);
  const mastMaterial = new THREE.MeshStandardMaterial({ color: "#3d3428" });
  const flagColors = {
    crown: new THREE.MeshBasicMaterial({ color: "#4d9dae", side: THREE.DoubleSide }),
    rival: new THREE.MeshBasicMaterial({ color: "#ad4b38", side: THREE.DoubleSide })
  };
  let flagsKey = "";
  let faction = "crown";
  let capturedTowers = [];
  let flaggedPieces = null;

  function refreshTowerFlags() {
    const key = faction + ":" + capturedTowers.join(",");
    if (flagsKey === key && flaggedPieces === currentPieces) return;
    flagsKey = key;
    flaggedPieces = currentPieces;
    towerFlags.clear();
    for (const tower of currentPieces ?? []) {
      if (PIECES[tower.type].kind !== "tower") continue;
      const owner = capturedTowers.includes(tower.id) ? "rival" : faction;
      const origin = construction.get(tower.id)?.base ?? landscape.heightAt(tower.position);
      const height = origin + (tower.type === "stone-tower" ? 35 : 30.7);
      const post = new THREE.Mesh(mastShape, mastMaterial);
      post.position.set(tower.position.x, height + 2.6, tower.position.y);
      const cloth = new THREE.Mesh(clothShape, flagColors[owner]);
      cloth.position.set(tower.position.x + 2.4, height + 4.35, tower.position.y);
      cloth.rotation.x = .17;
      towerFlags.add(post, cloth);
    }
  }
  let openedGates = [];
  let currentMovingId = null;
  let currentCoverage = false;
  let currentAccess = null;
  let animatePatrols = null;
  let startedPatrols = 0;
  let nextPatrolFrame = 0;
  let renderNeeded = true;
  let previousFrame = 0;
  let cueTime = null;
  let cueCharge = null;
  let shake = 0;
  const audio = createSiegeAudio();
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const displacement = new THREE.Vector3();
  const localAxis = new THREE.Vector3();
  const sourcePosition = new THREE.Vector3();
  const projection = new THREE.Vector3();

  function localize(cue) {
    const camera = controls.camera;
    const { x, y, height } = cue.point;
    sourcePosition.set(x, height ?? landscape.heightAt(cue.point), y);
    const range = camera.isOrthographicCamera
      ? Math.hypot(camera.position.x - x, camera.position.z - y, (camera.top - camera.bottom) * .51)
      : camera.position.distanceTo(sourcePosition);
    const pan = THREE.MathUtils.clamp(projection.copy(sourcePosition).project(camera).x * .74, -.9, .9);
    return { ...cue, range, pan, strength: cue.strength * proximity(range) };
  }

  function mixFires(state) {
    if (!state?.playing || !state.frame || state.frame.result || !effects.fires.length) {
      audio.updateFire(0);
      return;
    }
    const nearby = effects.fires.map(localize).sort((a, b) => b.strength - a.strength).slice(0, 4);
    const weight = nearby.reduce((sum, fire) => sum + fire.strength, 0);
    const pan = nearby.reduce((sum, fire) => sum + fire.pan * fire.strength, 0) / weight;
    audio.updateFire(nearby[0].strength * .41 + weight * .07, pan, nearby[0].range);
  }

  function playCues(state) {
    if (!state?.frame) {
      cueTime = null;
      cueCharge = null;
      shake = 0;
      return;
    }
    const before = cueTime;
    const previousCharge = cueCharge;
    cueCharge = state.frame.charge?.start ?? null;
    cueTime = state.time;
    if (!state.playing) {
      shake = 0;
      return;
    }
    if (before == null || state.time < before) return;
    const cues = siegeCues(state.battle, before, state.time);
    const cry = chargeCry(state.battle, state.frame, previousCharge, state.time);
    if (cry) cues.push(cry);
    const audible = cues.map(localize);
    audible.sort((a, b) => b.strength - a.strength);
    for (const cue of audible.slice(0, 6)) {
      audio.play(cue.kind, cue.strength, cue.pan, cue.range, Math.round(cue.time * 100));
      if (cue.kind === "stone" && !reducedMotion.matches) shake = Math.min(1.5, shake + cue.strength * 1.35);
    }
  }

  function onCameraChange() {
    controls.sync();
    renderNeeded = true;
    cameraChanged();
  }

  new ResizeObserver(() => {
    const { clientWidth, clientHeight } = canvas;
    if (!clientWidth || !clientHeight) return;
    controls.resize(clientWidth / clientHeight);
    renderer.setSize(clientWidth, clientHeight, false);
    onCameraChange();
  }).observe(canvas);

  function syncStructures(pieces, movingId, growId) {
    const desiredIds = new Set(pieces.map(piece => piece.id));
    for (const [id, entry] of built) {
      if (desiredIds.has(id)) continue;
      structures.remove(entry.root);
      disposeGroup(entry.root);
      built.delete(id);
    }
    const layout = wallLayout(pieces);
    construction = buildingLevels(pieces, layout.joints, landscape.heightAt);
    const gatesByWall = new Map();
    for (const piece of pieces) {
      if (piece.type !== "gate") continue;
      if (!gatesByWall.has(piece.wallId)) gatesByWall.set(piece.wallId, []);
      gatesByWall.get(piece.wallId).push(piece);
    }

    for (const piece of pieces) {
      const gates = gatesByWall.get(piece.id) ?? [];
      const wall = layout.byWall.get(piece.id);
      const placement = construction.get(piece.id);
      const geometryKey = JSON.stringify([gates.map(gate => gate.id), wall, placement]);
      let entry = built.get(piece.id);
      if (!entry || entry.piece !== piece || entry.geometryKey !== geometryKey) {
        if (entry) {
          structures.remove(entry.root);
          disposeGroup(entry.root);
        }
        let spans = wall;
        if (piece.broken && wall?.sections.length) {
          const intact = wall.sections.reduce((longest, section) =>
            section.to - section.from > longest.to - longest.from ? section : longest);
          const middle = (intact.from + intact.to) / 2;
          const gap = Math.min(12, (intact.to - intact.from) * .36);
          spans = {
            sections: wall.sections.flatMap(section => section === intact ? [
              { ...section, to: middle - gap }, { ...section, from: middle + gap }
            ] : [section]),
            entrances: wall.entrances.filter(entry => Math.abs(entry.at - middle) > gap && Math.abs(entry.doorAt - middle) > gap)
          };
        }
        const root = createStructure(piece, landscape.heightAt, gates, spans, placement);
        root.userData.pieceId = piece.id;
        const growing = piece.id === growId && PIECES[piece.type].kind !== "wall";
        if (growing) root.userData.body.scale.y = .07;
        entry = { root, piece, geometryKey, growing, startsAt: performance.now(), color: null };
        built.set(piece.id, entry);
        structures.add(root);
      }
      entry.root.visible = piece.id !== movingId;
    }
    renderer.shadowMap.needsUpdate = true;
  }

  function update(plan, { preview, showCoverage, movingId, selectedId, pendingRemoval, growId, access, owner = "crown" }) {
    const piecesChanged = plan.pieces !== currentPieces;
    const movingChanged = movingId !== currentMovingId;
    if (piecesChanged || movingChanged) syncStructures(plan.pieces, movingId, growId);
    if (piecesChanged) landscape.updateForest(plan.pieces);
    if (piecesChanged || movingChanged || showCoverage !== currentCoverage) {
      clearGroup(coverage);
      if (showCoverage) {
        for (const piece of plan.pieces) {
          if (piece.id !== movingId && PIECES[piece.type].kind === "tower") {
            coverage.add(createCoverage(piece, landscape.overlayHeightAt));
          }
        }
      }
      currentCoverage = showCoverage;
    }
    if (access !== currentAccess) {
      clearGroup(accessGroup);
      animatePatrols = access ? drawWallAccess(accessGroup, access, landscape.heightAt, construction) : null;
      startedPatrols = performance.now();
      nextPatrolFrame = startedPatrols;
      currentAccess = access;
    }
    currentPieces = plan.pieces;
    faction = owner;
    refreshTowerFlags();
    currentMovingId = movingId;

    for (const [id, entry] of built) {
      const next = pendingRemoval.has(id) ? "removal" : selectedId === id ? "selected" : entry.piece.condition < 1 ? "damaged" : "";
      if (entry.color === next) continue;
      colorStructure(entry.root, next);
      entry.color = next;
    }

    clearGroup(previews);
    if (preview?.piece) {
      const { piece, reason } = preview;
      const mode = reason ? "invalid" : "draft";
      let placement;
      if (piece.start && preview.proposedPieces && !reason) {
        const possible = wallLayout(preview.proposedPieces);
        placement = buildingLevels(preview.proposedPieces, possible.joints, landscape.heightAt).get(plan.nextId);
      } else if (piece.type === "gate") {
        const host = plan.pieces.find(wall => wall.id === piece.wallId);
        if (host) {
          placement = {
            base: buildingBase(piece, landscape.heightAt, host),
            gate: { width: wallWidth(host), top: wallBaseAt(host, piece.position, construction.get(host.id).base) + wallHeight(host) }
          };
        }
      }
      const draft = createStructure(piece, landscape.heightAt, [], preview.layout, placement);
      colorStructure(draft, mode);
      previews.add(draft, placeMarker(piece.position, landscape.overlayHeightAt, Boolean(reason)));
      if (PIECES[piece.type].kind === "tower") previews.add(createCoverage(piece, landscape.overlayHeightAt, mode));
      if (piece.end) previews.add(placeMarker(piece.end, landscape.overlayHeightAt, Boolean(reason)));
    } else if (preview?.position) {
      previews.add(placeMarker(preview.position, landscape.overlayHeightAt, Boolean(preview.reason)));
    }
    renderNeeded = true;
  }

  function groundIntersection(ray) {
    let before = 0;
    for (let distance = 0; distance <= 2000; distance += 9) {
      ray.at(distance, probe);
      if (probe.y > landscape.surfaceHeightAt({ x: probe.x, y: probe.z })) {
        before = distance;
        continue;
      }
      let low = before;
      let high = distance;
      for (let step = 0; step < 13; step++) {
        const middle = (low + high) / 2;
        ray.at(middle, probe);
        if (probe.y > landscape.surfaceHeightAt({ x: probe.x, y: probe.z })) low = middle;
        else high = middle;
      }
      ray.at(high, probe);
      return { position: { x: probe.x, y: probe.z }, distance: high };
    }
    return null;
  }

  function pick(clientX, clientY, includePieces = false) {
    const bounds = canvas.getBoundingClientRect();
    const x = (clientX - bounds.left) / bounds.width;
    const y = (clientY - bounds.top) / bounds.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return { position: null, pieceId: null, hitPosition: null };
    normalized.set(x * 2 - 1, 1 - y * 2);
    raycaster.setFromCamera(normalized, controls.camera);
    const surface = groundIntersection(raycaster.ray);
    let pieceId = null;
    let hitPosition = null;
    if (includePieces) {
      raycaster.far = surface ? surface.distance + 1.5 : 2000;
      structures.updateMatrixWorld(true);
      const roots = structures.children.filter(root => root.visible);
      const [hit] = raycaster.intersectObjects(roots, true);
      if (hit) {
        for (let part = hit.object; part && pieceId === null; part = part.parent) pieceId = part.userData.pieceId ?? null;
        hitPosition = { x: hit.point.x, y: hit.point.z };
      }
    }
    return { position: surface?.position ?? null, pieceId, hitPosition };
  }

  function render(time) {
    const dt = Math.min((time - previousFrame) / 1000, .06);
    previousFrame = time;
    const transitioned = controls.advance(dt);
    if (transitioned || controls.translate(keys, dt)) onCameraChange();
    for (const entry of built.values()) {
      if (!entry.growing) continue;
      const progress = THREE.MathUtils.clamp((time - entry.startsAt) / 260, 0, 1);
      entry.root.userData.body.scale.y = .07 + .93 * (1 - (1 - progress) ** 3);
      entry.growing = progress < 1;
      if (!entry.growing) renderer.shadowMap.needsUpdate = true;
      renderNeeded = true;
    }
    const patrolFrame = animatePatrols && time >= nextPatrolFrame;
    if (patrolFrame && animatePatrols(Math.max(0, time - startedPatrols) / 1000)) renderNeeded = true;
    if (shake > .015) {
      const camera = controls.camera;
      displacement.set(1, 0, 0).applyQuaternion(camera.quaternion).multiplyScalar(Math.sin(time * .071) * shake);
      localAxis.set(0, 1, 0).applyQuaternion(camera.quaternion).multiplyScalar(Math.sin(time * .092) * shake * .68);
      displacement.add(localAxis);
      camera.position.add(displacement);
      camera.updateMatrixWorld();
      renderer.render(scene, camera);
      camera.position.sub(displacement);
      camera.updateMatrixWorld();
      shake *= Math.exp(-dt * 11);
      renderNeeded = true;
    } else if (renderNeeded) {
      renderer.render(scene, controls.camera);
      renderNeeded = false;
    }
    if (patrolFrame) nextPatrolFrame = performance.now() + 40;
    requestAnimationFrame(render);
  }

  function showBreaches(sections) {
    const signature = sections.map(section => section.id).join(",");
    if (breachSignature === signature) return;
    breachSignature = signature;
    for (const { original, damaged } of breachedWalls) {
      original.visible = true;
      structures.remove(damaged);
      disposeGroup(damaged);
    }
    breachedWalls = [];
    const walls = new Map();
    for (const section of sections) {
      if (section.gateId != null) continue;
      if (!walls.has(section.wallId)) walls.set(section.wallId, []);
      walls.get(section.wallId).push(section);
    }
    for (const [id, cuts] of walls) {
      const { piece, root } = built.get(id);
      const layout = wallLayout(currentPieces).byWall.get(id);
      const gates = currentPieces.filter(item => item.type === "gate" && item.wallId === id);
      const placement = construction.get(id);
      const spans = cuts.reduce((remaining, cut) => remaining.flatMap(span => [
        { ...span, to: Math.min(span.to, cut.from) },
        { ...span, from: Math.max(span.from, cut.to) }
      ].filter(span => span.to - span.from > .05)), layout.sections);
      const entrances = layout.entrances.filter(entry => !cuts.some(cut =>
        [entry.at, entry.doorAt].some(at => at >= cut.from && at <= cut.to)));
      const junctions = placement.junctions?.filter(joint => !cuts.some(cut =>
        distance(joint.position, nearestOnSegment(joint.position, cut.start, cut.end)) <= .5));
      const damaged = createStructure(piece, landscape.heightAt, gates, { sections: spans, entrances }, { ...placement, junctions });
      damaged.userData.pieceId = id;
      root.visible = false;
      structures.add(damaged);
      breachedWalls.push({ original: root, damaged });
    }
    renderer.shadowMap.needsUpdate = true;
  }

  function showInnerGates(ids) {
    if (ids.length === openedGates.length && ids.every((id, i) => id === openedGates[i])) return;
    for (const id of openedGates) {
      const gate = built.get(id);
      if (gate) gate.root.visible = true;
    }
    for (const id of ids) {
      const gate = built.get(id);
      if (gate) gate.root.visible = false;
    }
    openedGates = ids;
    renderer.shadowMap.needsUpdate = true;
  }

  function siegeLighting(time, storming) {
    const height = time === null ? 1 : Math.cos(2 * Math.PI * time / DAY_LENGTH);
    const daylight = THREE.MathUtils.smoothstep(height, -.35, .52);
    const twilight = time === null ? 0 : Math.max(0, 1 - Math.abs(height) * 2.8) * .48;
    scene.background.copy(nightColor).lerp(dayColor, daylight).lerp(duskColor, twilight);
    scene.fog.color.copy(scene.background);
    sky.intensity = .71 + daylight * 1.04 + (storming ? .25 * (1 - daylight) : 0);
    sun.intensity = .21 + daylight * 1.89;
    sun.color.copy(lowLight).lerp(warmLight, daylight);
  }

  function changeTerrain(focus) {
    const shapes = new Set();
    const materials = new Set();
    terrainGroup.traverse(object => {
      if (object.isInstancedMesh) object.dispose();
      if (object.geometry) shapes.add(object.geometry);
      if (object.material) materials.add(object.material);
    });
    shapes.forEach(shape => shape.dispose());
    materials.forEach(material => material.dispose());
    terrainGroup.clear();
    landscape = addLandscape(terrainGroup);
    clearGroup(structures);
    built.clear();
    currentPieces = null;
    capturedTowers = [];
    refreshTowerFlags();
    controls.reset(true);
    if (focus) controls.focus(focus, 650);
    keys.clear();
    renderer.shadowMap.needsUpdate = true;
    onCameraChange();
  }

  requestAnimationFrame(render);
  return {
    update, pick, keys, changeTerrain, heightAt: point => landscape.heightAt(point),
    unlockSiegeAudio: audio.unlock,
    toggleSiegeAudio: audio.toggle,
    showSiege(state) {
      playCues(state);
      clearGroup(siegeGroup);
      const progress = state?.frame ? trenchProgress(state.time) : 0;
      if (landscape.updateTrenches(state?.battle?.trenches, progress, currentPieces, state?.battle?.traffic, state?.time ?? 0)) {
        renderer.shadowMap.needsUpdate = true;
      }
      const breachId = state?.frame?.breachId;
      const allBreaches = state?.frame?.breaches ?? (breachId == null ? [] : [breachId]);
      const sections = allBreaches.map(id => state.site.sections[id]);
      showBreaches(sections);
      showInnerGates([...new Set([...sections.flatMap(section => section.gateId == null ? [] : [section.gateId]),
        ...(state?.frame?.storm?.openGates ?? [])])]);
      capturedTowers = state?.frame?.storm?.towerHolders ?? [];
      refreshTowerFlags();
      siegeLighting(state?.frame ? state.time : null, Boolean(state?.frame?.storm));
      const capacity = state?.battle?.sectors.reduce((count, sector) => count + Math.max(1,
        Math.ceil((sector.unitCount ?? 1) / (sector.share.throwing || sector.engine ? 4 : 30))), 0) ?? 0;
      effects.reset(capacity, state?.battle?.lanes.length ?? 0);
      if (state) drawSiege(siegeGroup, state, landscape.surfaceHeightAt, construction, effects);
      effects.finish();
      mixFires(state);
      renderNeeded = true;
    },
    get topDown() { return controls.topDown; },
    get transitioning() { return controls.transitioning; },
    get navigationLocked() { return controls.navigationLocked; },
    toggleOverhead(center) {
      keys.clear();
      controls.toggleOverhead(center, !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      onCameraChange();
    },
    pan(dx, dy) {
      controls.pan(dx, dy, canvas.clientHeight);
      onCameraChange();
    },
    orbit(dx, dy) {
      controls.orbit(dx, dy);
      onCameraChange();
    },
    gesture({ dx, dy, turn, zoom }) {
      if (controls.transitioning) return;
      if (controls.topDown) controls.pan(dx, dy, canvas.clientHeight);
      else controls.orbit(dx, dy, turn);
      controls.zoom(zoom);
      onCameraChange();
    },
    scroll(delta, lift) {
      controls.wheel(delta, lift);
      onCameraChange();
    },
    focusSiege(point, distance = 240) {
      controls.focus(point, distance);
      onCameraChange();
    },
    reset() {
      controls.reset();
      onCameraChange();
    }
  };
}
