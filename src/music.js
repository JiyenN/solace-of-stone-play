const tracks = {
  planning: [
    { file: "./assets/siege/bard.mp3", name: "The Bard’s Tale" },
    { file: "./assets/siege/exploration.mp3", name: "Exploration" },
    { file: "./assets/siege/minstrel.mp3", name: "Minstrel Dance" }
  ],
  battle: [
    { file: "./assets/siege/storm.mp3", name: "Eye of the Storm" },
    { file: "./assets/siege/battle.mp3", name: "Medieval Battle" }
  ]
};

export function connectMusic(button) {
  const player = new Audio();
  player.volume = .34;
  player.preload = "none";
  let enabled = false;
  let current = "planning";
  const positions = { planning: 0, battle: 0 };
  const track = () => tracks[current][positions[current]];

  function update() {
    button.setAttribute("aria-pressed", String(enabled));
    button.textContent = enabled ? "Music on" : "Music off";
    button.title = enabled ? track().name : "Enable the soundtrack";
  }

  function play() {
    if (!player.getAttribute("src")) player.src = track().file;
    player.play().catch(error => {
      if (error.name === "AbortError") return;
      enabled = false;
      update();
    });
  }

  player.addEventListener("ended", () => {
    positions[current] = (positions[current] + 1) % tracks[current].length;
    player.src = track().file;
    if (enabled) play();
    update();
  });
  button.addEventListener("click", () => {
    enabled = !enabled;
    if (enabled) play();
    else player.pause();
    update();
  });

  return phase => {
    if (current === phase) return;
    current = phase;
    if (enabled || player.getAttribute("src")) player.src = track().file;
    if (enabled) play();
    update();
  };
}
