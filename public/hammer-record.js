// vr.phylab.uk — Hammer throw: the record of a throw, and a thrower who swings by itself (no three.js).
//
// A record is a list of frames, one for every picture the headset drew, from the pick-up until the ball lands:
//   [time (s), 0 held / 1 in the air, hand x y z, ball x y z, head x y z, the way the head faces (0: down the field),
//    then (from 23 Dec 2026, "fmt": 2) how far the head looks up (radians), then the ball's points since the frame before
//    while it is swung (x y z each, 90 × 4 a second)]
import * as P from "/hammer-physics.js";

export const F = { t: 0, st: 1, h: 2, b: 5, e: 8, y: 11, p: 12 };
export const v3 = (f, i) => [f[i], f[i + 1], f[i + 2]];
/** Records made before 23 Dec 2026 have no head pitch: give them one, so every record reads the same. */
export function readRecord(track, fmt) {
  return fmt === 2 ? track : track.map((q) => [...q.slice(0, 12), -0.12, ...q.slice(12)]);
}
/** The record at time t (between frames, in between). */
export function frameAt(track, t) {
  if (!track.length) return null;
  const n = track.length;
  if (t <= track[0][0]) return track[0].slice(0, 13);
  if (t >= track[n - 1][0]) return track[n - 1].slice(0, 13);
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (track[m][0] <= t) lo = m; else hi = m; }
  const a = track[lo], b = track[hi], k = (t - a[0]) / (b[0] - a[0] || 1);
  if (a[F.st] !== b[F.st]) return (k < 0.5 ? a : b).slice(0, 13);      // never blend across the release
  const out = a.slice(0, 13).map((x, i) => x + (b[i] - x) * k);
  let dy = b[F.y] - a[F.y]; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); out[F.y] = a[F.y] + dy * k; out[F.st] = a[F.st];
  if (!a[F.st]) {   // held: the ball stays a wire's length from the hand, on its curve
    const h = v3(out, F.h), da = [0, 1, 2].map((i) => a[F.b + i] - a[F.h + i]), db = [0, 1, 2].map((i) => b[F.b + i] - b[F.h + i]);
    const la = Math.hypot(...da), lb = Math.hypot(...db), d = da.map((x, i) => x + (db[i] - x) * k), l = Math.hypot(...d) || 1, want = la + (lb - la) * k;
    for (let i = 0; i < 3; i++) out[F.b + i] = h[i] + (d[i] * want) / l;
  }
  return out;
}
export const releaseIndex = (track) => { const i = track.findIndex((q) => q[F.st] === 1); return i < 0 ? track.length : i; };
/** The ball's path: { spin: while it was held, fly: after the release (starting at the release) }, points [x, y, z, t]. */
export function ballPath(track, until = Infinity) {
  const spin = [], fly = [];
  let before = null;
  for (const q of track) {
    if (q[0] > until) break;
    const to = q[F.st] ? fly : spin, n = Math.floor((q.length - 13) / 3), t0 = before === null ? q[0] : before;
    for (let i = 0; i < n; i++) to.push([q[13 + 3 * i], q[14 + 3 * i], q[15 + 3 * i], t0 + ((q[0] - t0) * (i + 1)) / (n + 1)]);
    to.push([...v3(q, F.b), q[0]]); before = q[0];
  }
  const last = track[track.length - 1], f = until < last[0] && frameAt(track, until);
  if (f) (f[F.st] ? fly : spin).push([...v3(f, F.b), until]);
  if (fly.length && spin.length) fly.unshift(spin[spin.length - 1]);
  return { spin, fly };
}
/** The release: { t, p, v } (v from the throw's own summary when given: it is exact), or null. */
export function releaseOf(track, v = null) {
  const r = releaseIndex(track); if (r >= track.length || r < 1) return null;
  const a = track[r - 1], b = track[r], dt = b[0] - a[0] || 1 / 90;
  return { t: a[0], i: r, p: v3(a, F.b), v: v || [(b[5] - a[5]) / dt, (b[6] - a[6]) / dt + (P.G * dt) / 2, (b[7] - a[7]) / dt] };
}

/** The arms after the release: they follow the hammer, then come down. { h: where the hands reach, k: how much (1 → 0) } or null. */
export function followThrough(track, rel, t) {
  const s = rel ? t - rel.t : 9; if (s > 1.7 || s < 0) return null;
  const q = track[rel.i - 1], ease = (x) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); }, L = Math.hypot(...rel.v) || 1, g = 0.16 * ease(s / 0.25);
  return { h: v3(q, F.h).map((x, i) => x + (rel.v[i] / L) * g), k: 1 - ease((s - 0.3) / 1.3) };
}

/**
 * A thrower who swings and throws by itself, standing with the back to the field as throwers do: the hands go low in
 * front and high over the head behind, always a little ahead of the ball. letGo: the direction (radians, seen from
 * above, 0: the middle of the sector) in which the ball is let go.
 */
export function makeThrower({ until = 4.2, letGo = 0, rate = 1.75, height = 1.42, lift = 0.36, r = 0.34, start = [0.45, 0.02, -0.2] } = {}) {
  const o = { t: 0, ph: null };
  return {
    head: [0, 1.65, 0], yaw: Math.PI, pitch: -0.1,
    hand(s, dt) {
      o.t += dt;
      const ball = Math.atan2(s.p[2], s.p[0]); if (o.ph === null) o.ph = Math.atan2(start[2], start[0]);
      let d = ball - 1.15 - o.ph; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      const most = 2 * Math.PI * rate * Math.min(1, 0.35 + o.t / 3) * dt; o.ph += Math.max(-most, Math.min(most, d));
      const k = Math.min(1, o.t / 0.7), u = k * k * (3 - 2 * k), z = Math.sin(o.ph);
      return [r * Math.cos(o.ph) * u + start[0] * (1 - u), start[1] + (height - lift * z - start[1]) * u, (0.06 + r * z) * u + start[2] * (1 - u)];
    },
    done(s, dt = 1 / 90) {
      if (o.t < until) return false; if (o.t > until + 3) return true;
      const sp = Math.hypot(s.v[0], s.v[2]), a = Math.atan2(Math.sin(P.azimuth(s.v[0], s.v[2]) - letGo), Math.cos(P.azimuth(s.v[0], s.v[2]) - letGo));
      return sp > 5 && Math.abs(a) < 6 * dt * 1.2;
    },
  };
}
/** A whole throw by that thrower, worked out at once: the same summary and record as a real one. */
export function simulateThrow(o = {}) {
  const T = makeThrower(o), s = P.restingHammer(), dt = 1 / 90, track = [], r3 = (x) => Math.round(x * 1000) / 1000;
  let h0 = s.handle.slice(), t = 0;
  const put = (st, h, mid = []) => track.push([r3(t), st, ...h.map(r3), ...s.p.map(r3), ...T.head, T.yaw, T.pitch, ...mid.map(r3)]);
  put(0, h0);
  for (;;) { const h = T.hand(s, dt), mid = []; P.stepSwing(s, h0, h, dt, 12, mid); h0 = h; t += dt; put(0, h, mid.slice(0, -3)); if (T.done(s, dt)) break; }
  const p = s.p.slice(), v = s.v.slice(); let hit = null; s.net = false;
  for (let i = 0; i < 4000 && !(hit && hit.kind === "ground"); i++) { hit = P.stepFlight(s, dt); t += dt; put(1, s.p); }
  const m = P.measure(s.p, s.net);
  return { fmt: 2, p, v, land: [s.p[0], s.p[2]], distance: +m.distance.toFixed(2), inSector: m.inSector, net: !!s.net, speed: +Math.hypot(...v).toFixed(2), frames: track.length, track };
}
