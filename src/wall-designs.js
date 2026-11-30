export const FACES = {
  stone: { label: "Dressed stone", cost: .010, durability: 74, fire: 91, pierce: 87, blunt: 76 },
  timber: { label: "Timber", cost: .005, durability: 39, fire: 20, pierce: 45, blunt: 43 },
  brick: { label: "Fired brick", cost: .008, durability: 65, fire: 86, pierce: 77, blunt: 68 },
  earth: { label: "Rammed earth", cost: .004, durability: 48, fire: 93, pierce: 73, blunt: 85 }
};

export const CORES = {
  solid: { label: "Match facing" },
  rubble: { label: "Mortared rubble", cost: .0055, durability: 64, fire: 90, pierce: 75, blunt: 73 },
  earth: FACES.earth
};

export const THREATS = {
  arrows: "Arrows and bolts",
  fire: "Incendiary shots",
  impact: "Heavy projectiles"
};

export const ROOFS = {
  none: { label: "Open to the sky", cost: 0, protection: [0, 0, 0] },
  thatch: { label: "Thatch", cost: .12, protection: [24, 0, 5], note: "Thatch can ignite." },
  plank: { label: "Timber planks", cost: .2, protection: [44, 13, 14], note: "Planks slow light shots but can catch fire." },
  lead: { label: "Lead over timber", cost: .34, protection: [50, 54, 18], note: "Lead shields the timber deck from embers. Heavy impacts still carry through." }
};

export const ENTRANCES = {
  ladder: { label: "Ladder", cost: 34, protection: 5 },
  external: { label: "External stairs", cost: 72, protection: 25 },
  internal: { label: "Internal stairs", cost: 118, protection: 85 }
};

export const ENTRY_SPACINGS = [100, 200, 300];
export const ENTRY_DOOR_OFFSET = 4.6;

export const FINISHES = {
  stone: { color: "#b5ac95", mortar: "#877e6b" },
  timber: { color: "#966749", mortar: "#6b4932" },
  brick: { color: "#ac6049", mortar: "#7c4939" },
  earth: { color: "#938457", mortar: "#766843" },
  rubble: { color: "#a2967c", mortar: "#6d6657" },
  footing: { color: "#857b66", mortar: "#5f5749" },
  deck: { color: "#cbbf9f", mortar: "#9b8a65" },
  thatch: { color: "#bd984e", mortar: "#806638" },
  plank: { color: "#9b6541", mortar: "#62402b" },
  lead: { color: "#637777", mortar: "#3b4b4a" }
};

export const DEFAULT_DESIGN = {
  id: "", name: "New curtain wall", face: "stone", core: "rubble", height: 14, width: 7, foundation: 2,
  hallway: false, walkway: true, battlements: true, slits: false, bands: false, batter: false, roof: "none", entry: "ladder", entrySpacing: 200
};

export const WALL_PRESETS = [
  { ...DEFAULT_DESIGN, name: "Late Roman banded curtain", height: 19, width: 11, foundation: 5, bands: true },
  { ...DEFAULT_DESIGN, name: "Welsh gallery wall", height: 20, width: 12, foundation: 4, hallway: true, slits: true },
  { ...DEFAULT_DESIGN, name: "Artillery rampart", face: "brick", core: "earth", height: 9, width: 16, foundation: 4, battlements: false, batter: true }
];

export const DESIGN_LIMITS = { height: [8, 30], width: [4, 18], foundation: [1, 9] };

export const GATE_HALF_SPAN = 7;
export const FIRING_SPACING = 16;
export const FIRING_OFFSET = 8;
export const SLIT_HALF_WIDTH = .8;

export function normalizeDesign(raw) {
  const result = { ...DEFAULT_DESIGN };
  result.id = typeof raw.id === "string" ? raw.id : "";
  result.name = typeof raw.name === "string" ? raw.name.trim().slice(0, 35) : "";
  for (const [field, definitions] of [["face", FACES], ["core", CORES], ["roof", ROOFS], ["entry", ENTRANCES]]) {
    if (Object.hasOwn(definitions, raw[field])) result[field] = raw[field];
  }
  for (const [field, [min, max]] of Object.entries(DESIGN_LIMITS)) {
    const value = Number(raw[field]);
    if (Number.isFinite(value)) result[field] = Math.max(min, Math.min(max, Math.round(value)));
  }
  for (const feature of ["hallway", "walkway", "battlements", "slits", "bands", "batter"]) result[feature] = raw[feature] === true;
  const spacing = Number(raw.entrySpacing);
  if (ENTRY_SPACINGS.includes(spacing)) result.entrySpacing = spacing;
  if (!result.hallway) result.slits = false;
  if (!result.walkway) result.roof = "none";
  if (result.face !== "stone") result.bands = false;
  return result;
}

export function designProblem(design) {
  if (!design.name) return "Give this wall section a name.";
  if (design.hallway && (design.width < (design.batter ? 9 : 8) || design.height < 13)) {
    return "A hallway needs at least " + (design.batter ? 9 : 8) + " ft of width and 13 ft of height.";
  }
  if (design.hallway && (design.face === "earth" || design.core === "earth")) {
    return "Choose a masonry or timber assembly for an enclosed hallway.";
  }
  if (design.walkway && design.width < 5) return "A walkway needs at least 5 ft of width.";
  return "";
}

const hallwayHeight = 6.5;

export function galleryFloors(design) {
  if (!design.hallway || design.height < 13 || design.width < (design.batter ? 9 : 8)) return [];
  const floors = [];
  for (let floor = 2.4; floor + hallwayHeight <= design.height - 2; floor += 7.35) floors.push(floor);
  return floors;
}
const rating = score => Math.max(0, Math.min(100, Math.round(score)));
const roundMoney = amount => Math.round(amount * 100) / 100;

export function wallStats(design) {
  const face = FACES[design.face];
  const core = design.core === "solid" ? face : CORES[design.core];
  const { height, width, foundation } = design;
  const shellWidth = Math.min(2.7, width * .44);
  const voidWidth = Math.max(0, width - shellWidth);
  const bodyArea = height * width * (design.batter ? .92 : 1);
  const galleries = galleryFloors(design).length;
  const cavity = galleries * voidWidth * hallwayHeight;
  const coreArea = Math.max(0, bodyArea - shellWidth * height - cavity);
  const weight = key => face[key] * .62 + core[key] * .38;
  const stability = Math.sqrt(Math.max(0, bodyArea - cavity) / 120);
  const exposedSlits = design.slits ? galleries * 4 : 0;
  const durable = weight("durability") * (.66 + .34 * stability) + foundation * 1.9 + (design.bands ? 4 : 0);
  const cost = shellWidth * height * face.cost + coreArea * core.cost + foundation * width * .007
    + galleries * (.31 + Number(design.slits) * .12) + Number(design.walkway) * .11
    + Number(design.battlements) * .15 + Number(design.bands) * .13 + ROOFS[design.roof].cost;
  return {
    durability: rating(durable),
    fire: rating(weight("fire") - (design.roof === "thatch" ? 7 : 0)),
    pierce: rating(weight("pierce") + (width - 8) * 1.7 - exposedSlits),
    blunt: rating(weight("blunt") + (width - 8) * 2.2 + foundation + (design.batter ? 5 : 0) - exposedSlits),
    cost: Math.max(.2, roundMoney(cost)),
    repair: Math.max(.08, roundMoney(cost * (design.face === "timber" ? .42 : .32) + ROOFS[design.roof].cost * .15))
  };
}

export function troopRoutes(design) {
  const routes = [];
  for (const [index, level] of galleryFloors(design).entries()) {
    routes.push({ type: "hallway", label: "Gallery " + (index + 1), level, entry: index === 0, firing: design.slits });
  }
  if (design.walkway) {
    routes.push({
      type: "walkway", label: design.roof === "none" ? "Open walkway" : "Roofed walkway",
      level: design.height + .35, firing: true
    });
  }
  return routes;
}

export function troopCover(design, type, threat) {
  const index = Object.keys(THREATS).indexOf(threat);
  if (index < 0) return 0;
  if (type === "walkway") {
    const parapet = design.battlements ? [28, 4, 12][index] : 0;
    const roof = ROOFS[design.roof].protection[index];
    return rating(parapet + roof * (1 - parapet / 100));
  }
  const stats = wallStats(design);
  const casing = [stats.pierce, stats.fire, stats.blunt][index];
  return rating(.82 * casing + 12 - (design.slits ? 6 : 0));
}

export function wallSpans(gates, length) {
  const spans = [];
  let from = 0;
  for (const gate of [...gates].sort((a, b) => a.t - b.t)) {
    const center = gate.t * length;
    spans.push([from, center - GATE_HALF_SPAN]);
    from = center + GATE_HALF_SPAN;
  }
  spans.push([from, length]);
  return spans.filter(([start, end]) => end - start > .05);
}

export function firingDistances(from, to) {
  const distances = [];
  for (let at = from + FIRING_OFFSET; at <= to - 3; at += FIRING_SPACING) distances.push(at);
  return distances;
}

export function wallSection(design, outside = -1) {
  const { width, height, foundation, face } = design;
  const half = width / 2;
  const inset = design.batter ? width * .08 : 0;
  const crownHalf = half - inset;
  const skin = Math.min(1.35, width * .22);
  const galleries = galleryFloors(design);
  const slitBands = design.slits ? galleries.map(floor => [floor + 3.2, floor + 5.4]) : [];
  const defends = side => outside === 0 || outside === side;
  const parts = [];
  const add = (material, points, pattern = "solid", entryGap = "") => parts.push({ material, points, pattern, entryGap });
  const rect = (material, left, bottom, right, top, pattern = "solid", taper = false, entryGap = "") => {
    if (right <= left || top <= bottom) return;
    const points = [[left, bottom], [right, bottom], [right, top], [left, top]];
    add(material, taper ? points.map(([x, y]) => [x * (1 - inset / half * y / height), y]) : points, pattern, entryGap);
  };

  rect("footing", -half - .65, -foundation, half + .65, 0);
  const cuts = [{ y: 0 }, { y: height }];
  if (design.bands) {
    for (const fraction of [.26, .5, .74]) cuts.push({ y: fraction * height }, { y: fraction * height + .55 });
  }
  for (const [bottom, top] of slitBands) cuts.push({ y: bottom }, { y: top });
  for (const floor of galleries) cuts.push({ y: floor }, { y: floor + 4.6 });
  cuts.sort((a, b) => a.y - b.y);
  for (let index = 1; index < cuts.length; index++) {
    const low = cuts[index - 1].y;
    const high = cuts[index].y;
    const mid = (low + high) / 2;
    const brick = design.bands && [.26, .5, .74].some(fraction => mid > fraction * height && mid < fraction * height + .55);
    const slit = slitBands.some(([bottom, top]) => mid > bottom && mid < top);
    const door = galleries.length > 0 && mid > galleries[0] && mid < galleries[0] + 4.6;
    rect(brick ? "brick" : face, -half, low, -half + skin, high, slit && defends(-1) ? "slits" : "solid", true, door && outside === 1 ? "door" : "");
    rect(brick ? "brick" : face, half - skin, low, half, high, slit && defends(1) ? "slits" : "solid", true, door && outside === -1 ? "door" : "");
  }
  const core = design.core === "solid" ? face : design.core;
  let base = 0;
  for (const floor of galleries) {
    rect(core, -half + skin, base, half - skin, floor - .22, "solid", true);
    rect("deck", -half + skin, floor - .22, half - skin, floor, "solid", true);
    base = floor + hallwayHeight;
  }
  rect(core, -half + skin, base, half - skin, height, "solid", true);
  if (design.walkway) rect("deck", -crownHalf, height, crownHalf, height + .35);
  if (design.battlements) {
    rect(face, -crownHalf, height, -crownHalf + .8, height + 1, "solid", false, design.walkway && outside === 1 ? "climb" : "");
    rect(face, crownHalf - .8, height, crownHalf, height + 1, "solid", false, design.walkway && outside === -1 ? "climb" : "");
    if (defends(-1)) rect(face, -crownHalf, height + 1, -crownHalf + .85, height + 2.8, "merlons");
    if (defends(1)) rect(face, crownHalf - .85, height + 1, crownHalf, height + 2.8, "merlons");
  }
  if (design.roof !== "none") {
    const edge = crownHalf + .75;
    const eave = height + 6.8;
    const ridge = eave + (design.roof === "thatch" ? 3.7 : 2.2);
    const depth = design.roof === "thatch" ? .68 : .42;
    rect("timber", -crownHalf + .38, height + .35, -crownHalf + .73, eave, "posts", false, outside === 1 ? "climb" : "");
    rect("timber", crownHalf - .73, height + .35, crownHalf - .38, eave, "posts", false, outside === -1 ? "climb" : "");
    if (design.roof === "lead") {
      add("timber", [[-edge, eave - .25], [0, ridge - .25], [edge, eave - .25], [edge, eave], [0, ridge], [-edge, eave]]);
    }
    add(design.roof, [[-edge, eave], [0, ridge], [edge, eave], [edge, eave + depth], [0, ridge + depth], [-edge, eave + depth]]);
  }
  return parts;
}
