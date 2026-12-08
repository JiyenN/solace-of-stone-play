import { CAMPAIGN_SITES, CAMPAIGN_ROUTES } from "./campaign-sites.js";
import { income, recapture, recaptureCost, repairTown, townRepairCost, upkeep, WEEK_MS } from "./campaign.js";
import { ARMY_PLANS } from "./campaign-ai.js";
import { allocationsLocked, BASE_MARCH, COMPANY_MANPOWER, COMPANY_UPKEEP, MAX_COMPANIES, MAX_SUPPLY_MONTHS, WEEKS_PER_MONTH, buyStock, monthlyStock, reliefDays, setCompanies, siteUpkeep } from "./campaign-logistics.js";

const routeStyles = {
  crown: { color: "#3d644d", pattern: [] },
  rival: { color: "#864a4d", pattern: [.72, .29] },
  border: { color: "#866629", pattern: [.46, .43] }
};

export function marchSeconds(march, now = Date.now()) {
  return Math.max(0, Math.ceil((march.arrives - now) / 1000));
}

const coast = [
  [6,46],[13,44],[18,42],[21,38],[26,39],[29,35],[34,33],[33,29],[35,27],[40,29],[44,25],[48,27],[53,27],
  [58,25],[63,26],[67,31],[72,30],[77,25],[82,25],[88,22],[94,24],[100,22],[106,24],
  [108,104],[50,104],[47,94],[49,86],[43,83],[39,84],[38,79],[32,83],[28,80],[27,75],[35,73],
  [39,70],[43,66],[42,59],[38,53],[39,49],[35,45],[30,46],[24,43],[19,47],[11,49]
];
const island = [[17,30],[14,28],[16,26],[18,21],[24,19],[25,16],[32,17],[36,20],[40,19],[43,22],
  [40,25],[36,25],[34,29],[31,30],[28,35],[24,35],[21,32]];
const peaks = [[54,41,1.4],[57,43,.9],[62,44,1.15],[66,47,1],[58,48,1.25],[55,52,.7],[63,53,1.2],[69,54,1.4],
  [76,44,.85],[82,39,.95],[78,49,1.2],[88,35,.67],[50,56,.75],[73,57,.85],[65,61,1.7],[62,64,1.1],
  [71,63,1.2],[74,67,.85],[80,65,1.5],[84,70,.72],[60,69,.86],[60,76,1],[55,73,.8],[69,79,.72],
  [76,77,.9],[91,62,.92],[24,24,.63],[30,26,.7],[20,27,.45],[97,37,.7],[92,46,1.1],[91,54,.77]];
const woods = [[47,49],[51,48],[50,51],[81,55],[84,57],[87,56],[54,67],[58,65],[57,71],[75,75],[84,80],[40,71],
  [32,79],[96,49],[94,48],[88,32],[61,37],[65,38]];

function atlas(canvas, campaign) {
  const { clientWidth, clientHeight } = canvas;
  if (!clientWidth || !clientHeight) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 1.8);
  const width = Math.round(clientWidth * dpr);
  const height = Math.round(clientHeight * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(width / 100, 0, 0, height / 100, 0, 0);
  ctx.clearRect(0, 0, 100, 100);
  const line = (points, color, size, fill) => {
    const path = new Path2D();
    points.forEach(([x,y], i) => i ? path.lineTo(x,y) : path.moveTo(x,y));
    if (fill) {
      path.closePath();
      ctx.fillStyle = fill;
      ctx.fill(path);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.stroke(path);
    return path;
  };
  const sea = ctx.createLinearGradient(0, 0, 100, 100);
  sea.addColorStop(0, "#d9d1a6");
  sea.addColorStop(1, "#c7bf94");
  ctx.fillStyle = sea;
  ctx.fillRect(0,0,100,100);
  const land = ctx.createLinearGradient(24, 12, 85, 100);
  land.addColorStop(0, "#e7d2a2");
  land.addColorStop(.47, "#dcc38b");
  land.addColorStop(1, "#d0b680");
  const mainland = line(coast, "#715a30", .24, land);
  const isles = line(island, "#715a30", .23, "#e3ca95");
  // Fine ink impressions on both land and water, with no image dependency.
  for (let i = 0; i < 6200; i++) {
    const x = ((i * 73.7421) % 100);
    const y = ((i * 39.37231) % 100);
    ctx.fillStyle = i % 3 ? "#79592d14" : "#fff5c32d";
    ctx.fillRect(x, y, .09 + i % 4 * .044, .10);
  }
  for (let y = 5; y < 98; y += 4.2) {
    for (let x = 1; x < 101; x += 7) {
      const px = x + 1.9 * Math.sin(x * 3 + y);
      const py = y + .7 * Math.sin(x + y * 4);
      if ([px, px+2].some(at => ctx.isPointInPath(mainland,at*width/100,py*height/100)
        || ctx.isPointInPath(isles,at*width/100,py*height/100))) continue;
      line([[px,py],[px+.5,py+.13],[px+1,py],[px+1.6,py+.12]], "#80795566", .1);
    }
  }
  for (const [x,y,s] of peaks) {
    const shape = [[x-1.5*s,y+.9*s],[x-.46*s,y-.97*s],[x+.04*s,y-1.5*s],[x+.6*s,y-.29*s],[x+.86*s,y+.14*s],[x+1.52*s,y+.93*s]];
    line(shape, "#76592b", .11, "#b69c674d");
    for (let i = 0; i < 4; i++) line([[x+i*.2*s,y+(-1.1+i*.39)*s],[x+(i*.21+.34)*s,y+(-.36+i*.3)*s]], "#76592b88", .072);
  }
  for (const [x,y] of woods) for (let i = 0; i < 4; i++) {
    const a = x + Math.sin(i*6+y)*1.55, b = y + Math.cos(i*7+y)*1.12;
    line([[a-.38,b+.32],[a,b-.7],[a+.39,b+.32],[a-.38,b+.32]], "#5d67498c", .092, "#71835844");
  }
  for (const [a, b, waypoints] of CAMPAIGN_ROUTES) {
    const owner = campaign.sites[a].owner;
    const style = routeStyles[owner === campaign.sites[b].owner ? owner : "border"];
    ctx.setLineDash(style.pattern);
    line([CAMPAIGN_SITES[a].mark, ...waypoints, CAMPAIGN_SITES[b].mark], style.color, .24);
  }
  for (const march of [campaign.queuedMarch, campaign.march]) {
    if (!march) continue;
    const { from, target } = march;
    const route = CAMPAIGN_ROUTES.find(([a, b]) => (a === from && b === target) || (b === from && a === target));
    const waypoints = route ? (route[0] === from ? route[2] : route[2].toReversed()) : [];
    const active = march === campaign.march;
    ctx.setLineDash(active ? [1, .46] : [.29, .72]);
    line([CAMPAIGN_SITES[from]?.mark ?? [91,26], ...waypoints, CAMPAIGN_SITES[target].mark], active ? "#a02e24" : "#95522d", active ? .49 : .35);
  }
  ctx.setLineDash([]);
  const radial = ctx.createRadialGradient(54, 46, 22, 54, 46, 76);
  radial.addColorStop(0, "#88613800");
  radial.addColorStop(1, "#6d4b243d");
  ctx.fillStyle = radial;
  ctx.fillRect(0,0,100,100);
}

export function createCampaignView(campaign, { openSite, openDesigner, save, sandbox }) {
  const get = id => document.getElementById(id);
  const canvas = get("campaign-map");
  const markers = get("campaign-markers");
  const popup = get("town-popup");
  const allocation = get("castle-allocation");
  const companyInput = get("castle-company-count");
  const monthsInput = get("castle-stock-months");
  const steppers = [...allocation.querySelectorAll("[data-step-input]")].map(button => ({
    button, input: get(button.dataset.stepInput), step: Number(button.dataset.step)
  }));
  let popupOpen = false;
  const format = value => (Math.floor(value * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });
  let selected = "henrewst";
  let lastMap = "";
  const names = [["manpower", "Manpower"], ["crowns", "Crowns"], ["supply", "Supply"]];
  const buttons = new Map();
  for (const [id, site] of Object.entries(CAMPAIGN_SITES)) {
    const button = document.createElement("button");
    button.className = "town-marker";
    button.style.left = site.mark[0] + "%";
    button.style.top = site.mark[1] + "%";
    const label = document.createElement("span");
    label.textContent = site.name;
    button.append(label);
    button.type = "button";
    button.addEventListener("click", () => select(id));
    buttons.set(id, button);
    markers.append(button);
  }

  function positionPopup() {
    if (!popupOpen || popup.hidden) return;
    const marker = buttons.get(selected).getBoundingClientRect();
    const chart = popup.parentElement.getBoundingClientRect();
    const width = popup.offsetWidth;
    const height = popup.offsetHeight;
    popup.parentElement.style.setProperty("--town-panel-height", (height + 12) + "px");
    const x = marker.left - chart.left;
    const y = marker.top - chart.top;
    const center = x + (marker.width - width) / 2;
    const positions = [
      [x + marker.width + 12, y - 18],
      [x - width - 12, y - 18],
      [center, y + marker.height + 32],
      [center, y - height - 12]
    ];
    const markersOnMap = [...buttons.values()].map(button => {
      const pin = button.getBoundingClientRect();
      const label = button.firstElementChild.getBoundingClientRect();
      return [Math.min(pin.left, label.left) - chart.left, pin.top - chart.top,
        Math.max(pin.right, label.right) - chart.left, label.bottom - chart.top];
    });
    let best;
    for (const [left, top] of positions) {
      const px = Math.max(8, Math.min(left, chart.width - width - 8));
      const py = Math.max(8, Math.min(top, chart.height - height - 8));
      const overlap = markersOnMap.reduce((area, [a, b, c, d]) => area
        + Math.max(0, Math.min(px + width, c) - Math.max(px, a))
        * Math.max(0, Math.min(py + height, d) - Math.max(py, b)), 0);
      if (!best || overlap < best.overlap) best = { px, py, overlap };
    }
    popup.style.setProperty("--town-left", best.px + "px");
    popup.style.setProperty("--town-top", best.py + "px");
  }

  function select(id, open = true) {
    selected = id;
    popupOpen = open;
    companyInput.value = campaign.sites[id].allocation.companies;
    monthsInput.value = 1;
    get("campaign-spawn").checked = false;
    render();
  }

  get("close-town").addEventListener("click", () => {
    popupOpen = false;
    render();
    buttons.get(selected).focus();
  });
  popup.addEventListener("keydown", event => {
    if (event.key === "Escape") get("close-town").click();
  });
  canvas.addEventListener("click", () => { popupOpen = false; render(); });

  function ledger(container, pool, growth, costs) {
    for (const [id, title] of names) {
      let entry = container.querySelector("[data-resource=" + id + "]");
      if (!entry) {
        entry = document.createElement("div");
        entry.dataset.resource = id;
        const label = document.createElement("dt");
        label.textContent = title;
        const value = document.createElement("dd");
        const rate = document.createElement("small");
        entry.append(label, value, rate);
        container.append(entry);
      }
      entry.querySelector("dd").textContent = format(pool[id]);
      const net = growth[id] - costs[id] / WEEKS_PER_MONTH;
      const rate = entry.querySelector("small");
      rate.textContent = (net >= 0 ? "+" : "") + net.toFixed(1) + " net / week";
      rate.dataset.deficit = String(net < 0);
      rate.title = format(growth[id]) + " income and " + format(costs[id] / WEEKS_PER_MONTH) + " upkeep per week";
    }
  }

  function render() {
    if (get("campaign").hidden) return;
    const record = campaign.sites[selected];
    const site = CAMPAIGN_SITES[selected];
    const now = Date.now();
    const signature = JSON.stringify([Object.values(campaign.sites).map(item => item.owner), campaign.march, campaign.queuedMarch]);
    if (signature !== lastMap) {
      atlas(canvas, campaign);
      lastMap = signature;
    }
    for (const [id, button] of buttons) {
      button.dataset.owner = campaign.sites[id].owner;
      button.dataset.march = campaign.march?.target === id ? "active" : campaign.queuedMarch?.target === id ? "queued" : "";
      button.setAttribute("aria-pressed", String(popupOpen && id === selected));
      button.setAttribute("aria-expanded", String(popupOpen && id === selected));
      button.setAttribute("aria-controls", popup.id);
      button.setAttribute("aria-label", CAMPAIGN_SITES[id].name + ", " + (campaign.sites[id].owner === "crown" ? "Crown held" : "Rival held"));
    }
    ledger(get("crown-resources"), campaign.pools.crown, income(campaign, "crown"), upkeep(campaign, "crown"));
    ledger(get("rival-resources"), campaign.pools.rival, income(campaign, "rival"), upkeep(campaign, "rival"));
    get("campaign-site-name").textContent = site.name;
    get("campaign-site-brief").textContent = site.brief;
    get("campaign-owner").textContent = record.owner === "crown" ? "Crown held" : "Rival held";
    get("campaign-owner").dataset.owner = record.owner;
    const damaged = record.plan.pieces.filter(piece => piece.condition < 1);
    const breaches = damaged.filter(piece => piece.broken).length;
    const cost = townRepairCost(record);
    const repair = get("campaign-repair");
    repair.hidden = record.owner !== "crown" || damaged.length === 0 || allocationsLocked(campaign, selected, now);
    repair.disabled = campaign.pools.crown.crowns < cost;
    repair.textContent = "Repair fortifications · " + cost + " crowns";
    get("campaign-site-works").textContent = record.plan.pieces.length
      ? record.plan.pieces.length + " built pieces" + (damaged.length ? " · " + damaged.length + " damaged" : "") + (breaches ? " · " + breaches + " breached" : "")
      : "No castle built";
    get("campaign-site-yield").textContent = "+" + site.income.manpower + " manpower · +" + site.income.crowns
      + " crowns · +" + site.income.supply + " supply per week";
    renderAllocation(record, now);
    const march = campaign.march;
    const allCrown = Object.values(campaign.sites).every(record => record.owner === "crown");
    const approaching = march && marchSeconds(march) > 0;
    const marchName = march && CAMPAIGN_SITES[march.target].name;
    get("campaign-march").textContent = march ? ARMY_PLANS[march.doctrine].label + " · " + march.manpower + " manpower · " + march.supply + " supplies"
      : allCrown ? "The Crown holds all four towns."
        : "Field armies start at " + BASE_MARCH.manpower + " manpower and " + BASE_MARCH.supply + " supplies.";
    const followUp = campaign.queuedMarch;
    get("campaign-follow-up").hidden = !followUp;
    if (followUp) get("campaign-follow-up").textContent = "Next wave to " + CAMPAIGN_SITES[followUp.target].name + " · "
      + (marchSeconds(followUp, now) ? marchSeconds(followUp, now) + "s" : "Ready");
    get("campaign-defend").hidden = !march || approaching;
    get("campaign-defend").textContent = march ? "View siege at " + marchName : "View siege";
    get("campaign-recapture").hidden = record.owner === "crown";
    get("campaign-recapture").textContent = "Recapture · " + recaptureCost(selected) + " manpower";
    get("campaign-recapture").disabled = campaign.pools.crown.manpower < recaptureCost(selected);
    const underSiege = campaign.engagement?.town === selected;
    get("campaign-open").textContent = underSiege ? "View siege" : record.owner === "crown" ? "Survey site" : "View terrain";
    const catalogue = get("campaign-templates");
    if (catalogue.options.length !== campaign.templates.length) {
      catalogue.replaceChildren(...campaign.templates.map((template, index) => new Option(template.name, index)));
    }
    const canSpawn = record.owner === "crown" && !record.plan.pieces.length && campaign.templates.length > 0;
    get("campaign-template-control").hidden = !canSpawn;
    if (!canSpawn) get("campaign-spawn").checked = false;
    popup.hidden = !popupOpen;
    positionPopup();
  }

  function renderAllocation(record, now) {
    allocation.hidden = record.owner !== "crown";
    if (allocation.hidden) return;
    const { companies, supply, towerCrews = 0 } = record.allocation;
    const costs = siteUpkeep(record);
    const cost = monthlyStock(record);
    const monthCount = monthsInput.valueAsNumber;
    const locked = allocationsLocked(campaign, selected, now);
    const desired = companyInput.valueAsNumber;
    const change = desired - companies;
    const recruits = change * COMPANY_MANPOWER;
    const validCount = Number.isInteger(desired) && desired >= 0 && desired <= MAX_COMPANIES;
    const validMonths = Number.isInteger(monthCount) && monthCount >= 1 && monthCount <= MAX_SUPPLY_MONTHS;
    const orderCost = monthCount * cost;
    const full = supply + orderCost > cost * MAX_SUPPLY_MONTHS;
    const treasury = campaign.pools.crown;
    companyInput.disabled = monthsInput.disabled = locked;
    for (const { button, input, step } of steppers) {
      button.disabled = locked || (step < 0 ? input.valueAsNumber <= Number(input.min) : input.valueAsNumber >= Number(input.max));
    }
    const assign = get("apply-companies");
    assign.disabled = locked || !validCount || !change || recruits > treasury.manpower;
    assign.textContent = validCount && change ? (change > 0 ? "Assign" : "Release") + " · " + Math.abs(recruits) + " men" : "Assign";
    const preview = get("castle-company-cost");
    preview.hidden = locked || !validCount || !change;
    preview.textContent = change > 0 && recruits > treasury.manpower
      ? "Need " + Math.ceil(recruits - treasury.manpower) + " more manpower in reserve."
      : (change > 0 ? "Adds " : "Saves ") + Math.abs(change) * COMPANY_UPKEEP.crowns + " crowns, "
        + Math.abs(change) * COMPANY_UPKEEP.supply + " supply and "
        + Math.abs(change) * COMPANY_UPKEEP.manpower + " manpower each month.";
    const buy = get("buy-stock");
    buy.disabled = locked || !validMonths || orderCost > treasury.supply || full;
    buy.textContent = validMonths ? "Buy · " + orderCost + " supply" : "Buy stores";
    const provisions = get("castle-provisions");
    const days = reliefDays(supply, companies, towerCrews);
    provisions.dataset.low = String(days <= 7);
    provisions.textContent = locked ? format(supply) + " stores at the start of the siege"
      : supply ? format(supply) + " stores · " + days + " days with roads open" : "No siege stores";
    get("castle-towers").textContent = companies + (companies === 1 ? " company" : " companies")
      + " · " + towerCrews + " / " + costs.crew + " tower crew";
    get("castle-upkeep").textContent = "Monthly upkeep: " + format(costs.crowns) + " crowns · "
      + format(costs.supply) + " supply · " + format(costs.manpower) + " manpower";
    let rationNote = "One month buys 30 days of rations with roads open. Blockades use stores faster.";
    if (locked) rationNote = "The castle cannot receive reinforcements or stores during a siege.";
    else if (validMonths && full) rationNote = "That purchase would exceed the six-month storage limit.";
    else if (validMonths && orderCost > treasury.supply) rationNote = "Need " + Math.ceil(orderCost - treasury.supply) + " more supply in reserve.";
    get("castle-rations").textContent = rationNote;
  }

  companyInput.addEventListener("input", render);
  monthsInput.addEventListener("input", render);
  for (const { button, input, step } of steppers) {
    button.addEventListener("click", () => {
      input.stepUp(step);
      render();
    });
  }
  get("apply-companies").addEventListener("click", () => {
    if (setCompanies(campaign, selected, companyInput.valueAsNumber, Date.now())) save();
    render();
  });
  get("buy-stock").addEventListener("click", () => {
    if (buyStock(campaign, selected, monthsInput.valueAsNumber, Date.now())) save();
    render();
  });

  get("campaign-open").addEventListener("click", () => {
    const spawn = get("campaign-spawn").checked;
    openSite(selected, {
      defense: campaign.engagement?.town === selected ? campaign.engagement.serial : undefined,
      template: spawn ? campaign.templates[Number(get("campaign-templates").value)] : null
    });
  });
  get("campaign-defend").addEventListener("click", () => {
    if (campaign.march && marchSeconds(campaign.march) === 0) openSite(campaign.march.target, { defense: campaign.march.serial });
  });
  get("campaign-repair").addEventListener("click", () => {
    if (repairTown(campaign, selected, Date.now())) save();
    render();
  });
  get("campaign-recapture").addEventListener("click", () => {
    if (recapture(campaign, selected)) save();
    render();
  });
  get("campaign-designs").addEventListener("click", openDesigner);
  get("campaign-sandbox").addEventListener("click", sandbox);
  get("campaign-week").textContent = "Income and upkeep run continuously. One week is " + WEEK_MS / 1000 + " seconds.";
  new ResizeObserver(() => { atlas(canvas, campaign); positionPopup(); }).observe(canvas);
  return { render, select };
}
