import { ARMY_PLANS } from "./campaign-ai.js";
import { createSiegeSite, simulateSiege } from "./siege.js";
import { botFormation, formationFront, outerSiegeBand } from "./siege-formation.js";
import { advanceBattleClock, BATTLE_SPEED } from "./siege-tactics.js";

export function campaignEngagement(campaign, now) {
  const march = campaign.march;
  if (!march || march.arrives > now) return null;
  if (campaign.engagement?.serial !== march.serial) {
    campaign.engagement = {
      serial: march.serial, town: march.target, started: march.arrives, updated: march.arrives,
      time: 0, speed: 1, orders: [], plan: structuredClone(campaign.sites[march.target].plan), logistics: { ...campaign.sites[march.target].allocation, march: { ...march } }
    };
  }
  return campaign.engagement;
}

export function compileEngagement(plan, record) {
  const site = createSiegeSite(plan);
  const cells = outerSiegeBand(site);
  const march = record.logistics.march;
  const random = () => ((march.serial * 2654435761) >>> 0) / 4294967296;
  const force = { ...ARMY_PLANS[march.doctrine], manpower: march.manpower,
    targetScore(id) {
      const section = site.sections[id];
      const condition = section.condition ?? 1;
      if (march.doctrine === "blockade") return 0;
      if (march.doctrine === "bombard") return (section.gateId != null ? .21 : 0) + (1 - section.resistance.blunt) / Math.max(.3, condition);
      return (section.gateId != null ? .24 : 0) + (1 - condition) * .8 - section.height * .018;
    }
  };
  const frontage = formationFront(cells, botFormation(cells, random, force));
  return simulateSiege(site, frontage, {
    campaignBattle: record.logistics, stormOrders: record.orders, storming: true, autoDefend: true
  });
}

export function engagementTime(record, battle, now) {
  return advanceBattleClock(battle.frames, record.time, Math.max(0, now - record.updated) / 1000 * BATTLE_SPEED * record.speed);
}

export function stepEngagement(record, battle, now) {
  if (!battle) return { result: "Terrain held" };
  record.time = engagementTime(record, battle, now);
  record.updated = Math.max(now, record.updated);
  const frame = battle.frames[Math.floor(record.time)];
  return frame.result ? frame : null;
}
