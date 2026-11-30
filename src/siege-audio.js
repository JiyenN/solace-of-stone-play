const recordings = {
  cry: "./assets/siege/war-cry.mp3",
  yell: "./assets/siege/yell.mp3"
};

export function createSiegeAudio() {
  let context;
  let bus;
  let enabled = true;
  let fireLoop;
  const sounds = new Map();

  function unlock() {
    const AudioContext = window.AudioContext ?? window.webkitAudioContext;
    if (!AudioContext || !enabled) return;
    if (!context) {
      context = new AudioContext();
      bus = context.createDynamicsCompressor();
      bus.threshold.value = -18;
      bus.connect(context.destination);
      sounds.set("arrow", synthesize(context, "arrow"));
      sounds.set("stone", synthesize(context, "stone"));
      sounds.set("clash", synthesize(context, "clash"));
      sounds.set("fire", synthesize(context, "fire"));
      for (const [name, path] of Object.entries(recordings)) {
        fetch(path).then(response => {
          if (!response.ok) throw new Error("Sound unavailable");
          return response.arrayBuffer();
        }).then(bytes => context.decodeAudioData(bytes)).then(buffer => sounds.set(name, buffer)).catch(() => {});
      }
    }
    if (context.state !== "running") context.resume().catch(() => {});
  }

  function play(kind, volume, pan, distance, seed) {
    if (!enabled || context?.state !== "running" || volume < .012) return;
    const clip = sounds.get(kind);
    if (!clip) return;
    const source = context.createBufferSource();
    source.buffer = clip;
    source.playbackRate.value = .93 + (seed % 9) * .019;
    const gain = context.createGain();
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 1100 + 9500 / (1 + (distance / 210) ** 2);
    gain.gain.value = Math.min(.7, volume);
    source.connect(filter);
    filter.connect(gain);
    if (context.createStereoPanner) {
      const stereo = context.createStereoPanner();
      stereo.pan.value = pan;
      gain.connect(stereo);
      stereo.connect(bus);
    } else gain.connect(bus);
    source.start();
  }

  function updateFire(volume, pan = 0, distance = 0) {
    if (!enabled || context?.state !== "running") return;
    if (volume < .009) {
      if (fireLoop) {
        fireLoop.gain.gain.setTargetAtTime(0, context.currentTime, .038);
        fireLoop.source.stop(context.currentTime + .21);
        fireLoop = null;
      }
      return;
    }
    if (!fireLoop) {
      const source = context.createBufferSource();
      source.buffer = sounds.get("fire");
      source.loop = true;
      const gain = context.createGain();
      const filter = context.createBiquadFilter();
      filter.type = "lowpass";
      const stereo = context.createStereoPanner?.();
      gain.gain.value = 0;
      source.connect(filter);
      filter.connect(gain);
      if (stereo) {
        gain.connect(stereo);
        stereo.connect(bus);
      } else gain.connect(bus);
      fireLoop = { source, gain, filter, stereo };
      source.start();
    }
    const now = context.currentTime;
    fireLoop.gain.gain.setTargetAtTime(Math.min(.32, volume), now, .09);
    fireLoop.filter.frequency.setTargetAtTime(1050 + 6600 / (1 + (distance / 170) ** 2), now, .09);
    fireLoop.stereo?.pan.setTargetAtTime(pan, now, .09);
  }

  return {
    unlock, play, updateFire,
    toggle() {
      enabled = !enabled;
      if (enabled) unlock();
      else if (context?.state === "running") context.suspend().catch(() => {});
      return enabled;
    }
  };
}

function synthesize(context, kind) {
  const arrow = kind === "arrow";
  const fire = kind === "fire";
  const clash = kind === "clash";
  const seconds = arrow ? .69 : fire ? 5.3 : clash ? .32 : 1.13;
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * seconds), context.sampleRate);
  const pcm = buffer.getChannelData(0);
  let seed = arrow ? 15463 : 75055;
  let low = 0;
  let high = 0;
  let phase = 0;
  let crackle = 0;
  for (let i = 0; i < pcm.length; i++) {
    const t = i / context.sampleRate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    if (arrow) {
      const travel = t / seconds;
      const envelope = Math.sin(Math.PI * travel) ** 2.1;
      const pitch = 690 + 890 / (1 + Math.exp((travel - .52) * 13)) + Math.sin(t * 21) * 24;
      phase += 2 * Math.PI * pitch / context.sampleRate;
      low += .13 * (noise - low);
      high += .035 * (low - high);
      pcm[i] = (Math.sin(phase) * .26 + Math.sin(phase * 2.002) * .055 + (low - high) * .37) * envelope;
    } else if (fire) {
      low += .024 * (noise - low);
      high += .0007 * (noise - high);
      if (seed % 1379 === 1) crackle = .17 + (seed % 113) / 240;
      crackle *= .991;
      const seam = Math.min(1, t * 24, (seconds - t) * 24);
      pcm[i] = ((low - high) * (1.15 + Math.sin(t * 5.6) * .19) + noise * (crackle + .025)) * seam;
    } else if (clash) {
      const metal = Math.sin(t * 1100 * Math.PI * 2) * .26 + Math.sin(t * 1760 * Math.PI * 2) * .16
        + Math.sin(t * 2727 * Math.PI * 2) * .12;
      pcm[i] = (metal * Math.exp(-t * 17) + noise * Math.exp(-t * 101) * .42) * Math.min(1, t * 1800);
    } else {
      low += .042 * (noise - low);
      const body = Math.sin(2 * Math.PI * (86 * t - 26 * t * t)) * Math.exp(-t * 11);
      const debris = Math.exp(-Math.abs(t - .135) * 24) + Math.exp(-Math.abs(t - .36) * 21) * .65;
      pcm[i] = Math.tanh((body * .49 + low * 1.6 * Math.exp(-t * 3.4)
        + noise * (.33 * Math.exp(-t * 18) + .17 * debris)) * Math.min(1, t * 950));
    }
  }
  return buffer;
}
