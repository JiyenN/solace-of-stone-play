import { TROOPS_PER_COMPANY } from "./siege-frontage.js";

export const COMPANY_MANPOWER = TROOPS_PER_COMPANY;
export const MAX_COMPANIES = 16;
export const BASE_MARCH = { manpower: 76, supply: 18 };

export const WEEKS_PER_MONTH = 4;
export const MAX_SUPPLY_MONTHS = 6;
export const COMPANY_UPKEEP = { manpower: 4, crowns: 42, supply: 14 };
export const towerCrew = piece => piece.type === "stone-tower" ? 6 : piece.type === "timber-tower" ? 4 : 0;

export function siteUpkeep(site) {
  const { companies } = site.allocation;
  const result = {
    manpower: companies * COMPANY_UPKEEP.manpower, crowns: companies * COMPANY_UPKEEP.crowns,
    supply: companies * COMPANY_UPKEEP.supply, crew: 0
  };
  for (const piece of site.plan.pieces) {
    const crew = towerCrew(piece);
    if (crew) {
      result.crew += crew;
      result.manpower += crew / 6;
      result.crowns += crew * 1.5;
      result.supply += crew * .55;
    } else if (piece.start && piece.end) {
      const length = Math.hypot(piece.end.x - piece.start.x, piece.end.y - piece.start.y);
      result.crowns += length * (piece.type === "timber-wall" ? .06 : .08);
      result.supply += length * .010;
    } else if (piece.type === "keep") {
      result.crowns += 12;
      result.supply += 3;
    } else if (piece.type === "gate") result.crowns += 3;
  }
  return result;
}

export function monthlyStock(site) {
  return Math.ceil(30 * storesPerDay(site.allocation.companies, 0, false, siteUpkeep(site).crew));
}

export function buyStock(campaign, id, months, now) {
  const site = campaign.sites[id];
  if (site?.owner !== "crown" || allocationsLocked(campaign, id, now) || !Number.isInteger(months)
    || months < 1 || months > MAX_SUPPLY_MONTHS) return false;
  const unit = monthlyStock(site);
  const cost = months * unit;
  if (cost > campaign.pools.crown.supply || site.allocation.supply + cost > unit * MAX_SUPPLY_MONTHS) return false;
  campaign.pools.crown.supply -= cost;
  site.allocation.supply += cost;
  return true;
}

export function storesPerDay(companies, encirclement = 0, roadBlocked = false, crews = 0) {
  return 1.1 + .40 * companies + crews * .026 + 2.6 * encirclement + (roadBlocked ? 1.4 : 0);
}

export function reliefDays(stores, companies, crews = 0) {
  return Math.floor(stores / storesPerDay(companies, 0, false, crews));
}

export function allocationsLocked(campaign, id, now) {
  return campaign.march?.target === id && campaign.march.arrives <= now;
}

export function setCompanies(campaign, id, companies, now) {
  const site = campaign.sites[id];
  if (site?.owner !== "crown" || allocationsLocked(campaign, id, now) || !Number.isInteger(companies)
    || companies < 0 || companies > MAX_COMPANIES) return false;
  const pool = campaign.pools.crown;
  const cost = (companies - site.allocation.companies) * COMPANY_MANPOWER;
  if (cost > pool.manpower) return false;
  site.allocation.companies = companies;
  pool.manpower -= cost;
  return true;
}
