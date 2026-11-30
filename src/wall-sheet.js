import {
  CORES, DEFAULT_DESIGN, ENTRANCES, ENTRY_SPACINGS, FACES, FINISHES, ROOFS, THREATS, WALL_PRESETS,
  designProblem, galleryFloors, normalizeDesign, troopCover, troopRoutes, wallSection, wallStats
} from "./wall-designs.js";

const storageKey = "solace.wall-designs.v1";
const featureFields = ["hallway", "walkway", "battlements", "slits", "bands", "batter"];
const dimensionFields = ["height", "width", "foundation"];
const cost = value => value.toFixed(2) + " cr/ft";
const element = id => document.getElementById(id);

function readLibrary() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (!Array.isArray(saved)) return [];
    return saved.filter(entry => entry && typeof entry === "object")
      .map(normalizeDesign)
      .filter(design => /^[a-z0-9-]{1,64}$/i.test(design.id) && !designProblem(design));
  } catch {
    return [];
  }
}

function option(label, value) {
  return new Option(label, value);
}

export function createWallDesigner(onSave) {
  const dialog = element("wall-designer");
  const form = element("wall-design-form");
  const library = element("wall-library");
  const preview = element("wall-section-preview");
  const fields = Object.fromEntries([...dimensionFields, ...featureFields, "name", "face", "core", "roof", "entry", "entrySpacing"]
    .map(field => [field, form.elements.namedItem(field)]));
  const stats = element("wall-design-stats");
  const save = element("save-wall-design");
  const incoming = element("wall-threat");
  let designs = readLibrary();
  let draft = { ...DEFAULT_DESIGN };

  for (const [field, choices] of [["face", FACES], ["core", CORES], ["roof", ROOFS], ["entry", ENTRANCES]]) {
    for (const [value, entry] of Object.entries(choices)) fields[field].add(option(entry.label, value));
  }
  for (const spacing of ENTRY_SPACINGS) fields.entrySpacing.add(option(spacing + " ft", spacing));
  for (const [value, label] of Object.entries(THREATS)) incoming.add(option(label, value));

  function populateLibrary(value) {
    library.replaceChildren(option("Blank design", ""));
    const presets = document.createElement("optgroup");
    presets.label = "Historical starting points";
    for (const [index, design] of WALL_PRESETS.entries()) presets.append(option(design.name, "preset:" + index));
    library.append(presets);
    if (designs.length) {
      const saved = document.createElement("optgroup");
      saved.label = "Saved designs";
      for (const design of designs) saved.append(option(design.name, "saved:" + design.id));
      library.append(saved);
    }
    library.value = value;
  }

  function fill(design) {
    draft = { ...design };
    for (const [field, input] of Object.entries(fields)) {
      if (input.type === "checkbox") input.checked = draft[field];
      else input.value = draft[field];
    }
    render();
  }

  function readForm() {
    const values = Object.fromEntries(Object.entries(fields).map(([field, input]) =>
      [field, input.type === "checkbox" ? input.checked : input.value]));
    draft = normalizeDesign({ ...values, id: draft.id });
  }

  function render() {
    fields.slits.disabled = !draft.hallway;
    fields.bands.disabled = draft.face !== "stone";
    fields.roof.disabled = !draft.walkway;
    for (const disabled of ["slits", "bands"]) if (fields[disabled].disabled) fields[disabled].checked = false;
    if (fields.roof.disabled) fields.roof.value = "none";
    for (const field of dimensionFields) element("wall-" + field + "-value").textContent = draft[field] + " ft";

    const problem = designProblem(draft);
    save.disabled = Boolean(problem);
    element("wall-design-message").textContent = problem;
    const ratings = wallStats(draft);
    for (const [field, value] of Object.entries(ratings)) {
      stats.querySelector('[data-stat="' + field + '"]').textContent =
        field === "cost" || field === "repair" ? cost(value) : value + " / 100";
    }

    const routes = troopRoutes(draft);
    const enabled = routes.length > 0;
    fields.entry.disabled = fields.entrySpacing.disabled = !enabled;
    const entry = ENTRANCES[draft.entry];
    element("wall-entry-stats").textContent = enabled
      ? entry.cost + " crowns each · " + entry.protection + "% entry cover"
      : "Add a hallway or walkway to choose an entrance.";
    const galleries = galleryFloors(draft).length;
    element("wall-gallery-count").textContent = galleries ? galleries + (galleries === 1 ? " level" : " levels") : "";
    const rows = routes.map(route => {
      const row = document.createElement("li");
      const detail = route.firing ? " · firing positions" : "";
      row.textContent = route.label + " · " + troopCover(draft, route.type, incoming.value) + "% cover" + detail;
      return row;
    });
    if (!rows.length) {
      const row = document.createElement("li");
      row.textContent = "Add a hallway or walkway to let troops traverse the wall.";
      rows.push(row);
    }
    element("wall-cover-routes").replaceChildren(...rows);
    element("wall-roof-note").textContent = ROOFS[draft.roof].note ?? "";
    drawSection(preview, draft);
  }

  library.addEventListener("change", () => {
    const [type, id] = library.value.split(":");
    const design = type === "preset" ? WALL_PRESETS[Number(id)] : designs.find(item => item.id === id);
    fill(design ?? DEFAULT_DESIGN);
  });
  form.addEventListener("input", () => {
    readForm();
    render();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    readForm();
    if (designProblem(draft)) return;
    const saved = Object.freeze({ ...draft, id: draft.id || crypto.randomUUID() });
    designs = draft.id ? designs.map(item => item.id === saved.id ? saved : item) : [...designs, saved];
    let persisted = true;
    try {
      localStorage.setItem(storageKey, JSON.stringify(designs));
    } catch {
      persisted = false;
    }
    dialog.close();
    onSave(saved, persisted);
  });
  element("close-wall-designer").addEventListener("click", () => dialog.close());
  new ResizeObserver(() => {
    if (dialog.open) drawSection(preview, draft);
  }).observe(preview);

  return {
    get designs() { return designs; },
    open(id) {
      const selected = designs.find(item => item.id === id);
      populateLibrary(selected ? "saved:" + selected.id : "");
      dialog.showModal();
      fill(selected ?? DEFAULT_DESIGN);
    }
  };
}

function drawSection(canvas, design) {
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width || !height) return;
  const pixelRatio = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  const context = canvas.getContext("2d");
  context.scale(pixelRatio, pixelRatio);
  const parts = wallSection(design);
  const elevation = Math.max(...parts.flatMap(part => part.points.map(point => point[1])));
  const scale = Math.min((height - 72) / (elevation + design.foundation), width / 43);
  const center = width * .46;
  const grade = height - 39 - design.foundation * scale;
  const px = x => center + x * scale;
  const py = y => grade - y * scale;

  context.fillStyle = "#f4efe0";
  context.fillRect(0, 0, width, height);
  context.strokeStyle = "#d7ceb855";
  context.lineWidth = 1;
  context.beginPath();
  for (let x = px(0) % (2 * scale); x < width; x += 2 * scale) {
    context.moveTo(x, 0);
    context.lineTo(x, height);
  }
  for (let y = grade % (2 * scale); y < height; y += 2 * scale) {
    context.moveTo(0, y);
    context.lineTo(width, y);
  }
  context.stroke();
  context.fillStyle = "#cbbf9b4d";
  context.fillRect(0, grade, width, height - grade);

  for (const part of parts) {
    if (part.pattern === "slits") continue;
    const { color, mortar } = FINISHES[part.material];
    context.beginPath();
    for (const [index, [x, y]] of part.points.entries()) {
      if (index) context.lineTo(px(x), py(y));
      else context.moveTo(px(x), py(y));
    }
    context.closePath();
    context.fillStyle = color;
    context.fill();
    context.strokeStyle = "#514a3e";
    context.lineWidth = .95;
    context.stroke();
    context.save();
    context.clip();
    context.strokeStyle = mortar;
    context.globalAlpha = .52;
    const xs = part.points.map(([x]) => px(x));
    const ys = part.points.map(([, y]) => py(y));
    const left = Math.min(...xs);
    const right = Math.max(...xs);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    const wood = ["timber", "plank", "thatch"].includes(part.material);
    for (let y = top + 4; y < bottom; y += (part.material === "brick" ? 4.2 : 7)) {
      context.beginPath();
      context.moveTo(left, y);
      context.lineTo(right, wood ? y + (right - left) * .12 : y);
      context.stroke();
    }
    context.restore();
  }

  function line(x0, y0, x1, y1, color = "#80735d") {
    context.beginPath();
    context.strokeStyle = color;
    context.lineWidth = 1;
    context.moveTo(x0, y0);
    context.lineTo(x1, y1);
    context.stroke();
  }

  function note(text, x, y, align = "left") {
    context.font = (width < 400 ? "10px" : "11px") + " Segoe UI, sans-serif";
    context.textAlign = align;
    context.fillStyle = "#504836";
    context.fillText(text, x, y);
  }

  const left = px(-design.width / 2);
  const right = px(design.width / 2);
  const dimensionX = Math.max(22, left - 24);
  line(0, grade, width, grade);
  line(dimensionX, py(design.height), dimensionX, grade);
  line(dimensionX - 4, py(design.height), left - 4, py(design.height));
  line(dimensionX - 4, grade, left - 4, grade);
  note(design.height + " ft", dimensionX - 6, (py(design.height) + grade) / 2, "right");
  const bottom = height - 23;
  line(left, bottom, right, bottom);
  line(left, bottom - 4, left, bottom + 4);
  line(right, bottom - 4, right, bottom + 4);
  note(design.width + " ft", center, bottom + 14, "center");

  const calloutX = Math.min(right + 26, width - 90);
  const callout = (text, y) => {
    line(right + 2, y, calloutX - 4, y);
    note(text, calloutX, y + 4);
  };
  if (design.roof !== "none") callout(ROOFS[design.roof].label, py(design.height + 7.3));
  if (design.walkway) callout("Wall walk", py(design.height + .25));
  for (const [index, floor] of galleryFloors(design).entries()) {
    callout("Gallery " + (index + 1), py(floor + 3.2));
  }
  callout(design.foundation + " ft footing", py(-design.foundation / 2));

  note("SIEGE SIDE", 13, 18);
  note("CASTLE SIDE", width - 13, 18, "right");
  canvas.setAttribute("aria-label", design.name + " cross-section with " + FACES[design.face].label.toLowerCase()
    + ", " + design.width + " feet thick and " + design.height + " feet high");
}
