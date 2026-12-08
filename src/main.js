import { CAMPAIGN_SITES } from "./campaign-sites.js";
import { clearBuriedWallGrades } from "./building-levels.js";
import { advanceCampaign, CAMPAIGN_KEY, loadCampaign, repairPrice, resetCampaign, resolveDefense } from "./campaign.js";
import { createCampaignView, marchSeconds } from "./campaign-view.js";
import { castleTemplate, placeCastleTemplate } from "./castle-template.js";
import { campaignEngagement, compileEngagement, stepEngagement } from "./engagement.js";
import { createSiegeUI } from "./siege-ui.js";
import { allocationsLocked } from "./campaign-logistics.js";
import { createTouchGesture } from "./touch-gesture.js";
import { createPlannerLayout } from "./planner-layout.js";
import { createWorldView } from "./world-view.js";
import { createWallDesigner } from "./wall-sheet.js";
import { wallAccess } from "./wall-access.js";
import { wallStats } from "./wall-designs.js";
import { wallLayout } from "./wall-layout.js";
import { distance, elevationAt, isOnMap, nearestOnSegment, selectTerrain, terrainAt } from "./site.js";
import {
  BUDGET, PIECES, commitPlacement, createPlan, evaluateGate, evaluateKeep,
  evaluateTower, evaluateWall, evaluateWallStart, pickPiece, pieceLabel, removalIds, removePieces, towerCoverage
} from "./rules.js";

const get = id => document.getElementById(id);
const canvas = get("map");
const trail = get("removal-trail");
const trailContext = trail.getContext("2d");
const undoButton = get("undo");
const surveyButton = get("survey-tool");
const removeButton = get("remove-tool");
const coverageButton = get("coverage");
const accessButton = get("wall-access");
const designerDialog = get("wall-designer");
const overheadButton = get("overhead-view");
const resetViewButton = get("reset-view");
const cameraButtons = document.querySelectorAll("button[data-camera-tool]");
const touchScreen = window.matchMedia("(pointer: coarse)");
const touch = createTouchGesture();
const layout = createPlannerLayout();
const cameraHints = {
  interact: "Scroll or pinch on the map to zoom.",
  pan: "Drag the map to pan.",
  orbit: "Drag sideways to rotate or vertically to tilt.",
  elevation: "Drag up to raise the view or down to lower it."
};
const infiniteCheckbox = get("infinite-budget");
const toolButtons = new Map();
const number = value => value.toLocaleString("en-US");
const cameraKeys = new Set(["w", "a", "s", "d"]);
const emptySelection = new Set();
const north = -Math.PI / 2;

const groups = [
  ["Stronghold", ["keep"]],
  ["Walls", ["timber-wall", "stone-wall"]],
  ["Hardpoints", ["timber-tower", "stone-tower", "gate"]]
];

const terrainRevision = id => id === "henrewst" ? 3 : 2;
const campaign = loadCampaign(localStorage);
let engagementCache = new WeakMap();
const treasury = document.querySelector(".treasury");
const sandboxKey = "solace-sandbox-v1";
let sandboxPlan = readSandbox();
let plan = sandboxPlan;
let surveyId = null;
let inAtlas = true;
let atlas;
const history = [];
let mode = "survey";
let wallStart = null;
let matchWallLevel = false;
let towerAnchor = null;
let movingId = null;
let selectedId = null;
let pointer = null;
let pointerClient = null;
let cameraTool = "interact";
let cameraDrag = null;
let controlTap = false;
let removalStroke = null;
let showCoverage = false;
let showAccess = false;
let accessPieces = null;
let access = null;
let customDesign = null;
let designer;
const designButtons = new Map();
let growId = null;
let view;
let siege;

try {
  view = createWorldView(canvas, () => {
    if (pointerClient && cameraTool === "interact" && !cameraDrag && !removalStroke) {
      if (siege?.active) siege.hover(pointerClient.x, pointerClient.y);
      else {
        pointer = pickForTool(pointerClient.x, pointerClient.y).position;
        redraw();
      }
    }
  });
  start();
} catch (error) {
  get("campaign").hidden = true;
  get("castle-planner").hidden = false;
  get("scene-warning").hidden = false;
  get("scene-warning").textContent = "The 3D surveys need a browser with WebGL 2 enabled. Reload after turning on graphics acceleration.";
  console.error(error);
}

function start() {
  designer = createWallDesigner((saved, persisted) => {
    buildDesignTools();
    chooseTool("custom-wall", null, saved);
    announce(persisted ? saved.name + " saved. Click the map to start a wall run."
      : saved.name + " is available until the page reloads.", !persisted);
  });
  get("open-wall-designer").addEventListener("click", () => {
    view.keys.clear();
    designer.open(customDesign?.id);
  });
  accessButton.addEventListener("click", () => {
    showAccess = !showAccess;
    updateControls();
    redraw();
  });
  buildDesignTools();
  buildTools();
  setMode("survey");
  siege = createSiegeUI(view, () => plan, active => {
    if (!active && surveyId) plan = { ...campaign.sites[surveyId].plan, remaining: campaignBudget() };
    setMode("survey");
  }, announce);
  atlas = createCampaignView(campaign, {
    openSite, openDesigner: () => designer.open(), save: saveCampaign, sandbox: () => openSite(null)
  });
  const newCampaign = get("new-campaign-dialog");
  get("campaign-new").addEventListener("click", () => {
    newCampaign.returnValue = "";
    newCampaign.showModal();
  });
  newCampaign.addEventListener("close", () => {
    if (newCampaign.returnValue !== "new") return;
    resetCampaign(campaign);
    engagementCache = new WeakMap();
    saveCampaign();
    renderDispatch();
    atlas.select("henrewst", false);
  });
  get("campaign-return").addEventListener("click", returnToAtlas);
  get("save-castle-template").addEventListener("click", saveTemplate);
  get("repair-piece").addEventListener("click", repairSelection);
  const answerDispatch = () => {
    const march = campaign.march;
    if (march && !marchSeconds(march) && !siege.campaignActive) openSite(march.target, { defense: march.serial });
  };
  get("defend-current-site").addEventListener("click", answerDispatch);
  get("dispatch-defend").addEventListener("click", answerDispatch);
  window.setInterval(tickCampaign, 500);
  tickCampaign();
  if (location.hash === "#sandbox") openSite(null);
  surveyButton.addEventListener("click", () => chooseTool("survey"));
  removeButton.addEventListener("click", () => chooseTool("remove"));
  coverageButton.addEventListener("click", () => {
    showCoverage = !showCoverage;
    updateControls();
    redraw();
  });
  overheadButton.addEventListener("click", toggleOverhead);
  for (const button of cameraButtons) button.addEventListener("click", () => setCameraTool(button.dataset.cameraTool));
  for (const button of document.querySelectorAll("[data-camera-zoom]")) {
    button.addEventListener("click", () => view.scroll(Number(button.dataset.cameraZoom), false));
  }
  get("wall-level-mode").addEventListener("click", toggleWallLevel);
  get("finish-draft").addEventListener("click", cancelDraft);
  resetViewButton.addEventListener("click", () => {
    cancelTouches();
    cancelRemoval();
    view.reset();
  });
  infiniteCheckbox.addEventListener("change", () => {
    plan = { ...plan, infiniteBudget: infiniteCheckbox.checked };
    if (plan.infiniteBudget) {
      announce("Infinite budget enabled.");
    } else if (plan.remaining < 0) {
      announce("The plan is " + number(-plan.remaining) + " crowns over budget.", true);
    } else {
      announce("Fixed works budget restored.");
    }
    savePlan();
    updateControls();
    redraw();
  });
  undoButton.addEventListener("click", () => {
    if (!history.length) return;
    const last = history.pop();
    if (surveyId) campaign.pools.crown.crowns += last.cost;
    plan = { ...last.plan, remaining: surveyId ? campaignBudget() : last.plan.remaining, infiniteBudget: plan.infiniteBudget };
    savePlan();
    setMode("survey");
    announce("Last change undone.");
  });
  get("move-piece").addEventListener("click", () => {
    const tower = plan.pieces.find(piece => piece.id === selectedId);
    if (tower) chooseTool(tower.type, tower.id);
  });
  get("remove-piece").addEventListener("click", () => {
    if (selectedId !== null) commitRemoval(new Set([selectedId]));
  });
  canvas.addEventListener("contextmenu", event => event.preventDefault());
  canvas.addEventListener("auxclick", event => {
    if (event.button === 1) event.preventDefault();
  });
  canvas.addEventListener("pointerdown", beginPointerAction);
  canvas.addEventListener("pointermove", updatePointerAction);
  canvas.addEventListener("pointerup", finishPointerAction);
  canvas.addEventListener("pointercancel", cancelPointerAction);
  canvas.addEventListener("lostpointercapture", cancelPointerAction);
  canvas.addEventListener("pointerleave", event => {
    if (event.pointerType === "touch" || removalStroke || cameraDrag) return;
    pointer = null;
    pointerClient = null;
    siege.unhover();
    if (!siege.active) redraw();
  });
  // Touch taps are handled on pointerup, including when a browser synthesizes a click.
  canvas.addEventListener("touchstart", event => event.preventDefault(), { passive: false });
  canvas.addEventListener("click", event => {
    if (event.pointerType !== "touch" && !event.sourceCapabilities?.firesTouchEvents) placeAtPointer(event);
  });
  canvas.addEventListener("wheel", event => {
    event.preventDefault();
    controlTap = false;
    if (removalStroke || view.transitioning) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
    if (!cameraDrag) pointerClient = { x: event.clientX, y: event.clientY };
    view.scroll(event.deltaY * unit * (event.ctrlKey ? 4 : 1), event.shiftKey && !event.ctrlKey);
  }, { passive: false });
  window.addEventListener("keydown", keyDown);
  window.addEventListener("keyup", keyUp);
  window.addEventListener("pointerdown", () => { controlTap = false; }, { capture: true });
  window.addEventListener("blur", () => {
    controlTap = false;
    pointerClient = null;
    view.keys.clear();
    cancelTouches();
    cancelRemoval();
    endCameraDrag();
    redraw();
  });
}

function buildTools() {
  for (const [label, types] of groups) {
    const group = document.createElement("section");
    group.className = "tool-group";
    const heading = document.createElement("h3");
    heading.textContent = label;
    const buttons = document.createElement("div");
    buttons.className = "tool-group-buttons";
    for (const type of types) {
      const definition = PIECES[type];
      const button = document.createElement("button");
      button.className = "tool";
      button.type = "button";
      button.dataset.tool = type;
      const cost = definition.rate ? definition.rate + " / ft" : definition.cost + " crowns";
      button.innerHTML = '<span class="tool-icon" aria-hidden="true">' + definition.icon + '</span>'
        + '<span class="tool-label">' + definition.label + '</span><span class="tool-cost">' + cost + '</span>';
      button.addEventListener("click", () => chooseTool(type));
      toolButtons.set(type, button);
      buttons.append(button);
    }
    group.append(heading, buttons);
    get("tools").append(group);
  }
}

function buildDesignTools() {
  const section = get("custom-walls");
  const list = get("custom-wall-tools");
  list.replaceChildren();
  designButtons.clear();
  for (const design of designer.designs) {
    const button = document.createElement("button");
    button.className = "tool";
    button.type = "button";
    button.dataset.tool = "custom-wall";
    button.dataset.design = design.id;
    const icon = document.createElement("span");
    icon.className = "tool-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "╱";
    const label = document.createElement("span");
    label.className = "tool-label";
    label.textContent = design.name;
    const rate = document.createElement("span");
    rate.className = "tool-cost";
    rate.textContent = wallStats(design).cost.toFixed(2) + " / ft";
    button.append(icon, label, rate);
    button.addEventListener("click", () => chooseTool("custom-wall", null, design));
    designButtons.set(design.id, button);
    list.append(button);
  }
  section.hidden = !designer.designs.length;
}

function announce(message, warning = false) {
  get("status").textContent = message;
  get("status").dataset.tone = warning ? "warning" : "";
}

function setMode(next, moving = null, design = null) {
  cancelTouches();
  cancelRemoval();
  endCameraDrag();
  cameraTool = "interact";
  mode = next;
  customDesign = design;
  wallStart = null;
  towerAnchor = null;
  movingId = moving;
  selectedId = null;
  announce("");
  updateControls();
  redraw();
}

function chooseTool(next, moving = null, design = null) {
  setMode(next, moving, design);
  layout.closeTools();
}

function updateControls() {
  canvas.dataset.mode = mode;
  const toolLabel = customDesign?.name ?? PIECES[mode]?.label ?? (mode === "remove" ? "Remove" : "Survey");
  layout.showTool(siege?.active ? "Siege" : toolLabel);
  canvas.dataset.cameraTool = cameraTool;
  for (const button of cameraButtons) {
    const tool = button.dataset.cameraTool;
    button.setAttribute("aria-pressed", String(tool === cameraTool));
    button.disabled = view.topDown && (tool === "orbit" || tool === "elevation");
  }
  get("camera-hint").textContent = cameraTool === "interact" && touchScreen.matches
    ? (view.topDown ? "Drag with two fingers to pan. Pinch to zoom." : "Tap to interact. Pinch to zoom. Twist or drag with two fingers to orbit.")
    : cameraHints[cameraTool];
  surveyButton.setAttribute("aria-pressed", String(mode === "survey"));
  removeButton.setAttribute("aria-pressed", String(mode === "remove"));
  coverageButton.setAttribute("aria-pressed", String(showCoverage));
  accessButton.setAttribute("aria-pressed", String(showAccess));
  get("wall-access-note").hidden = !showAccess || Boolean(siege?.active);
  for (const [id, button] of designButtons) button.setAttribute("aria-pressed", String(customDesign?.id === id));
  overheadButton.setAttribute("aria-pressed", String(view.topDown));
  resetViewButton.disabled = view.topDown;
  for (const [type, button] of toolButtons) button.setAttribute("aria-pressed", String(mode === type));
  toolButtons.get("keep").disabled = plan.pieces.some(piece => piece.type === "keep");

  const overBudget = !plan.infiniteBudget && plan.remaining < 0;
  get("budget").textContent = plan.infiniteBudget ? "∞" : number(plan.remaining);
  get("budget-detail").textContent = plan.infiniteBudget ? "crowns available" : surveyId ? "royal crowns" : "/ " + number(BUDGET) + " crowns";
  get("budget-display").classList.toggle("over-budget", overBudget);
  get("budget-meter").max = Math.max(BUDGET, plan.remaining);
  get("budget-meter").value = plan.infiniteBudget ? BUDGET : Math.max(0, plan.remaining);
  undoButton.disabled = history.length === 0;

  const selected = plan.pieces.find(piece => piece.id === selectedId);
  get("selection").hidden = !selected;
  get("repair-piece").hidden = !(selected?.condition < 1) || readOnlySite();
  if (!get("repair-piece").hidden) get("repair-piece").textContent = "Repair · " + repairPrice(selected) + " crowns";
  updateSurveyAccess();
  if (selected) {
    const wall = wallLayout(plan.pieces).byWall.get(selected.id);
    const entries = wall?.entrances ?? [];
    const charge = selected.cost + entries.reduce((sum, entry) => sum + entry.cost, 0);
    const entryCount = entries.length ? " · " + entries.length + (entries.length === 1 ? " entrance" : " entrances") : "";
    const damage = selected.broken ? " · Breached" : selected.condition < 1 ? " · Damaged" : "";
    get("selection-label").textContent = pieceLabel(selected) + " · " + number(charge) + " crowns" + entryCount + damage;
    get("move-piece").hidden = PIECES[selected.type].kind !== "tower";
  }

  const hints = {
    survey: "Point at the terrain to read its elevation. Click a built piece to select it.",
    remove: "Drag across pieces to remove them together. Release outside the map to cancel.",
    keep: "Click dry ground to place the keep.",
    wall: wallStart
      ? "Click the map to add another span."
      : "Click to start a run. Defenses face outward when you close the enclosure.",
    tower: towerAnchor
      ? "Move the pointer to aim, then click to set the facing."
      : "Click to anchor the tower. Nearby walls make it snap into place.",
    gate: "Click along a wall to fit a gate."
  };
  const wallTool = PIECES[mode]?.kind === "wall";
  get("hint").textContent = hints[PIECES[mode]?.kind ?? mode];
  const level = get("wall-level-mode");
  level.hidden = !wallTool;
  level.setAttribute("aria-pressed", String(matchWallLevel));
  level.textContent = matchWallLevel ? "Match previous level" : "Follow endpoints";
  const finish = get("finish-draft");
  finish.hidden = !wallStart && !towerAnchor && movingId === null;
  finish.textContent = wallStart ? "Finish wall run" : "Cancel placement";
}

function facingToward(anchor, aim) {
  if (!aim || distance(anchor.position, aim) < 5) return anchor.facing;
  return Math.atan2(aim.y - anchor.position.y, aim.x - anchor.position.x);
}

function getPreview(aim) {
  if ((!aim && !towerAnchor) || readOnlySite()) return null;
  switch (PIECES[mode]?.kind) {
    case "keep": return evaluateKeep(plan, aim);
    case "wall": return wallStart ? evaluateWall(plan, mode, wallStart, aim, customDesign, { heightAt: view.heightAt, match: matchWallLevel }) : evaluateWallStart(plan, aim, customDesign);
    case "tower": {
      if (towerAnchor) {
        towerAnchor.facing = facingToward(towerAnchor, aim);
        return evaluateTower(plan, mode, towerAnchor.position, towerAnchor.facing, movingId);
      }
      const facing = plan.pieces.find(piece => piece.id === movingId)?.facing ?? north;
      return evaluateTower(plan, mode, aim, facing, movingId);
    }
    case "gate": return evaluateGate(plan, aim);
    default: return null;
  }
}

function redraw() {
  const preview = getPreview(pointer);
  const pendingRemoval = removalStroke ? removalIds(plan, removalStroke.ids) : emptySelection;
  if (showAccess && plan.pieces !== accessPieces) {
    access = wallAccess(plan);
    accessPieces = plan.pieces;
  }
  if (showAccess) {
    get("wall-access-note").textContent = access.runs.length
      ? "Teal hallways · Gold walkways · " + access.towers.length + (access.towers.length === 1 ? " connected tower" : " connected towers")
        + " · " + access.entrances.length + (access.entrances.length === 1 ? " entrance" : " entrances")
      : "Build a wall with a hallway or walkway to see troop routes.";
  }
  view.update(plan, { preview, selectedId, movingId, showCoverage: showCoverage && !siege?.active, pendingRemoval, growId,
    access: showAccess && !siege?.active ? access : null, owner: campaign.sites[surveyId]?.owner ?? "crown" });
  growId = null;
  let elevation = "Elevation —";
  if (pointer) {
    const terrain = terrainAt(pointer);
    const labels = { river: "River", sea: "Sea", marsh: "Marsh", beach: "Beach", cliff: "Rock face" };
    elevation = isOnMap(pointer)
      ? (labels[terrain] ?? "Elevation") + (terrain === "sea" || terrain === "river" ? "" : " · " + Math.round(elevationAt(pointer)) + " ft")
      : "Outside the survey";
  }
  get("elevation").textContent = elevation;
  const readout = get("draft-readout");
  if (pendingRemoval.size) {
    readout.textContent = number(pendingRemoval.size) + (pendingRemoval.size === 1 ? " piece marked" : " pieces marked");
  } else if (preview?.length !== undefined) {
    const change = preview.entranceCost ?? 0;
    const details = change ? " · " + number(Math.abs(change)) + (change > 0 ? " for entrances" : " entrance credit") : "";
    readout.textContent = Math.round(preview.length) + " ft · " + number(preview.totalCost ?? preview.piece.cost) + " crowns" + details + (preview.reason ? " · " + preview.reason : "");
  } else if (PIECES[preview?.piece?.type]?.kind === "tower") {
    const { radius, angle } = towerCoverage(preview.piece);
    readout.textContent = radius + " ft range · " + angle + "° arc";
  } else {
    readout.textContent = "";
  }
}

function storePlan(nextPlan) {
  if (readOnlySite()) return;
  const cost = plan.remaining - nextPlan.remaining;
  history.push({ plan, cost });
  if (surveyId) campaign.pools.crown.crowns -= cost;
  plan = nextPlan;
  savePlan();
}

function readSandbox() {
  try {
    const plan = JSON.parse(localStorage.getItem(sandboxKey));
    if (Array.isArray(plan?.pieces) && Number.isFinite(plan.remaining) && Number.isFinite(plan.nextId)) return plan;
  } catch {}
  return createPlan();
}

function readOnlySite() {
  return surveyId != null && (campaign.sites[surveyId].owner !== "crown" || allocationsLocked(campaign, surveyId, Date.now()));
}

function campaignBudget() {
  return Math.floor(campaign.pools.crown.crowns);
}

function saveCampaign() {
  try { localStorage.setItem(CAMPAIGN_KEY, JSON.stringify(campaign)); } catch {}
}

function savePlan() {
  if (surveyId) {
    if (plan.terrainRevision !== terrainRevision(surveyId)) plan = { ...plan, terrainRevision: terrainRevision(surveyId) };
    campaign.sites[surveyId].plan = plan;
    saveCampaign();
  } else {
    sandboxPlan = plan;
    try { localStorage.setItem(sandboxKey, JSON.stringify(plan)); } catch {}
  }
}

function updateSurveyAccess() {
  const locked = readOnlySite();
  const active = Boolean(siege?.active);
  const marshal = campaign.march;
  get("campaign-works").hidden = active || (locked && marshal?.target !== surveyId);
  get("save-castle-template").disabled = locked || !plan.pieces.length;
  get("defend-current-site").hidden = !surveyId || marshal?.target !== surveyId || marshal.arrives > Date.now();
  get("manual-siege").hidden = surveyId != null;
  get("construction-panel").hidden = active || locked;
  get("siege-options").hidden = active || locked;
  infiniteCheckbox.disabled = active || surveyId != null;
  get("undo").disabled = !history.length || locked;
}

function tickCampaign() {
  const now = Date.now();
  const changed = advanceCampaign(campaign, now);
  const record = campaignEngagement(campaign, now);
  if (record) progressCampaignSiege(record, now);
  if (changed || record) saveCampaign();
  renderDispatch(now);
  if (inAtlas) atlas.render();
  else if (surveyId && !siege.active) {
    const remaining = campaignBudget();
    if (plan.remaining !== remaining) plan = { ...plan, remaining };
    updateControls();
  }
}

function renderDispatch(now = Date.now()) {
  const march = campaign.march;
  const dispatch = get("campaign-dispatch");
  dispatch.hidden = !march && !campaign.notice;
  if (dispatch.hidden) return;
  const engaging = siege.active && get("siege-timeline").hidden;
  const name = march ? CAMPAIGN_SITES[march.target].name : "";
  const seconds = march ? marchSeconds(march, now) : 0;
  const alert = march ? seconds ? "Rival army marching on " + name
    : campaign.engagement ? "Siege underway at " + name : "Rival army at " + name : "";
  const status = get("campaign-alert");
  if (status.textContent !== alert) status.textContent = alert;
  const details = [];
  if (seconds) details.push("Arrives in " + seconds + "s");
  if (campaign.engagement && !seconds) {
    const phase = engagementCache.get(campaign.engagement)?.battle?.frames[Math.floor(campaign.engagement.time)]?.phase;
    if (phase) details.push(phase);
  }
  if (campaign.queuedMarch) details.push("Next wave to " + CAMPAIGN_SITES[campaign.queuedMarch.target].name);
  get("campaign-alert-eta").textContent = details.join(" · ");
  const notice = get("campaign-notice");
  if (notice.textContent !== campaign.notice) notice.textContent = campaign.notice;
  const defend = get("dispatch-defend");
  defend.hidden = !march || seconds !== 0 || engaging;
  if (!defend.hidden) defend.textContent = "View siege at " + name;
}

function returnToAtlas() {
  cancelTouches();
  layout.showPlanner(false);
  if (siege.active) siege.leave();
  pointer = pointerClient = null;
  view.keys.clear();
  inAtlas = true;
  treasury.hidden = true;
  get("castle-planner").hidden = true;
  get("campaign").hidden = false;
  tickCampaign();
  get("campaign-title").focus();
}

function openSite(id, { template, defense } = {}) {
  cancelTouches();
  if (siege.active) siege.leave();
  pointer = pointerClient = null;
  cancelRemoval();
  selectTerrain(id);
  const site = CAMPAIGN_SITES[id];
  surveyId = id;
  inAtlas = false;
  treasury.hidden = false;
  history.length = 0;
  plan = site ? { ...campaign.sites[id].plan, remaining: campaignBudget(), infiniteBudget: false } : sandboxPlan;
  layout.showPlanner(true);
  get("campaign").hidden = true;
  get("castle-planner").hidden = false;
  get("site-title").textContent = site?.name ?? "Alderwater Valley";
  canvas.setAttribute("aria-label", get("site-title").textContent + " 3D castle planner");
  get("survey-brief").textContent = site?.brief ?? "Survey the ridge and the ford. Lay out a royal stronghold within your works budget.";
  get("terrain-water-key").textContent = site ? "Sea and rivers" : "River";
  get("terrain-coast-key").hidden = !site;
  infiniteCheckbox.checked = plan.infiniteBudget;
  view.changeTerrain(site?.focus);
  const previousPieces = plan.pieces;
  if (site && plan.terrainRevision !== terrainRevision(id)) {
    const pieces = clearBuriedWallGrades(previousPieces, wallLayout(previousPieces).joints, view.heightAt);
    plan = { ...plan, pieces };
    savePlan();
  }
  setMode("survey");
  if (previousPieces !== plan.pieces) announce("Raised affected wall runs to fit the revised terrain.");
  if (template && site && !readOnlySite()) {
    const placed = placeCastleTemplate(template, plan, site.focus, view.heightAt);
    if (placed) {
      storePlan(placed);
      updateControls();
      redraw();
      announce(template.name + " placed and charged to the treasury.");
    } else announce("The template needs clear, level ground and enough crowns. The site was left unchanged.", true);
  }
  if (defense && campaign.march?.serial === defense) {
    const record = campaignEngagement(campaign, Date.now());
    if (record) {
      const observer = progressCampaignSiege(record, Date.now());
      if (observer.battle) siege.watchCampaign({
        record, battle: () => battleFor(record),
        commit(change) {
          progressCampaignSiege(record, Date.now());
          if (record.done) return;
          change(record);
          progressCampaignSiege(record, Date.now());
          saveCampaign();
        }
      });
    }
    renderDispatch();
  }
}

function battleFor(record) {
  const revision = record.orders.length;
  const cached = engagementCache.get(record);
  if (cached?.revision === revision) return cached.battle;
  selectTerrain(record.town);
  try {
    const battle = compileEngagement(record.plan, record);
    engagementCache.set(record, { revision, battle });
    return battle;
  } finally {
    selectTerrain(surveyId);
  }
}

function progressCampaignSiege(record, now) {
  const battle = battleFor(record);
  if (record.done) return { battle };
  const frame = stepEngagement(record, battle, now);
  if (!frame) return { battle };
  record.done = true;
  const damage = battle?.site.sections[frame.breachId];
  const size = battle?.sectors.reduce((sum, sector) => sum + (sector.unitCount ?? 1), 0) ?? 0;
  const survivors = battle?.sectors.reduce((sum, sector) => sum + (sector.unitCount ?? 1) * frame.troops[sector.id].health, 0) ?? 0;
  resolveDefense(campaign, record.serial, frame.result, damage?.wallId, {
    stores: frame.storeUnits, enemyHealth: frame.storm ? frame.storm.attackers / frame.storm.initialAttackers : size ? survivors / size : undefined,
    enemySupply: frame.supply,
    survivingMen: frame.storm ? frame.storm.defenders - frame.storm.evacuated
      : frame.defenders?.men?.reduce((sum, men) => sum + men, 0),
    survivingTowerCrews: frame.storm ? Math.ceil(frame.storm.evacuated) + frame.crews.reduce((count, crew) =>
      count + (crew.status === "joined" || crew.status === "captured" ? 0 : crew.men), 0) : undefined,
    damagedWallIds: frame.breaches?.map(id => battle.site.sections[id].wallId)
  });
  saveCampaign();
  return { battle };
}

function saveTemplate() {
  const base = CAMPAIGN_SITES[surveyId]?.name ?? "Alderwater";
  const name = base + " plan " + (campaign.templates.length + 1);
  const template = castleTemplate(name, plan);
  if (!template) return;
  campaign.templates.push(template);
  saveCampaign();
  announce(name + " saved. Select it from the campaign map to place it on an empty site.");
}

function repairSelection() {
  const piece = plan.pieces.find(item => item.id === selectedId);
  if (!(piece?.condition < 1) || readOnlySite()) return;
  const cost = repairPrice(piece);
  if (cost > plan.remaining && !plan.infiniteBudget) return announce("Repairs need " + cost + " crowns.", true);
  storePlan({ ...plan, remaining: plan.remaining - cost, pieces: plan.pieces.map(item =>
    item.id === piece.id ? { ...item, condition: 1, broken: false } : item) });
  updateControls();
  redraw();
  announce(pieceLabel(piece) + " repaired.");
}

function cancelDraft() {
  if (removalStroke) {
    cancelRemoval();
    redraw();
    return;
  }
  if (movingId === null && (towerAnchor || wallStart)) {
    towerAnchor = null;
    wallStart = null;
    announce("");
    updateControls();
    redraw();
    return;
  }
  setMode("survey");
}

function toggleWallLevel() {
  matchWallLevel = !matchWallLevel;
  updateControls();
  redraw();
}

function setCameraTool(tool) {
  cancelTouches();
  cancelRemoval();
  endCameraDrag();
  cameraTool = tool;
  pointer = pointerClient = null;
  siege.unhover();
  updateControls();
  redraw();
}

function toggleOverhead() {
  cancelTouches();
  cancelRemoval();
  endCameraDrag();
  const keep = plan.pieces.find(piece => piece.type === "keep");
  view.toggleOverhead(keep?.position);
  if (view.topDown && (cameraTool === "orbit" || cameraTool === "elevation")) setCameraTool("interact");
  updateControls();
  redraw();
}

function keyDown(event) {
  if (designerDialog.open || inAtlas) return;
  const key = event.key.toLowerCase();
  if (key === "control") {
    if (!event.repeat) controlTap = !event.shiftKey && !event.altKey && !event.metaKey && !view.keys.size;
    return;
  }
  controlTap = false;
  if (key === "escape" && layout.closeTools()) return;
  if (key === "escape" && cameraTool !== "interact") {
    setCameraTool("interact");
    return;
  }
  if (siege?.active) {
    if (key === "escape") siege.leave();
    if (!event.ctrlKey && !event.metaKey && !event.altKey && cameraKeys.has(key) && event.target.tagName !== "INPUT") {
      event.preventDefault();
      if (!view.transitioning) view.keys.add(key);
    }
    return;
  }
  if (key === "escape") cancelDraft();
  if ((event.ctrlKey || event.metaKey) && key === "z") {
    event.preventDefault();
    undoButton.click();
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (key === "f" && !event.repeat && PIECES[mode]?.kind === "wall") {
    event.preventDefault();
    toggleWallLevel();
  }
  if (key === "r" && !event.shiftKey) {
    event.preventDefault();
    if (!event.repeat && mode !== "remove") setMode("remove");
  }
  if (cameraKeys.has(key)) {
    event.preventDefault();
    if (!removalStroke && !view.transitioning) view.keys.add(key);
  }
}

function keyUp(event) {
  const key = event.key.toLowerCase();
  view.keys.delete(key);
  if (key !== "control") return;
  const toggle = controlTap && !event.ctrlKey;
  controlTap = false;
  if (toggle && !designerDialog.open) toggleOverhead();
}

function beginPointerAction(event) {
  if (event.pointerType === "touch") {
    const beganGesture = touch.start(event);
    canvas.setPointerCapture(event.pointerId);
    if (beganGesture) {
      siege.finishStroke({ pointerId: touch.firstId }, true);
      cancelRemoval();
      endCameraDrag();
      view.keys.clear();
      pointer = pointerClient = null;
      siege.unhover();
      redraw();
    }
    if (touch.gesturing) return;
  }
  if (event.button === 1) event.preventDefault();
  if (removalStroke || cameraDrag || (event.button !== 0 && event.button !== 1)) return;
  const tool = event.button === 1 ? "orbit" : cameraTool;
  if (tool !== "interact") {
    event.preventDefault();
    if (view.transitioning || (tool !== "pan" && view.navigationLocked)) return;
    canvas.setPointerCapture(event.pointerId);
    cameraDrag = { tool, id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.classList.add("camera-dragging");
    view.keys.clear();
    siege.unhover();
    return;
  }
  if (siege?.active && siege.startStroke(event)) {
    canvas.setPointerCapture(event.pointerId);
    view.keys.clear();
    return;
  }
  if (event.button === 0 && mode === "remove") {
    canvas.setPointerCapture(event.pointerId);
    view.keys.clear();
    announce("");
    removalStroke = { id: event.pointerId, ids: new Set(), points: [] };
    traceRemoval(event);
  }
}

function updatePointerAction(event) {
  if (event.pointerType === "touch") {
    if (!touch.has(event.pointerId)) return;
    const gesture = touch.move(event);
    if (touch.gesturing) {
      if (gesture) view.gesture(gesture);
      return;
    }
  }
  const previous = pointerClient;
  pointerClient = { x: event.clientX, y: event.clientY };
  if (cameraDrag?.id === event.pointerId) {
    const dx = event.clientX - cameraDrag.x;
    const dy = event.clientY - cameraDrag.y;
    cameraDrag.x = event.clientX;
    cameraDrag.y = event.clientY;
    if (cameraDrag.tool === "pan") view.pan(dx, dy);
    else if (cameraDrag.tool === "elevation") view.scroll(dy, true);
    else view.orbit(dx, dy);
    return;
  }
  if (siege?.active && siege.traceStroke(event)) return;
  if (removalStroke?.id === event.pointerId) {
    traceRemoval(event);
    return;
  }
  if (previous && event.shiftKey && !event.buttons && event.pointerType === "mouse" && !view.navigationLocked) {
    view.orbit(event.clientX - previous.x, event.clientY - previous.y);
    return;
  }
  if (cameraTool !== "interact") return;
  if (siege?.active) siege.hover(event.clientX, event.clientY);
  else {
    pointer = pickForTool(event.clientX, event.clientY).position;
    redraw();
  }
}

function finishPointerAction(event) {
  let tap = false;
  if (event.pointerType === "touch") {
    const wasGesture = touch.gesturing;
    tap = touch.end(event);
    if (wasGesture) return;
  }
  if (cameraDrag?.id === event.pointerId) {
    endCameraDrag();
    updatePointerAction(event);
    return;
  }
  if (siege?.active && siege.finishStroke(event)) {
    releasePointer(event.pointerId);
    return;
  }
  if (removalStroke?.id !== event.pointerId) {
    if (tap && insideMapCanvas(event)) placeAtPointer(event);
    return;
  }
  if (!insideMapCanvas(event)) {
    cancelRemoval();
    redraw();
    return;
  }
  traceRemoval(event);
  const marked = removalStroke.ids;
  cancelRemoval();
  if (marked.size) commitRemoval(marked);
  else {
    announce("Draw across a built piece to remove it.", true);
    redraw();
  }
}

function cancelPointerAction(event) {
  if (event.pointerType === "touch") touch.end(event);
  if (siege?.active && siege.finishStroke(event, true)) {
    releasePointer(event.pointerId);
  }
  if (cameraDrag?.id === event.pointerId) endCameraDrag();
  if (removalStroke?.id === event.pointerId) {
    cancelRemoval();
    redraw();
  }
}

function cancelTouches() {
  for (const pointerId of touch.clear()) {
    cancelPointerAction({ pointerId });
    releasePointer(pointerId);
  }
}

function releasePointer(id) {
  if (!touch.has(id) && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function insideMapCanvas({ clientX, clientY }) {
  const { left, right, top, bottom } = canvas.getBoundingClientRect();
  return clientX >= left && clientX < right && clientY >= top && clientY < bottom;
}

function endCameraDrag() {
  if (!cameraDrag) return;
  const { id } = cameraDrag;
  cameraDrag = null;
  canvas.classList.remove("camera-dragging");
  releasePointer(id);
}

function traceRemoval(event) {
  const point = { x: event.clientX, y: event.clientY };
  const { ids, points } = removalStroke;
  const last = points.at(-1) ?? point;
  const steps = Math.max(1, Math.ceil(distance(last, point) / 5));
  const bounds = canvas.getBoundingClientRect();
  for (let index = 1; index <= steps; index++) {
    const x = last.x + (point.x - last.x) * index / steps;
    const y = last.y + (point.y - last.y) * index / steps;
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) continue;
    const { position, pieceId } = view.pick(x, y, true);
    const hit = pieceId ?? (position ? pickPiece(plan, position)?.id : null);
    if (hit != null) ids.add(hit);
  }
  points.push(point);
  drawTrail(points);
  redraw();
}

function drawTrail(points) {
  const bounds = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const width = Math.round(bounds.width * ratio);
  const height = Math.round(bounds.height * ratio);
  if (trail.width !== width) trail.width = width;
  if (trail.height !== height) trail.height = height;
  trailContext.setTransform(ratio, 0, 0, ratio, 0, 0);
  trailContext.clearRect(0, 0, bounds.width, bounds.height);
  if (!points.length) return;
  trailContext.beginPath();
  trailContext.moveTo(points[0].x - bounds.left, points[0].y - bounds.top);
  for (const point of points) trailContext.lineTo(point.x - bounds.left, point.y - bounds.top);
  trailContext.lineCap = "round";
  trailContext.lineJoin = "round";
  trailContext.lineWidth = 5;
  trailContext.strokeStyle = "#fff2d6d0";
  trailContext.stroke();
  trailContext.lineWidth = 2;
  trailContext.strokeStyle = "#9d392e";
  trailContext.stroke();
}

function cancelRemoval() {
  if (!removalStroke) return;
  const { id } = removalStroke;
  removalStroke = null;
  releasePointer(id);
  drawTrail([]);
}

function commitRemoval(ids) {
  if (readOnlySite()) return;
  const nextPlan = removePieces(plan, ids);
  const removed = plan.pieces.length - nextPlan.pieces.length;
  const refund = nextPlan.remaining - plan.remaining;
  if (!removed) return;
  storePlan(nextPlan);
  selectedId = null;
  const settlement = refund >= 0 ? number(refund) + " crowns refunded." : number(-refund) + " crowns for rearranged entrances.";
  announce(removed + (removed === 1 ? " piece removed. " : " pieces removed. ") + settlement);
  updateControls();
  redraw();
}

function pickForTool(x, y) {
  const kind = PIECES[mode]?.kind;
  const aimOnWall = kind === "wall" || kind === "gate" || (kind === "tower" && !towerAnchor);
  // Match click coordinates when pointer moves report fractional CSS pixels.
  const pick = view.pick(Math.floor(x), Math.floor(y), aimOnWall || mode === "survey");
  if (!aimOnWall || !pick.hitPosition) return pick;
  const wall = plan.pieces.find(piece => piece.id === pick.pieceId && PIECES[piece.type].kind === "wall");
  if (wall) pick.position = nearestOnSegment(pick.hitPosition, wall.start, wall.end);
  return pick;
}

function placeAtPointer(event) {
  if (cameraTool !== "interact" || cameraDrag || event.button !== 0) return;
  if (siege?.active) {
    siege.click(event);
    if (event.pointerType === "touch") siege.hover(event.clientX, event.clientY);
    return;
  }
  if (mode === "remove" || readOnlySite() || inAtlas) return;
  pointerClient = { x: event.clientX, y: event.clientY };
  const pick = pickForTool(pointerClient.x, pointerClient.y);
  pointer = pick.position;
  if (mode === "survey") {
    selectedId = pick.pieceId ?? (pointer ? pickPiece(plan, pointer)?.id ?? null : null);
    announce("");
    updateControls();
    redraw();
    return;
  }

  const { kind } = PIECES[mode];
  const result = getPreview(pointer);
  if (!result || (!pointer && towerAnchor)) {
    announce("Choose a point on the terrain.", true);
    return;
  }
  if (result.reason) {
    announce(result.reason, true);
    redraw();
    return;
  }
  if (kind === "wall" && !wallStart) {
    wallStart = result.position;
    announce("");
  } else if (kind === "tower" && !towerAnchor) {
    towerAnchor = result.piece;
    announce("");
  } else {
    const { piece } = result;
    const moved = movingId !== null;
    growId = movingId ?? plan.nextId;
    const remaining = plan.remaining;
    storePlan(commitPlacement(plan, piece, movingId));
    const charged = remaining - plan.remaining;
    if (kind === "wall") wallStart = piece.end;
    if (kind === "tower" || kind === "keep") setMode("survey");
    const settlement = charged < 0
      ? " placed. " + number(-charged) + " crowns refunded after adjusting entrances."
      : " placed for " + number(charged) + " crowns.";
    announce(moved ? PIECES[piece.type].label + " repositioned." : pieceLabel(piece) + settlement);
  }
  updateControls();
  redraw();
}
