// vr.phylab.uk — Hammer throw: the physics (no three.js, so it can be tested on its own: node test/hammer.test.mjs).
//
// Coordinates: the throwing circle's frame. The origin is the centre of the circle on the ground, y is up, and the
// landing sector opens towards −z (the thrower's forward direction when the scene was placed). Units: metres, seconds.
//
// While the trigger is held, the handle is in the hand and the ball hangs on a wire of fixed length: the wire can pull
// the ball but never push it (it goes slack). Moving the hand in a small circle pulls the ball round in a big circle.
// When the trigger is let go, nothing pulls the ball any more: from then on only gravity acts (no air resistance), so
// the ball leaves along the direction it was moving at that instant (the tangent to its path) and flies as a projectile.
// Seen from above, a projectile moves in a straight line, so the top view shows the flight going straight off along
// the tangent.

export const G = 9.81;                       // m/s²
export const BALL_R = 0.06;                  // radius of the ball (a 7.26 kg hammer is 110–130 mm across)
export const MASS = 7.26;                    // kg (only used for the pull felt in the hand)
export const WIRE = 1.2;                     // hand (grip) to the centre of the ball; a real hammer is at most 1.215 m long
export const CIRCLE_R = 1.0675;              // the throwing circle is 2.135 m across
export const SECTOR_HALF = (34.92 / 2) * Math.PI / 180; // the landing sector is 34.92° wide
export const CAGE_R = 3.5;                   // the net round the circle, 3.5 m from its centre
export const CAGE_H = 7;                     // and 7 m high
export const CAGE_OPEN = (45 * Math.PI) / 180; // the open front of the net, ±45° about the sector's middle

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

/** Direction round the circle, seen from above: 0 = the middle of the sector (−z), positive to the right (+x). */
export const azimuth = (x, z) => Math.atan2(x, -z);

/** A new hammer lying on the ground: the handle at `handle`, the ball a wire's length away in direction `dir` (x, z). */
export function restingHammer(handle = [0.45, 0, -0.2], dir = [0.93, 0.37]) {
  const k = Math.hypot(dir[0], dir[1]);
  return {
    p: [handle[0] + (WIRE * dir[0]) / k, BALL_R, handle[2] + (WIRE * dir[1]) / k],
    v: [0, 0, 0],
    handle: [handle[0], 0.02, handle[2]],
  };
}

/**
 * Swinging: the hand moves from h0 to h1 during dt; the ball (s.p, s.v) is moved in n small steps.
 * Each step: gravity, then the wire (if the ball is further than WIRE from the hand, it is pulled back onto the
 * sphere of radius WIRE round the hand), then the ground. The new velocity is the change of position over the step.
 * Returns the mean pull of the wire in newtons (0 when slack), for the controller's vibration.
 */
export function stepSwing(s, h0, h1, dt, n = 12, out = null) {
  const ds = dt / n;
  let pull = 0;
  for (let i = 1; i <= n; i++) {
    const f = i / n, h = [h0[0] + (h1[0] - h0[0]) * f, h0[1] + (h1[1] - h0[1]) * f, h0[2] + (h1[2] - h0[2]) * f];
    const prev = s.p.slice();
    s.v[1] -= G * ds;
    for (let k = 0; k < 3; k++) s.p[k] += s.v[k] * ds;
    const d = sub(s.p, h), L = len(d);
    if (L > WIRE) {
      for (let k = 0; k < 3; k++) s.p[k] = h[k] + (d[k] * WIRE) / L;
      pull += (MASS * (L - WIRE)) / (ds * ds);
    }
    let ground = false;
    if (s.p[1] < BALL_R) { s.p[1] = BALL_R; ground = true; }
    for (let k = 0; k < 3; k++) s.v[k] = (s.p[k] - prev[k]) / ds;
    if (ground) { const fr = Math.max(0, 1 - 0.8 * ds); s.v[0] *= fr; s.v[2] *= fr; } // dragged over the concrete
    if (out && i % 3 === 0) out.push(s.p[0], s.p[1], s.p[2]);   // the ball four times a frame (for the big screen's line)
  }
  return pull / n;
}

/**
 * Free flight after the release: gravity only. Moves s.p, s.v by dt (in n steps, exactly for constant gravity)
 * and checks the net and the ground. Returns null while flying, or { kind: "net" | "ground", p } when something
 * was hit in this step (for "ground", p is the point where the ball's centre came down to BALL_R).
 * After hitting the net, the ball drops straight down from the net (s.v horizontal set to 0) and keeps flying.
 */
export function stepFlight(s, dt, n = 4) {
  const ds = dt / n;
  for (let i = 0; i < n; i++) {
    const p0 = s.p.slice(), v0 = s.v.slice();
    s.p = [p0[0] + v0[0] * ds, p0[1] + v0[1] * ds - 0.5 * G * ds * ds, p0[2] + v0[2] * ds];
    s.v = [v0[0], v0[1] - G * ds, v0[2]];
    // the net: crossing radius CAGE_R outside the open front, below its top
    const r0 = Math.hypot(p0[0], p0[2]), r1 = Math.hypot(s.p[0], s.p[2]);
    if (!s.net && r0 < CAGE_R && r1 >= CAGE_R) {
      const f = (CAGE_R - r0) / (r1 - r0), x = p0[0] + (s.p[0] - p0[0]) * f, z = p0[2] + (s.p[2] - p0[2]) * f;
      const y = p0[1] + (s.p[1] - p0[1]) * f;
      if (Math.abs(azimuth(x, z)) > CAGE_OPEN && y < CAGE_H) {
        const k = (CAGE_R - 0.1) / CAGE_R;
        s.p = [x * k, y, z * k]; s.v = [0, Math.min(0, v0[1]), 0]; s.net = true;
        return { kind: "net", p: s.p.slice() };
      }
    }
    if (s.p[1] <= BALL_R) {
      // where between p0 and p did the centre come down to BALL_R? (solve the parabola for the exact time)
      const a = -0.5 * G, b = v0[1], c = p0[1] - BALL_R;
      const disc = b * b - 4 * a * c, t = disc >= 0 ? (-b - Math.sqrt(disc)) / (2 * a) : ds;
      const tt = Math.min(Math.max(t, 0), ds);
      s.p = [p0[0] + v0[0] * tt, BALL_R, p0[2] + v0[2] * tt];
      s.v = [0, 0, 0];
      return { kind: "ground", p: s.p.slice() };
    }
  }
  return null;
}

/** Fly from p0 with velocity v0 until the ball lands; the whole path (every dt) and the landing. For tests and previews. */
export function simulateFlight(p0, v0, dt = 1 / 120) {
  const s = { p: p0.slice(), v: v0.slice() }, path = [p0.slice()];
  let hit = null, net = false;
  for (let i = 0; i < 20000 && !(hit && hit.kind === "ground"); i++) {
    hit = stepFlight(s, dt);
    if (hit && hit.kind === "net") net = true;
    path.push(s.p.slice());
  }
  return { path, land: hit ? hit.p : s.p, net };
}

/**
 * The measured result of a throw that landed at p (x, z): the distance is measured from the mark to the inside edge
 * of the circle, along the line to the circle's centre; it counts only inside the sector.
 */
export function measure(p, net = false) {
  const r = Math.hypot(p[0], p[2]), az = azimuth(p[0], p[2]);
  const inSector = !net && Math.abs(az) <= SECTOR_HALF && r > CIRCLE_R;
  return { distance: Math.max(0, r - CIRCLE_R), inSector, azimuth: az };
}

/** Range on level ground of a projectile launched at speed v, angle a above horizontal, from height h above landing. */
export function rangeFormula(v, a, h) {
  const vx = v * Math.cos(a), vy = v * Math.sin(a);
  return (vx * (vy + Math.sqrt(vy * vy + 2 * G * h))) / G;
}

/**
 * The best circle through points [x, z] (least squares, Kåsa's method): { cx, cz, r } or null.
 * Used on the ball's path seen from above, over its last turn before the release.
 */
export function fitCircle(pts) {
  const n = pts.length;
  if (n < 6) return null;
  let mx = 0, mz = 0;
  for (const [x, z] of pts) { mx += x; mz += z; }
  mx /= n; mz /= n;
  let suu = 0, suv = 0, svv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const [x, z] of pts) {
    const u = x - mx, v = z - mz;
    suu += u * u; suv += u * v; svv += v * v;
    suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-12) return null;
  const b1 = 0.5 * (suuu + suvv), b2 = 0.5 * (svvv + svuu);
  const uc = (b1 * svv - b2 * suv) / det, vc = (suu * b2 - suv * b1) / det;
  const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / n);
  return { cx: uc + mx, cz: vc + mz, r };
}

/**
 * The points of the last full turn of a path seen from above (newest last): walk back from the newest point,
 * adding up the angle turned round the path's mean centre, until it reaches 360°. Fewer if the path is shorter.
 */
export function lastTurn(pts) {
  if (pts.length < 3) return pts.slice();
  let mx = 0, mz = 0;
  for (const [x, z] of pts) { mx += x; mz += z; }
  mx /= pts.length; mz /= pts.length;
  let turned = 0, i = pts.length - 1;
  for (; i > 0 && Math.abs(turned) < 2 * Math.PI; i--) {
    const a1 = Math.atan2(pts[i][1] - mz, pts[i][0] - mx), a0 = Math.atan2(pts[i - 1][1] - mz, pts[i - 1][0] - mx);
    let d = a1 - a0;
    if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
    turned += d;
  }
  return pts.slice(i);
}

/**
 * What the big screen shows at the release: the circle of the last turn, and the angle between the radius (centre to
 * the ball) and the velocity, seen from above. ~90° when the ball was going round a circle.
 */
export function releaseGeometry(path, p, v) {
  const turn = lastTurn(path);
  const c = fitCircle(turn);
  if (!c) return { circle: null, angle: null };
  const rx = p[0] - c.cx, rz = p[2] - c.cz, vh = Math.hypot(v[0], v[2]);
  const cos = (rx * v[0] + rz * v[2]) / (Math.hypot(rx, rz) * vh || 1);
  return { circle: c, angle: (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI };
}

/** Eigenvectors of a symmetric 3×3 matrix (Jacobi): { values, vectors } with vectors[k] the k-th eigenvector. */
function eigen3(A) {
  const a = A.map((r) => r.slice()), V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 30; sweep++) {
    let off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]);
    if (off < 1e-14) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-18) continue;
      const th = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]), c = Math.cos(th), s = Math.sin(th);
      for (let k = 0; k < 3; k++) { const kp = a[k][p], kq = a[k][q]; a[k][p] = c * kp - s * kq; a[k][q] = s * kp + c * kq; }
      for (let k = 0; k < 3; k++) { const pk = a[p][k], qk = a[q][k]; a[p][k] = c * pk - s * qk; a[q][k] = s * pk + c * qk; }
      for (let k = 0; k < 3; k++) { const kp = V[k][p], kq = V[k][q]; V[k][p] = c * kp - s * kq; V[k][q] = s * kp + c * kq; }
    }
  }
  return { values: [a[0][0], a[1][1], a[2][2]], vectors: [0, 1, 2].map((k) => [V[0][k], V[1][k], V[2][k]]) };
}

/**
 * The circle the ball went round, in space: the best plane through points [x, y, z], then the best circle in that
 * plane. { c: centre [x, y, z], n: normal, u, w: two directions in the plane, r } or null.
 * The swing is often tilted (low behind, high in front, as real throwers do), so seen from above the path is an
 * ellipse; the radius and the velocity are at 90° in the plane of the circle, not always in the top view.
 */
export function fitCircle3D(pts) {
  const n = pts.length;
  if (n < 6) return null;
  const m = [0, 0, 0];
  for (const q of pts) for (let k = 0; k < 3; k++) m[k] += q[k] / n;
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const q of pts) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += (q[i] - m[i]) * (q[j] - m[j]);
  const { values, vectors } = eigen3(C);
  const order = [0, 1, 2].sort((i, j) => values[i] - values[j]);
  let nrm = vectors[order[0]];
  if (nrm[1] < 0) nrm = nrm.map((x) => -x);           // the normal points up
  const u = vectors[order[2]], w = cross(nrm, u);
  const flat = pts.map((q) => { const d = [q[0] - m[0], q[1] - m[1], q[2] - m[2]]; return [dot(d, u), dot(d, w)]; });
  const c2 = fitCircle(flat);
  if (!c2) return null;
  const c = [0, 1, 2].map((k) => m[k] + c2.cx * u[k] + c2.cz * w[k]);
  return { c, n: nrm, u, w, r: c2.r };
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The points of the last full turn of a path [x, y, z] (by its top view). */
export function lastTurn3D(pts) {
  const turn = lastTurn(pts.map((q) => [q[0], q[2]]));
  return pts.slice(pts.length - turn.length);
}

/**
 * What the big screen shows at the release, from the ball's path [x, y, z] over the last seconds: the circle of the
 * last turn (in space), how far it is tilted from flat, and the angle between the radius (centre to ball) and the
 * velocity, in the plane of the circle (about 90° when the ball was going round). Also the same angle seen from above.
 */
export function releaseGeometry3D(path, p, v) {
  const turn = lastTurn3D(path);
  const c = fitCircle3D(turn);
  if (!c) return { circle: null, angle: null, tilt: null, topAngle: null };
  const r = [p[0] - c.c[0], p[1] - c.c[1], p[2] - c.c[2]];
  const rIn = [dot(r, c.u), dot(r, c.w)], vIn = [dot(v, c.u), dot(v, c.w)];
  const cos = (rIn[0] * vIn[0] + rIn[1] * vIn[1]) / (Math.hypot(...rIn) * Math.hypot(...vIn) || 1);
  const deg = (x) => (Math.acos(Math.max(-1, Math.min(1, x))) * 180) / Math.PI;
  const top = (r[0] * v[0] + r[2] * v[2]) / (Math.hypot(r[0], r[2]) * Math.hypot(v[0], v[2]) || 1);
  return { circle: c, turn, angle: deg(cos), tilt: deg(c.n[1]), topAngle: deg(top) };
}
