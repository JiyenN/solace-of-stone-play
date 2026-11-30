import * as THREE from "../vendor/three/three.module.js";
import { drawStorm } from "./siege-storm-view.js";
import { pointOnStormRoute } from "./siege-storm.js";
import { firingAge, STONE_FLIGHT } from "./siege-cues.js";
import { formationLayout } from "./siege-formation.js";
import { TROOPS_PER_COMPANY } from "./siege-frontage.js";
import { wallBaseAt } from "./building-levels.js";
import { distance } from "./site.js";
import { APPROACH_END, ENGINE_ADVANCE, FIRE_THRESHOLD, UNITS, engineAssembly, trenchProgress, unitPosition } from "./siege.js";
import { chargeAdvance, REINFORCEMENT_TIME, isCharging } from "./siege-tactics.js";

const cube = new THREE.BoxGeometry(1, 1, 1);
const orb = new THREE.SphereGeometry(1, 7, 5);
const banner = new THREE.ConeGeometry(1, 2, 4);
const rubble = new THREE.DodecahedronGeometry(1, 0);
const colors = {
  wall: new THREE.Color("#83c6a4"), failing: new THREE.Color("#e35143"),
  force: new THREE.Color("#b53832"), gold: new THREE.Color("#efcb81"),
  timber: new THREE.Color("#715238"), stone: new THREE.Color("#a29c88"),
  crack: new THREE.Color("#231a14")
};
const paints = new Map();
const material = (color, depthTest) => {
  const key = color.getHex() + "|" + depthTest;
  if (!paints.has(key)) paints.set(key, {
    line: new THREE.LineBasicMaterial({ color, depthTest, depthWrite: false }),
    mesh: new THREE.MeshBasicMaterial({ color, depthTest, depthWrite: depthTest })
  });
  return paints.get(key);
};
const midpoint = (a, b, t) => ({ x: THREE.MathUtils.lerp(a.x, b.x, t), y: THREE.MathUtils.lerp(a.y, b.y, t) });
const healthPaint = (a, b, health) => a.clone().lerp(b, Math.round((1 - health) * 12) / 12);
const bandColors = {
  ...UNITS
};
const bandMaterials = Object.fromEntries(Object.entries(bandColors).map(([type, unit]) => [type, {
  fill: new THREE.MeshBasicMaterial({
    color: unit.color, side: THREE.DoubleSide, depthWrite: false, transparent: true, opacity: .32
  }),
  edge: new THREE.LineBasicMaterial({ color: unit.color, depthWrite: false })
}]));

function drawLine(parent, points, paint, order = 10) {
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), paint);
  line.userData.ownGeometry = true;
  line.renderOrder = order;
  parent.add(line);
}

function token(parent, type, position, size, color, depth = false) {
  const obj = new THREE.Mesh(type, material(color, depth).mesh);
  obj.position.copy(position);
  obj.scale.set(...size);
  obj.renderOrder = 11;
  parent.add(obj);
  return obj;
}

function drawBand(parent, sector, position, type, world, halfWidth = 3.5) {
  const dx = position.x - sector.center.x;
  const dy = position.y - sector.center.y;
  const length = distance(sector.start, sector.end);
  const steps = Math.ceil(length / 4);
  const normal = { x: -(sector.end.y - sector.start.y) / length, y: (sector.end.x - sector.start.x) / length };
  const points = [];
  const edges = [[], []];
  const triangles = [];
  for (let i = 0; i <= steps; i++) {
    const base = midpoint(sector.start, sector.end, i / steps);
    for (const [index, shift] of [-halfWidth, halfWidth].entries()) {
      const edge = world({ x: base.x + dx + normal.x * shift, y: base.y + dy + normal.y * shift }, .85);
      edges[index].push(edge);
      points.push(edge);
    }
    if (i) triangles.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2);
  }
  const { fill, edge } = bandMaterials[type];
  const shape = new THREE.BufferGeometry().setFromPoints(points);
  shape.setIndex(triangles);
  const ribbon = new THREE.Mesh(shape, fill);
  ribbon.userData.ownGeometry = true;
  ribbon.renderOrder = 6;
  parent.add(ribbon);
  for (const line of edges) drawLine(parent, line, edge, 7);
}

function drawCracks(parent, section, health, pointOnWall) {
  if (health > .93) return;
  const count = Math.ceil((1 - health) * 9);
  const length = distance(section.start, section.end);
  const normal = { x: -(section.end.y - section.start.y) / length, y: (section.end.x - section.start.x) / length };
  const chips = [];
  const splits = [];
  for (const side of section.outside ? [section.outside] : [-1, 1]) {
    const vertex = (along, rise) => {
      const point = midpoint(section.start, section.end, along);
      const world = pointOnWall(point, rise);
      const batter = section.battered ? section.width * .08 * Math.max(rise, 0) / section.height : 0;
      const offset = section.width / 2 + .16 - batter;
      world.x += side * normal.x * offset;
      world.z += side * normal.y * offset;
      return world;
    };
    const scar = (a, b, width) => {
      const p = vertex(a[0] - width, a[1]);
      const q = vertex(a[0] + width, a[1] + .13);
      const r = vertex(b[0], b[1]);
      chips.push(p, q, r);
      const edge = vertex(a[0] + width * 1.65, a[1] + .13);
      splits.push(q, edge, r);
    };
    for (let i = 0; i < count; i++) {
      const seed = section.id * 1.73 + i * 2.4;
      const start = .17 + .66 * ((Math.sin(seed) + 1) / 2);
      const height = section.height * (.54 + .40 * (1 + Math.cos(seed * 4.2)) / 2);
      const reach = section.height * (.24 + .65 * (1 - health));
      let before = [start, height];
      for (let j = 1; j <= 5; j++) {
        const next = [
          THREE.MathUtils.clamp(start + Math.sin(seed + j * 2.2) * Math.min(.14, 2.7 / length), .04, .96),
          height - reach * j / 5
        ];
        const width = (.18 + .42 * (1 - health)) / length;
        scar(before, next, width);
        if (j === 2 && health < .64) {
          scar(next, [THREE.MathUtils.clamp(next[0] + Math.cos(seed) * 3.6 / length, .04, .96), next[1] - reach * .25], width * .76);
        }
        before = next;
      }
    }
  }
  for (const [points, paint] of [[chips, crackPaint], [splits, section.timber ? splinterPaint : chipPaint]]) {
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const crack = new THREE.Mesh(geometry, paint);
    crack.userData.ownGeometry = true;
    parent.add(crack);
  }
}

const crackPaint = new THREE.MeshBasicMaterial({ color: colors.crack, side: THREE.DoubleSide });
const splinterPaint = new THREE.MeshBasicMaterial({ color: "#a37b54", side: THREE.DoubleSide });
const chipPaint = new THREE.MeshBasicMaterial({ color: "#b4ab95", side: THREE.DoubleSide });

function drawRubble(parent, section, world, timber) {
  for (let i = 0; i < 19; i++) {
    const point = midpoint(section.start, section.end, (i + .5) / 19);
    const offset = Math.sin(i * 2.4) * (section.width + 2.3);
    const position = world({
      x: point.x + offset * (section.end.y - section.start.y) / distance(section.start, section.end),
      y: point.y - offset * (section.end.x - section.start.x) / distance(section.start, section.end)
    }, .65);
    const size = 1.1 + .7 * Math.sin(i * 3.2);
    const chunk = token(parent, timber ? cube : rubble, position, [size * 1.7, size * .83, size], timber ? colors.timber : colors.stone, true);
    chunk.rotation.set(i * .91, i * 1.65, i * .29);
  }
}

export function drawSiege(parent, state, heightAt, construction, effects) {
  const { site, deployment, battle, frame, time, showRanges, selectedSection, garrison } = state;
  const world = (point, height = 0) => new THREE.Vector3(point.x, heightAt(point) + height, point.y);

  const storm = frame?.storm;
  const breaches = new Set(frame?.breaches ?? (frame?.breachId == null ? [] : [frame.breachId]));
  const aimBySector = new Map((storm?.shots ?? []).map(shot => [shot.sectorId + ":" + shot.type, shot]));
  if (deployment) drawDeployment(parent, deployment, world);

  const walls = site.sections.map(section => {
    const info = construction.get(section.wallId);
    const point = (p, rise) => new THREE.Vector3(p.x,
      (info?.wall ? wallBaseAt(info.wall, p, info.base) : heightAt(p)) + rise, p.y);
    const crest = point(section.center, section.height + 1.2);
    const posts = frame?.defenders.posts[section.id] ?? garrison[section.id];
    const threatened = frame?.charge && battle.lanes.some(({ sector, section: target }) =>
      target.id === section.id && isCharging(frame, sector));
    if (breaches.has(section.id)) {
      drawRubble(parent, section, world, section.timber);
      if (storm && section.id !== storm.entryId) {
        const first = battle.frames.find(item => item.breaches?.includes(section.id))?.time ?? time;
        if (time - first < 7) effects.dust(world(section.center, 1.3), time - first, Math.max(0, 1.3 - (time - first) * .18));
      }
    } else {
      const health = frame?.walls[section.id].health ?? 1;
      drawCracks(parent, section, health, point);
      if (health < 1 || selectedSection === section || threatened) {
        const paint = threatened ? colors.failing : selectedSection === section ? colors.gold
          : healthPaint(colors.wall, colors.failing, health);
        drawLine(parent, [.04, .96].map(t => point(midpoint(section.start, section.end, t), section.height + 3.2)),
          material(paint, false).line);
      }
      const yaw = -Math.atan2(section.end.y - section.start.y, section.end.x - section.start.x);
      const columns = Math.max(1, Math.floor(distance(section.start, section.end) / 1.7));
      const rankCount = Math.max(1, Math.floor(section.width / 1.9));
      const occupied = storm?.occupied.includes(section.id);
      const duel = storm?.wallDuel?.sectionId === section.id ? storm.wallDuel : null;
      const fighting = Boolean(duel?.contact || threatened && frame.walls[section.id].climb > .4);
      const sentries = occupied ? 0 : Math.min(duel ? duel.defenders : storm ? storm.wallLines[section.id]
        : frame?.defenders.men?.[section.id] ?? posts * TROOPS_PER_COMPANY, columns * rankCount);
      for (let i = 0; i < sentries; i++) {
        const along = ((i % columns) + .5) / columns;
        const row = Math.floor(i / columns) - (Math.ceil(sentries / columns) - 1) / 2;
        const position = formationPoint(midpoint(section.start, section.end, along), yaw, 0, row * 1.65);
        const marker = point(position, section.height + .24);
        effects.soldier(marker, yaw + (section.outside === 1 ? -1 : 1) * Math.PI / 2,
          "#497178", fighting ? "foot" : "archers", fighting ? time * 9 + i : 0, false,
          fighting ? .54 + .45 * Math.sin(time * 9 + i) : 0);
      }
      const rivals = duel ? duel.towerMen > 0 ? 0 : Math.min(duel.attackers, columns * 2) : occupied ? Math.min(9, columns) : fighting ? Math.min(10, columns) : 0;
      const advance = duel ? Math.min(1, duel.approach + (time % 1) / (duel.connecting ? 3 : 7)) : 1;
      const source = duel ? site.sections[duel.fromId].center : section.start;
      const reverse = distance(source, section.end) < distance(source, section.start);
      for (let i = 0; i < rivals; i++) {
        const progress = Math.max(.06, .63 * advance - (i % 8) * .045);
        const at = midpoint(section.start, section.end, reverse ? 1 - progress : progress);
        const xyz = point(at, section.height + .25);
        if (duel && !duel.connecting && !duel.contact) xyz.y = THREE.MathUtils.lerp(heightAt(at), xyz.y, advance);
        effects.soldier(xyz, yaw + Math.PI, "#ad4b38", "foot", time * 11 + i, false, fighting ? .55 + .44 * Math.sin(time * 10 + i) : 0);
        if (duel && !duel.connecting && i === 0) {
          const inside = pointOnStormRoute(storm.route, storm.attackLine);
          const base = world(midpoint(at, inside, Math.min(.6, 6 / Math.max(1, distance(at, inside)))));
          effects.ladder(base, xyz, yaw + Math.PI / 2);
        }
      }
      for (const [index, order] of (storm ? [] : frame?.defenders.moving ?? []).entries()) {
        if (order.id !== section.id || order.delta < 0) continue;
        const direction = section.outside || 1;
        const at = 1 - Math.max(0, order.arrivesAt - time) / REINFORCEMENT_TIME;
        const point = formationPoint(section.center, yaw, (index % 3 - 1) * 3,
          -direction * (section.width * .5 + 6 + 17 * (1 - at)));
        effects.soldier(world(point, .1), yaw + direction * Math.PI / 2, "#497178", "foot", time * 15 + index);
      }
    }
    const fallen = storm?.wallStains[section.id] ?? frame?.defenders.fallen?.[section.id] ?? 0;
    for (let i = 0; i < Math.min(12, Math.floor(fallen)); i++) {
      const deck = point(midpoint(section.start, section.end, .12 + ((i * .618) % 1) * .76), section.height + .29);
      effects.stain(deck, .75 + (i % 3) * .24);
      const mark = midpoint(section.start, section.end, .22 + ((i * .382) % 1) * .57);
      const dx = section.end.x - section.start.x, dy = section.end.y - section.start.y;
      const width = (section.width * .5 + .2) * (section.outside || 1) / Math.hypot(dx, dy);
      const slope = point({ x: mark.x - dy * width, y: mark.y + dx * width }, section.height - .35 - (i % 4) * .54);
      effects.stain(slope, .62, Math.atan2(-dy, dx));
    }
    const burn = frame?.walls[section.id].fire ?? 0;
    const threshold = section.timber ? FIRE_THRESHOLD.timber : FIRE_THRESHOLD.masonry;
    if (burn >= threshold) {
      const count = burn > threshold * 1.6 ? 2 : 1;
      for (let i = 0; i < count; i++) {
        const base = midpoint(section.start, section.end, .39 + i * .28);
        const at = breaches.has(section.id) ? world(base, .6) : point(base, section.height + .8);
        effects.fire(at, time, Math.min(1.7, .77 + (burn - threshold) * 4), section.id * 2 + i);
      }
    }
    return { target: point(section.center, section.height * .62), crest, at: point, height: section.height };
  });
  if (!battle) return;
  if (storm) {
    const wall = walls[storm.entryId];
    drawStorm(parent, battle, time, frame, world, (point, extra) => wall.at(point, wall.height + extra), effects);
  }

  for (const crew of frame.crews) {
    if (crew.status === "joined" || crew.status === "captured") continue;
    const posted = crew.status === "posted";
    const base = construction.get(crew.id)?.base ?? heightAt(crew.position);
    const deck = new THREE.Vector3(crew.position.x, base + (crew.type === "stone-tower" ? 32.1 : 23.2), crew.position.y);
    const blocked = storm?.wallDuel?.towerId === crew.id && storm.wallDuel.towerMen > 0 && storm.wallDuel.contact;
    if (blocked) {
      const taken = site.sections[storm.wallDuel.fromId].center;
      const heading = Math.atan2(taken.y - crew.position.y, crew.position.x - taken.x);
      for (let i = 0; i < 6; i++) {
        const point = formationPoint(crew.position, heading, -7.2, (i % 3 - 1) * 1.35);
        effects.soldier(new THREE.Vector3(point.x, deck.y - .2, point.y), heading, "#ad4b38", "foot", time * 13 + i,
          false, .54 + .45 * Math.sin(time * 10 + i));
      }
    }
    const target = battle.sectors.flatMap(sector => frame.troops[sector.id].health < .07 ? [] : [
      aimBySector.get(sector.id + ":archers")?.position ?? sector.center
    ]).find(point => distance(crew.position, point) <= crew.coverage.radius);
    const heading = target ? Math.atan2(crew.position.y - target.y, target.x - crew.position.x) : crew.facing;
    const crewCount = blocked ? Math.ceil(storm.wallDuel.towerMen) : crew.men;
    for (let man = 0; man < crewCount; man++) {
      const side = (man - (crew.men - 1) / 2) * 1.25;
      if (posted) {
        const point = formationPoint(crew.position, heading, 4, side);
        effects.soldier(new THREE.Vector3(point.x, deck.y, point.y), heading, "#447a87", blocked ? "foot" : "archers",
          blocked ? time * 10 + man : 0, false, blocked ? .51 + .47 * Math.sin(time * 9 + man) : 0);
      } else {
        const walk = THREE.MathUtils.clamp((time - crew.started) / (crew.arrives - crew.started), 0, 1);
        const heading = Math.atan2(crew.position.y - crew.destination.y, crew.destination.x - crew.position.x);
        const point = formationPoint(midpoint(crew.position, crew.destination, walk), heading, 0, side);
        effects.soldier(world(point, .07), heading, "#447a87", "foot", time * 19 + man);
      }
    }
    if (posted && target && !frame.result) {
      effects.arrows(deck, world(target, 1.1), firingAge(time, crew.id + 91, battle.bombardmentStart), crew.men, crew.id);
    }
  }
  const dig = trenchProgress(time);
  const laneBySector = new Map(battle.lanes.map(lane => [lane.sector.id, lane]));
  for (const trench of battle.trenches) {
    if (dig > 0) drawEarthworks(parent, trench, site.center, dig, world);
  }
  for (const sector of battle.sectors) {
    const troop = frame.troops[sector.id];
    const lane = laneBySector.get(sector.id);
    const goal = lane?.aim ?? site.center;
    const charging = isCharging(frame, sector);
    const moving = time < APPROACH_END || charging && time < frame.charge.start + chargeAdvance(sector)
      || frame.withdrawal?.charge.sectors.includes(sector.id);
    if (sector.camp && dig > .20) {
      const angle = Math.atan2(sector.camp.y - goal.y, goal.x - sector.camp.x);
      const site = formationPoint(sector.camp, angle, -6, sector.id % 2 ? 11 : -11);
      effects.camp(world(site, .04), angle, time, sector.id);
    }
    if (troop.health >= .07 && (!sector.formation || sector.camp)) {
      const line = midpoint(sector.ingress, sector.center, Math.min(1, time / APPROACH_END));
      const paint = healthPaint(colors.force, colors.gold, troop.health);
      token(parent, banner, world(line, 8), [3.1, 2.4, 3.1], paint);
    }
    for (const type of Object.keys(UNITS)) {
      if (sector.share[type] <= 0) continue;
      const docked = type === "breaching" && storm?.dockedTower === sector.id;
      const shot = aimBySector.get(sector.id + ":" + type);
      const position = shot?.position ?? (docked ? sector.contact : unitPosition(sector, type, time, frame.committedAt, frame.charge, frame.withdrawal));
      const target = shot?.aim ?? goal;
      const yaw = Math.atan2(position.y - target.y, target.x - position.x);
      if (showRanges && !storm && troop.health >= .07 && time >= APPROACH_END) {
        if (sector.formation) drawRank(parent, sector, position, type, world);
        else drawBand(parent, sector, position, type, world);
      }
      if (type === "foot" || type === "archers") {
        if (storm && type === "foot") continue;
        if (storm && shot && !frame.result && type === "archers") {
          effects.arrows(world(position, 2.1), walls[shot.sectionId].at(shot.aim, site.sections[shot.sectionId].height * .62),
            firingAge(time, sector.id * 3 + 2, battle.bombardmentStart), sector.unitCount ?? 12, sector.id);
        }
        const total = sector.unitCount ?? (sector.company ? TROOPS_PER_COMPANY : Math.max(6, Math.round(sector.share[type] * (type === "foot" ? 69 : 58))));
        const columns = charging && type === "foot" ? 6 : sector.formation ? 15 : 10;
        const lateralSpacing = sector.formation && !charging ? sector.formation.width / 16 : 2.6;
        const rankSpacing = sector.formation && !charging ? sector.formation.depth * .45 : 2.8;
        for (let i = 0; i < total; i++) {
          const inRank = i % columns;
          const offset = (inRank - (Math.min(columns, total) - 1) / 2) * lateralSpacing;
          const depth = sector.formation && !charging ? (.5 - Math.floor(i / columns)) * rankSpacing : -Math.floor(i / columns) * rankSpacing;
          const threshold = (i + .5) / total;
          if (troop.health < threshold) {
            const fallen = battle.frames.find(item => item.troops[sector.id].health < threshold);
            const ground = unitPosition(sector, type, fallen.time, fallen.committedAt, fallen.charge, fallen.withdrawal);
            const angle = Math.atan2(ground.y - goal.y, goal.x - ground.x);
            const place = sector.slots ? unitSlot(sector, i, ground, fallen.charge ? .65 : 1)
              : formationPoint(ground, angle, depth - 1.4, offset);
            effects.soldier(world(place, .035), angle + i * 1.2, "#7f4336", type, 0, true);
            continue;
          }
          const ambient = !moving && !charging && i % 4 === 0;
          const route = .31 * time + i * .79 + sector.id * 3;
          const place = sector.slots
            ? formationPoint(unitSlot(sector, i, position, charging ? .65 : 1), yaw,
              ambient ? Math.sin(route) * .65 : 0, ambient ? Math.cos(route) * .95 : 0)
            : formationPoint(position, yaw, depth + (ambient ? Math.sin(route) * (sector.formation ? .65 : 5) : 0),
              offset + (ambient ? Math.cos(route) * (sector.formation ? lateralSpacing * .6 : 3) : 0));
          effects.soldier(world(place, .08), ambient ? yaw + route : yaw, type === "foot" ? "#a14e38" : "#877047", type,
            moving || storm && type === "archers" && shot ? time * 15 + i * .64 : ambient ? time * 4.4 + i : 0);
        }
        continue;
      }

      const throwing = type === "throwing";
      const staging = !throwing && !sector.company && frame.committedAt !== null && time < frame.committedAt + ENGINE_ADVANCE;
      const engineMoving = staging || moving && (!throwing || time < APPROACH_END);
      const touch = docked || charging && time >= frame.charge.start + chargeAdvance(sector);
      const count = sector.unitCount ?? (throwing && sector.company ? 2 : 1);
      const machine = throwing ? "throwing" : sector.engine ?? "ram";
      const footprint = sector.slots ? .78 : sector.formation ? .35 : 1;
      for (let i = 0; i < count; i++) {
        const spacing = sector.formation ? sector.formation.width * .22 : 13;
        const spot = sector.slots ? unitSlot(sector, i, position)
          : formationPoint(position, yaw, i * -1.5 * footprint, count === 1 ? 0 : (i - .5) * spacing);
        const age = throwing && (!storm || shot) && !frame.result ? firingAge(time, sector.id * 3 + i, battle.bombardmentStart) : touch ? time % 1 : Infinity;
        const at = world(spot, .12);
        const height = machine === "tower" && lane ? towerDeck(walls[lane.section.id], lane.section, sector, world) : 0;
        const assembly = engineAssembly(time, battle.bombardmentStart, sector.id + i);
        if (assembly < 1) {
          const cart = formationPoint(spot, yaw, -assembly * 6, 0);
          effects.cart(world(cart, .09), yaw, time < APPROACH_END ? time * 8 : 0, 1 - assembly);
        }
        if (assembly > .12) {
          effects.engine(at, yaw, machine, engineMoving ? time * 8 : 0, machine === "tower" ? (touch ? 0 : null)
            : age < (throwing ? .9 : 1.4) ? age : null, height, footprint, assembly);
        }
        if (troop.health >= .07) for (let j = 0; j < 4; j++) {
          const bustle = !engineMoving && !charging ? Math.sin(time * .98 + j * 1.49) * 1.2 : 0;
          const crew = formationPoint(spot, yaw, (-2 - Math.floor(j / 2) * 1.8 + bustle) * footprint, (j % 2 ? -1 : 1) * 3.6 * footprint);
          effects.soldier(world(crew, .03), yaw + bustle * .26, "#a55940", "foot", time * (engineMoving ? 16 : 3.2) + j);
        }
        if (troop.fire[type] >= FIRE_THRESHOLD.engine) {
          effects.fire(at.clone().add(new THREE.Vector3(0, machine === "tower" ? height * .6 : 3.1, 0)), time,
            Math.min(1.25, .72 + (troop.fire[type] - FIRE_THRESHOLD.engine) * 3), sector.id * 2 + i + (throwing ? 201 : 301));
        }
        if (throwing && lane && age < STONE_FLIGHT && troop.health >= .07 && distance(position, target) <= UNITS.throwing.reach) {
          const travel = age / STONE_FLIGHT;
          const impact = shot ? walls[shot.sectionId].at(shot.aim, site.sections[shot.sectionId].height * .62) : walls[lane.section.id].target;
          const projectile = at.clone().add(new THREE.Vector3(0, 7, 0)).lerp(impact, travel);
          projectile.y += Math.sin(travel * Math.PI) * Math.min(38, distance(position, target) * .32);
          token(parent, orb, projectile, [1.13, 1.13, 1.13], colors.stone, true);
        }
      }
    }
    if (storm || !lane || troop.health < .07) continue;
    const wall = walls[lane.section.id];
    const archer = world(unitPosition(sector, "archers", time, frame.committedAt), 2.1);
    if (sector.share.archers && !frame.result && distance(sector.deployment.archers, lane.aim) <= UNITS.archers.reach + (sector.formation ? 29 : 0)) {
      const arrows = sector.unitCount ?? (sector.company ? 18 : Math.max(4, Math.floor(sector.share.archers * 34)));
      effects.arrows(archer, wall.target, firingAge(time, sector.id * 3 + 2, battle.bombardmentStart), arrows, sector.id);
    }
    const companies = frame.defenders.posts[lane.section.id];
    const incoming = charging ? unitPosition(sector, sector.engine ? "breaching" : "foot", time, frame.committedAt, frame.charge) : sector.center;
    if (companies && lane.section.firingPositions && (lane.counter || charging) && !frame.result) {
      for (let i = 0; i < companies; i++) {
        const wave = charging ? (time - frame.charge.start + i * .44) % 2.2 : firingAge(time, sector.id * 7 + i + 29, battle.bombardmentStart);
        effects.arrows(wall.crest, world(incoming, 1.1), wave, 6, sector.id * 3 + i + 101);
      }
    }
    if (charging && lane.contact.climb) drawClimb(effects, lane, frame, time, wall, world);
  }
}

function drawRank(parent, rank, position, type, world) {
  const width = rank.formation.width * (rank.slots ? 1 : type === "breaching" ? .33 : type === "throwing" ? .48 : 1);
  const nx = rank.across.y;
  const ny = -rank.across.x;
  const edge = sign => ({ x: position.x + nx * width * sign / 2, y: position.y + ny * width * sign / 2 });
  drawBand(parent, { center: position, start: edge(-1), end: edge(1) }, position, type, world, rank.formation.depth * .46);
}

const deploymentPaint = new THREE.MeshBasicMaterial({
  vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: .75, depthWrite: false
});

function drawDeployment(parent, { cells, painted, draft, layout }, world) {
  const positions = [];
  const colors = [];
  function strip(cell, center, width, color, lift) {
    const dx = center.x - cell.center.x;
    const dy = center.y - cell.center.y;
    const edge = (point, side) => world({
      x: point.x + dx + cell.across.x * width * side, y: point.y + dy + cell.across.y * width * side
    }, lift);
    const points = [edge(cell.start, -1), edge(cell.start, 1), edge(cell.end, -1), edge(cell.end, 1)];
    const paint = new THREE.Color(color);
    for (const i of [0, 1, 2, 2, 1, 3]) {
      const { x, y, z } = points[i];
      positions.push(x, y, z);
      colors.push(paint.r, paint.g, paint.b);
    }
  }
  let preview = painted;
  if (draft?.cells.size) {
    preview = new Map(painted);
    for (const id of draft.cells) {
      if (draft.erase) preview.delete(id);
      else preview.set(id, draft.brush);
    }
    layout = formationLayout(cells, preview);
  }
  for (const cell of cells) {
    const template = preview.get(cell.id);
    strip(cell, cell.center, 6, template?.color ?? (cell.targetId == null ? "#525660" : "#858995"), .9);
  }
  for (const { units } of layout) for (const unit of units) {
    const heavy = unit.cells.length > 1;
    strip({ center: unit.point, start: unit.start, end: unit.end, across: unit.target.across },
      unit.point, heavy ? 3.8 : 1.7, UNITS[unit.type].color, 1.2);
  }
  if (!positions.length) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const mesh = new THREE.Mesh(geometry, deploymentPaint);
  mesh.userData.ownGeometry = true;
  parent.add(mesh);
}

function unitSlot(sector, i, center, spread = 1) {
  const slot = sector.slots[i];
  return { x: center.x + (slot.x - sector.center.x) * spread, y: center.y + (slot.y - sector.center.y) * spread };
}

function formationPoint(center, yaw, depth, offset) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: center.x + depth * c + offset * s, y: center.y - depth * s + offset * c };
}

function drawClimb(effects, lane, frame, time, wall, world) {
  const { sector, section, aim } = lane;
  if (time < frame.charge.start + chargeAdvance(sector)) return;
  const yaw = Math.atan2(sector.contact.y - aim.y, aim.x - sector.contact.x);
  const crest = wall.at(aim, section.height + 1);
  const foot = world(sector.contact);
  let climbBase = foot;
  let climbTop = crest;
  let crossTo = crest;
  if (sector.engine === "tower") {
    const footprint = sector.slots ? .78 : sector.formation ? .35 : 1;
    const center = formationPoint(sector.contact, yaw, -2.4 * footprint, 3.05 * footprint);
    climbBase = world(center);
    climbTop = new THREE.Vector3(center.x, foot.y + towerDeck(wall, section, sector, world), center.y);
    const bridge = formationPoint(sector.contact, yaw, sector.formation ? 3.9 : 5.8, .25 * footprint);
    crossTo = new THREE.Vector3(bridge.x, climbTop.y, bridge.y);
  } else effects.ladder(foot, crest, yaw);

  const climb = frame.walls[section.id].climb;
  for (let i = 0; i < 4; i++) {
    const step = (time * .8 + i * .42) % 1;
    const high = (climb * 1.23 + .18) * step;
    const body = high > 1 ? climbTop.clone().lerp(crossTo, Math.min(1, (high - 1) / .41)) : climbBase.clone().lerp(climbTop, high);
    body.x -= Math.sin(yaw) * (i % 2) * .7;
    body.z -= Math.cos(yaw) * (i % 2) * .7;
    effects.soldier(body, yaw, "#a14e38", "foot", time * 8 + i);
  }
}

function towerDeck(wall, section, sector, world) {
  return Math.max(9, wall.at(sector.contact, section.height + 1).y - world(sector.contact).y);
}

function drawEarthworks(parent, sector, center, dig, world) {
  const length = distance(sector.start, sector.end);
  const steps = Math.ceil(length * dig / 6);
  const dx = (sector.end.x - sector.start.x) / length;
  const dy = (sector.end.y - sector.start.y) / length;
  const outside = sector.across ?? { x: sector.center.x - center.x, y: sector.center.y - center.y };
  const side = outside.x * -dy + outside.y * dx < 0 ? 1 : -1;
  const bermOffset = sector.width ? sector.width - 1 : 8.6;
  for (let i = 0; i < steps; i++) {
    const at = midpoint(sector.start, sector.end, dig * (i + .5) / steps);
    at.x -= dy * side * bermOffset;
    at.y += dx * side * bermOffset;
    const berm = token(parent, cube, world(at, .7), [length * dig / steps + .2, 1.65, 2.1], colors.timber, true);
    berm.rotation.y = -Math.atan2(dy, dx);
  }
}
