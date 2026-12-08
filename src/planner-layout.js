export function createPlannerLayout() {
  const get = id => document.getElementById(id);
  const planner = get("castle-planner");
  const tools = get("planner-tools");
  const toggle = get("phone-tools-toggle");
  const toolName = get("phone-active-tool");
  const phone = window.matchMedia("(max-width: 600px), (max-width: 960px) and (max-height: 500px) and (pointer: coarse)");
  let inPlanner = false;

  // Keep the same controls and listeners when a phone rotates or a window is resized.
  const slots = [
    [get("undo"), "phone-draft-actions"],
    [get("finish-draft"), "phone-draft-actions"],
    [get("status"), "phone-feedback"],
    [get("open-wall-designer"), "phone-designer-slot"],
    [get("site-brief"), "phone-site-tools"],
    [get("campaign-works"), "phone-site-tools"],
    [get("siege-options"), "phone-site-tools"],
    [document.querySelector(".treasury"), "phone-settings"],
    [get("music-toggle"), "phone-settings"],
    [get("wall-access"), "phone-view-options"],
    [get("coverage"), "phone-view-options"],
    [get("reset-view"), "phone-view-options"],
    [get("camera-tools"), "phone-view-help"],
    [get("survey-footer"), "phone-view-help"]
  ].map(([control, destination]) => {
    const anchor = document.createComment("Desktop control position");
    control.after(anchor);
    return { control, anchor, destination: get(destination) };
  });

  function setToolsOpen(open) {
    if (!open && planner.classList.contains("phone-planner") && tools.contains(document.activeElement)) {
      toggle.focus({ preventScroll: true });
    }
    planner.classList.toggle("tools-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.textContent = open ? "Close tools" : "Tools";
    if (open) tools.scrollTop = 0;
  }

  function sync() {
    const compact = inPlanner && phone.matches;
    planner.classList.toggle("phone-planner", compact);
    for (const { control, anchor, destination } of slots) {
      if (compact && control.parentNode !== destination) destination.append(control);
      else if (!compact && control.parentNode !== anchor.parentNode) anchor.before(control);
    }
    if (!compact) setToolsOpen(false);
  }

  phone.addEventListener("change", sync);
  toggle.addEventListener("click", () => setToolsOpen(toggle.getAttribute("aria-expanded") !== "true"));

  return {
    showPlanner(show) {
      setToolsOpen(false);
      inPlanner = show;
      sync();
    },
    closeTools() {
      if (!planner.classList.contains("tools-open")) return false;
      setToolsOpen(false);
      return true;
    },
    showTool(label) {
      if (toolName.textContent !== label) toolName.textContent = label;
    }
  };
}
