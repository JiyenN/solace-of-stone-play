import { PIECES, pieceLabel, towerCoverage } from "./rules.js";
import { SITE, SUPPLY_ROAD, distance, isInWater, isOnMap, nearestOnSegment, firstBoulderNear } from "./site.js";
import { GATE_HALF_SPAN, wallStats } from "./wall-designs.js";
import { wallLayout, wallSections } from "./wall-layout.js";
import { hardpointFootprint, wallHeight, wallWidth } from "./building-levels.js";
import { stormCastle } from "./siege-storm.js";
import { BASE_MARCH, storesPerDay, towerCrew } from "./campaign-logistics.js";
import { CHARGE_DURATION, chargeAdvance, GARRISON_SIZE, garrisonState, startingGarrison } from "./siege-tactics.js";

export const CHANNELS = ["blunt", "pierce", "fire"];
export const UNITS = {
  throwing: { name: "Throwing engines", attack: { blunt: .32, pierce: .015, fire: .09 }, reach: 225, depth: 158, color: "#edbf55" },
  archers: { name: "Archers", attack: { blunt: .015, pierce: .26, fire: .10 }, reach: 152, depth: 104, color: "#92c86c" },
  foot: { name: "Foot soldiers", attack: { blunt: .14, pierce: .15, fire: .11 }, reach: 69, depth: 59, color: "#68b9ee" },
  breaching: { name: "Breaching engines", attack: { blunt: .51, pierce: .015, fire: .025 }, reach: 13, depth: 31, color: "#eb705d" }
};
export const DEFAULT_FORCE = { throwing: 40, archers: 30, foot: 18, breaching: 12 };
export const APPROACH_END = 8;
export const TRENCH_END = 25;
export const ASSEMBLY_DURATION = 16;
export const ASSAULT_START = TRENCH_END;
export const VOLLEY_INTERVAL = 4;
export const DAY_LENGTH = 20;
export const SIEGE_END = DAY_LENGTH * 24;

const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const limit = n => Math.min(1, Math.max(0, n));
const square = (point, margin = 12) => ({
  x: Math.max(margin, Math.min(SITE.width - margin, point.x)),
  y: Math.max(margin, Math.min(SITE.height - margin, point.y))
});
const vector = angle => ({ x: Math.cos(angle), y: Math.sin(angle) });
const emptyDamage = () => ({ blunt: 0, pierce: 0, fire: 0 });

export function wallDamage(health, attack, resistance) {
  return CHANNELS.reduce((damage, key) => damage + health * (1 - resistance[key]) * attack[key], 0);
}

export function createSiegeSite(plan) {
  const wallPieces = plan.pieces.filter(piece => PIECES[piece.type].kind === "wall");
  const layout = wallLayout(plan.pieces);
  const sections = [];
  for (const wall of wallPieces) {
    const length = distance(wall.start, wall.end);
    const gates = plan.pieces.filter(piece => piece.type === "gate" && piece.wallId === wall.id);
    const stats = wall.design ? wallStats(wall.design) : wall.type === "timber-wall"
      ? { blunt: 44, pierce: 51, fire: 23, durability: 42 }
      : { blunt: 76, pierce: 83, fire: 92, durability: 69 };
    const resistance = Object.fromEntries(CHANNELS.map(key => [key, stats[key] / 100]));
    for (const { from, to, outside } of wallSections(wall, gates, layout.byWall.get(wall.id))) {
      const count = Math.ceil((to - from) / 55);
      for (let index = 0; index < count; index++) {
        const sectionFrom = from + (to - from) * index / count;
        const sectionTo = from + (to - from) * (index + 1) / count;
        const start = mix(wall.start, wall.end, sectionFrom / length);
        const end = mix(wall.start, wall.end, sectionTo / length);
        sections.push({
          id: sections.length, wallId: wall.id, name: pieceLabel(wall), start, end, center: mix(start, end, .5),
          from: sectionFrom, to: sectionTo, outside,
          height: wallHeight(wall), width: wallWidth(wall), battered: Boolean(wall.design?.batter),
          timber: wall.type === "timber-wall" || wall.design?.face === "timber",
          condition: wall.condition ?? 1, resistance, durability: stats.durability / 100,
          firingPositions: wall.design ? Boolean(wall.design.walkway || wall.design.slits) : true
        });
      }
    }
  }
  for (const gate of plan.pieces.filter(piece => piece.type === "gate")) {
    const wall = wallPieces.find(piece => piece.id === gate.wallId);
    if (!wall) continue;
    const length = distance(wall.start, wall.end);
    const along = gate.t * length;
    const from = Math.max(0, along - GATE_HALF_SPAN);
    const to = Math.min(length, along + GATE_HALF_SPAN);
    const face = layout.byWall.get(wall.id)?.sections.find(span => along >= span.from && along <= span.to);
    const start = mix(wall.start, wall.end, from / length);
    const end = mix(wall.start, wall.end, to / length);
    sections.push({
      id: sections.length, wallId: wall.id, gateId: gate.id, name: pieceLabel(gate),
      start, end, center: mix(start, end, .5), from, to, outside: face?.outside ?? 0,
      height: Math.max(13.2, wallHeight(wall)), width: hardpointFootprint(gate, wall).depth, timber: true,
      resistance: { blunt: .37, pierce: .72, fire: .35 }, durability: .40, firingPositions: true
    });
  }
  const keep = plan.pieces.find(piece => piece.type === "keep");
  const center = keep?.position ?? (sections.length ? {
    x: sections.reduce((n, s) => n + s.center.x, 0) / sections.length,
    y: sections.reduce((n, s) => n + s.center.y, 0) / sections.length
  } : { x: SITE.width / 2, y: SITE.height / 2 });
  return {
    sections, wallPieces, keep, center, enclosures: layout.enclosures,
    towers: plan.pieces.filter(piece => PIECES[piece.type].kind === "tower").map(tower => ({ ...tower, coverage: towerCoverage(tower) }))
  };
}

function forceShares(force) {
  const values = Object.fromEntries(Object.keys(UNITS).map(key => [key, limit((Number(force[key]) || 0) / 100)]));
  const total = Object.values(values).reduce((sum, value) => sum + value, 0);
  return total ? Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value / total])) : null;
}

function insideEnclosure(point, ring) {
  let inside = false;
  for (const [index, edge] of ring.entries()) {
    const next = ring[(index + 1) % ring.length];
    if ((edge.y > point.y) !== (next.y > point.y)
      && point.x < edge.x + (next.x - edge.x) * (point.y - edge.y) / (next.y - edge.y)) inside = !inside;
  }
  return inside;
}

export function placeFront(site, frontage, point, force) {
  const share = forceShares(force);
  if (!share) return { error: "Give at least one unit type a share of the army." };
  if (frontage.length >= 9) return { error: "The siege line can use up to nine points." };
  const start = frontage.at(-1)?.point;
  const length = start ? distance(start, point) : 0;
  if (start && length < 30) return { error: "Leave at least 30 ft between perimeter points." };
  const runningLength = frontage.reduce((sum, item, index) => index ? sum + distance(frontage[index - 1].point, item.point) : sum, 0);
  if (runningLength + length > 950) return { error: "The perimeter cannot extend past 950 ft." };
  const steps = Math.max(1, Math.ceil(length / 9));
  for (let i = 0; i <= steps; i++) {
    const at = start ? mix(start, point, i / steps) : point;
    if (!isOnMap(at, 5) || isInWater(at, 7) || firstBoulderNear(at, 3)) {
      return { error: "Keep the siege line on clear, dry ground." };
    }
    if (site.enclosures.some(ring => insideEnclosure(at, ring))) {
      return { error: "Establish the siege perimeter outside the castle walls." };
    }
    if (site.wallPieces.some(wall => distance(at, nearestOnSegment(at, wall.start, wall.end)) < 23)) {
      return { error: "Leave at least 23 ft between the siege perimeter and the wall." };
    }
  }
  return { frontage: [...frontage, { point: { ...point }, share }] };
}

export function botFrontage(site, random = Math.random) {
  const seed = random() * Math.PI * 2;
  const force = { throwing: 30 + random() * 35, archers: 20 + random() * 22, foot: 18, breaching: 20 };
  for (const radius of [115, 155, 195, 235, 280]) {
    for (let step = 0; step < 10; step++) {
      const angle = seed + step * Math.PI / 5;
      let frontage = [];
      for (const turn of [-.66, -.22, .22, .66]) {
        const direction = vector(angle + turn);
        const point = square({ x: site.center.x + radius * direction.x, y: site.center.y + radius * direction.y });
        const result = placeFront(site, frontage, point, force);
        if (result.frontage) frontage = result.frontage;
      }
      if (frontage.length >= 2 && siegeSectors(frontage, site.center)
        .some(sector => site.sections.some(section => possibleTarget(site, sector, section)))) return frontage;
    }
  }
  return [];
}

export function siegeSectors(frontage, center) {
  const sectors = [];
  for (let index = 1; index < frontage.length; index++) {
    const a = frontage[index - 1].point;
    const { point: b, share } = frontage[index];
    const slices = Math.ceil(distance(a, b) / 78);
    for (let slice = 0; slice < slices; slice++) {
      const start = mix(a, b, slice / slices);
      const end = mix(a, b, (slice + 1) / slices);
      const position = mix(start, end, .5);
      const heading = Math.atan2(position.y - center.y, position.x - center.x);
      const direction = vector(heading);
      const ingress = square({ x: position.x + direction.x * 310, y: position.y + direction.y * 310 });
      sectors.push({ id: sectors.length, center: position, start, end, ingress, share });
    }
  }
  return sectors;
}

function counterfire(section, sector) {
  const gap = distance(section.center, sector.center);
  const wallReach = sector.company ? 153 : 116;
  return section.firingPositions && gap < wallReach ? .042 * (1 - gap / (wallReach + 59)) : 0;
}

function towerFire(sector, towers, readiness) {
  const pressure = towers.reduce((sum, t) => {
    if (t.status !== "posted" || !t.men) return sum;
    const range = distance(t.position, sector.center);
    if (range > t.coverage.radius) return sum;
    const bearing = Math.atan2(sector.center.y - t.position.y, sector.center.x - t.position.x);
    const difference = Math.atan2(Math.sin(bearing - t.facing), Math.cos(bearing - t.facing));
    const focused = Math.abs(difference) <= (t.coverage.end - t.coverage.start) / 2;
    return sum + t.men * .0115 * (focused ? 1 : 1 / 3);
  }, 0);
  return Math.min(.14, pressure) * readiness;
}

function towerRoster(towers, campaignBattle) {
  let available = campaignBattle?.towerCrews ?? Infinity;
  return towers.map(tower => {
    const men = Math.min(towerCrew(tower), available);
    available -= men;
    return { ...tower, men, status: "posted" };
  }).filter(tower => tower.men > 0);
}

const cross = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

function crossesWall(from, to, wall) {
  return cross(from, to, wall.start) * cross(from, to, wall.end) <= 0
    && cross(wall.start, wall.end, from) * cross(wall.start, wall.end, to) < -1e-6;
}

function possibleTarget(site, sector, section) {
  const from = sector.center;
  if (section.outside && cross(section.start, section.end, from) * section.outside <= 0) return null;
  const impact = sector.formation?.contactAim ?? nearestOnSegment(from, section.start, section.end);
  // Aim slightly inside the span so that hitting a corner does not select two walls.
  const aim = mix(impact, section.center, .08);
  const gap = distance(from, aim);
  if (gap > UNITS.throwing.reach || site.wallPieces.some(wall => wall.id !== section.wallId && crossesWall(from, aim, wall))) return null;
  return { section, aim, gap };
}

function deploymentPoint(site, sector, target, depth) {
  const direction = target
    ? { x: (sector.center.x - target.aim.x) / target.gap, y: (sector.center.y - target.aim.y) / target.gap }
    : vector(Math.atan2(sector.center.y - site.center.y, sector.center.x - site.center.x));
  const origin = target?.aim ?? sector.center;
  const desired = target ? depth : depth - UNITS.foot.depth;
  const home = target?.gap ?? 0;
  for (const t of [1, .8, .6, .4, .2, 0]) {
    const offset = home + (desired - home) * t;
    const point = { x: origin.x + direction.x * offset, y: origin.y + direction.y * offset };
    if (!isOnMap(point, 5) || isInWater(point, 5) || firstBoulderNear(point, 2)) continue;
    if (site.wallPieces.some(wall => crossesWall(sector.center, point, wall))) continue;
    if (target && offset < home) {
      const steps = Math.ceil((home - offset) / 7);
      if (Array.from({ length: steps }, (_, index) => mix(sector.center, point, (index + 1) / steps))
        .some(probe => isInWater(probe, 3) || firstBoulderNear(probe, 2))) continue;
    }
    return point;
  }
  return sector.center;
}

function coverFrom(trenches, center) {
  const seen = new Set();
  let roadBlocked = false;
  for (const { start: a, end: b } of trenches) {
    const steps = Math.max(1, Math.ceil(distance(a, b) / 5));
    for (let j = 0; j <= steps; j++) {
      const point = mix(a, b, j / steps);
      const angle = Math.atan2(point.y - center.y, point.x - center.x);
      if (distance(point, center) > 4) seen.add(Math.floor((angle + Math.PI) / (2 * Math.PI) * 36) % 36);
      if (SUPPLY_ROAD.some((p, index) => index && distance(point, nearestOnSegment(point, SUPPLY_ROAD[index - 1], p)) < 9)) {
        roadBlocked = true;
      }
    }
  }
  return { encirclement: seen.size / 36, roadBlocked };
}

function assignLanes(site, sectors) {
  const lanes = [];
  for (const sector of sectors) {
    const candidates = sector.company ? site.sections.filter(section => section.id === sector.targetId) : site.sections;
    const target = candidates.reduce((best, section) => {
      const candidate = possibleTarget(site, sector, section);
      return candidate && (!best || candidate.gap < best.gap) ? candidate : best;
    }, null);
    sector.deployment = Object.fromEntries(Object.entries(UNITS).map(([type, unit]) => [
      type, sector.formation?.deployment[type] ?? deploymentPoint(site, sector, target, unit.depth)
    ]));
    if (sector.company === "engines" || sector.company === "breaching") sector.engine = target?.section.gateId != null ? "ram" : "tower";
    sector.contact = deploymentPoint(site, sector, target, target ? target.section.width / 2 + 3 : 5);
    sector.targetId = target?.section.id ?? null;
    if (!target) continue;
    const { section, aim, gap } = target;
    const contactGap = distance(sector.contact, aim);
    const from = sector.formation && sector.deployment[sector.engine ? "breaching" : "foot"];
    const route = from ? distance(from, sector.contact) : contactGap;
    const steps = Math.ceil(route / 4);
    const routeStart = from || sector.contact;
    const routeEnd = from ? sector.contact : aim;
    if (contactGap > UNITS.breaching.reach || Array.from({ length: steps }, (_, i) =>
      mix(routeStart, routeEnd, i / steps)).some(point => isInWater(point, 4) || firstBoulderNear(point, 2))) {
      sector.contact = sector.deployment.breaching;
    }
    const canReach = distance(sector.contact, aim) <= UNITS.breaching.reach;
    const contact = canReach ? {
      ram: sector.engine ? sector.engine === "ram" : sector.share.breaching >= .045,
      climb: sector.engine ? sector.engine === "tower" : sector.share.foot >= .085
    } : { ram: false, climb: false };
    sector.assault = contact;
    lanes.push({
      section, sector, aim, gap, contact, endurance: 1 - .3 * section.durability,
      counter: counterfire(section, sector)
    });
  }
  return lanes;
}

export const ENGINE_ADVANCE = 6;
export const FIRE_THRESHOLD = { timber: .048, masonry: .096, engine: .075 };

export function trenchProgress(time) {
  return limit((time - APPROACH_END) / (ASSAULT_START - APPROACH_END));
}

export function engineAssembly(time, bombardmentStart, unit = 0) {
  if (bombardmentStart <= TRENCH_END) return 1;
  const start = TRENCH_END + (unit % 5) * .47;
  return limit((time - start) / (bombardmentStart - start));
}

export function unitPosition(sector, type, time, committedAt, charge = null, withdrawal = null) {
  const deployment = sector.deployment[type];
  if (time < APPROACH_END) {
    return mix(sector.ingress, deployment, limit(time / APPROACH_END));
  }
  if (withdrawal?.charge.sectors.includes(sector.id) && (type === "breaching" || type === "foot")) {
    const from = unitPosition(sector, type, withdrawal.start, committedAt, withdrawal.charge);
    const to = unitPosition(sector, type, time, committedAt);
    return mix(from, to, limit((time - withdrawal.start) / 4));
  }
  if (charge?.sectors.includes(sector.id)) {
    if (type === "breaching" || type === "foot") {
      return mix(deployment, sector.contact, limit((time - charge.start) / chargeAdvance(sector)));
    }
  }
  if (type === "breaching" && committedAt !== null && !sector.company) {
    return mix(deployment, sector.contact, .30 * limit((time - committedAt) / ENGINE_ADVANCE));
  }
  return deployment;
}

function attackFor(lane, time, committedAt, supply) {
  const attack = emptyDamage();
  for (const [type, fraction] of Object.entries(lane.sector.share)) {
    const unit = UNITS[type];
    const gap = distance(unitPosition(lane.sector, type, time, committedAt), lane.aim);
    const range = unit.reach + (lane.sector.formation ? (type === "foot" ? 61 : type === "archers" ? 29 : 0) : 0);
    if (gap > range || type === "breaching") continue;
    const reach = 1 - .45 * gap / range;
    const readiness = type === "throwing" && committedAt === null ? .28 : type === "foot" ? .48 : 1;
    for (const key of CHANNELS) attack[key] += fraction * unit.attack[key] * reach * readiness * (.55 + .45 * supply);
  }
  return attack;
}

function wallClimbingContact(wall, progress) {
  return wall.climb >= .42 || wall.climb + progress >= .65;
}

function makeStormFire(site, sectors, entry, readiness, bombardmentStart) {
  const batteries = sectors.filter(sector => sector.share.archers);
  return (time, walls, troops, breaches, supply, crew, wallLines, ground) => {
    const volley = time > entry.time && (time - bombardmentStart) % VOLLEY_INTERVAL === 0;
    const aimed = batteries.flatMap(sector => {
      if (troops[sector.id].health < .07 || supply < .045) return [];
      const offset = (sector.id % 5 - 2) * 2.1;
      const position = { x: ground.x - Math.sin(ground.heading) * offset, y: ground.y + Math.cos(ground.heading) * offset };
      const choice = site.sections.filter(section => walls[section.id].health > 0 && section.id !== entry.scaledId)
        .map(section => ({ section, aim: nearestOnSegment(position, section.start, section.end) }))
        .filter(({ aim }) => distance(aim, position) <= UNITS.archers.reach)
        .sort((a, b) => distance(a.aim, position) - distance(b.aim, position))[0];
      return choice ? [{ ...choice, sector, position, type: "archers" }] : [];
    });
    const shots = aimed.map(({ sector, section, aim, position, type }) => ({ sectorId: sector.id, sectionId: section.id, aim, position, type }));
    if (!volley) return { walls, troops, breaches, shots, arrowLosses: [] };
    const arrowLosses = walls.map(() => 0);
    const nextWalls = walls.map(wall => ({ ...wall, damage: 0, channels: emptyDamage() }));
    const nextTroops = troops.slice();
    const openings = [...breaches];
    for (const lane of aimed) {
      const { section, sector, type } = lane;
      const wall = nextWalls[section.id];
      const troop = nextTroops[sector.id];
      const attack = Object.fromEntries(CHANNELS.map(key => [key,
        UNITS.archers.attack[key] * sector.share.archers * (.66 + supply * .34)]));
      const scale = (1 - .3 * section.durability) * .35 * (sector.unitCount == null ? 1 : sector.unitCount / (type === "throwing" ? 2 : 18));
      const hit = Math.min(wall.health, .44, wallDamage(troop.health, attack, section.resistance) * scale);
      for (const key of CHANNELS) wall.channels[key] += troop.health * (1 - section.resistance[key]) * attack[key] * scale;
      wall.health = Math.max(0, wall.health - hit);
      wall.damage += hit;
      wall.fire += troop.health * (1 - section.resistance.fire) * attack.fire * scale;
      arrowLosses[section.id] = Math.min(wallLines[section.id], arrowLosses[section.id]
        + attack.pierce * troop.health * (sector.unitCount ?? 8) * (section.firingPositions ? .25 : .48));
      if (wall.health === 0 && !openings.includes(section.id)) openings.push(section.id);

      const posted = wallLines[section.id] / 30;
      const archers = { ...sector, center: lane.position };
      const arrows = counterfire(section, archers) * Math.min(1, posted * .65) + towerFire(archers, crew, readiness);
      nextTroops[sector.id] = { ...troop, health: limit(troop.health - arrows * .85), damage: arrows * .85, attack,
        fire: { ...troop.fire, throwing: troop.fire.throwing + (type === "throwing" ? arrows * .115 : 0) } };
    }
    return { walls: nextWalls, troops: nextTroops, breaches: openings, shots, arrowLosses };
  };
}

export function simulateSiege(site, frontage, {
  bot = true, commitAt = null, defenderOrders = [], attackerOrders = [], stormOrders = [], storming = false, autoDefend = false, campaignBattle = null,
  companies = campaignBattle?.companies ?? GARRISON_SIZE, garrison = startingGarrison(site.sections, companies)
} = {}) {
  const deployment = !Array.isArray(frontage);
  const sectors = deployment ? frontage.sectors.map((sector, id) => ({
    ...sector, id, ingress: square({
      x: sector.center.x + sector.across.x * 255,
      y: sector.center.y + sector.across.y * 255
    })
  })) : siegeSectors(frontage, site.center);
  if (!site.sections.length || !sectors.length) return null;
  const trenches = deployment ? frontage.trenches : sectors;
  const lanes = assignLanes(site, sectors);
  const logistics = coverFrom(trenches, site.center);
  const { encirclement, roadBlocked } = logistics;
  const engines = lanes.some(({ sector, aim }) =>
    (sector.share.throwing > 0 && distance(sector.deployment.throwing, aim) <= UNITS.throwing.reach)
    || (sector.share.breaching > 0 && distance(sector.contact, aim) <= UNITS.breaching.reach));
  const assembling = sectors.some(sector => sector.slots && (sector.share.throwing || sector.share.breaching));
  const bombardmentStart = TRENCH_END + (assembling ? ASSEMBLY_DURATION : 0);
  const supplyScale = campaignBattle ? BASE_MARCH.supply / campaignBattle.march.supply : 1;
  const crews = towerRoster(site.towers, campaignBattle);
  const crewTotal = crews.reduce((sum, tower) => sum + tower.men, 0);
  const readiness = campaignBattle?.readiness ?? 1;
  const supplyDrain = (.0041 + .002 * encirclement - (roadBlocked ? .0012 : 0)) * supplyScale * .75;
  const rationRate = campaignBattle ? storesPerDay(companies, encirclement, roadBlocked, crewTotal) / DAY_LENGTH : 0;
  const advanceGarrison = garrisonState(site.sections, garrison, defenderOrders, companies);
  const fronts = [...new Set(lanes.map(lane => lane.section.id))].sort((a, b) => a - b);
  const frontageTotal = fronts.reduce((sum, id) => sum + distance(site.sections[id].start, site.sections[id].end), 0);
  let fractionPosted = 0;
  const guardsOnWall = site.sections.map(() => 0);
  for (const id of fronts) {
    const section = site.sections[id];
    const before = Math.round(fractionPosted * companies * 30);
    fractionPosted += distance(section.start, section.end) / frontageTotal;
    guardsOnWall[id] = Math.round(fractionPosted * companies * 30) - before;
  }
  const fallenOnWall = site.sections.map(() => 0);
  const chargeOrders = new Map(attackerOrders.map(order => [order.time, order]));
  let walls = site.sections.map(section => ({ health: section.condition ?? 1, damage: 0, channels: emptyDamage(), fire: 0, climb: 0 }));
  let troops = sectors.map(() => ({ health: 1, damage: 0, attack: emptyDamage(), fire: { throwing: 0, breaching: 0 } }));
  let committedAt = null;
  let charge = null;
  let rallyAt = 0;
  let withdrawal = null;
  const frames = [];

  for (let time = 0; time <= SIEGE_END; time++) {
    const defenders = autoDefend ? {
      men: guardsOnWall.slice(), fallen: fallenOnWall.slice(),
      posts: guardsOnWall.map(men => men / 30), reserve: 0, moving: []
    } : advanceGarrison(time);
    const elapsed = Math.max(0, time - APPROACH_END);
    const supply = limit(1 - elapsed * supplyDrain - Math.max(0, time - (committedAt ?? time)) * .00115);
    const storeUnits = campaignBattle ? Math.max(0, campaignBattle.supply - elapsed * rationRate) : null;
    const stores = campaignBattle ? storeUnits / Math.max(1, campaignBattle.supply)
      : limit(1 - elapsed * (.001 + .0038 * encirclement + (roadBlocked ? .0023 : 0)));
    const ready = time >= bombardmentStart + 8 && engines && supply >= .18;
    const weak = lanes.some(({ section }) => walls[section.id].health < .76);
    const targetDay = 5 + 7 * encirclement + (roadBlocked ? 1.8 : 0);
    if (committedAt === null && ready && (bot
      ? supply < .49 || time >= targetDay * DAY_LENGTH || weak && (stores < .82 || encirclement < .26)
      : time >= (commitAt ?? Infinity))) committedAt = time;

    const order = chargeOrders.get(time);
    const surviving = lanes.filter(({ sector, contact }) => (contact.ram || contact.climb) && troops[sector.id].health > .24);
    const chargingSectors = charge && surviving.filter(({ sector }) => charge.sectors.includes(sector.id));
    if (withdrawal && time >= withdrawal.start + 4) withdrawal = null;
    let assaultEvent = withdrawal?.reason ?? "";
    if (charge && (order?.type === "retreat" || !chargingSectors.length || time >= charge.start + charge.duration)) {
      assaultEvent = order?.type === "retreat" ? "Charge called off." : "The assault fell back.";
      withdrawal = { start: time, charge, reason: assaultEvent };
      charge = null;
      rallyAt = time + 15;
    }
    const canCharge = !charge && time >= Math.max(rallyAt, bombardmentStart + 10) && supply > .18 && surviving.length > 0
      && (committedAt === null || time >= committedAt + ENGINE_ADVANCE);
    const doctrine = campaignBattle?.march.doctrine;
    const earlyStorm = doctrine === "storm" && time >= bombardmentStart + 14;
    const starveOut = doctrine === "blockade" && stores > .22 && supply >= .42;
    const botCharges = bot && !starveOut && (earlyStorm || committedAt !== null && time >= committedAt + 9
      || time >= bombardmentStart + 30 && !engines);
    if (canCharge && (botCharges || order?.type === "charge")) {
      const chosen = order?.sector == null ? surviving : surviving.filter(({ sector }) => sector.id === order.sector);
      if (chosen.length) charge = {
        start: time, sectors: chosen.map(({ sector }) => sector.id),
        duration: CHARGE_DURATION + Math.max(...chosen.map(({ sector }) => chargeAdvance(sector))) - chargeAdvance({})
      };
    }

    let result = "";
    let breachId = null;
    let scaledId = null;
    const volley = time > bombardmentStart && (time - bombardmentStart) % VOLLEY_INTERVAL === 0;
    const atWall = charge && charge.sectors.some(id => time >= charge.start + chargeAdvance(sectors[id]));
    const damage = site.sections.map(() => 0);
    const climb = site.sections.map(() => 0);
    const hits = site.sections.map(emptyDamage);
    const nextTroops = troops.slice();
    if (volley || charge) {
      for (const lane of lanes) {
        const { section, sector, endurance, counter } = lane;
        const id = section.id;
        const troop = troops[sector.id];
        const charging = charge?.sectors.includes(sector.id) && troop.health > .24;
        if (!volley && !charging) continue;
        const contact = charging && time >= charge.start + chargeAdvance(sector);
        const posted = defenders.posts[id];
        const attack = volley ? attackFor(lane, time, committedAt, supply) : emptyDamage();
        if (charging && contact && lane.contact.ram) {
          const enginePower = troop.fire.breaching >= FIRE_THRESHOLD.engine ? .6 : 1;
          attack.blunt += sector.share.breaching * .44 * enginePower * (.65 + supply * .35);
        }
        const manpower = sector.unitCount == null ? 1 : sector.unitCount / (sector.engine || sector.share.throwing ? 2 : 18);
        const modifier = endurance * .50 * manpower;
        damage[id] += wallDamage(troop.health, attack, section.resistance) * modifier;
        for (const key of CHANNELS) hits[id][key] += troop.health * (1 - section.resistance[key]) * attack[key] * modifier;
        const wallReadiness = Math.min(1, (campaignBattle && companies === 0 ? .08 : .35) + .3 * posted);
        const guards = towerFire(sector, crews, readiness);
        const returnFire = (volley ? (counter * wallReadiness * walls[id].health * .65 + guards) * (.35 + .65 * stores) : 0)
          + (charging ? ((.004 + posted * (contact ? .019 : .012)) * (.6 + .4 * walls[id].health) + guards * .26) : 0);
        if (charging && contact && lane.contact.climb) {
          const burden = 1 + Math.max(0, section.height - 11) / 22;
          const effort = sector.engine === "tower" ? .24 * (troop.fire.breaching >= FIRE_THRESHOLD.engine ? .63 : 1)
            : sector.company ? .24 : sector.share.foot * .62 + (lane.contact.ram ? .042 : 0);
          const climbers = sector.unitCount == null ? 1 : Math.min(1.6, sector.unitCount / (sector.engine ? 2 : 8));
          const progress = effort * climbers * troop.health / burden;
          if (autoDefend && wallClimbingContact(walls[id], progress)) {
            const attackers = Math.min(16, sector.unitCount ?? 12) * troop.health;
            const clash = Math.min(guardsOnWall[id], attackers * (.14 + .046 * (1 - stores)));
            guardsOnWall[id] -= clash;
            fallenOnWall[id] += clash;
          }
          climb[id] = Math.max(climb[id], autoDefend ? Math.max(0, progress - guards * .24) : progress - posted * .059 - guards * .43);
        }
        const fire = returnFire * (.26 + .11 * posted);
        nextTroops[sector.id] = {
          health: limit(troop.health - returnFire), damage: returnFire, attack,
          fire: {
            throwing: troop.fire.throwing + (volley && !charging && sector.share.throwing > 0 ? fire * .92 : 0),
            breaching: troop.fire.breaching + (charging && contact && (lane.contact.ram || sector.engine === "tower") ? fire : 0)
          }
        };
      }
      let fraction = 1;
      for (const [id, wall] of walls.entries()) {
        const crossings = [
          damage[id] >= wall.health ? wall.health / damage[id] : Infinity,
          climb[id] + wall.climb >= 1 && climb[id] && (!autoDefend || guardsOnWall[id] < .05) ? (1 - wall.climb) / climb[id] : Infinity
        ];
        for (const [kind, crossing] of crossings.entries()) {
          if (crossing > fraction || crossing === fraction && (breachId !== null || scaledId !== null)) continue;
          breachId = kind === 0 ? id : null;
          scaledId = kind === 1 ? id : null;
          fraction = crossing;
        }
      }
      walls = walls.map((wall, id) => ({
        health: id === breachId ? 0 : Math.max(Number.EPSILON, wall.health - damage[id] * fraction),
        damage: volley || damage[id] ? damage[id] * fraction : wall.damage,
        channels: volley || damage[id] ? Object.fromEntries(CHANNELS.map(key => [key, hits[id][key] * fraction])) : wall.channels,
        fire: wall.fire + hits[id].fire * fraction,
        climb: id === scaledId ? 1 : climb[id] > 0 ? Math.min(1 - Number.EPSILON, wall.climb + climb[id] * fraction)
          : Math.max(0, wall.climb - .16)
      }));
      troops = nextTroops.map((troop, id) => troop === troops[id] ? troop : ({
        ...troop, health: limit(troops[id].health - troop.damage * fraction), damage: troop.damage * fraction,
        fire: {
          throwing: troops[id].fire.throwing + (troop.fire.throwing - troops[id].fire.throwing) * fraction,
          breaching: troops[id].fire.breaching + (troop.fire.breaching - troops[id].fire.breaching) * fraction
        }
      }));
    }
    if (autoDefend) {
      defenders.men = guardsOnWall.slice();
      defenders.posts = guardsOnWall.map(men => men / 30);
      defenders.fallen = fallenOnWall.slice();
    }
    if (assaultEvent) walls = walls.map(wall => wall.climb ? { ...wall, climb: 0 } : wall);

    if (breachId !== null) result = "First breach";
    else if (scaledId !== null) result = "Wall scaled";
    else if (time >= bombardmentStart && (!lanes.length || supply <= .04
      || lanes.every(({ sector }) => troops[sector.id].health < .07))) result = "Attackers repelled";
    else if (campaignBattle && time >= bombardmentStart + 22 && elapsed >= campaignBattle.supply / rationRate + 22) {
      result = "Castle surrendered";
    } else if (time === SIEGE_END) result = "Walls held until relief";
    frames.push({
      time, walls, troops, result, breachId, scaledId, volley, supply, stores, storeUnits, committedAt,
      defenders, crews, charge, withdrawal, assaultEvent,
      chargeable: !result && canCharge && !charge ? surviving.map(({ sector }) => sector.id) : [],
      canCommit: !result && ready && committedAt === null && !charge,
      phase: result ? "Resolved" : time < APPROACH_END ? "Approach" : time < TRENCH_END ? "Digging in"
        : time < bombardmentStart ? "Assembling engines"
        : charge ? (atWall ? "Fighting at the wall" : "Attackers charging") : committedAt === null ? "Wearing down" : "Engines committed"
    });
    if (result) {
      if (storming && (breachId != null || scaledId != null)) {
        const entry = frames.pop();
        const fire = makeStormFire(site, sectors, entry, readiness, bombardmentStart);
        frames.push(...stormCastle(site, sectors, lanes, entry, { orders: stormOrders, rationRate, campaignBattle, fire }));
      }
      break;
    }
  }
  const traffic = sectors.flatMap(sector => {
    if (!sector.company) return [];
    const formation = Object.keys(UNITS).filter(type => sector.share[type] > 0).map(type => ({
      start: sector.center, end: sector.deployment[type], radius: Math.min(16, sector.formation.width / 2), since: APPROACH_END
    }));
    if (sector.camp) formation.push({ start: sector.camp, end: sector.camp, radius: 28, since: 15 });
    const firstCharge = frames.find(frame => frame.charge?.sectors.includes(sector.id))?.time;
    if (firstCharge !== undefined) {
      const duration = chargeAdvance(sector);
      const last = frames.findLast(frame => frame.charge?.start === firstCharge).time;
      const covered = Math.min(duration, last - firstCharge + 1);
      const start = sector.deployment[sector.engine ? "breaching" : "foot"];
      formation.push({ start, end: mix(start, sector.contact, covered / duration), radius: 10, since: firstCharge, advance: covered });
    }
    return formation;
  });
  const start = frames.find(frame => frame.storm);
  if (start) {
    const { route } = start.storm;
    for (let index = 1; index < route.points.length; index++) {
      const arrived = frames.find(frame => frame.storm?.attackLine >= route.ranges[index - 1]);
      if (arrived) traffic.push({ start: route.points[index - 1], end: route.points[index], radius: 13, since: arrived.time, advance: 4 });
    }
  }
  return { site, sectors, trenches, lanes, traffic, logistics, engines, frames, bombardmentStart, stormStart: start?.time };
}
