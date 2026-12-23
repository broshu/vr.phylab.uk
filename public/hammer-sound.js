// vr.phylab.uk — Hammer throw: the sounds, all made here (no files): the hammer's whoosh as it goes round, the crowd,
// the net, and the thud of the landing, which reaches you as late as it would (340 m/s).
export function makeSound() {
  let ctx = null, out = null, noise = null, swish = null, crowd = null;
  function start() {
    if (ctx) { if (ctx.state === "suspended") ctx.resume(); return; }
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext; if (!AC) return;
    ctx = new AC(); out = ctx.createDynamicsCompressor(); out.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate); const d = noise.getChannelData(0); let b = 0;
    for (let i = 0; i < d.length; i++) { b = 0.97 * b + 0.03 * (Math.random() * 2 - 1); d[i] = 0.35 * (Math.random() * 2 - 1) + 3.2 * b; }
    const loop = (type, freq, q) => { const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true; const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const g = ctx.createGain(); g.gain.value = 0; s.connect(f); f.connect(g); s.start(0, Math.random() * 3); return { f, g }; };
    swish = loop("bandpass", 300, 1.1); swish.pan = ctx.createStereoPanner(); swish.g.connect(swish.pan); swish.pan.connect(out);
    // the crowd: three bands of voices-like noise, each rising and falling at its own pace
    crowd = [[420, 1.2, 0.13], [900, 1.6, 0.19], [1700, 2.2, 0.27]].map(([f, q, r]) => { const l = loop("bandpass", f, q), m = ctx.createGain(), o = ctx.createOscillator(), a = ctx.createGain(); m.gain.value = 0.7; o.frequency.value = r; a.gain.value = 0.25; o.connect(a); a.connect(m.gain); o.start(); l.g.connect(m); m.connect(out); l.g.gain.value = 0.03; return l; });
  }
  function burst(at, len, type, f0, f1, gain) {
    const s = ctx.createBufferSource(); s.buffer = noise; const f = ctx.createBiquadFilter(), g = ctx.createGain(); f.type = type; f.frequency.setValueAtTime(f0, at); f.frequency.exponentialRampToValueAtTime(f1, at + len);
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(gain, at + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, at + len); s.connect(f); f.connect(g); g.connect(out); s.start(at, Math.random() * 3, len + 0.05);
  }
  return {
    start,
    /** Every frame: how fast the ball goes (m/s), how far it is (m) and to which side (−1 left … 1 right). */
    ball(speed, far = 1.5, side = 0) {
      if (!ctx || !Number.isFinite(speed + far + side)) return; const t = ctx.currentTime, k = Math.min(1, speed / 24);
      swish.g.gain.setTargetAtTime((0.42 * k * k) / Math.max(1, far / 1.5), t, 0.04); swish.f.frequency.setTargetAtTime(180 + 900 * k, t, 0.05); swish.pan.pan.setTargetAtTime(Math.max(-0.8, Math.min(0.8, side)), t, 0.03);
    },
    thud(far) { if (!ctx) return; const t = ctx.currentTime + far / 340, g = 0.9 / (1 + far / 22); burst(t, 0.32, "lowpass", 190, 45, g); burst(t, 0.09, "bandpass", 900, 300, g * 0.35); },
    net() { if (!ctx) return; const t = ctx.currentTime + 0.01; burst(t, 0.5, "bandpass", 2600, 700, 0.3); burst(t, 0.25, "lowpass", 260, 80, 0.5); },
    /** The crowd reacts: k 0 (a murmur) to 1 (a roar). */
    cheer(k) { if (!ctx) return; const t = ctx.currentTime; crowd.forEach((c, i) => { const g = c.g.gain, up = 0.03 + k * [0.22, 0.24, 0.16][i]; g.cancelScheduledValues(t); g.setTargetAtTime(up, t, 0.35); g.setTargetAtTime(0.03, t + 1.6 + 1.4 * k, 1.3); }); },
  };
}
