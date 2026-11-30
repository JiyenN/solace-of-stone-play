import { commitPlacement, createPlan, evaluateGate, evaluateKeep, evaluateTower, evaluateWall } from "./rules.js";

export function castleTemplate(name, plan) {
  if (!plan.pieces.length) return null;
  const anchor = plan.pieces.find(piece => piece.type === "keep")?.position ?? plan.pieces[0].position;
  return { name, anchor, pieces: structuredClone(plan.pieces) };
}

export function placeCastleTemplate(template, target, focus, heightAt) {
  if (!template?.pieces?.length || target.pieces.length) return null;
  const shifts = [[0,0], [35,0], [-35,0], [0,36], [0,-36], [65,50], [-65,-50], [100,10], [-105,10], [30,95], [-24,-90]];
  const groups = [template.pieces.filter(piece => piece.start), template.pieces.filter(piece => !piece.start && piece.type !== "gate"),
    template.pieces.filter(piece => piece.type === "gate")];
  for (const [dx, dy] of shifts) {
    let plan = { ...createPlan(), remaining: target.remaining, infiniteBudget: target.infiniteBudget };
    const move = point => ({ x: focus.x + dx + point.x - template.anchor.x, y: focus.y + dy + point.y - template.anchor.y });
    for (const piece of groups.flat()) {
      const at = move(piece.position);
      const evaluation = piece.start
        ? evaluateWall(plan, piece.type, move(piece.start), move(piece.end), piece.design, { heightAt, match: false })
        : piece.type === "keep" ? evaluateKeep(plan, at)
          : piece.type === "gate" ? evaluateGate(plan, at) : evaluateTower(plan, piece.type, at, piece.facing);
      if (evaluation.reason) break;
      plan = commitPlacement(plan, evaluation.piece);
    }
    if (plan.pieces.length === template.pieces.length) return plan;
  }
  return null;
}
