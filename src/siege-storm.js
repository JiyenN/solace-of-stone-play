import { distance, firstBoulderNear, isInWater, isOnMap, nearestOnSegment } from "./site.js";
import { TROOPS_PER_COMPANY } from "./siege-frontage.js";

export const STORM_ORDERS = { hold: "Hold each line", keep: "Fall back to the keep" };
export const WALL_SHARE = 35;
const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const offset = (point, direction, extent) => ({ x: point.x + direction.x * extent, y: point.y + direction.y * extent });
const approaches = new WeakMap();

function withinWard(point, ring) {
  let inside = false;
  for (const [index, a] of ring.entries()) {
    const b = ring[(index + 1) % ring.length];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < a.x + (b.x - a.x) * (point.y - a.y) / (b.y - a.y)) inside = !inside;
  }
  return inside;
}

function wardRoute(site, start, goal, entryId) {
  const step = 5;
  const blockers = site.sections.filter(section => section.id !== entryId && section.gateId == null);
  const buildings = [...site.towers, ...(site.keep ? [site.keep] : [])];
  const perimeter = site.enclosures.find(ring => withinWard(start, ring) && withinWard(goal, ring));
  const clear = point => (!perimeter || withinWard(point, perimeter)) && isOnMap(point, 2) && !isInWater(point, 1) && !firstBoulderNear(point, 1)
    && !buildings.some(piece => distance(point, piece.position) < (piece.type === "keep" ? 18 : 12))
    && !blockers.some(wall => distance(point, nearestOnSegment(point, wall.start, wall.end)) < wall.width / 2 + 1.45);
  const targetRange = site.keep ? 22 : 7;
  const quantize = point => ({ x: Math.round(point.x / step) * step, y: Math.round(point.y / step) * step });
  const key = point => point.x + ":" + point.y;
  const origin = quantize(start);
  const limit = Math.max(90, distance(start, goal) * .65);
  const bounds = {
    left: Math.min(start.x, goal.x) - limit, right: Math.max(start.x, goal.x) + limit,
    top: Math.min(start.y, goal.y) - limit, bottom: Math.max(start.y, goal.y) + limit
  };
  const tiles = new Map();
  function passable(point) {
    const id = key(point);
    if (!tiles.has(id)) tiles.set(id, clear(point));
    return tiles.get(id);
  }
  const initial = { point: origin, previous: null };
  const nodes = [initial];
  const visited = new Set([key(origin)]);
  let closest = initial;
  let bestGap = distance(origin, goal);
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    const gap = distance(node.point, goal);
    if (gap < bestGap) {
      closest = node;
      bestGap = gap;
    }
    if (gap <= targetRange) break;
    for (const [dx, dy] of [[1,0], [0,1], [-1,0], [0,-1], [1,1], [-1,1], [-1,-1], [1,-1]]) {
      const point = { x: node.point.x + dx * step, y: node.point.y + dy * step };
      const id = key(point);
      if (visited.has(id) || point.x < bounds.left || point.x > bounds.right || point.y < bounds.top || point.y > bounds.bottom) continue;
      if (!passable(point) || dx && dy && (!passable({ x: point.x, y: node.point.y }) || !passable({ x: node.point.x, y: point.y }))) continue;
      visited.add(id);
      nodes.push({ point, previous: node });
    }
  }
  const path = [];
  for (let node = closest; node?.previous; node = node.previous) path.push(node.point);
  return { points: [start, ...path.reverse()], reachesGoal: bestGap <= targetRange };
}

export function pointOnStormRoute(route, at) {
  const distanceAt = clamp(at, 0, route.length);
  const next = route.ranges.findIndex(length => length >= distanceAt);
  const index = Math.max(1, next);
  const from = route.points[index - 1];
  const to = route.points[index];
  const span = route.ranges[index] - route.ranges[index - 1];
  const point = mix(from, to, (distanceAt - route.ranges[index - 1]) / span);
  return { ...point, heading: Math.atan2(to.y - from.y, to.x - from.x) };
}

function createRoute(site, section, lane, climbed) {
  const dx = section.end.x - section.start.x;
  const dy = section.end.y - section.start.y;
  const length = Math.hypot(dx, dy);
  const normal = { x: -dy / length, y: dx / length };
  const from = lane?.sector.center;
  const side = section.outside || (from && (from.x - section.center.x) * normal.x + (from.y - section.center.y) * normal.y > 0 ? 1 : -1);
  const inward = { x: -normal.x * side, y: -normal.y * side };
  const entry = climbed && lane ? lane.aim : section.center;
  const key = section.id + ":" + side + ":" + entry.x + ":" + entry.y;
  if (!approaches.has(site)) approaches.set(site, new Map());
  const cached = approaches.get(site);
  if (cached.has(key)) return cached.get(key);
  const beyond = offset(entry, inward, section.width / 2 + 6);
  const origin = offset(entry, inward, -35);
  const goal = site.keep?.position ?? offset(beyond, inward, 52);
  const ward = wardRoute(site, beyond, goal, section.id);
  const points = [origin, entry, ...ward.points];
  const ranges = points.map((point, index) => index ? distance(point, points[index - 1]) : 0);
  for (let index = 1; index < ranges.length; index++) ranges[index] += ranges[index - 1];
  const reach = ranges.at(-1);
  const gates = site.sections.filter(gate => gate.gateId != null && gate.id !== section.id).flatMap(gate => {
    const segment = points.findIndex((point, index) => index >= 3
      && distance(gate.center, nearestOnSegment(gate.center, points[index - 1], point)) < 6);
    return segment >= 0 ? [{ id: gate.gateId, at: ranges[segment] }] : [];
  }).sort((a, b) => a.at - b.at);
  const route = { points, ranges, length: reach, entry: ranges[1], gateWidth: clamp(length, 7, 26), gates };
  const stages = [{ title: section.gateId != null ? "Gate passage" : "Outer defenses", at: route.entry + 1, width: route.gateWidth, cover: 1.24 }];
  if (reach - ranges[2] >= 23) {
    const innerGates = gates.filter(gate => gate.at > ranges[2] + 10 && gate.at < reach - 6);
    if (innerGates.length) {
      for (const gate of innerGates) {
        if (gate.at < stages.at(-1).at + 7) continue;
        const title = innerGates.length === 1 ? "Inner gate" : "Inner gate " + (stages.length);
        stages.push({ title, at: gate.at - 4, width: 12, cover: 1.42 });
      }
    } else stages.push({ title: "Courtyard line", at: ranges[2] + (reach - ranges[2]) * .46, width: 38, cover: 1.02 });
  }
  const reachesKeep = site.keep && ward.reachesGoal;
  stages.push({ title: reachesKeep ? "Keep approach" : site.keep ? "Inner wall" : "Inner line",
    at: Math.max(route.entry + 5, reach - 1), width: reachesKeep ? 12 : 21, cover: reachesKeep ? 1.65 : 1.26 });
  const result = { route, stages };
  cached.set(key, result);
  return result;
}

function attackingFoot(sectors, troops) {
  return sectors.reduce((count, sector) => {
    const impact = sector.share.foot + sector.share.archers * .35 + sector.share.breaching * .6;
    const strength = sector.unitCount ?? 28;
    return count + strength * impact * troops[sector.id].health;
  }, 0);
}

function wallDetail(site, garrison, amount, walls, occupied, contested) {
  const eligible = site.sections.filter(section => !occupied.includes(section.id) && walls[section.id].health > 0);
  const weights = eligible.map(section => contested
    ? section.id === contested.id ? 9 : distance(section.center, contested.center) < 65 ? 2.2 : .15
    : 1 + (garrison.posts[section.id] ?? 0) * 1.75);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const bySection = site.sections.map(() => 0);
  let accumulated = 0;
  let assigned = 0;
  for (const [index, section] of eligible.entries()) {
    accumulated += weights[index];
    const next = Math.round(amount * accumulated / total);
    bySection[section.id] = next - assigned;
    assigned = next;
  }
  return bySection;
}

export function stormCastle(site, sectors, lanes, entryFrame, { orders, rationRate, campaignBattle, fire }) {
  const entryId = entryFrame.breachId ?? entryFrame.scaledId;
  const section = site.sections[entryId];
  const lane = lanes.find(item => item.section.id === entryId && entryFrame.charge?.sectors.includes(item.sector.id))
    ?? lanes.find(item => item.section.id === entryId);
  const climbed = entryFrame.scaledId != null;
  const { route, stages } = createRoute(site, section, lane, climbed);
  const initialAttackers = Math.max(1, Math.round(attackingFoot(sectors, entryFrame.troops)));
  const garrison = entryFrame.defenders;
  const initialDefenders = garrison.men ? garrison.men.reduce((sum, men) => sum + men, 0)
    : (garrison.posts.reduce((sum, number) => sum + number, garrison.reserve + garrison.moving.length)) * TROOPS_PER_COMPANY;
  const dockedTower = climbed && lane?.sector.engine === "tower" ? lane.sector.id : null;
  const detail = { route, stages, entryId, climbed, dockedTower, initialAttackers, initialDefenders };
  const frames = [];
  let order = "hold";
  let wallShare = WALL_SHARE;
  let orderIndex = 0;
  let stage = 0;
  let advance = 0;
  let morale = 1;
  let attackers = initialAttackers;
  let defenders = initialDefenders;
  let evacuated = 0;
  let crews = entryFrame.crews;
  let walls = entryFrame.walls;
  let troops = entryFrame.troops;
  let breaches = entryFrame.breachId == null ? [] : [entryFrame.breachId];
  let contactTicks = 0;
  const occupied = [entryId];
  const towerHolders = new Set();
  const wallStains = entryFrame.defenders.fallen?.slice() ?? site.sections.map(() => 0);
  let contested = null;
  let wallDuel = null;
  let sectionGuard = 0;
  let wallTicks = 0;
  let attackLine = route.entry - 18;
  let defenseLine = stages[0].at + 3;
  let shortage = 0;
  let withdrawals = 0;
  let lastEvent = "";
  for (let elapsed = 0; elapsed <= 82; elapsed++) {
    const time = entryFrame.time + elapsed;
    let event = elapsed === 0 ? (detail.climbed ? "Attackers gained the wall crest." : "The outer defenses are open.") : "";
    while (orders[orderIndex]?.time <= time) {
      const command = orders[orderIndex++];
      if (Number.isFinite(command.wallShare)) wallShare = clamp(command.wallShare, 0, 100);
      if (!command.order) continue;
      order = command.order;
      const destination = order === "keep" ? stages.length - 1 : order === "withdraw" ? clamp(command.stage, stage, stages.length - 1) : stage;
      if (destination > stage) {
        stage = destination;
        withdrawals++;
        contactTicks = 0;
        advance = 0;
        morale = Math.max(.2, morale - .045);
        event = "The garrison is drawing back to " + stages[stage].title.toLowerCase() + ".";
      }
    }
    const position = stages[stage];
    attackLine = Math.min(position.at, attackLine + 4.9);
    defenseLine = Math.min(position.at + 3, defenseLine + 4.6);
    const atLine = attackLine >= position.at - .15 && defenseLine >= position.at - 1;
    const defenseAt = pointOnStormRoute(route, position.at);
    const fightingAt = pointOnStormRoute(route, attackLine);
    if (!contested && elapsed >= 4) {
      const last = site.sections[occupied.at(-1)];
      const available = site.sections.filter(other => !occupied.includes(other.id) && walls[other.id].health > 0);
      const next = available.map(other => ({ other,
        gap: Math.min(distance(last.start, other.start), distance(last.start, other.end),
          distance(last.end, other.start), distance(last.end, other.end))
      })).sort((a, b) => a.gap - b.gap).find(item => item.gap <= 8);
      const fromInside = !next && attackLine > route.entry + 9
        ? available.filter(other => distance(other.center, fightingAt) <= 35).sort((a,b) =>
          distance(a.center, fightingAt) - distance(b.center, fightingAt))[0] : null;
      contested = next?.other ?? fromInside ?? null;
      if (contested) {
        wallTicks = 0;
        sectionGuard = -1;
        const joint = [last.start, last.end].sort((a,b) => distance(a, contested.center) - distance(b, contested.center))[0];
        const blocking = next ? site.towers.find(tower => !towerHolders.has(tower.id) && distance(tower.position, joint) <= 14) : null;
        const guards = crews.find(tower => tower.id === blocking?.id && tower.status === "posted");
        wallDuel = { sectionId: contested.id, fromId: last.id, towerId: blocking?.id, towerMen: guards?.men ?? 0,
          connecting: Boolean(next), attackers: 0, defenders: 0, contact: false };
      }
    }
    crews = crews.map(tower => {
      if (tower.status === "withdrawing" && time >= tower.arrives) {
        defenders += tower.men;
        evacuated += tower.men;
        return { ...tower, status: "joined" };
      }
      if (tower.status !== "posted" || elapsed < 4 || tower.id === wallDuel?.towerId) return tower;
      const nearOpening = breaches.some(id => distance(tower.position, site.sections[id].center) < 27);
      if (!nearOpening && distance(tower.position, fightingAt) > 21 && stage < stages.length - 1) return tower;
      const walk = distance(tower.position, defenseAt);
      return { ...tower, status: "withdrawing", started: time, arrives: time + clamp(Math.ceil(walk / 5), 4, 21), destination: defenseAt };
    });
    const storeUnits = campaignBattle ? Math.max(0, entryFrame.storeUnits - elapsed * rationRate) : null;
    const stores = campaignBattle ? storeUnits / Math.max(1, campaignBattle.supply) : entryFrame.stores;
    const supply = clamp(entryFrame.supply - elapsed * .0025);
    let result = "";
    let skirmish = 0;
    const standing = Math.max(0, defenders - evacuated);
    const sentries = Math.floor(standing * wallShare / 100);
    const wallLines = wallDetail(site, garrison, sentries, walls, occupied, contested);
    const wallTroops = wallLines.reduce((sum, posted) => sum + posted, 0);
    const archerLine = pointOnStormRoute(route, Math.max(0, attackLine - 13));
    const coverFire = fire(time, walls, troops, breaches, supply, crews, wallLines, archerLine);
    ({ walls, troops, breaches } = coverFire);
    for (const [id, loss] of coverFire.arrowLosses.entries()) {
      wallStains[id] += loss;
      defenders = Math.max(0, defenders - loss);
      if (contested?.id === id && sectionGuard >= 0) sectionGuard = Math.max(0, sectionGuard - loss);
    }
    const widenedBy = breaches.filter(id => id !== entryId &&
      distance(site.sections[id].center, section.center) < (section.width + 40)).length;
    const breachTroops = Math.max(0, defenders - wallTroops);
    const wallAttackers = Math.min(attackers, Math.max(0, Math.ceil(attackers * .38)));
    if (contested) {
      wallTicks++;
      if (sectionGuard < 0) sectionGuard = wallLines[contested.id];
      else sectionGuard = Math.min(sectionGuard, wallLines[contested.id]);
      if (wallTicks >= (wallDuel.connecting ? 3 : 7)) {
        const towerActive = wallDuel.towerId != null && wallDuel.towerMen > 0;
        const attrition = wallAttackers * .12 + .08;
        if (towerActive) {
          wallDuel.towerMen = Math.max(0, wallDuel.towerMen - attrition);
          attackers = Math.max(0, attackers - wallDuel.towerMen * .17);
          if (!wallDuel.towerMen) {
            const id = wallDuel.towerId;
            towerHolders.add(id);
            crews = crews.map(crew => crew.id === id ? { ...crew, status: "captured", men: 0 } : crew);
            event = "The attackers took a tower.";
          }
        } else {
          if (wallDuel.towerId != null && !towerHolders.has(wallDuel.towerId)) towerHolders.add(wallDuel.towerId);
          const lost = Math.min(sectionGuard, attrition);
          sectionGuard -= lost;
          wallStains[contested.id] += lost;
          defenders = Math.max(0, defenders - lost);
          attackers = Math.max(0, attackers - sectionGuard * .115);
          if (sectionGuard <= .05 && wallAttackers > 0) {
            occupied.push(contested.id);
            event = "The attackers took wall section " + (contested.id + 1) + ". The defenders man the next wall.";
            contested = null;
          }
        }
      }
      if (contested) {
        const arrival = wallDuel.connecting ? 3 : 7;
        wallDuel = { ...wallDuel, attackers: Math.ceil(wallAttackers), defenders: Math.ceil(sectionGuard),
          approach: Math.min(1, wallTicks / arrival), contact: wallTicks >= arrival };
      }
      else wallDuel = null;
    }
    if (atLine && elapsed >= 2) {
      contactTicks++;
      const width = position.width + (stage === 0 ? Math.min(15, widenedBy * 5) : 0);
      const attackWidth = Math.min(Math.max(0, attackers - wallAttackers), width * 1.55);
      const defenseWidth = Math.min(breachTroops, width * 1.8);
      const posted = stage === 0 ? Math.min(1.22, 1 + garrison.posts[entryId] * .07) : 1;
      const support = campaignBattle ? .63 + stores * .37 : .94;
      const pressure = attackWidth * (.69 + supply * .47) * (1 + withdrawals * .095);
      const resistance = defenseWidth * position.cover * posted * (.68 + .32 * morale) * support;
      const balance = pressure / Math.max(1, pressure + resistance);
      const supportingArchers = wallLines.reduce((sum, men, id) =>
        sum + (walls[id].health > 0 && distance(site.sections[id].center, defenseAt) < 72 ? men : 0), 0);
      const supportingTowers = crews.reduce((sum, tower) =>
        sum + (tower.status === "posted" && distance(tower.position, fightingAt) < 68 ? tower.men : 0), 0);
      const lostAttackers = Math.min(attackers, resistance * .027 + (1 - balance) * .31 + Math.min(.74, supportingArchers * .011)
        + supportingTowers * .019 + .035);
      const lostDefenders = Math.min(breachTroops, pressure * (.012 + balance * .019));
      attackers -= lostAttackers;
      defenders -= lostDefenders;
      evacuated = Math.max(0, evacuated - lostDefenders * evacuated / Math.max(1, breachTroops));
      morale = clamp(morale - lostDefenders / Math.max(1, initialDefenders + evacuated) * .64 - (stores === 0 ? .017 : 0));
      advance = clamp(advance + (balance - .44) * .19 + .012);
      skirmish = clamp(.32 + (pressure + resistance) / 135);
      if (attackers <= Math.max(1, initialAttackers * .18) || supply <= .045 || contactTicks >= 16 && advance <= .04 && balance < .45) {
        result = "Assault repelled";
        event = "The attackers are falling back.";
      } else if (advance >= 1 || morale < .16) {
        if (stage === stages.length - 1) result = "Castle captured";
        else {
          stage++;
          withdrawals++;
          contactTicks = 0;
          advance = 0;
          event = "The garrison is falling back to " + stages[stage].title.toLowerCase() + ".";
        }
      }
    }
    shortage = stores === 0 ? shortage + 1 : 0;
    if (!result && campaignBattle && shortage >= 20) result = "Castle surrendered";
    if (!result && elapsed === 82) result = "Assault repelled";
    if (event) lastEvent = event;
    const storm = { ...detail, stage, order, advance, morale, attackers, defenders, wallShare, wallLines, wallTroops,
      breachTroops: Math.max(0, defenders - wallTroops), evacuated, widenedBy, attackLine, defenseLine, atLine, skirmish, event: lastEvent,
      shots: coverFire.shots, retreat: result === "Assault repelled",
      occupied: occupied.slice(), wallDuel: wallDuel ? { ...wallDuel } : null, towerHolders: [...towerHolders], wallStains: wallStains.slice(), wallAttackers,
      openGates: route.gates.filter(gate => attackLine >= gate.at).map(gate => gate.id) };
    frames.push({ ...entryFrame, time, supply, stores, storeUnits, walls, troops, crews, breaches, storm, result,
      charge: null, withdrawal: null, volley: false, chargeable: [], canCommit: false, assaultEvent: "",
      phase: elapsed === 0 ? "Storming begins" : stages[stage].title });
    if (result === "Assault repelled") {
      // The result and the retreat share the same replay. The campaign settles after the withdrawal.
      frames.at(-1).result = "";
      for (let fallBack = 1; fallBack <= 7; fallBack++) {
        const last = frames.at(-1);
        frames.push({ ...last, time: time + fallBack, result: fallBack === 7 ? result : "",
          phase: "Attackers withdrawing", storm: { ...storm, attackLine: Math.max(0, attackLine - fallBack * 5), atLine: false, skirmish: 0 } });
      }
      break;
    }
    if (result) break;
  }
  return frames;
}
