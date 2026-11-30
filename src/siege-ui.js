import { CHANNELS, UNITS, DAY_LENGTH, APPROACH_END, ENGINE_ADVANCE, createSiegeSite, simulateSiege } from "./siege.js";
import { distance, nearestOnSegment } from "./site.js";
import { connectMusic } from "./music.js";
import { COMPANY_TYPES } from "./siege-frontage.js";
import {
  COLUMN_WIDTH, DEFAULT_FORMATION, FORMATION_TYPES, outerSiegeBand, pickBand, formationRows,
  formationLayout, formationFront, botFormation
} from "./siege-formation.js";
import { engagementTime } from "./engagement.js";
import { pointOnStormRoute, STORM_ORDERS, WALL_SHARE } from "./siege-storm.js";
import { reliefDays } from "./campaign-logistics.js";
import { advanceBattleClock, BATTLE_SPEED, GARRISON_SIZE, startingGarrison } from "./siege-tactics.js";

const get = id => document.getElementById(id);
const percentage = value => Math.round(value * 100) + "%";
const precise = value => (value * 100).toFixed(1) + "%";
const formatTime = value => Math.floor(value / 60) + ":" + String(Math.floor(value % 60)).padStart(2, "0");

export function createSiegeUI(view, getPlan, onModeChange, announce) {
  const siegePanel = get("siege-panel");
  const timeline = get("siege-timeline");
  const scrubber = get("siege-scrub");
  const playButton = get("siege-play");
  const arrival = get("siege-phase");
  const tip = get("siege-tooltip");
  const commitButton = get("commit-engines");
  const rangeButton = get("siege-ranges");
  const rangeLegend = get("siege-band-key");
  const deploy = get("siege-deploy");
  const garrisonPanel = get("siege-garrison");
  const wallSelect = get("defender-wall");
  const inspectThreat = get("inspect-threat");
  const sectorSelect = get("attacker-sector");
  const launch = get("launch-charge");
  const recall = get("recall-charge");
  const alert = get("siege-alert");
  const music = connectMusic(get("music-toggle"));
  const rowList = get("formation-rows");
  const formationPreview = get("formation-preview");
  const rankCounters = new Map();
  const eraseButton = get("formation-erase");
  const undoStroke = get("formation-undo");
  const effectsButton = get("siege-sound");
  const colors = ["#edc348", "#ec985b", "#c0a9e1", "#68c3af"];
  const brushes = new Map();
  const history = [];
  const ranks = Object.fromEntries(Object.keys(FORMATION_TYPES).map(type => [
    type, DEFAULT_FORMATION.filter(row => row === type).length
  ]));
  let cells = [];
  let painted = new Map();
  let erasing = false;
  let stroke = null;
  let finished = false;
  let observer = null;
  let campaignBattle = null;
  let stormOrders = [];
  const companyCount = () => campaignBattle?.companies ?? GARRISON_SIZE;
  let mode = "";
  let bot = false;
  let showRanges = true;
  let site = null;
  let frontage = null;
  let garrison = [];
  let attackerOrders = [];
  let commitAt = null;
  let threatenedSection = null;
  let battle = null;
  let time = 0;
  let playing = false;
  let animation = 0;
  let previous = 0;
  let speed = 1;
  let lastDraw = -Infinity;
  let hover = null;

  for (const unit of Object.values(UNITS)) {
    const legend = document.createElement("li");
    legend.textContent = unit.name;
    legend.title = "Maximum reach " + unit.reach + " ft";
    legend.style.setProperty("--band-color", unit.color);
    rangeLegend.append(legend);
  }
  for (const [type, { label, color }] of Object.entries(FORMATION_TYPES)) {
    const line = document.createElement("li");
    line.style.setProperty("--rank-color", color);
    const name = document.createElement("span");
    name.textContent = label;
    const count = document.createElement("output");
    count.setAttribute("aria-live", "polite");

    const controls = [-1, 1].map(delta => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = delta < 0 ? "−" : "+";
      button.setAttribute("aria-label", (delta < 0 ? "Remove" : "Add") + " " + label + " rank");
      button.addEventListener("click", () => {
        ranks[type] += delta;
        renderFormation();
      });
      return button;
    });
    rankCounters.set(type, { count, remove: controls[0] });
    line.append(name, controls[0], count, controls[1]);
    rowList.append(line);
  }

  function brush() {
    const types = Object.entries(ranks).flatMap(([type, count]) => Array(count).fill(type));
    const key = types.join(",");
    if (!brushes.has(key)) brushes.set(key, { rows: formationRows(types), color: colors[brushes.size % colors.length] });
    return brushes.get(key);
  }

  function renderFormation() {
    for (const [type, { count, remove }] of rankCounters) {
      count.value = ranks[type];
      remove.disabled = ranks[type] === 0;
    }
    formationPreview.replaceChildren();
    const previewWidth = ranks.throwing && ranks.breaching ? 40 : 20;
    const lane = type => {
      const strip = document.createElement("div");
      strip.className = "formation-lane";
      strip.style.setProperty("--rank-color", FORMATION_TYPES[type].color);
      for (let i = 0; i < ranks[type]; i++) {
        const rank = document.createElement("div");
        rank.className = "formation-rank";
        const slots = FORMATION_TYPES[type].width === 20 ? 1 : previewWidth / COLUMN_WIDTH;
        for (let j = 0; j < slots; j++) rank.append(document.createElement("span"));
        rank.style.gridTemplateColumns = "repeat(" + slots + ", 1fr)";
        strip.append(rank);
      }
      return strip;
    };
    for (const type of ["foot", "archers"]) {
      if (ranks[type]) formationPreview.append(lane(type));
    }
    if (ranks.throwing || ranks.breaching) {
      const rear = document.createElement("div");
      rear.className = "formation-rear";
      for (const type of ["throwing", "breaching"]) if (ranks[type]) rear.append(lane(type));
      formationPreview.append(rear);
    }
  }

  function toggleMode(value) {
    mode = value;
    get("siege-options").hidden = Boolean(mode);
    get("construction-panel").hidden = Boolean(mode);
    get("site-brief").hidden = Boolean(mode);
    get("wall-access-note").hidden = Boolean(mode) || get("wall-access").getAttribute("aria-pressed") !== "true";
    siegePanel.hidden = !mode;
    timeline.hidden = !finished || mode !== "battle";
    get("siege-setup").hidden = mode !== "deployment";
    get("siege-monitor").hidden = mode !== "battle";
    get("siege-muster").hidden = mode !== "defense";
    garrisonPanel.hidden = !mode;
    alert.hidden = true;
    inspectThreat.hidden = true;
    get("wall-access").hidden = get("coverage").hidden = get("undo").hidden = Boolean(mode);
    get("infinite-budget").disabled = Boolean(mode);
    onModeChange(Boolean(mode));
  }

  function beginSetup(automatic) {
    bot = automatic;
    site = createSiegeSite(getPlan());
    if (!site.sections.length) {
      announce("Build at least one wall before testing a siege.", true);
      return;
    }
    frontage = null;
    cells = outerSiegeBand(site);
    painted = new Map();
    history.length = 0;
    brushes.clear();
    erasing = false;
    eraseButton.setAttribute("aria-pressed", "false");
    renderFormation();
    stroke = null;
    finished = false;
    garrison = startingGarrison(site.sections, companyCount());
    attackerOrders = [];
    stormOrders = [];
    commitAt = null;
    wallSelect.replaceChildren(...site.sections.map(section => new Option(sectionLabel(section), section.id)));
    if (!cells.some(cell => cell.targetId != null)) {
      announce("There is no clear attack frontage around this layout.", true);
      return;
    }
    toggleMode(bot ? "defense" : "deployment");
    get("siege-muster-detail").textContent = campaignBattle
      ? companyCount() + " companies · " + Math.floor(campaignBattle.supply) + " stores · "
        + (campaignBattle.towerCrews ?? 0) + " tower crew · "
        + reliefDays(campaignBattle.supply, companyCount(), campaignBattle.towerCrews ?? 0) + " days of rations before encirclement."
      : "The garrison posts itself along the threatened walls.";
    message("");
    show();
  }

  function sectionLabel(section) {
    return section.name + " · Section " + (section.id + 1);
  }

  function beginDefense() {
    painted = botFormation(cells);
    if (!startBattle()) message("The attackers found no dry ground for their formations.", true);
  }

  function message(text, warning = false) {
    const status = get("siege-status");
    status.textContent = text;
    status.dataset.tone = warning ? "warning" : "";
  }

  function startBattle() {
    if (!painted.size) return false;
    view.unlockSiegeAudio();
    frontage = formationFront(cells, painted);
    if (!frontage.sectors.length) return false;
    finished = false;
    updateBattle();
    sectorSelect.replaceChildren(new Option("All ready ranks", ""),
      ...(battle?.lanes.filter(({ contact }) => contact.ram || contact.climb).map(({ sector, section, contact }) =>
        new Option((FORMATION_TYPES[sector.company]?.label ?? "Company") + " " + (sector.id + 1) + " → " + (section.gateId != null ? "Gate " : "Wall ") + (section.id + 1)
          + (contact.ram ? " · Ram" : sector.engine === "tower" ? " · Siege tower" : " · Ladders"), sector.id)) ?? []));
    if (!battle) return false;
    time = 0;
    lastDraw = -Infinity;
    message("");
    toggleMode("battle");
    play();
    return true;
  }

  function updateBattle() {
    battle = simulateSiege(site, frontage, { bot, commitAt, garrison, attackerOrders, campaignBattle,
      stormOrders, storming: true, autoDefend: true });
    if (battle) scrubber.max = battle.frames.length - 1;
  }

  function showGarrison(frame) {
    const id = Number(wallSelect.value);
    const defenders = frame?.defenders;
    const men = defenders?.men?.[id] ?? Math.round((defenders?.posts[id] ?? 0) * 30);
    get("defender-strength").textContent = frame ? Math.ceil(men) + " defending this wall" : "Companies deploy to threatened walls automatically.";
  }

  function show() {
    const frame = battle?.frames[Math.floor(time)];
    const storm = frame?.storm;
    showStorm(frame);
    const selectedSection = mode === "deployment" ? null : site?.sections[Number(wallSelect.value)];
    const deployment = mode === "deployment" ? { cells, painted, draft: stroke, layout: formationLayout(cells, painted) } : null;
    view.showSiege(mode ? { site, deployment, battle, time, frame, showRanges, selectedSection, garrison, playing } : null);
    showGarrison(frame);
    if (deployment) showDeployment(deployment.layout);
    if (!frame) return;

    const lowest = Math.min(...frame.walls.map(wall => wall.health));
    const strength = storm ? storm.attackers / storm.initialAttackers : battle.lanes.reduce((sum, { sector }) => sum + frame.troops[sector.id].health, 0)
      / (battle.lanes.length || 1);
    arrival.textContent = frame.result || frame.phase;
    const threatened = frame.charge ? [...new Set(battle.lanes.filter(({ sector }) => frame.charge.sectors.includes(sector.id))
      .map(({ section }) => section.id))] : [];
    const focus = threatened.sort((a, b) => frame.walls[b].climb - frame.walls[a].climb
      || frame.walls[a].health - frame.walls[b].health)[0];
    threatenedSection = focus;
    inspectThreat.hidden = focus === undefined || Boolean(frame.result);
    alert.hidden = (!threatened.length && !storm) || Boolean(frame.result);
    const targetLabel = id => (site.sections[id].gateId != null ? "gate " : "wall ") + (id + 1);
    const alertText = storm ? storm.stages[storm.stage].title + " · Storming"
      : threatened.length ? "Charge at " + threatened.map(targetLabel).join(", ") + " · Slow time" : "";
    if (alert.textContent !== alertText) alert.textContent = alertText;
    const stakes = get("siege-stakes");
    stakes.textContent = frame.result || storm ? "" : focus !== undefined
      ? targetLabel(focus).replace(/^./, character => character.toUpperCase()) + " · "
        + percentage(frame.walls[focus].health) + " intact · " + Math.ceil(frame.defenders.men?.[focus] ?? frame.defenders.posts[focus] * 30)
        + " defenders" + (frame.walls[focus].climb ? " · Climb " + percentage(frame.walls[focus].climb) : "")
      : frame.assaultEvent || (frame.time < battle.bombardmentStart ? "Keep companies in reserve for the threatened walls."
        : "The garrison automatically defends the threatened wall." );
    get("siege-attacker-orders").hidden = bot || Boolean(storm) || finished || Boolean(frame.result);
    launch.hidden = Boolean(frame.charge);
    launch.disabled = !frame.chargeable.length || (sectorSelect.value !== "" && !frame.chargeable.includes(Number(sectorSelect.value)));
    recall.hidden = !frame.charge;
    for (const option of Array.from(sectorSelect.options).slice(1)) option.disabled = !frame.chargeable.includes(Number(option.value));
    const daylight = Math.cos(2 * Math.PI * time / DAY_LENGTH);
    get("siege-day").textContent = "Day " + (Math.floor(time / DAY_LENGTH) + 1)
      + " · " + (daylight >= .35 ? "Daylight" : daylight <= -.35 ? "Night" : "Twilight");
    get("siege-supply").textContent = percentage(frame.supply);
    get("siege-stores").textContent = campaignBattle
      ? Math.floor(frame.storeUnits) + " units · " + percentage(frame.stores) : percentage(frame.stores);
    get("siege-encirclement").textContent = percentage(battle.logistics.encirclement);
    get("siege-logistics").textContent = battle.logistics.roadBlocked ? "Supply road cut" : "Supply road open";
    get("siege-engines").hidden = Boolean(storm && !storm.shots.length);
    get("siege-engines").textContent = storm ? "Archers are advancing inside the castle."
      : frame.phase === "Assembling engines"
      ? "Crews are unloading carts and raising the frames."
      : !battle.engines ? "No engines in reach."
      : frame.committedAt !== null ? "Engines committed on day " + (Math.floor(frame.committedAt / DAY_LENGTH) + 1)
        + (frame.time < frame.committedAt + ENGINE_ADVANCE && !frame.result ? " · Crews taking position" : "")
        : frame.canCommit ? bot ? "Engines waiting for the right moment." : "Engines ready to commit."
          : frame.result ? "" : frame.supply < .18 ? "Too little supply to commit engines." : "Engines preparing.";
    commitButton.hidden = bot || Boolean(storm) || finished || !battle.engines;
    commitButton.disabled = !frame.canCommit;
    rangeLegend.hidden = !showRanges;
    timeline.hidden = !finished;
    const clock = formatTime(time);
    get("siege-time").textContent = clock + " / " + formatTime(battle.frames.length - 1);
    scrubber.value = Math.floor(time);
    scrubber.setAttribute("aria-valuetext", clock);
    get("siege-wall-health").textContent = percentage(lowest);
    get("siege-attacker-health").textContent = percentage(strength);
    get("siege-wall-meter").value = lowest;
    get("siege-attacker-meter").value = strength;
    const breached = site.sections[frame.breachId];
    get("siege-result").textContent = storm
      ? frame.result === "Castle captured" ? "The final defense fell."
        : frame.result === "Assault repelled" ? "The garrison held and the attackers withdrew."
          : frame.result === "Castle surrendered" ? "The garrison surrendered after running out of provisions." : ""
      : breached ? sectionLabel(breached) + " collapsed."
      : frame.scaledId !== null ? sectionLabel(site.sections[frame.scaledId]) + " was taken by climbers."
      : frame.result === "Castle surrendered" ? "The garrison surrendered after running out of provisions."
        : frame.result === "Attackers repelled" ? "The attackers withdrew."
        : frame.result ? "Every wall section held until relief." : "";
    music(frame.time >= battle.bombardmentStart && !frame.result ? "battle" : "planning");
    refreshTip();
  }

  function showStorm(frame) {
    const storm = frame?.storm;
    const order = storm?.order ?? stormOrders.findLast(command => command.order)?.order ?? "hold";
    const wallShare = storm?.wallShare ?? stormOrders.findLast(command => Number.isFinite(command.wallShare))?.wallShare ?? WALL_SHARE;
    get("storm-orders").hidden = !mode || !bot || !storm;
    get("siege-garrison").hidden = !mode || Boolean(storm);
    if (!storm) get("storm-event").textContent = "";
    get("storm-status").hidden = !storm;
    const canOrder = !finished && !frame?.result;
    for (const name of Object.keys(STORM_ORDERS)) {
      const button = get("storm-" + name);
      button.setAttribute("aria-pressed", String(name === order));
      button.disabled = !canOrder || name === order || (name === "keep" && Boolean(storm && storm.stage === storm.stages.length - 1));
      button.hidden = name === "keep" && Boolean(storm);
    }
    get("storm-keep").textContent = site?.keep ? STORM_ORDERS.keep : "Fall back to the inner line";
    const slider = get("storm-wall-share");
    if (document.activeElement !== slider || finished) slider.value = wallShare;
    slider.disabled = !canOrder;
    get("storm-wall-value").value = wallShare + "%";
    const fallback = get("storm-fallback");
    const destination = get("storm-destination");
    fallback.hidden = !storm || storm.stage >= storm.stages.length - 1 || !canOrder;
    if (!fallback.hidden) {
      const options = storm.stages.slice(storm.stage + 1);
      const choices = options.map(({ title }) => title).join("|") + ":" + storm.stage;
      if (destination.dataset.choices !== choices) {
        destination.dataset.choices = choices;
        destination.replaceChildren(...options.map((item, index) => new Option(item.title, storm.stage + index + 1)));
      }
    }
    get("storm-summary").textContent = order === "hold" ? "Hold the current line until it gives way."
      : storm ? "The mobile troops regroup at " + storm.stages[storm.stage].title.toLowerCase() + "."
        : "The mobile troops regroup at the final line once attackers get inside.";
    if (!storm) return;
    const event = get("storm-event");
    if (event.textContent !== storm.event) event.textContent = storm.event;
    get("storm-pressure").textContent = percentage(storm.advance);
    get("storm-meter").value = storm.advance;
    get("storm-strength").textContent = storm.wallTroops + " on walls · " + Math.ceil(storm.breachTroops) + " at the fighting line · "
      + Math.ceil(storm.attackers) + " attackers";
    const duel = storm.wallDuel;
    get("storm-covering-fire").textContent = duel ? (duel.towerId != null && duel.towerMen > 0
      ? Math.ceil(duel.towerMen) + " guards holding a tower"
      : "Fighting for wall section " + (duel.sectionId + 1)) : storm.occupied.length + " sections taken";
  }

  function seek(value) {
    time = Math.max(0, Math.min(battle.frames.length - 1, value));
    show();
    updatePlayButton();
  }

  function updatePlayButton() {
    playButton.textContent = playing ? "Pause" : time >= battle.frames.length - 1 ? "Replay" : "Play";
  }

  function pause() {
    playing = false;
    cancelAnimationFrame(animation);
    if (battle) {
      updatePlayButton();
      show();
    }
  }

  function loop(stamp) {
    if (!playing) return;
    if (observer && !finished) {
      battle = observer.battle();
      time = engagementTime(observer.record, battle, Date.now());
      scrubber.max = battle.frames.length - 1;
    } else if (previous) {
      time = advanceBattleClock(battle.frames, time, (stamp - previous) / 1000 * BATTLE_SPEED * speed);
    }
    previous = stamp;
    if (time >= battle.frames.length - 1) {
      if (!finished) {
        message("");
        if (observer) observer.commit(() => {});
      }
      finished = true;
      seek(battle.frames.length - 1);
      pause();
      return;
    }
    if (stamp - lastDraw > 75) {
      show();
      lastDraw = stamp;
    }
    animation = requestAnimationFrame(loop);
  }

  function play() {
    if (time >= battle.frames.length - 1) seek(0);
    playing = true;
    previous = 0;
    show();
    updatePlayButton();
    animation = requestAnimationFrame(loop);
  }

  function leave() {
    pause();
    hover = null;
    tip.hidden = true;
    frontage = null;
    stroke = null;
    finished = false;
    battle = null;
    observer = null;
    campaignBattle = null;
    view.showSiege(null);
    music("planning");
    toggleMode("");
  }

  function showDeployment(layout) {
    const units = layout.reduce((count, line) => count + line.units.length, 0);
    get("siege-line-count").textContent = painted.size * COLUMN_WIDTH + " ft painted · " + units + (units === 1 ? " unit" : " units");
    deploy.disabled = !units;
    undoStroke.disabled = history.length === 0;
  }

  function attachAt(event) {
    if (event.button !== 0 || mode === "deployment") return;
    const pick = view.pick(event.clientX, event.clientY, true);
    const onWall = pick.hitPosition ?? pick.position;
    if (!onWall) return;
    const wall = closestWall(pick, onWall);
    if (wall && (wall.gap < 7 || (wall.item.gateId ?? wall.item.wallId) === pick.pieceId)) {
      wallSelect.value = wall.item.id;
      show();
    }
  }

  function traceStroke(event) {
    if (stroke?.id !== event.pointerId) return false;
    const next = { x: event.clientX, y: event.clientY };
    const previous = stroke.last;
    const samples = Math.max(1, Math.ceil(distance(previous, next) / 2));
    for (let i = 1; i <= samples; i++) {
      const x = previous.x + (next.x - previous.x) * i / samples;
      const y = previous.y + (next.y - previous.y) * i / samples;
      const point = view.pick(x, y).position;
      const hit = point && pickBand(cells, point);
      if (!hit) continue;
      if (stroke.erase || hit.targetId != null) stroke.cells.add(hit.id);
      else stroke.blocked = true;
    }
    stroke.last = next;
    show();
    return true;
  }

  function startStroke(event) {
    if (mode !== "deployment" || event.button !== 0) return false;
    if (!erasing && !brush().rows.length) {
      message("Add a rank before painting the siege line.", true);
      return false;
    }
    stroke = { id: event.pointerId, last: { x: event.clientX, y: event.clientY }, cells: new Set(),
      brush: brush(), erase: erasing, blocked: false };
    traceStroke(event);
    return true;
  }

  function finishStroke(event, canceled = false) {
    if (stroke?.id !== event.pointerId) return false;
    if (!canceled) {
      traceStroke(event);
      const changes = new Map();
      for (const id of stroke.cells) {
        const before = painted.get(id);
        const after = stroke.erase ? undefined : stroke.brush;
        if (before === after) continue;
        changes.set(id, before);
        if (after) painted.set(id, after);
        else painted.delete(id);
      }
      if (changes.size) history.push(changes);
      message(stroke.blocked ? "Part of that formation did not fit on clear ground." : "", stroke.blocked);
    }
    stroke = null;
    show();
    return true;
  }

  function refreshTip() {
    if (!hover || !battle) {
      tip.hidden = true;
      return;
    }
    const { x, y } = hover;
    const pick = view.pick(x, y, true);
    const onWall = pick.hitPosition ?? pick.position;
    if (!onWall) {
      tip.hidden = true;
      return;
    }
    const wall = closestWall(pick, onWall);
    const enemy = pick.position ? nearestLine(battle.sectors.map(sector => {
      const shift = 1 - Math.min(1, time / APPROACH_END);
      const dx = (sector.ingress.x - sector.center.x) * shift;
      const dy = (sector.ingress.y - sector.center.y) * shift;
      return { ...sector, start: { x: sector.start.x + dx, y: sector.start.y + dy },
        end: { x: sector.end.x + dx, y: sector.end.y + dy } };
    }), pick.position) : null;
    const frame = battle.frames[Math.floor(time)];
    const rows = [];
    let title;
    if (wall && ((wall.item.gateId ?? wall.item.wallId) === pick.pieceId || wall.gap < 7)) {
      const { item } = wall;
      const state = frame.walls[item.id];
      const lanes = battle.lanes.filter(lane => lane.section.id === item.id);
      title = item.name + " · Section " + (item.id + 1);
      rows.push("Wall health " + percentage(state.health), "Damage last volley " + precise(state.damage),
        "Resistance  " + CHANNELS.map(channel => channel + " " + percentage(item.resistance[channel])).join(" · "),
        "Last damage  " + CHANNELS.map(channel => channel + " " + precise(state.channels[channel])).join(" · "),
        "Durability " + percentage(item.durability),
        "Garrison " + Math.ceil(frame.defenders.men?.[item.id] ?? frame.defenders.posts[item.id] * 30) + " defenders",
        "Accumulated fire damage " + precise(state.fire));
      if (state.climb) rows.push("Climb " + percentage(state.climb));
      if (!lanes.length) rows.push("No attacking ranks target this section.");
      for (const { sector, gap, counter } of lanes) {
        const troop = frame.troops[sector.id];
        rows.push("Rank " + (sector.id + 1) + " · " + percentage(troop.health) + " health · " + Math.round(gap) + " ft from trench",
          "Defensive pressure up to " + precise(counter) + "/volley",
          "Attack at last volley  " + CHANNELS.map(channel => channel + " " + precise(troop.attack[channel])).join(" · "));
      }
    } else if (enemy?.gap < 14) {
      const sector = enemy.item;
      const state = frame.troops[sector.id];
      title = "Attackers · Rank " + (sector.id + 1);
      rows.push("Force health " + percentage(state.health), "Damage last volley " + precise(state.damage),
        sector.targetId === null ? "No exposed wall in range." : "Target · Section " + (sector.targetId + 1));
      if (sector.share.throwing) rows.push("Throwing engine fire damage " + precise(state.fire.throwing));
      if (sector.share.breaching) rows.push((sector.engine === "tower" ? "Siege tower" : "Ram") + " fire damage " + precise(state.fire.breaching));
      rows.push(...forceLines(sector));
    }
    if (!title) {
      tip.hidden = true;
      return;
    }
    const heading = document.createElement("strong");
    heading.textContent = title;
    tip.replaceChildren(heading, ...rows.map(value => {
      const line = document.createElement("span");
      line.textContent = value;
      return line;
    }));
    tip.hidden = false;
    tip.style.left = Math.min(x + 16, window.innerWidth - tip.offsetWidth - 8) + "px";
    tip.style.top = Math.max(8, Math.min(y + 16, window.innerHeight - tip.offsetHeight - 8)) + "px";
  }

  function closestWall(pick, point) {
    const candidates = site.sections.filter(section => (section.gateId ?? section.wallId) === pick.pieceId);
    return nearestLine(candidates.length ? candidates : site.sections, point);
  }

  function nearestLine(items, point) {
    return items.reduce((best, item) => {
      const gap = distance(point, nearestOnSegment(point, item.start, item.end));
      return !best || gap < best.gap ? { item, gap } : best;
    }, null);
  }

  function issueOrder(action) {
    if (finished) return;
    if (observer) {
      observer.commit(record => {
        stormOrders = record.orders;
        action(Math.floor(record.time));
      });
      battle = observer.battle();
      seek(observer.record.time);
    } else {
      action(Math.floor(time));
      updateBattle();
      seek(time);
    }
  }

  const forceLines = sector => {
    const type = FORMATION_TYPES[sector.company];
    if (type && sector.unitCount != null) return [type.label + " · " + sector.unitCount + " units"];
    const company = COMPANY_TYPES[sector.company];
    return company ? [company.label + " company · " + company.description] : [];
  };

  for (const order of Object.keys(STORM_ORDERS)) {
    get("storm-" + order).addEventListener("click", () => {
      if (finished) return;
      if (battle) issueOrder(time => stormOrders.push({ time, order }));
      else {
        stormOrders = [...stormOrders.filter(command => !command.order), { time: 0, order }];
        show();
      }
    });
  }
  const wallShareSlider = get("storm-wall-share");
  wallShareSlider.addEventListener("input", () => {
    get("storm-wall-value").value = wallShareSlider.value + "%";
  });
  wallShareSlider.addEventListener("change", () => {
    if (finished) return;
    const wallShare = wallShareSlider.valueAsNumber;
    if (battle) issueOrder(time => stormOrders.push({ time, wallShare }));
    else {
      stormOrders = [...stormOrders.filter(command => !Number.isFinite(command.wallShare)), { time: 0, wallShare }];
      show();
    }
  });
  get("storm-withdraw").addEventListener("click", () => issueOrder(time => {
    const stage = Number(get("storm-destination").value);
    stormOrders.push({ time, order: "withdraw", stage });
  }));
  get("storm-focus").addEventListener("click", () => {
    const storm = battle?.frames[Math.floor(time)]?.storm;
    if (!storm) return;
    const duel = storm.wallDuel;
    const focus = duel?.contact ? site.sections[duel.sectionId].center
      : pointOnStormRoute(storm.route, (storm.attackLine + storm.defenseLine) / 2);
    view.focusSiege(focus, 165);
  });
  get("siege-speed").addEventListener("click", () => {
    speed = speed === 1 ? 3 : 1;
    if (observer && !finished) observer.commit(record => { record.speed = speed; });
    updateSpeedButton();
  });

  function updateSpeedButton() {
    const button = get("siege-speed");
    button.textContent = "Speed " + speed + "×";
    button.setAttribute("aria-pressed", String(speed === 3));
    button.setAttribute("aria-label", speed === 3 ? "Return to normal battle speed" : "Play battle at 3× speed");
  }
  get("test-siege").addEventListener("click", () => beginSetup(true));
  get("manual-siege").addEventListener("click", () => beginSetup(false));
  get("leave-siege").addEventListener("click", leave);
  deploy.addEventListener("click", startBattle);
  get("begin-defense").addEventListener("click", beginDefense);
  wallSelect.addEventListener("change", show);
  inspectThreat.addEventListener("click", () => {
    if (threatenedSection == null) return;
    wallSelect.value = threatenedSection;
    const section = site.sections[threatenedSection];
    const front = battle.lanes.find(lane => lane.section === section && battle.frames[Math.floor(time)].charge?.sectors.includes(lane.sector.id));
    if (front) {
      view.focusSiege({ x: (section.center.x * 2 + front.sector.center.x) / 3,
        y: (section.center.y * 2 + front.sector.center.y) / 3 });
    }
    show();
  });
  sectorSelect.addEventListener("change", show);
  launch.addEventListener("click", () => issueOrder(now => {
    const sector = sectorSelect.value === "" ? null : Number(sectorSelect.value);
    attackerOrders.push({ time: now, type: "charge", sector });
    message("");
  }));
  recall.addEventListener("click", () => issueOrder(now => {
    // Keep the launch in the replay if a charge is cancelled before the next tick.
    attackerOrders.push({ time: Math.max(now, battle.frames[now].charge.start + 1), type: "retreat" });
    message("");
  }));
  eraseButton.addEventListener("click", () => {
    erasing = !erasing;
    eraseButton.setAttribute("aria-pressed", String(erasing));
  });
  undoStroke.addEventListener("click", () => {
    for (const [id, before] of history.pop() ?? []) {
      if (before) painted.set(id, before);
      else painted.delete(id);
    }
    message("");
    show();
  });
  effectsButton.addEventListener("click", () => {
    const enabled = view.toggleSiegeAudio();
    effectsButton.setAttribute("aria-pressed", String(enabled));
    effectsButton.textContent = enabled ? "Effects on" : "Effects off";
  });
  playButton.addEventListener("click", () => playing ? pause() : play());
  rangeButton.addEventListener("click", () => {
    showRanges = !showRanges;
    rangeButton.setAttribute("aria-pressed", String(showRanges));
    show();
  });
  commitButton.addEventListener("click", () => {
    const frame = battle?.frames[Math.floor(time)];
    if (!frame?.canCommit || bot) return;
    issueOrder(now => { commitAt = now; });
  });
  scrubber.addEventListener("input", () => {
    if (!finished) return;
    const target = Number(scrubber.value);
    pause();
    seek(target);
  });

  return {
    get active() { return Boolean(mode); },
    get campaignActive() { return Boolean(campaignBattle && mode && !finished); },
    watchCampaign(active) {
      observer = active;
      bot = true;
      campaignBattle = active.record.logistics;
      stormOrders = active.record.orders;
      battle = active.battle();
      site = battle.site;
      time = active.record.time;
      speed = active.record.speed;
      finished = Boolean(active.record.done);
      wallSelect.replaceChildren(...site.sections.map(section => new Option(sectionLabel(section), section.id)));
      scrubber.max = battle.frames.length - 1;
      toggleMode("battle");
      view.unlockSiegeAudio();
      updateSpeedButton();
      if (finished) seek(time);
      else play();
    },
    leave,
    click: attachAt,
    startStroke, traceStroke, finishStroke,
    hover(x, y) { hover = { x, y }; refreshTip(); },
    unhover() { hover = null; tip.hidden = true; }
  };
}
