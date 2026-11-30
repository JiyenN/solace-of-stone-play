import { activeSite, BOULDERS, distance, elevationAt, firstBoulderNear, isInWater, isOnMap, nearestOnSegment } from "./site.js";
import { wallStats } from "./wall-designs.js";
import { gradeWall } from "./building-levels.js";
import { wallLayout } from "./wall-layout.js";

/** @typedef {{x: number, y: number}} Point */
/** @typedef {"keep" | "timber-wall" | "stone-wall" | "timber-tower" | "stone-tower" | "gate" | "custom-wall"} PieceType */
/** @typedef {{type: PieceType, position: Point, cost: number, start?: Point, end?: Point, facing?: number, wallId?: number, t?: number, design?: object}} Placement */
/** @typedef {Placement & {id: number}} Piece */
/** @typedef {{remaining: number, pieces: Piece[], nextId: number, infiniteBudget: boolean}} Plan */

export const BUDGET = 1050;
export const PIECES = {
  keep: { label: "Keep", kind: "keep", cost: 185, icon: "♜", radius: 15 },
  "timber-wall": { label: "Timber wall", kind: "wall", rate: .5, icon: "╱" },
  "stone-wall": { label: "Stone wall", kind: "wall", rate: .95, icon: "╱" },
  "timber-tower": { label: "Timber tower", kind: "tower", cost: 75, icon: "◆", radius: 10 },
  "stone-tower": { label: "Stone tower", kind: "tower", cost: 135, icon: "◆", radius: 11 },
  gate: { label: "Gate", kind: "gate", cost: 55, icon: "⊣", radius: 9 },
  "custom-wall": { label: "Designed wall", kind: "wall", icon: "╱" }
};

export function pieceLabel(piece) {
  return piece.design?.name ?? PIECES[piece.type].label;
}

export function createPlan() {
  return { remaining: BUDGET, pieces: [], nextId: 1, infiniteBudget: false };
}

function wallSegments(plan) {
  return plan.pieces.filter(piece => PIECES[piece.type].kind === "wall");
}

function snapToWall(plan, point, radius) {
  let closest = null;
  for (const wall of wallSegments(plan)) {
    const projection = nearestOnSegment(point, wall.start, wall.end);
    const gap = distance(point, projection);
    if (gap <= radius && (!closest || gap < closest.gap)) {
      closest = { wall, projection, gap };
    }
  }
  return closest;
}

function wallClearance(design) {
  return design ? design.width / 2 + 1 : 3;
}

export function evaluateWallStart(plan, point, design) {
  const clearance = wallClearance(design);
  let endpoint = null;
  let endpointDistance = 8;
  for (const wall of wallSegments(plan)) {
    for (const corner of [wall.start, wall.end]) {
      const gap = distance(point, corner);
      if (gap >= endpointDistance) continue;
      endpoint = corner;
      endpointDistance = gap;
    }
  }
  const snap = endpoint ?? snapToWall(plan, point, 11)?.projection;
  const position = snap ? { x: snap.x, y: snap.y } : point;
  if (!isOnMap(position, Math.max(4, clearance))) return { position, reason: "Start the wall inside the survey boundary." };
  if (isInWater(position, clearance)) return { position, reason: "Walls need dry ground." };
  if (firstBoulderNear(position, clearance)) return { position, reason: "Start the wall clear of the boulder." };
  return { position };
}

function overlapsWall(start, end, wall, length) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const across = point => (dx * (point.y - start.y) - dy * (point.x - start.x)) / length;
  if (Math.abs(across(wall.start)) > 1 || Math.abs(across(wall.end)) > 1) return false;
  const along = point => (dx * (point.x - start.x) + dy * (point.y - start.y)) / length;
  const a = along(wall.start);
  const b = along(wall.end);
  return Math.min(length, Math.max(a, b)) - Math.max(0, Math.min(a, b)) > 2;
}

export function evaluateWall(plan, type, start, point, design, grading) {
  if (type === "custom-wall" && !design) return { reason: "Choose a saved wall design." };
  const clearance = wallClearance(design);
  const { position: end, reason } = evaluateWallStart(plan, point, design);
  const length = distance(start, end);
  const rate = design ? wallStats(design).cost : PIECES[type].rate;
  const cost = Math.ceil(length * rate);
  const piece = { type, position: start, start, end, cost };
  if (design) piece.design = design;
  if (reason) return { piece, length, reason };
  if (length < 18) return { piece, length, reason: "Make the wall span at least 18 ft." };
  if (wallSegments(plan).some(wall => overlapsWall(start, end, wall, length))) {
    return { piece, length, reason: "This run overlaps an existing wall." };
  }
  const steps = Math.ceil(length / 3);
  for (let index = 1; index < steps; index++) {
    const t = index / steps;
    if (isInWater({ x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t }, clearance)) {
      return { piece, length, reason: activeSite ? "This wall would cross water or marsh." : "This wall would cross the river." };
    }
  }
  if (BOULDERS.some(boulder => distance(boulder, nearestOnSegment(boulder, start, end)) < boulder.radius + clearance)) {
    return { piece, length, reason: "Route the wall around the boulder." };
  }
  const keep = plan.pieces.find(existing => existing.type === "keep");
  if (keep && distance(keep.position, nearestOnSegment(keep.position, start, end)) < 15 + clearance) {
    return { piece, length, reason: "Leave room around the keep." };
  }
  const terrainProblem = grading && gradeWall(plan, piece, grading.heightAt, grading.match);
  if (terrainProblem) return { piece, length, reason: terrainProblem };
  const costChange = placementCost(plan, piece);
  return { piece, length, ...costChange, reason: budgetFailure(plan, costChange.totalCost) };
}

function budgetFailure(plan, cost, credit = 0) {
  const additionalCost = cost - credit;
  if (!plan.infiniteBudget && additionalCost > 0 && additionalCost > plan.remaining) {
    return "This placement exceeds the works budget.";
  }
  return undefined;
}

function hardpointConflict(plan, position, radius, movingId) {
  return plan.pieces.some(piece => {
    const definition = PIECES[piece.type];
    return piece.id !== movingId && definition.kind !== "wall"
      && distance(position, piece.position) < radius + definition.radius + 2;
  });
}

export function evaluateKeep(plan, position) {
  const { cost, radius } = PIECES.keep;
  const piece = { type: "keep", position, cost };
  if (plan.pieces.some(existing => existing.type === "keep")) return { piece, reason: "The plan already has a keep." };
  if (!isOnMap(position, radius)) return { piece, reason: "Move the keep inside the survey boundary." };
  if (isInWater(position, 13)) return { piece, reason: "The keep needs dry ground." };
  if (firstBoulderNear(position, radius)) return { piece, reason: "The keep needs room around the boulder." };
  const wallConflict = wallSegments(plan).some(wall => distance(position, nearestOnSegment(position, wall.start, wall.end))
    < radius + wallClearance(wall.design));
  if (hardpointConflict(plan, position, radius) || wallConflict) {
    return { piece, reason: "Leave room around the keep." };
  }
  return { piece, reason: budgetFailure(plan, cost) };
}

export function evaluateTower(plan, type, point, facing, movingId) {
  const snap = snapToWall(plan, point, 12);
  const position = snap ? { x: snap.projection.x, y: snap.projection.y } : point;
  const { cost, radius } = PIECES[type];
  const piece = { type, position, facing, cost };
  if (!isOnMap(position, radius + 2)) return { piece, reason: "Move the tower inside the survey boundary." };
  if (isInWater(position, radius)) return { piece, reason: "The tower needs dry ground." };
  if (firstBoulderNear(position, radius)) return { piece, reason: "The tower needs room around the boulder." };
  if (hardpointConflict(plan, position, radius, movingId)) return { piece, reason: "Leave space between hardpoints." };
  const credit = plan.pieces.find(existing => existing.id === movingId)?.cost ?? 0;
  return { piece, reason: budgetFailure(plan, cost, credit) };
}

export function evaluateGate(plan, point) {
  const snap = snapToWall(plan, point, 20);
  if (!snap) return { reason: "Choose a spot along an existing wall." };
  const { wall, projection } = snap;
  const { t, x, y } = projection;
  const { cost, radius } = PIECES.gate;
  const length = distance(wall.start, wall.end);
  const position = { x, y };
  const facing = Math.atan2(wall.end.y - wall.start.y, wall.end.x - wall.start.x);
  const piece = { type: "gate", position, facing, cost, wallId: wall.id, t };
  if (Math.min(t, 1 - t) * length < 13) return { piece, reason: "A gate needs room on both sides." };
  if (isInWater(position, 6)) return { piece, reason: "The gate needs dry ground." };
  if (hardpointConflict(plan, position, radius)) return { piece, reason: "Leave space between hardpoints." };
  return { piece, reason: budgetFailure(plan, placementCost(plan, piece).totalCost) };
}

function placementCost(plan, piece) {
  if (!piece.start && piece.type !== "gate") return { totalCost: piece.cost, entranceCost: 0 };
  const withPiece = [...plan.pieces, { ...piece, id: plan.nextId }];
  const layout = wallLayout(withPiece);
  const entranceCost = layout.cost - wallLayout(plan.pieces).cost;
  return { totalCost: piece.cost + entranceCost, entranceCost, layout: layout.byWall.get(plan.nextId), proposedPieces: withPiece };
}

export function commitPlacement(plan, piece, movingId) {
  const original = plan.pieces.find(existing => existing.id === movingId);
  if (original) {
    const updated = { ...piece, id: original.id };
    return {
      ...plan,
      remaining: plan.remaining + original.cost - updated.cost,
      pieces: plan.pieces.map(existing => existing.id === original.id ? updated : existing)
    };
  }
  const pieces = [...plan.pieces, { ...piece, id: plan.nextId }];
  const entranceCost = piece.start || piece.type === "gate"
    ? wallLayout(pieces).cost - wallLayout(plan.pieces).cost : 0;
  return {
    ...plan,
    remaining: plan.remaining - piece.cost - entranceCost,
    nextId: plan.nextId + 1,
    pieces
  };
}

export function removalIds(plan, ids) {
  return new Set(plan.pieces
    .filter(piece => ids.has(piece.id) || ids.has(piece.wallId))
    .map(piece => piece.id));
}

export function removePieces(plan, ids) {
  const removed = removalIds(plan, ids);
  const kept = [];
  let refund = 0;
  for (const piece of plan.pieces) {
    if (removed.has(piece.id)) refund += piece.cost;
    else kept.push(piece);
  }
  const entranceRefund = wallLayout(plan.pieces).cost - wallLayout(kept).cost;
  return { ...plan, remaining: plan.remaining + refund + entranceRefund, pieces: kept };
}

export function removePiece(plan, id) {
  return removePieces(plan, new Set([id]));
}

export function pickPiece(plan, point) {
  let closest = null;
  let closestDistance = Infinity;
  for (const piece of plan.pieces) {
    const definition = PIECES[piece.type];
    if (definition.kind === "wall") continue;
    const gap = distance(piece.position, point);
    if (gap < definition.radius + 3 && gap < closestDistance) {
      closest = piece;
      closestDistance = gap;
    }
  }
  return closest ?? snapToWall(plan, point, 7)?.wall ?? null;
}

/** @param {Placement} tower */
export function towerCoverage(tower) {
  const timber = tower.type === "timber-tower";
  const elevationBonus = Math.max(0, elevationAt(tower.position) - 30) * .3;
  const radius = Math.round((timber ? 105 : 137) + elevationBonus);
  const angle = timber ? 90 : 110;
  const halfAngle = angle * Math.PI / 360;
  return {
    radius,
    angle,
    start: tower.facing - halfAngle,
    end: tower.facing + halfAngle
  };
}
