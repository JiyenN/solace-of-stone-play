import { CAMPAIGN_SITES } from "./campaign-sites.js";
import { createPlan } from "./rules.js";
import { STARTER_CASTLES } from "./starter-castles.js";
import { planRivalMarch } from "./campaign-ai.js";
import { allocationsLocked, COMPANY_MANPOWER, siteUpkeep, WEEKS_PER_MONTH } from "./campaign-logistics.js";

export const WEEK_MS = 60_000;
const previousCampaignKey = "solace-campaign-v1";
export const CAMPAIGN_KEY = "solace-campaign-v2";
const resourcesBySite = () => ({ companies: 0, supply: 0 });
const enemyHistory = () => ({ repulses: 0, reclaimed: false });
const resources = ["manpower", "crowns", "supply"];

export function createCampaign(now = Date.now()) {
  return {
    version: 2, updated: now, nextMarch: 1, march: null, queuedMarch: null, engagement: null,
    pools: { crown: { manpower: 62, crowns: 1050, supply: 78 }, rival: { manpower: 42, crowns: 280, supply: 42 } },
    sites: Object.fromEntries(Object.entries(CAMPAIGN_SITES).map(([id, definition]) => [id, {
      owner: definition.owner, plan: { ...createPlan(), ...structuredClone(STARTER_CASTLES[id]) }, allocation: resourcesBySite(), enemyHistory: enemyHistory()
    }])),
    templates: [], notice: ""
  };
}

export function resetCampaign(campaign, now = Date.now()) {
  Object.assign(campaign, { ...createCampaign(now), templates: campaign.templates });
}

export function loadCampaign(storage, now = Date.now()) {
  const fresh = createCampaign(now);
  try {
    const saved = JSON.parse(storage.getItem(CAMPAIGN_KEY) ?? "null");
    if (saved?.version === fresh.version && saved.pools?.crown && saved.pools?.rival
      && Array.isArray(saved.templates) && Object.keys(CAMPAIGN_SITES).every(id => Array.isArray(saved.sites?.[id]?.plan?.pieces))) {
      return saved;
    }
    const previous = JSON.parse(storage.getItem(previousCampaignKey));
    if (Array.isArray(previous?.templates)) fresh.templates = previous.templates;
  } catch {}
  return fresh;
}

export function income(campaign, owner) {
  return Object.fromEntries(resources.map(kind => [kind, Object.entries(CAMPAIGN_SITES).reduce((total, [id, site]) =>
    total + (campaign.sites[id].owner === owner ? site.income[kind] : 0), 0)]));
}

export function defendedSite({ owner, plan }) {
  return owner === "crown" && plan.pieces.some(piece => piece.type === "keep")
    && plan.pieces.some(piece => piece.start);
}

export function upkeep(campaign, owner) {
  const rates = { manpower: 0, crowns: 0, supply: 0 };
  for (const site of Object.values(campaign.sites)) {
    if (site.owner !== owner) continue;
    const costs = siteUpkeep(site);
    for (const kind of resources) rates[kind] += costs[kind];
  }
  return rates;
}

function maintainSites(campaign, owner, elapsed) {
  const pool = campaign.pools[owner];
  const earned = income(campaign, owner);
  const charged = upkeep(campaign, owner);
  const months = elapsed / (WEEK_MS * WEEKS_PER_MONTH);
  let readiness = 1;
  for (const kind of resources) {
    const available = pool[kind] + earned[kind] * elapsed / WEEK_MS;
    const cost = charged[kind] * months;
    if (kind !== "manpower" && cost > 0) readiness = Math.min(readiness, available / cost);
    pool[kind] = Math.max(0, available - cost);
  }
  for (const [id, site] of Object.entries(campaign.sites)) {
    if (site.owner !== owner) continue;
    const { crew } = siteUpkeep(site);
    const allocation = site.allocation;
    const stationed = allocation.towerCrews ?? 0;
    const release = Math.max(0, stationed - crew);
    if (!allocationsLocked(campaign, id, campaign.updated)) {
      const recruits = Math.min(crew - Math.min(crew, stationed), Math.floor(pool.manpower));
      allocation.towerCrews = stationed - release + recruits;
      pool.manpower += release - recruits;
    }
    allocation.readiness = readiness;
  }
}

export function advanceCampaign(campaign, now) {
  const elapsed = Math.max(0, now - campaign.updated);
  if (!elapsed) return false;
  for (const owner of Object.keys(campaign.pools)) maintainSites(campaign, owner, elapsed);
  campaign.updated = now;
  musterRival(campaign, now);
  return true;
}

function releaseArmy(campaign, march, manpower, supply) {
  const pool = campaign.pools.rival;
  pool.manpower += Math.min(march.manpower, Math.max(0, manpower));
  pool.supply += Math.min(march.supply, Math.max(0, supply));
}

function musterRival(campaign, now) {
  const eligible = Object.keys(CAMPAIGN_SITES).filter(id => defendedSite(campaign.sites[id]));
  const viable = march => eligible.includes(march.target) && campaign.sites[march.from]?.owner === "rival";
  for (const slot of ["march", "queuedMarch"]) {
    const march = campaign[slot];
    // An arrived army remains committed even if the plan changes after its arrival.
    if (march && !(slot === "march" && march.arrives <= now) && !viable(march)) {
      releaseArmy(campaign, march, march.manpower, march.supply);
      campaign[slot] = null;
    }
  }
  if (!campaign.march && campaign.queuedMarch) {
    campaign.march = campaign.queuedMarch;
    campaign.queuedMarch = null;
  }
  if (campaign.queuedMarch) return;
  const order = planRivalMarch(campaign, eligible);
  if (!order) return;
  const pool = campaign.pools.rival;
  pool.manpower -= order.manpower;
  pool.supply -= order.supply;
  const slot = campaign.march ? "queuedMarch" : "march";
  campaign[slot] = { ...order, serial: campaign.nextMarch++, arrives: now + order.travelTime };
}

export function recaptureCost(id) {
  return CAMPAIGN_SITES[id].reclaim ?? 140;
}

function scarCastle(plan, sectionId = null, serial = 0) {
  const walls = plan.pieces.filter(piece => piece.start);
  if (!walls.length) return plan;
  const broken = walls.find(piece => piece.id === sectionId) ?? walls[serial % walls.length];
  const neighbor = walls.find(piece => piece.id !== broken.id);
  return { ...plan, pieces: plan.pieces.map(piece => piece.id === broken.id ? { ...piece, condition: .28, broken: true }
    : piece.id === neighbor?.id ? { ...piece, condition: Math.min(piece.condition ?? 1, .66) } : piece) };
}

export function recapture(campaign, id) {
  const site = campaign.sites[id];
  const cost = recaptureCost(id);
  if (site.owner !== "rival" || campaign.pools.crown.manpower < cost) return false;
  campaign.pools.crown.manpower -= cost;
  site.owner = "crown";
  site.allocation = resourcesBySite();
  site.enemyHistory.reclaimed = true;
  site.plan = scarCastle(site.plan, site.plan.pieces.find(piece => piece.broken)?.id, campaign.nextMarch);
  campaign.notice = CAMPAIGN_SITES[id].name + " returned to the Crown.";
  return true;
}

export function resolveDefense(campaign, serial, result, wallId, { stores, enemyHealth, enemySupply, survivingMen, survivingTowerCrews, damagedWallIds = [] } = {}) {
  const march = campaign.march;
  if (!march || march.serial !== serial) return false;
  const site = campaign.sites[march.target];
  const breach = result === "First breach" || result === "Wall scaled" || wallId != null;
  const lost = result === "Castle captured" || result === "Castle surrendered" || result === "First breach" || result === "Wall scaled";
  if (breach) site.plan = scarCastle(site.plan, wallId, serial);
  if (damagedWallIds.length) {
    const broken = new Set(damagedWallIds);
    site.plan = { ...site.plan, pieces: site.plan.pieces.map(piece =>
      broken.has(piece.id) ? { ...piece, condition: .28, broken: true } : piece) };
  }
  if (lost) {
    site.owner = "rival";
    site.allocation = resourcesBySite();
    site.enemyHistory.repulses = 0;
    campaign.notice = CAMPAIGN_SITES[march.target].name + (result === "Castle surrendered" ? " surrendered when its stores ran out." : " has fallen.");
  } else {
    if (Number.isFinite(stores)) site.allocation.supply = Math.min(site.allocation.supply, Math.max(0, Math.floor(stores)));
    const crown = campaign.pools.crown;
    const companies = site.allocation.companies;
    const crownAwards = result === "Terrain held" ? 0 : Math.round(18 + march.manpower * .22);
    crown.crowns += crownAwards;
    let losses = 0;
    if (Number.isFinite(survivingMen)) {
      const stationed = companies * COMPANY_MANPOWER;
      const survivors = Math.max(0, Math.min(stationed, Math.floor(survivingMen)));
      losses = stationed - survivors;
      const reformed = Math.min(Math.ceil(survivors / COMPANY_MANPOWER),
        Math.floor((survivors + crown.manpower) / COMPANY_MANPOWER));
      site.allocation.companies = reformed;
      crown.manpower += survivors - reformed * COMPANY_MANPOWER;
    }
    if (Number.isFinite(survivingTowerCrews)) site.allocation.towerCrews = Math.min(site.allocation.towerCrews ?? 0, survivingTowerCrews);
    site.enemyHistory.repulses++;
    campaign.notice = CAMPAIGN_SITES[march.target].name + " held."
      + (crownAwards ? " The Crown paid " + crownAwards + " crowns." : "")
      + (losses ? " Garrison lost " + losses + (losses === 1 ? " soldier." : " soldiers.") : "");
  }
  const untouched = result === "Terrain held";
  const survivors = untouched ? .72 : Math.min(1, Math.max(0, enemyHealth ?? .4)) * (lost ? .52 : .68);
  const remainder = untouched ? .55 : Math.min(1, Math.max(0, enemySupply ?? 0)) * .67;
  releaseArmy(campaign, march, Math.floor(march.manpower * survivors), Math.floor(march.supply * remainder));
  campaign.march = null;
  campaign.engagement = null;
  musterRival(campaign, campaign.updated);
  return true;
}

export function repairPrice(piece) {
  return Math.max(1, Math.ceil(piece.cost * (piece.broken ? .46 : .28) * (1 - (piece.condition ?? 1))));
}

export function townRepairCost(town) {
  return town.plan.pieces.reduce((total, piece) => total + (piece.condition < 1 ? repairPrice(piece) : 0), 0);
}

export function repairTown(campaign, id, now) {
  const town = campaign.sites[id];
  if (town?.owner !== "crown" || allocationsLocked(campaign, id, now)) return false;
  const cost = townRepairCost(town);
  if (!cost || cost > campaign.pools.crown.crowns) return false;
  campaign.pools.crown.crowns -= cost;
  town.plan = { ...town.plan, pieces: town.plan.pieces.map(piece =>
    piece.condition < 1 ? { ...piece, condition: 1, broken: false } : piece) };
  campaign.notice = CAMPAIGN_SITES[id].name + " repaired for " + cost + " crowns.";
  return true;
}
