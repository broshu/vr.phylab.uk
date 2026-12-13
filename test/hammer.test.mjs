// Checks of the hammer-throw physics (public/hammer-physics.js). Run: node test/hammer.test.mjs
import * as H from "../public/hammer-physics.js";
let fails = 0;
const check = (ok, what, detail = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? "  (" + detail + ")" : ""}`); if (!ok) fails++; };
const deg = (r) => (r * 180) / Math.PI;

// 1. Swinging: the hammer is picked up from the ground and the hand goes round a small circle, keeping a little ahead
// of the ball as a person does when they twirl a ball on a string (they feel where it is). The hand's turning rate is
// limited to what an arm can do.
function swing({ handR = 0.3, lead = 1.2, height = 1.3, maxHz = 2.5, seconds = 6, fps = 72, ccw = 1 } = {}) {
  const s = H.restingHammer([handR, 0, 0]);
  const dt = 1 / fps, path = [], pulls = [], vels = [];
  let t = 0, ph = 0, prevHand = [handR, 0.3, 0], hz = 0;
  for (let i = 0; i < seconds * fps; i++) {
    t += dt;
    const ba = Math.atan2(s.p[2], s.p[0]);
    let d = ba + ccw * lead - ph;
    while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    const maxStep = 2 * Math.PI * maxHz * dt, step = Math.max(-maxStep, Math.min(maxStep, d));
    ph += step; hz = Math.abs(step) / dt / (2 * Math.PI);
    const h = [handR * Math.cos(ph), Math.min(height, 0.3 + t * 2), handR * Math.sin(ph)];
    pulls.push(H.stepSwing(s, prevHand, h, dt));
    prevHand = h;
    path.push([s.p[0], s.p[2]]); vels.push(Math.atan2(s.v[2], s.v[0]));
  }
  return { s, path, pulls, vels, hand: prevHand, w: 2 * Math.PI * hz };
}
const A = swing();
const speed = Math.hypot(A.s.v[0], A.s.v[2]);
const c = H.fitCircle(H.lastTurn(A.path));
check(c && c.r > 0.9 && c.r < 1.6, "the ball goes round a big circle round the hand", c && `radius ${c.r.toFixed(2)} m`);
check(Math.hypot(c.cx, c.cz) < 0.35, "centred near the hand's circle", c && `centre (${c.cx.toFixed(2)}, ${c.cz.toFixed(2)})`);
const wv = speed / c.r;
check(Math.abs(wv - A.w) / A.w < 0.15, "it turns at the hand's rate", `ball ${wv.toFixed(2)} rad/s, hand ${A.w.toFixed(2)} rad/s, speed ${speed.toFixed(1)} m/s`);
const dHand = Math.hypot(A.s.p[0] - A.hand[0], A.s.p[1] - A.hand[1], A.s.p[2] - A.hand[2]);
check(Math.abs(dHand - H.WIRE) < 1e-6, "the wire is taut and keeps its length", `${dHand.toFixed(4)} m`);
const meanPull = A.pulls.slice(-72).reduce((a, b) => a + b, 0) / 72;
const expect = (H.MASS * speed * speed) / c.r;
check(Math.abs(meanPull - expect) / expect < 0.35, "the pull is about m v²/r (plus the weight)", `${meanPull.toFixed(0)} N vs m v²/r = ${expect.toFixed(0)} N`);

// 2. The velocity is always along the path (the tangent of the path at that point), and once the ball goes round
// steadily (fast), the path is a circle and the velocity is at right angles to its radius. While it is still
// speeding up, the path is a spiral, so the angle to the radius of the fitted circle can be further from 90°.
let worst = 0, worstPath = 0, steady = 0;
for (const fps of [72, 90]) for (const [handR, lead, maxHz] of [[0.3, 1.2, 2.5], [0.4, 1.0, 2], [0.25, 1.5, 2.5]]) for (const ccw of [1, -1]) for (const seconds of [4, 5.3, 6.7]) {
  const B = swing({ handR, lead, maxHz, fps, ccw, seconds });
  const n = B.path.length, a = B.path[n - 2], b = B.path[n - 1];
  // the step between the last two frames points along the path halfway through that step: compare it with the
  // mean of the velocity's directions at its two ends
  const chord = Math.atan2(b[1] - a[1], b[0] - a[0]);
  let half = B.vels[n - 1] - B.vels[n - 2]; if (half > Math.PI) half -= 2 * Math.PI; else if (half < -Math.PI) half += 2 * Math.PI;
  const vel = B.vels[n - 2] + half / 2;
  let dd = Math.abs(chord - vel); if (dd > Math.PI) dd = 2 * Math.PI - dd;
  worstPath = Math.max(worstPath, deg(dd));
  if (Math.hypot(B.s.v[0], B.s.v[2]) < 16) continue;
  steady++;
  const g = H.releaseGeometry(B.path, B.s.p, B.s.v);
  worst = Math.max(worst, Math.abs(g.angle - 90));
}
check(worstPath < 3, "the velocity is along the path (seen from above)", `worst ${worstPath.toFixed(2)}° from the direction of the last step of the path`);
check(steady > 20 && worst < 6, "going round steadily, the velocity is at right angles to the radius", `${steady} cases, worst ${worst.toFixed(1)}° off 90°`);

// 3. After the release: a projectile. Landing distance matches the formula; seen from above, a straight line along v.
for (const [v, a, h] of [[20, 35, 1.4], [27, 42, 1.8], [12, 10, 1.0], [8, -5, 1.6]]) {
  const ar = (a * Math.PI) / 180, az = 0.2;
  const p0 = [0.5, h + H.BALL_R, -0.3], v0 = [v * Math.cos(ar) * Math.sin(az), v * Math.sin(ar), -v * Math.cos(ar) * Math.cos(az)];
  const f = H.simulateFlight(p0, v0);
  const d = Math.hypot(f.land[0] - p0[0], f.land[2] - p0[2]), want = H.rangeFormula(v, ar, h);
  check(Math.abs(d - want) < 1e-6 * Math.max(1, want), `range ${v} m/s at ${a}° from ${h} m`, `${d.toFixed(3)} m, formula ${want.toFixed(3)} m`);
  let off = 0;
  const ux = v0[0] / Math.hypot(v0[0], v0[2]), uz = v0[2] / Math.hypot(v0[0], v0[2]);
  for (const q of f.path) off = Math.max(off, Math.abs((q[0] - p0[0]) * uz - (q[2] - p0[2]) * ux));
  check(off < 1e-9, "  seen from above it goes in a straight line along the release velocity", `largest side step ${off.toExponential(1)} m`);
}

// 4. A full throw: swing, let go at some moment, fly. Release direction = tangent; ground track straight along it.
{
  const B = swing({ seconds: 5 });
  const g = H.releaseGeometry(B.path, B.s.p, B.s.v);
  const f = H.simulateFlight(B.s.p, B.s.v);
  const m = H.measure(f.land, f.net);
  check(Math.abs(g.angle - 90) < 6, "a full throw leaves along the tangent", `angle to the radius ${g.angle.toFixed(1)}°, ${f.net ? "hit the net" : "landed " + m.distance.toFixed(1) + " m"}`);
}

// 5. Circle fit, measuring, the sector and the net.
{
  const pts = []; for (let i = 0; i < 40; i++) { const a = i * 0.16; pts.push([2 + 1.3 * Math.cos(a) + 0.01 * Math.sin(7 * i), -1 + 1.3 * Math.sin(a)]); }
  const f = H.fitCircle(pts);
  check(Math.abs(f.cx - 2) < 0.02 && Math.abs(f.cz + 1) < 0.02 && Math.abs(f.r - 1.3) < 0.02, "circle fit", `(${f.cx.toFixed(3)}, ${f.cz.toFixed(3)}) r ${f.r.toFixed(3)}`);
  const m1 = H.measure([0, 0, -50]);
  check(Math.abs(m1.distance - (50 - H.CIRCLE_R)) < 1e-9 && m1.inSector, "distance from the inside edge of the circle", `${m1.distance.toFixed(4)} m`);
  const edge = H.SECTOR_HALF;
  check(H.measure([30 * Math.sin(edge - 0.001), 0, -30 * Math.cos(edge - 0.001)]).inSector, "just inside the sector line counts");
  check(!H.measure([30 * Math.sin(edge + 0.001), 0, -30 * Math.cos(edge + 0.001)]).inSector, "just outside does not");
  check(Math.abs(deg(2 * H.SECTOR_HALF) - 34.92) < 1e-9, "sector 34.92°");
  const side = H.simulateFlight([0, 1.5, 0], [20, 5, 0]);
  check(side.net && Math.hypot(side.land[0], side.land[2]) < H.CAGE_R, "a throw to the side hits the net and drops inside it");
  const front = H.simulateFlight([0, 1.5, 0], [0, 15, -20]);
  check(!front.net, "a throw through the open front is not stopped");
  const over = H.simulateFlight([0, 1.5, 0], [18, 30, 0]);
  check(!over.net, "a very high throw goes over the net (7 m)");
}

// ---- a tilted swing (low behind, high in front, as real throwers do): the hand of the preview's Demo throw ----
{
  const dt = 1 / 72, results = [];
  for (const tilt of [0.15, 0.2, 0.25, 0.3]) for (const until of [3.5, 4, 4.5, 5, 5.5]) {
    const s = H.restingHammer(), d = { t: 0, ph: 0 };
    let prev = [s.handle[0], 0.02, s.handle[2]];
    const path = [];
    for (;;) {
      d.t += dt;
      const ba = Math.atan2(s.p[2], s.p[0]);
      let e = ba + 1.2 - d.ph; while (e > Math.PI) e -= 2 * Math.PI; while (e < -Math.PI) e += 2 * Math.PI;
      const max = 2 * Math.PI * 2.4 * dt; d.ph += Math.max(-max, Math.min(max, e));
      const lift = Math.min(1, d.t / 0.6);
      const h = [0.3 * Math.cos(d.ph) * lift + s.handle[0] * (1 - lift), 0.02 + (1.28 - tilt * Math.sin(d.ph)) * lift, 0.3 * Math.sin(d.ph) * lift + s.handle[2] * (1 - lift)];
      H.stepSwing(s, prev, h, dt); prev = h; path.push(s.p.slice());
      if (d.t > until && Math.abs(H.azimuth(s.v[0], s.v[2])) < 0.12) break;
    }
    const g = H.releaseGeometry3D(path, s.p, s.v), fl = H.simulateFlight(s.p, s.v), m = H.measure(fl.land, fl.net);
    results.push({ angle: g.angle, top: g.topAngle, tilt: g.tilt, dist: fl.net ? 0 : m.distance, speed: Math.hypot(...s.v) });
  }
  if (process.env.SHOW) console.table(results.map((r) => ({ angle: +r.angle.toFixed(1), top: +r.top.toFixed(1), tilt: +r.tilt.toFixed(0), dist: +r.dist.toFixed(1), speed: +r.speed.toFixed(1) })));
  const worst3 = Math.max(...results.map((r) => Math.abs(r.angle - 90))), worstTop = Math.max(...results.map((r) => Math.abs(r.top - 90)));
  const offs = results.map((r) => Math.abs(r.angle - 90)).sort((a, b) => a - b), median = offs[offs.length >> 1];
  // not exactly 90°: while the ball still speeds up its circle grows, so it spirals out a little
  check(median < 3 && worst3 < 9, "tilted swing: radius and velocity about 90° in the plane of the circle", `${results.length} throws, median ${median.toFixed(1)}° off, worst ${worst3.toFixed(1)}° (seen from above up to ${worstTop.toFixed(1)}° off)`);
  const far = results.filter((r) => r.dist > 35).length;
  check(far >= results.length / 2, "a tilted swing throws real distances", `${far} of ${results.length} beyond 35 m, longest ${Math.max(...results.map((r) => r.dist)).toFixed(1)} m, tilt of the circle ${Math.min(...results.map((r) => r.tilt)).toFixed(0)}° to ${Math.max(...results.map((r) => r.tilt)).toFixed(0)}°`);
}

console.log(fails ? `\n${fails} check(s) failed` : "\nall checks passed");
process.exit(fails ? 1 : 0);
