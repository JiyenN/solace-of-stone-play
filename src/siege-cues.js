import { APPROACH_END, ASSAULT_START, UNITS, VOLLEY_INTERVAL, unitPosition } from "./siege.js";
import { distance } from "./site.js";
import { pointOnStormRoute } from "./siege-storm.js";

export const STONE_FLIGHT = .95;
const VOLLEY_SPREAD = 2.65;
export const FIRST_LAUNCH = ASSAULT_START + VOLLEY_INTERVAL - VOLLEY_SPREAD - STONE_FLIGHT;

export function firingDelay(unit) {
  return ((unit * .61803398875 + .16) % 1) * VOLLEY_SPREAD;
}

export function firingAge(time, unit, bombardmentStart = ASSAULT_START) {
  const age = time - (FIRST_LAUNCH + bombardmentStart - ASSAULT_START) - firingDelay(unit);
  return age >= 0 ? age % VOLLEY_INTERVAL : Infinity;
}

export function siegeCues(battle, from, to) {
  if (to <= from || to - from > 1.2) return [];
  const cues = [];
  const push = (kind, time, point, strength) => {
    if (from < time && time <= to) cues.push({ kind, time, point, strength });
  };
  const period = (now, start, interval) => start + Math.floor((now - start) / interval) * interval;
  const frame = battle.frames[Math.floor(to)];
  if (!frame || frame.result) return cues;
  if (frame.storm) {
    const { route, attackLine, defenseLine, skirmish } = frame.storm;
    const contact = pointOnStormRoute(route, (attackLine + defenseLine) / 2);
    push(frame.storm.climbed ? "cry" : "stone", battle.stormStart, pointOnStormRoute(route, route.entry), .84);
    const startsAt = FIRST_LAUNCH + (battle.bombardmentStart ?? ASSAULT_START) - ASSAULT_START;
    for (const shot of frame.storm.shots) {
      const start = startsAt + firingDelay(shot.sectorId * 3 + (shot.type === "archers" ? 2 : 0))
        + (shot.type === "throwing" ? STONE_FLIGHT : .46);
      if (to >= start) push(shot.type === "throwing" ? "stone" : "arrow", period(to, start, VOLLEY_INTERVAL),
        shot.aim, shot.type === "throwing" ? .66 : .43);
    }
    if (skirmish) {
      push("clash", period(to, battle.stormStart, .78), contact, .43 + skirmish * .29);
      push("yell", period(to, battle.stormStart + .84, 3.36), contact, .55);
    }
    return cues;
  }
  const launch = FIRST_LAUNCH + (battle.bombardmentStart ?? ASSAULT_START) - ASSAULT_START;
  const murmurStart = APPROACH_END + 1;
  const cadence = 6.7;
  if (to >= murmurStart && battle.sectors.length) {
    const index = Math.floor((to - murmurStart) / cadence);
    const sector = battle.sectors[(index * 3 + 1) % battle.sectors.length];
    const alive = frame.troops[sector.id]?.health ?? 0;
    if (alive > .07) push("cry", murmurStart + index * cadence, sector.camp ?? sector.center, .34);
  }
  for (const { sector, section, aim, counter } of battle.lanes) {
    const state = frame.troops[sector.id];
    if (state.health < .07) continue;
    const volley = sector.id * 3;
    const canThrow = sector.share.throwing && distance(sector.deployment.throwing, aim) <= UNITS.throwing.reach;
    if (canThrow) {
      const machinery = sector.unitCount ?? (sector.company ? 2 : 1);
      for (let i = 0; i < machinery; i++) {
        const start = launch + firingDelay(volley + i) + STONE_FLIGHT;
        if (to >= start) push("stone", period(to, start, VOLLEY_INTERVAL), section.center, .8);
      }
    }
    const archeryRange = UNITS.archers.reach + (sector.formation ? 29 : 0);
    if (sector.share.archers && distance(sector.deployment.archers, aim) <= archeryRange) {
      const start = launch + firingDelay(volley + 2) + .46;
      if (to >= start) {
        const p = sector.deployment.archers;
        push("arrow", period(to, start, VOLLEY_INTERVAL), { x: (p.x + aim.x) / 2, y: (p.y + aim.y) / 2 }, .48);
      }
    }
    const charging = frame.charge?.sectors.includes(sector.id);
    const posted = frame.defenders.posts[section.id];
    if (posted && section.firingPositions && (charging || counter)) {
      const start = charging ? frame.charge.start + .48 : launch + firingDelay(sector.id * 7 + 29) + .48;
      if (to >= start) push("arrow", period(to, start, charging ? 2.2 : VOLLEY_INTERVAL), section.center, .39);
    }
    if (charging) {
      const shoutStart = frame.charge.start + 2.2 + firingDelay(volley) * .2;
      if (to >= shoutStart) push("yell", period(to, shoutStart, 3.8),
        unitPosition(sector, sector.engine ? "breaching" : "foot", to, frame.committedAt, frame.charge), .56);
    }
  }
  return cues;
}

export function chargeCry(battle, frame, previousCharge, time) {
  if (!frame.charge || frame.charge.start === previousCharge || time - frame.charge.start > 1.2) return null;
  const sector = battle.sectors[frame.charge.sectors[0]];
  return {
    kind: "cry", time, point: sector.deployment[sector.engine ? "breaching" : "foot"], strength: .85
  };
}

export function proximity(distance) {
  return 1 / (1 + (distance / 175) ** 2);
}
