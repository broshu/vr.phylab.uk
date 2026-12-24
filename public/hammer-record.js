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
export function readRecord(track, fmt, turns = false) {
  const o = fmt === 2 ? track : track.map((q) => [...q.slice(0, 12), -0.12, ...q.slice(12)]);
  o.turns = !!turns; return o;                 // turns: thrown by the page's own thrower, who turns with the hammer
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

/**
 * Whether the thrower is turning with the hammer at the frame f, for the footwork: { held: until the release, on: 0 feet
 * still … 1 turning, dir: 1 anticlockwise (seen from above), -1 clockwise }. For a real throw this comes from the
 * headset: how fast it goes round, over 0.4 s. The page's own thrower starts and stops its turns exactly.
 */
export function turningAt(track, f) {
  const c = track.yaws || (track.yaws = []);           // the headset's direction, counted on past a full turn
  for (let i = c.length; i < track.length; i++) { const y = track[i][F.y]; c.push(i ? c[i - 1] + Math.atan2(Math.sin(y - track[i - 1][F.y]), Math.cos(y - track[i - 1][F.y])) : y); }
  const held = f[F.st] !== 1, near = (t) => { let lo = 0, hi = track.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (track[m][0] < t) lo = m + 1; else hi = m; } return lo; };
  if (track.turns) {
    if (track.x0 === undefined || track.seen !== track.length) { const i = c.findIndex((y) => Math.abs(y - c[0]) > 0.03); track.x0 = i < 0 ? Infinity : track[i][0]; track.seen = track.length; }
    return { held, on: ease((f[0] - track.x0) / 0.12), dir: 1 };
  }
  const i = near(f[0] - 0.2), j = near(f[0] + 0.2), w = j > i ? (c[j] - c[i]) / (track[j][0] - track[i][0]) : 0;
  return { held, on: ease((Math.abs(w) - 1.2) / 1.6), dir: w < 0 ? -1 : 1 };
}

const ease = (x) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };
/** The arms after the release: they follow the hammer, then come down. { h: where the hands reach, k: how much (1 → 0) } or null.
 *  A thrower who turns goes on turning, the arms flung up over the head. */
export function followThrough(track, rel, t) {
  const s = rel ? t - rel.t : 9; if (s > 1.7 || s < 0) return null;
  const q = track[rel.i - 1], h = v3(q, F.h), turned = turningAt(track, q).on > 0.5, k = 1 - ease((s - (turned ? 0.55 : 0.3)) / (turned ? 1.1 : 1.3));
  if (!turned) { const L = Math.hypot(...rel.v) || 1, g = 0.16 * ease(s / 0.25); return { h: h.map((x, i) => x + (rel.v[i] / L) * g), k }; }
  const f = frameAt(track, t), a = f[F.y] - q[F.y], c = Math.cos(a), d = Math.sin(a), x = h[0] - q[F.e], z = h[2] - q[F.e + 2], top = Math.max(h[1], q[F.e + 1] + 0.52), up = ease(s / 0.32), n = 1 - 0.45 * up;
  return { h: [f[F.e] + n * (x * c + z * d), h[1] + (top - h[1]) * up, f[F.e + 2] + n * (z * c - x * d)], k };
}

/**
 * A thrower who throws by itself, as competitors do (after the 2004 Olympic final on film): it stands at the back of
 * the circle with its back to the field, swings the hammer twice round its head with the feet still, then turns three
 * times with it, going round on the left foot and moving across the circle with each turn. The hammer is low behind the
 * circle and high over the field. It is let go as it comes up at the side (about 90° from the back), so at the release
 * the thrower stands side-on, the left shoulder to the field, leaning back against the pull; the turn then carries the
 * body on to face the field, the arms up.
 *
 * The ball is given its path: a tilted circle, faster and faster, whose centre moves across the circle. The hands are
 * then where Newton's second law puts them: the wire's pull and the ball's weight together must give the ball its
 * acceleration a, so the wire lies along a − g, and the hands are a wire's length along it from the ball.
 * Angles: how far something has gone round, seen from above, anticlockwise from the back of the circle (+z) by +x.
 * letGo: the direction (radians, 0: the middle of the sector, + to the right) in which the ball is let go.
 */
const FOOT = 0.24;                                   // from the middle of the body to the left foot
const BACK = 0.6, FRONT = -0.6;                      // where the left foot starts and ends (z)
const mixA = (a, b, k) => a + (b - a) * k;
export function makeThrower({ letGo = 0, turns = 3, winds = 2, speed = 24.5 } = {}) {
  const TAU = 2 * Math.PI, S0 = Math.atan2(1.565, 0.243), X0 = TAU * winds;      // S: the ball's angle all told; the turns begin at X0
  const wrap = (d) => Math.atan2(Math.sin(d), Math.cos(d)), dir = (a) => [Math.sin(a), Math.cos(a)];
  const REST = 0.55, rest = [1.565, P.BALL_R, 0.243 + BACK], RT = 1.76;
  const o = { t: 0, S: S0, az: 0, c: [0, BACK], hist: [], after: null, hs: 0 };
  /** How fast the ball goes round (rad/s) at the angle S. */
  const W = (S) => { const q = ease((S - S0) / 3.4), x = Math.max(0, (S - X0) / (TAU * turns + Math.PI / 2)); return 1.5 + 4.9 * q + (speed / RT - 6.4) * Math.pow(Math.min(1.1, x), 0.8) * ease(x * 6); };
  /** Where the ball is at the angle S. */
  const ball = (S) => {
    const x = S - X0, w = ease((x + 1.2) / 3.2), k = ease((S - S0) / 2.6), n = Math.max(0, x / (TAU * turns));
    const R = mixA(1.50, RT, w), tilt = mixA(0.78, mixA(0.50, 0.685, Math.min(1, n)), w), y0 = mixA(1.60, 1.42, w), cz = mixA(BACK, FRONT, Math.min(1, ease(n * 0.96 + 0.02)));
    const q = [mixA(-0, FOOT, w) + R * Math.sin(S), y0 - R * Math.sin(tilt) * Math.cos(S), cz + R * Math.cos(tilt) * Math.cos(S)];
    return q.map((v, i) => mixA(rest[i], v, k));
  };
  const T = { head: [0, 1.65, BACK], yaw: Math.PI, pitch: -0.1, turns: true, step, done, after };
  /** The body round the left foot, which goes forward in the middle of each turn; the head back from the pull. */
  function stand(x, lean, pull) {
    const n = Math.max(0, Math.min(turns, x / TAU)), whole = Math.floor(n), z = mixA(BACK, FRONT, (whole + ease((n - whole - 0.22) / 0.42)) / turns), f = dir(o.az), left = [f[1], -f[0]];
    o.c = [FOOT - left[0] * FOOT, z + left[1] * -FOOT];
    T.head = [o.c[0] - pull[0] * lean, 1.65 - 0.4 * lean, o.c[1] - pull[1] * lean]; T.yaw = wrap(Math.PI + o.az);
  }
  /** The next dt seconds: moves the hammer s, returns where the hands are. */
  function step(s, dt) {
    o.t += dt;
    const go = (S, h) => { const n = 4; for (let i = 0; i < n; i++) { const k = W(S + (W(S) * h) / n / 2); S += (k * h) / n; } return S; };
    if (o.t > REST) o.S = go(o.S, dt);
    const h = 0.004, p = ball(o.S), p1 = ball(go(o.S, h)), p0 = ball(go(o.S, -h)), moving = o.t > REST ? 1 : 0;
    s.p = p; s.v = p.map((_, i) => (moving * (p1[i] - p0[i])) / (2 * h));
    const a = p.map((_, i) => (moving * (p1[i] - 2 * p[i] + p0[i])) / (h * h)); a[1] += P.G;
    // lifting it off the ground: from the handle lying there to where the pull has to be
    const La = Math.hypot(...a), u = a.map((v) => v / La), k = ease((o.t - REST - 0.1) / 1.0), up = ease(o.t / REST), lie = [-1.11, 0.02 + 1.05 * up, -0.44 + 0.35 * up], d = lie.map((v, i) => v / Math.hypot(...lie) * (1 - k) + u[i] * k), Ld = Math.hypot(...d);
    const hand = p.map((v, i) => v + (d[i] / Ld) * P.WIRE);
    // the chest keeps to the hands, the legs a little ahead of the hammer; in the swings the feet and hips stay
    const c0 = o.c, ha = Math.atan2(hand[0] - mixA(0, FOOT, ease((o.S - X0 + 1.2) / 3.2)), hand[2] - c0[1]), x = o.S - X0, g = 1.3;
    o.az = x <= 0 ? 0 : x < g ? (x * x) / (2 * g) : x - g / 2 + (g / 2 + 0.30) * ease((x - g) / 4.5);
    const w = ease(x / 2.5), pl = Math.hypot(d[0], d[2]) || 1; stand(x, 0.17 * w, [-d[0] / pl, -d[2] / pl]);
    return hand;
  }
  function done(s) { return o.S > X0 + TAU * turns + 0.3 && wrap(P.azimuth(s.v[0], s.v[2]) - letGo) < 0.0; }
  /** After the release: the turn goes on, slower and slower, past the field. */
  function after(dt) {
    if (!o.after) o.after = { t: 0, az: o.az, e: T.head.slice(), c: o.c.slice() };
    const q = o.after; q.t += dt; o.az = q.az + 2.3 * (1 - Math.exp(-q.t * 4.2)); stand(TAU * turns, 0, [0, 0]);
    const k = 1 - ease(q.t / 0.45), e = q.e;
    T.head = [T.head[0] + (e[0] - q.c[0]) * k, 1.65 - (1.65 - e[1]) * k, T.head[2] + (e[2] - q.c[1]) * k]; T.pitch = -0.1 + 0.4 * ease(q.t / 0.4) * (1 - ease((q.t - 1.5) / 1.5));
  }
  return T;
}
/** Put the hammer lying at the circle's middle where the thrower at the back picks it up. */
export function atTheBack(s) { s.p[2] += BACK; s.handle[2] += BACK; return s; }
/** A whole throw by that thrower, worked out at once: the same summary and record as a real one. */
export function simulateThrow(o = {}) {
  const T = makeThrower(o), s = atTheBack(P.restingHammer()), dt = 1 / 90, track = [], r3 = (x) => Math.round(x * 1000) / 1000;
  let h0 = s.handle.slice(), t = 0;
  const put = (st, h, mid = []) => track.push([r3(t), st, ...h.map(r3), ...s.p.map(r3), ...T.head.map(r3), r3(T.yaw), r3(T.pitch), ...mid.map(r3)]);
  put(0, h0);
  for (;;) { h0 = T.step(s, dt); t += dt; put(0, h0); if (T.done(s)) break; }
  const p = s.p.slice(), v = s.v.slice(); let hit = null; s.net = false;
  for (let i = 0; i < 4000 && !(hit && hit.kind === "ground"); i++) { hit = P.stepFlight(s, dt); T.after(dt); t += dt; put(1, s.p); }
  const m = P.measure(s.p, s.net);
  return { fmt: 2, turns: true, p, v, land: [s.p[0], s.p[2]], distance: +m.distance.toFixed(2), inSector: m.inSector, net: !!s.net, speed: +Math.hypot(...v).toFixed(2), frames: track.length, track };
}
