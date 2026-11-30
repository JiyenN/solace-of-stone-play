import * as THREE from "../vendor/three/three.module.js";
import { pointOnStormRoute } from "./siege-storm.js";

const traceMaterial = new THREE.LineBasicMaterial({ color: "#ecc58a", transparent: true, opacity: .78, depthWrite: false });
const crown = "#387485";
const rival = "#b84c36";
const mix = THREE.MathUtils.lerp;

function soldierMark(route, lead, index, defending, width) {
  const side = defending ? 1 : -1;
  const lane = index % 5 - 2;
  const file = Math.floor(index / 5);
  const at = lead + side * (file * 2 + .38 * (index % 4));
  const point = pointOnStormRoute(route, at);
  const nearEntry = Math.max(0, 1 - Math.abs(at - route.entry) / 17);
  const inGate = route.gates.some(gate => Math.abs(at - gate.at) < 9);
  const spacing = inGate ? .8 : mix(Math.min(2.05, width * .075), Math.min(1.1, route.gateWidth / 9), nearEntry);
  const flank = defending ? Math.max(0, at - route.length) * (lane < 0 || lane === 0 && index % 2 ? -1 : 1) * .89 : 0;
  const lateral = lane * spacing + flank;
  const spill = !defending && at < 0 ? at * .39 : 0;
  return {
    x: point.x - Math.sin(point.heading) * lateral + Math.cos(point.heading) * spill,
    y: point.y + Math.cos(point.heading) * lateral + Math.sin(point.heading) * spill,
    at, heading: point.heading
  };
}

export function drawStorm(parent, battle, time, frame, world, wallPoint, effects) {
  const now = frame.storm;
  const next = battle.frames[Math.ceil(time)]?.storm ?? now;
  const partial = time - frame.time;
  const attackLine = mix(now.attackLine, next.attackLine, partial);
  const defenseLine = mix(now.defenseLine, next.defenseLine, partial);
  const stage = now.stages[now.stage];
  const age = time - battle.stormStart;
  const route = now.route;
  if (now.climbed && now.dockedTower == null) {
    const crest = pointOnStormRoute(route, route.entry);
    const bottom = pointOnStormRoute(route, route.entry - 16);
    effects.ladder(world(bottom), wallPoint(crest, 1), -bottom.heading);
  }
  for (const defending of [false, true]) {
    const initial = defending ? Math.max(now.breachTroops, (1 - now.wallShare / 100) * now.initialDefenders + now.evacuated) : Math.max(0, now.initialAttackers - now.wallAttackers);
    const surviving = defending ? now.breachTroops : Math.max(0, now.attackers - now.wallAttackers);
    const count = Math.ceil(Math.min(initial, defending ? 64 : 76));
    const lead = defending ? defenseLine : attackLine;
    const moving = !now.atLine || Math.abs(attackLine - defenseLine) > 6;
    const jersey = defending ? crown : rival;
    for (let index = 0; index < count; index++) {
      const threshold = (((index * (count - 1) + Math.floor(count * .61)) % count) + .4) / count * initial;
      const old = threshold > surviving ? battle.frames.find(item => item.storm &&
        item.time <= frame.time && (defending ? item.storm.breachTroops : item.storm.attackers) < threshold)?.storm : null;
      const width = stage.width + (now.stage === 0 ? Math.min(15, now.widenedBy * 5) : 0);
      const mark = soldierMark(route, old ? (defending ? old.defenseLine : old.attackLine) : lead, index, defending, width);
      if (defending && mark.at > route.length + 25) continue;
      const fallingBack = defending && next.defenseLine > now.defenseLine && index >= 8;
      const facing = -mark.heading + (defending && !fallingBack || now.retreat && !defending ? Math.PI : 0);
      const near = !old && now.skirmish > 0 && index < 13;
      const step = old ? 0 : moving ? time * 26 + index * 1.14 : near ? time * 9.1 + index * 1.08 : 0;
      const at = world(mark, .12);
      if (!defending && now.climbed) {
        const from = route.entry - 22;
        const to = route.entry + 10;
        const lift = mark.at < route.entry ? (mark.at - from) / 22 : (to - mark.at) / 10;
        if (lift > 0) at.y = mix(at.y, wallPoint(mark, .7).y, lift);
      }
      effects.soldier(at, facing, jersey, "foot", step, Boolean(old), near ? Math.sin(time * 12.8 + index * 1.67) * .5 + .5 : 0);
    }
  }

  const center = pointOnStormRoute(route, stage.at);
  const fallen = Math.min(16, Math.floor((now.initialDefenders + now.initialAttackers - now.defenders - now.attackers) * .45));
  for (let i = 0; i < fallen; i++) {
    const point = pointOnStormRoute(route, Math.max(route.entry, now.attackLine - i * 3.2));
    const offset = ((i * .618) % 1 - .5) * 8;
    effects.stain(world({ x: point.x - Math.sin(point.heading) * offset, y: point.y + Math.cos(point.heading) * offset }, .045), .64 + i % 3 * .25);
  }
  const normal = { x: -Math.sin(center.heading), y: Math.cos(center.heading) };
  const half = stage.width * .48;
  const points = Array.from({ length: 11 }, (_, i) => {
    const side = -half + i * half / 5;
    return world({ x: center.x + side * normal.x, y: center.y + side * normal.y }, .46);
  });
  const marker = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), traceMaterial);
  marker.userData.ownGeometry = true;
  parent.add(marker);
  if (!now.climbed && age < 8) {
    effects.dust(world(pointOnStormRoute(route, route.entry), 1.1), age, Math.max(0, 1.34 - age * .15));
  }
  if (now.skirmish) effects.dust(world(center, .8), time, now.skirmish * .64);
}
