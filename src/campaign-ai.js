import { CAMPAIGN_SITES, CAMPAIGN_ROUTES } from "./campaign-sites.js";
import { wallStats } from "./wall-designs.js";
import { BASE_MARCH, reliefDays, siteUpkeep } from "./campaign-logistics.js";

export const ARMY_PLANS = {
  storm: { label: "Assault host", ranks: ["foot", "foot", "foot", "archers", "breaching"], width: 68 },
  bombard: { label: "Siege train", ranks: ["foot", "foot", "archers", "throwing", "throwing", "breaching"], width: 66 },
  blockade: { label: "Blockade force", ranks: ["foot", "foot", "archers", "archers", "throwing"], width: 105, spread: true }
};

function distanceBetween(from, target) {
  const route = CAMPAIGN_ROUTES.find(([a, b]) => a === from && b === target || b === from && a === target);
  const [ax, ay] = CAMPAIGN_SITES[route?.[0] ?? from].mark;
  const points = [[ax, ay], ...(route?.[2] ?? []), CAMPAIGN_SITES[route?.[1] ?? target].mark];
  return points.slice(1).reduce((length, [x, y], index) =>
    length + Math.hypot(x - points[index][0], y - points[index][1]), 0);
}

function assess(record) {
  const walls = record.plan.pieces.filter(piece => piece.start);
  const resistance = walls.reduce((sum, wall) => sum + (wall.design ? wallStats(wall.design).blunt : wall.type === "stone-wall" ? 76 : 44), 0)
    / Math.max(walls.length, 1);
  const towers = record.plan.pieces.filter(piece => piece.type?.endsWith("-tower")).length;
  const garrison = record.allocation.companies;
  const days = reliefDays(record.allocation.supply, garrison, siteUpkeep(record).crew);
  const strength = Math.min(42, garrison * 3.6 + Math.min(12, walls.length * .8) + towers * 1.35 + resistance * .14);
  const breaches = walls.filter(wall => wall.broken).length;
  const repulses = record.enemyHistory.repulses;
  const doctrine = days <= 7 && garrison >= 2 ? "blockade" : strength >= 23 || repulses ? "bombard" : "storm";
  return { days, strength, doctrine, repulses, breaches };
}

export function planRivalMarch(campaign, eligible) {
  const rivals = Object.keys(campaign.sites).filter(id => campaign.sites[id].owner === "rival");
  if (!rivals.length) return null;
  const holdings = Object.values(campaign.sites).filter(site => site.owner === "crown").length;
  const pool = campaign.pools.rival;
  let order = null;
  let best = -Infinity;
  for (const target of eligible) {
    const record = campaign.sites[target];
    const { days, strength, doctrine, repulses, breaches } = assess(record);
    const [from, travel] = rivals.map(id => [id, distanceBetween(id, target)]).sort((a, b) => a[1] - b[1])[0];
    const provisions = BASE_MARCH.supply + (doctrine === "blockade" ? 8 : doctrine === "bombard" ? 5 : 0);
    const army = BASE_MARCH.manpower + Math.round(Math.max(0, holdings - 2) * 9 + strength * .55 + Math.min(28, repulses * 10));
    if (pool.manpower < army || pool.supply < provisions) continue;
    const baseYield = CAMPAIGN_SITES[target].income;
    const defenderCost = strength * .30 + Math.min(10, days * .30);
    const history = record.enemyHistory;
    const repetition = campaign.march?.target === target ? 3 : 0;
    const score = baseYield.manpower * .40 + baseYield.crowns * .22 + baseYield.supply * .25
      - travel * .29 - defenderCost + (history.reclaimed ? 5 : 0) - Math.min(8, repulses * 3) - repetition + Math.min(9, breaches * 4);
    if (score <= best) continue;
    best = score;
    const extra = Math.min(Math.floor(pool.manpower - army), Math.floor(Math.max(0, (pool.manpower - army) * .22)), 22);
    order = {
      from, target, doctrine,
      manpower: army + extra,
      supply: provisions,
      travelTime: Math.round(15 + travel * .48) * 1000
    };
  }
  return order;
}
