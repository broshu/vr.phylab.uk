// vr.phylab.uk — Hammer throw: the stadium and the hammer (three.js), shared by the headset page (/hammer/) and the
// big screen (/hammer/screen/), so both show the same place.
//
// Everything is built in the throwing circle's frame (see hammer-physics.js): the centre of the circle is the origin,
// the landing sector opens towards −z. The circle stands in the infield near one end of a standard 400 m track, so the
// sector runs down the length of the field. Real sizes throughout.
import * as THREE from "/vendor/three/three.min.js";
import { CIRCLE_R, SECTOR_HALF, CAGE_R, CAGE_H, CAGE_OPEN, BALL_R } from "/hammer-physics.js";

let TEX = "/hammer/textures/";
/** Use the smaller copies of the pictures (hammer/textures/screen/: about 450 KB in all instead of 3.5 MB), for the
 *  big screen, which is often on a slow school network. Call before building anything. */
export function useSmallTextures() { TEX = "/hammer/textures/screen/"; }
let PLAIN = false;
/** No pictures at all: every surface in its plain colour (the big screen's Lite mode, for the slowest networks). */
export function usePlainColours() { PLAIN = true; }
// a standard 400 m track: two straights of 84.39 m, bends of radius 36.5 m (to the inside edge), 8 lanes of 1.22 m
export const TRACK = { straight: 84.39, r: 36.5, lanes: 8, lane: 1.22 };
export const TRACK_Z = -38;              // the centre of the track, from the centre of the circle
const ROWS_START = TRACK.r + TRACK.lanes * TRACK.lane + 7; // the front of the stands, from the track's centre line
const SKY = "sky.jpg";                   // a sky picture that wraps left to right (null: a painted gradient)

const loader = new THREE.TextureLoader();
const cache = new Map();
/** A texture from /hammer/textures/, repeating every `tile` metres (for planar ground UVs in metres), or `rep` times
 *  across the surface. Gives { t, ready }: ready settles when the picture has arrived, or fails if it can't. */
function tex(name, { tile = 1, repeat = true, rep = null, srgb = true, aniso = 8 } = {}) {
  const key = `${name}|${tile}|${rep}`;
  if (cache.has(key)) return cache.get(key);
  let t;
  const ready = new Promise((ok, no) => { t = loader.load(TEX + name, ok, undefined, no); });
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat || rep) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...(rep || [1 / tile, 1 / tile])); }
  t.anisotropy = aniso;
  ready.catch((e) => console.warn(`hammer: ${name} didn't load, so its surface stays a plain colour`, e));
  const out = { t, ready };
  cache.set(key, out);
  return out;
}
/**
 * Put a picture on a material. Until the picture has arrived (and for good if it can't, or in plain mode) the
 * material shows its own colour, which is set to the picture's average colour, so a slow or failed picture never
 * leaves a surface black. When the picture arrives the material takes it and its real tint (`tint`), and `then` runs.
 */
function paint(mat, name, opts = {}, { tint = 0xffffff, then = null } = {}) {
  if (PLAIN) return mat;
  const { t, ready } = tex(name, opts);
  ready.then(() => { mat.map = t; mat.color.set(tint); if (then) then(mat); mat.needsUpdate = true; }, () => {});
  return mat;
}
// the average colour of each picture (times its tint), shown while it loads, if it can't load, and in plain mode
const FLAT = {
  grass: 0x456028, track: 0x9a4e3f, concrete: 0x6d6c68, concreteTop: 0xb8b5ae, concreteHead: 0x989691,
  innerTop: 0x6e6c68, inner: 0x595855, stands: 0x727678, crowd: 0x685754, ball: 0x3a3e44, grip: 0x1e1e1e, wire: 0x666765,
};

/** The outline of the track at distance r from its centre line (a rectangle with two half circles), as a Shape in (x, z'). */
function stadiumPath(r, shape = new THREE.Shape()) {
  const h = TRACK.straight / 2;
  // shape coordinates: x, and y = −(z − TRACK_Z) (the shape is laid flat by turning it −90° about x)
  shape.moveTo(r, -h);
  shape.lineTo(r, h);
  shape.absarc(0, h, r, 0, Math.PI, false);
  shape.lineTo(-r, -h);
  shape.absarc(0, -h, r, Math.PI, 2 * Math.PI, false);
  return shape;
}
function flatShape(shape, mat, y, segs = 96) {
  const g = new THREE.ShapeGeometry(shape, segs);
  const m = new THREE.Mesh(g, mat);
  m.rotation.x = -Math.PI / 2; m.position.set(0, y, TRACK_Z);
  return m;
}
function ringShape(r0, r1) {
  const s = stadiumPath(r1), hole = stadiumPath(r0, new THREE.Path());
  s.holes.push(hole);
  return s;
}
/** A point on the stadium outline at distance r from the centre line, at parameter t ∈ [0, 1) round it. */
function stadiumPoint(r, t) {
  const h = TRACK.straight / 2, arc = Math.PI * r, L = 4 * h + 2 * arc;
  let s = ((t % 1) + 1) % 1 * L;
  if (s < 2 * h) return [r, TRACK_Z - (s - h), 1, 0];                         // +x straight (x, z, normal x, z)
  s -= 2 * h;
  if (s < arc) { const a = s / r; return [r * Math.cos(a), TRACK_Z - h - r * Math.sin(a), Math.cos(a), -Math.sin(a)]; }
  s -= arc;
  if (s < 2 * h) return [-r, TRACK_Z - h + s, -1, 0];
  s -= 2 * h;
  const a = Math.PI + s / r;
  return [r * Math.cos(a), TRACK_Z + h - r * Math.sin(a), Math.cos(a), -Math.sin(a)];
}
const perimeter = (r) => 2 * TRACK.straight + 2 * Math.PI * r;

/** A band round the stadium: from (r0, y0) to (r1, y1) in each cross-section, t from t0 to t1; UVs in metres. */
function band(r0, y0, r1, y1, mat, { t0 = 0, t1 = 1, n = 240, tileU = 10, tileV = 10 } = {}) {
  const pos = [], uv = [], idx = [], slope = Math.hypot(r1 - r0, y1 - y0), L = perimeter((r0 + r1) / 2);
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((t1 - t0) * i) / n;
    const a = stadiumPoint(r0, t), b = stadiumPoint(r1, t);
    pos.push(a[0], y0, a[1], b[0], y1, b[1]);
    const u = (t * L) / tileU;
    uv.push(u, 0, u, slope / tileV);
    if (i < n) { const k = 2 * i; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

/** A sign with a number, standing on the grass and facing the circle. */
function numberSign(text) {
  const cv = document.createElement("canvas"); cv.width = 256; cv.height = 160;
  const g = cv.getContext("2d");
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, 256, 160);
  g.strokeStyle = "#c9ccd2"; g.lineWidth = 8; g.strokeRect(4, 4, 248, 152);
  g.fillStyle = "#1a2030"; g.font = "700 104px Arial, Helvetica, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(text, 128, 86);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.625), new THREE.MeshBasicMaterial({ map: t }));
  m.position.y = 0.42; m.rotation.x = -0.25;
  const back = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.625), new THREE.MeshLambertMaterial({ color: 0xdfe2e6 }));
  back.rotation.y = Math.PI; m.add(back);
  const s = new THREE.Group(); s.add(m);
  return s;
}

/**
 * The stadium, in the circle's frame. opts.top: built for the top view (no sky dome, no roofs over the stands).
 * Returns { group }.
 */
export function buildStadium({ top = false } = {}) {
  const group = new THREE.Group();
  const lam = (o) => new THREE.MeshLambertMaterial(o);
  const decal = (o) => lam({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, ...o });

  // sky: a big dome with a painted gradient (or a picture, when there is one), and a grey ground far out
  if (!top) {
    const skyGeo = new THREE.SphereGeometry(900, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2 + 0.05);
    // the painted gradient first; the picture (when there is one) takes its place once it has arrived
    const col = [], p = skyGeo.attributes.position, c = new THREE.Color();
    const zen = new THREE.Color(0x3f78c2), hor = new THREE.Color(0xd5e6f5);
    for (let i = 0; i < p.count; i++) { const e = Math.max(0, p.getY(i) / 900); c.copy(hor).lerp(zen, Math.pow(e, 0.55)); col.push(c.r, c.g, c.b); }
    skyGeo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false }));
    sky.position.z = TRACK_Z; sky.renderOrder = -10; group.add(sky);
    if (SKY && !PLAIN) {
      const { t, ready } = tex(SKY, { repeat: false, rep: [2, 1] });   // top of the picture at the top of the dome, its bottom at the rim
      t.wrapT = THREE.ClampToEdgeWrapping;
      ready.then(() => { sky.material = new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide, fog: false, depthWrite: false }); }, () => {});
    }
  }
  const far = new THREE.Mesh(new THREE.CircleGeometry(800, 64), lam({ color: 0x8d9096 }));
  far.rotation.x = -Math.PI / 2; far.position.set(0, -0.05, TRACK_Z); group.add(far);

  // the infield: grass, with mowing stripes across the field (darker every other 8 m)
  // (the big screen's top view, close up, gets the sharper grass and concrete pictures made for looking straight down)
  const grass = flatShape(stadiumPath(TRACK.r), top ? paint(lam({ color: FLAT.grass }), "grass_top.jpg", { tile: 4 }) : paint(lam({ color: FLAT.grass }), "grass.jpg", { tile: 5 }), 0);
  group.add(grass);
  const stripes = new THREE.Group(), stripeMat = decal({ color: 0x000000, transparent: true, opacity: 0.07, depthWrite: false });
  for (let z = -TRACK.straight / 2 - 8; z < TRACK.straight / 2 + 8; z += 16) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(64, 8), stripeMat);
    s.rotation.x = -Math.PI / 2; s.position.set(0, 0.004, TRACK_Z + z + 4); stripes.add(s);
  }
  group.add(stripes);

  // the track, its lane lines, and the concrete round it
  const outer = TRACK.r + TRACK.lanes * TRACK.lane;
  group.add(flatShape(ringShape(TRACK.r, outer), paint(decal({ color: FLAT.track }), "track.jpg", { tile: 3 }), 0.006));
  const lineMat = decal({ color: 0xf4f4f0, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  for (let i = 0; i <= TRACK.lanes; i++) {
    const r = TRACK.r + i * TRACK.lane;
    group.add(flatShape(ringShape(r - 0.025, r + 0.025), lineMat, 0.01, 128));
  }
  group.add(flatShape(ringShape(outer, ROWS_START), paint(decal({ color: FLAT.concrete }), "concrete.jpg", { tile: 4 }, { tint: 0xb8b8b8 }), 0.006));

  // the stands all the way round: a 2 m wall at the front, then rows of seats rising to 20 m; people on the main stand
  const wall = band(ROWS_START, 0, ROWS_START, 2.2, lam({ color: 0x6e737c, side: THREE.DoubleSide }), { tileU: 4, tileV: 4 });
  group.add(wall);
  const rows = [ROWS_START, 2.2, ROWS_START + 30, 20];
  const main = [0.02, 0.12];             // the +x straight: people sitting there
  group.add(band(...rows, paint(lam({ color: FLAT.stands, side: THREE.DoubleSide }), "stands.jpg", { tile: 1, aniso: 4 }), { t0: main[1], t1: 1 + main[0], n: 300, tileU: 16, tileV: 9 }));
  group.add(band(...rows, paint(lam({ color: FLAT.crowd, side: THREE.DoubleSide }), "crowd.jpg", { tile: 1, aniso: 4 }), { t0: main[0], t1: main[1], n: 60, tileU: 14, tileV: 7.9 }));
  group.add(band(ROWS_START + 30, 20, ROWS_START + 30, 23, lam({ color: 0x5d626b, side: THREE.DoubleSide }), { tileU: 4, tileV: 4 }));
  if (!top) {
    // roofs over the two straights
    const roofMat = lam({ color: 0xdfe3e8, side: THREE.DoubleSide });
    for (const side of [1, -1]) {
      const roof = new THREE.Mesh(new THREE.BoxGeometry(24, 0.5, TRACK.straight + 30), roofMat);
      roof.position.set(side * (ROWS_START + 20), 27, TRACK_Z); roof.rotation.z = side * -0.12; group.add(roof);
    }
  }
  // four floodlight masts
  const mastMat = lam({ color: 0x9aa0a8 }), lampMat = new THREE.MeshBasicMaterial({ color: 0xfffbe8 });
  for (const sx of [1, -1]) for (const sz of [1, -1]) {
    const x = sx * (ROWS_START + 34), z = TRACK_Z + sz * (TRACK.straight / 2 + 30);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1, 45, 10), mastMat); mast.position.set(x, 22.5, z); group.add(mast);
    const head = new THREE.Mesh(new THREE.BoxGeometry(9, 5, 0.8), lampMat); head.position.set(x, 46, z);
    head.lookAt(0, 0, TRACK_Z); group.add(head);
  }

  // the throwing area: a concrete pad inside the net, the circle's rim, and the short white lines either side of it
  const pad = new THREE.Mesh(new THREE.CircleGeometry(CAGE_R + 0.3, 64), top ? paint(decal({ color: FLAT.concreteTop }), "concrete_top.jpg", { tile: 2 }) : paint(decal({ color: FLAT.concreteHead }), "concrete.jpg", { tile: 2.5 }));
  pad.rotation.x = -Math.PI / 2; pad.position.y = 0.012; group.add(pad);
  const inner = new THREE.Mesh(new THREE.CircleGeometry(CIRCLE_R, 64), paint(decal({ color: top ? FLAT.innerTop : FLAT.inner, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), top ? "concrete_top.jpg" : "concrete.jpg", { tile: 1.5 }, { tint: 0x9c9c9c }));
  inner.rotation.x = -Math.PI / 2; inner.position.y = 0.016; group.add(inner);
  const rim = new THREE.Mesh(new THREE.RingGeometry(CIRCLE_R, CIRCLE_R + 0.035, 96), decal({ color: 0xf4f4f0, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
  rim.rotation.x = -Math.PI / 2; rim.position.y = 0.02; group.add(rim);
  for (const s of [1, -1]) {
    const l = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 0.05), lineMat);
    l.rotation.x = -Math.PI / 2; l.position.set(s * (CIRCLE_R + 0.035 + 0.375), 0.02, 0); group.add(l);
  }

  // the sector lines (5 cm wide) and an arc every 10 m, with number signs at both ends
  const sectorLen = 100;
  for (const s of [1, -1]) {
    const a = s * SECTOR_HALF, L = sectorLen - CIRCLE_R;
    const l = new THREE.Mesh(new THREE.PlaneGeometry(0.05, L), lineMat);
    l.rotation.order = "YXZ"; l.rotation.set(-Math.PI / 2, -a, 0);
    const mid = CIRCLE_R + L / 2; l.position.set(mid * Math.sin(a), 0.02, -mid * Math.cos(a)); group.add(l);
  }
  const arcMat = decal({ color: 0xf4f4f0, transparent: true, opacity: 0.8, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  for (let d = 10; d <= 90; d += 10) {
    const r = d + CIRCLE_R;          // distances are measured from the inside edge of the circle
    const arc = new THREE.Mesh(new THREE.RingGeometry(r - 0.03, r + 0.03, 64, 1, Math.PI / 2 - SECTOR_HALF, 2 * SECTOR_HALF), arcMat);
    arc.rotation.x = -Math.PI / 2; arc.position.y = 0.02; group.add(arc);
    for (const s of [1, -1]) {
      const a = s * (SECTOR_HALF + 0.018 * (60 / (d + 20))), sign = numberSign(`${d}`);
      sign.position.set(r * Math.sin(a), 0, -r * Math.cos(a)); sign.rotation.y = -a;
      if (top) sign.visible = false;
      group.add(sign);
    }
  }

  // the net round the circle: 7 m high, open at the front (±45°), on steel posts
  const span = 2 * Math.PI - 2 * CAGE_OPEN;
  const netGeo = new THREE.CylinderGeometry(CAGE_R, CAGE_R, CAGE_H, 64, 1, true, Math.PI + CAGE_OPEN, span);
  // CylinderGeometry's angle θ runs from +z towards +x; θ = π + 45° … is the back and the sides, away from −z
  // without its picture the net is a faint grey veil; with it, the mesh of strands
  const netMat = paint(new THREE.MeshLambertMaterial({ color: 0xd8dce2, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }),
    "net.png", { rep: [(CAGE_R * span) / 0.45, CAGE_H / 0.45] }, { then: (m) => { m.opacity = 1; m.alphaTest = 0.35; m.depthWrite = true; } });
  const net = new THREE.Mesh(netGeo, netMat);
  net.position.y = CAGE_H / 2; group.add(net);
  const postMat = lam({ color: 0xb4b9c0 });
  for (let i = 0; i <= 8; i++) {
    const th = Math.PI + CAGE_OPEN + (span * i) / 8;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, CAGE_H, 8), postMat);
    post.position.set(CAGE_R * Math.sin(th) * 1.01, CAGE_H / 2, CAGE_R * Math.cos(th) * 1.01); group.add(post);
  }
  if (top) {
    net.visible = false;          // the big screen draws the net's strands itself (see hammer-screen.js)
    // from straight above the net's walls are seen nearly edge on, so its top edge is drawn as a bar: it shows the
    // net's shape, and being nearer the camera it looks wider than the net's foot (the perspective)
    const pts = [];
    for (let i = 0; i <= 64; i++) { const th = Math.PI + CAGE_OPEN + (span * i) / 64; pts.push(new THREE.Vector3(CAGE_R * Math.sin(th), CAGE_H, CAGE_R * Math.cos(th))); }
    group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 128, 0.06, 8, false), postMat));
  }
  return { group, net };
}

/**
 * The hammer: a steel ball on a wire with a handle. update(handle, ball) puts the handle at one point and the ball at
 * the other, with the wire straight between them (or sagging a little when it is slack).
 */
export function makeHammer() {
  const group = new THREE.Group();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 32, 20),
    paint(new THREE.MeshStandardMaterial({ color: FLAT.ball, metalness: 0.55, roughness: 0.38 }), "ball.jpg", { repeat: false }, { tint: 0xb8bcc4 }));
  const handle = new THREE.Group();
  const gripMat = paint(new THREE.MeshStandardMaterial({ color: FLAT.grip, roughness: 0.8 }), "grip.jpg", { repeat: false }, { tint: 0x8a8f98 });
  // a triangular handle: two sides of steel, the bar you hold wrapped in grip tape
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.11, 12), gripMat); bar.rotation.z = Math.PI / 2;
  handle.add(bar);
  const steel = new THREE.MeshStandardMaterial({ color: 0xa6abb3, metalness: 0.7, roughness: 0.35 });
  for (const s of [1, -1]) {
    const side = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.1, 6), steel);
    side.position.set(s * 0.028, -0.045, 0); side.rotation.z = s * 0.55; handle.add(side);
  }
  const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 1, 6, 1),
    paint(new THREE.MeshStandardMaterial({ color: FLAT.wire, metalness: 0.6, roughness: 0.4 }), "wire.jpg", { repeat: false }, { tint: 0xc8ccd2 }));
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(BALL_R * 1.2, 24),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  group.add(ball, handle, wire, shadow);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  function update(handleP, ballP, { showWire = true } = {}) {
    a.fromArray(handleP); b.fromArray(ballP);
    ball.position.copy(b);
    // the end of the wire is at the bottom of the handle (0.09 m below the bar)
    d.subVectors(b, a); const L = d.length();
    handle.position.copy(a);
    if (L > 1e-4) handle.quaternion.setFromUnitVectors(up, d.clone().multiplyScalar(-1 / L));
    wire.visible = showWire && L > 0.05;
    if (wire.visible) {
      const end = a.clone().addScaledVector(d, 0.09 / L), len = Math.max(0.01, L - 0.09 - BALL_R);
      wire.position.copy(end).addScaledVector(d, len / 2 / L);
      wire.quaternion.setFromUnitVectors(up, d.clone().normalize());
      wire.scale.set(1, len, 1);
    }
    handle.visible = showWire;
    shadow.position.set(b.x, 0.03, b.z);
    const h = Math.max(0, b.y - BALL_R);
    shadow.material.opacity = 0.35 / (1 + h * 0.6); shadow.scale.setScalar(1 + h * 0.15);
  }
  return { group, ball, handle, wire, update };
}
