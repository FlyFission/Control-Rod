/** The plant's sound: a hum that follows the work and a knock when a rod moves. Off until asked for. */
export interface PlantSound {
  hum(running: number): void;
  knock(kind: "in" | "out" | "grab"): void;
  close(): void;
}

export function openSound(): PlantSound {
  const ctx = new AudioContext();
  try {
    return connectSound(ctx);
  } catch (error) {
    void ctx.close().catch(() => undefined);
    throw error;
  }
}

function connectSound(ctx: AudioContext): PlantSound {
  const out = ctx.createGain();
  out.gain.value = 0.5;
  out.connect(ctx.destination);
  const hum = ctx.createGain();
  hum.gain.value = 0;
  const low = ctx.createBiquadFilter();
  low.type = "lowpass";
  low.frequency.value = 220;
  hum.connect(low);
  low.connect(out);
  for (const [freq, level, type] of [[54, 0.5, "sine"], [81.2, 0.22, "sine"], [108.4, 0.16, "triangle"], [54.5, 0.3, "sine"]] as const) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.value = level;
    o.connect(g);
    g.connect(hum);
    o.start();
  }
  const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return {
    hum: (running) => hum.gain.setTargetAtTime(Math.min(0.5, running * 0.05), ctx.currentTime, 0.6),
    knock(kind) {
      const t = ctx.currentTime;
      const base = kind === "in" ? 92 : kind === "grab" ? 180 : 130;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.setValueAtTime(base, t);
      o.frequency.exponentialRampToValueAtTime(base * 0.45, t + 0.16);
      g.gain.setValueAtTime(0.55, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
      o.connect(g);
      g.connect(out);
      o.start();
      o.stop(t + 0.3);
      const n = ctx.createBufferSource();
      const f = ctx.createBiquadFilter();
      const ng = ctx.createGain();
      n.buffer = noise;
      f.type = "bandpass";
      f.frequency.value = kind === "in" ? 900 : 1700;
      ng.gain.setValueAtTime(0.3, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
      n.connect(f);
      f.connect(ng);
      ng.connect(out);
      n.start();
      n.stop(t + 0.1);
    },
    close: () => void ctx.close().catch(() => undefined),
  };
}
