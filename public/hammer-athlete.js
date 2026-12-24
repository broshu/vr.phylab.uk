// vr.phylab.uk — Hammer throw: the athlete (on the big screen and in the pictures) and the hands (in the headset).
//
// The model is "Male Base Mesh" by Orange Juice Games (public domain, CC0 1.0), taken from
// github.com/BoQsc/Godot-Male-Base-Mesh and kept as /hammer/models/athlete.glb. It is a simple mesh with a skeleton and
// no colours, so here it is made smooth (each triangle divided into 16, Loop's way, with its bones' weights), and
// dressed by the shader from where each point lies on the body: vest, shorts, socks, shoes, hair, a throwing glove.
// What moves it: the head is where the headset is and turns with it; the feet are under it, still while the thrower
// stands, and stepping round, one foot at a time, while the thrower turns with the hammer (nothing tracks the feet: their
// steps are worked out from the headset's turning); the hips
// lean away from the ball, as a thrower's do; the chest turns towards the hands; both arms reach for the handle.
import * as THREE from "/vendor/three/three.min.js";

export const MODEL_URL = "/hammer/models/athlete.glb";
const EYE = 1.62;              // the model is scaled so its eyes are about this high
const GRIP = 0.085;            // from the wrist to the middle of the grip
const V = () => new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

// ---------- a smoother mesh ----------
/** Loop subdivision of a skinned mesh: positions and bone weights, `times` times. */
function smooth(geo, times) {
  const P = geo.attributes.position, SI = geo.attributes.skinIndex, SW = geo.attributes.skinWeight, ix = geo.index.array;
  // join the points the file keeps apart for their texture, so the surface closes
  const key = new Map(), id = [], verts = [];
  for (let i = 0; i < P.count; i++) {
    const k = [P.getX(i), P.getY(i), P.getZ(i)].map((x) => Math.round(x * 2e4)).join();
    if (!key.has(k)) { key.set(k, verts.length); const w = new Map(); for (let j = 0; j < 4; j++) { const x = SW.getComponent(i, j); if (x > 0) { const b = SI.getComponent(i, j); w.set(b, (w.get(b) || 0) + x); } } verts.push({ p: [P.getX(i), P.getY(i), P.getZ(i)], w }); }
    id.push(key.get(k));
  }
  let tris = []; for (let i = 0; i < ix.length; i += 3) { const t = [id[ix[i]], id[ix[i + 1]], id[ix[i + 2]]]; if (t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2]) tris.push(t); }
  let vs = verts;
  const blend = (list) => { const p = [0, 0, 0], w = new Map(); for (const [v, k] of list) { for (let j = 0; j < 3; j++) p[j] += v.p[j] * k; for (const [b, x] of v.w) w.set(b, (w.get(b) || 0) + x * k); } return { p, w }; };
  for (let n = 0; n < times; n++) {
    const edge = new Map(), near = vs.map(() => new Set()), rim = vs.map(() => []), K = (a, b) => (a < b ? a * 1e6 + b : b * 1e6 + a);
    for (const [a, b, c] of tris) for (const [u, v, o] of [[a, b, c], [b, c, a], [c, a, b]]) { const k = K(u, v); if (!edge.has(k)) edge.set(k, { u, v, o: [] }); edge.get(k).o.push(o); near[u].add(v); near[v].add(u); }
    const next = [];
    for (const e of edge.values()) if (e.o.length === 1) { rim[e.u].push(e.v); rim[e.v].push(e.u); }
    vs.forEach((v, i) => {
      if (rim[i].length >= 2) next.push(blend([[v, 0.75], [vs[rim[i][0]], 0.125], [vs[rim[i][1]], 0.125]]));
      else { const q = [...near[i]], m = q.length, b = m === 3 ? 3 / 16 : 3 / (8 * m); next.push(blend([[v, 1 - m * b], ...q.map((j) => [vs[j], b])])); }
    });
    for (const e of edge.values()) { e.at = next.length; next.push(e.o.length === 2 ? blend([[vs[e.u], 0.375], [vs[e.v], 0.375], [vs[e.o[0]], 0.125], [vs[e.o[1]], 0.125]]) : blend([[vs[e.u], 0.5], [vs[e.v], 0.5]])); }
    const t2 = []; for (const [a, b, c] of tris) { const x = edge.get(K(a, b)).at, y = edge.get(K(b, c)).at, z = edge.get(K(c, a)).at; t2.push([a, x, z], [x, b, y], [z, y, c], [x, y, z]); }
    vs = next; tris = t2;
  }
  const n = vs.length, pos = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  vs.forEach((v, i) => { pos.set(v.p, i * 3); const top = [...v.w].sort((a, b) => b[1] - a[1]).slice(0, 4), s = top.reduce((a, b) => a + b[1], 0) || 1; top.forEach(([b, x], j) => { si[i * 4 + j] = b; sw[i * 4 + j] = x / s; }); });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4)); g.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
  g.setIndex(tris.flat()); g.computeVertexNormals(); return g;
}

// ---------- clothes ----------
/** One number for each part of the body, by the bone that moves it: 0 head, 1 trunk, 2 arm, 3 hand (left 3, right 3.5), 4 leg, 5 foot. */
function partOf(name) {
  if (/^spine00[45]$/.test(name)) return 0;
  if (/^(hand|f_|thumb|palm)/.test(name)) return 3;
  if (/^(upper_arm|forearm)/.test(name)) return 2;
  if (/^(foot|toe|heel)/.test(name)) return 5;
  if (/^(thigh|shin)/.test(name)) return 4;
  return 1;
}
function dress({ vest = 0x1f5fc4, shorts = 0x141a28 } = {}) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.62 }), noHead = { value: 0 }, fade = { value: new THREE.Vector2(-2, -1) }; m.userData.noHead = noHead; m.userData.fade = fade;
  const C = (x) => { const c = new THREE.Color(x); return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`; };
  m.onBeforeCompile = (s) => {
    s.uniforms.noHead = noHead; s.uniforms.uFade = fade;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec4 part; attribute vec4 part2; varying vec4 vPart, vPart2; varying vec3 vRest;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPart = part; vPart2 = part2; vRest = position;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec4 vPart, vPart2; varying vec3 vRest; float rough = 0.6; uniform float noHead; uniform vec2 uFade;")
      // part: head, trunk, arm, left hand; part2: right hand, leg, foot, –; each point's share of every part, so the edges are smooth lines
      .replace("#include <map_fragment>", `
        if (noHead > 0.5 && (vPart.x > 0.2 || vRest.y > 0.69)) discard;       // seen from its own eyes
        vec3 skin = ${C(0xc98f6c)}, col = skin; float y = vRest.y, z = abs(vRest.z), x = vRest.x;
        #define CUT(d) clamp((d) / max(fwidth(d), 1e-5) + 0.5, 0.0, 1.0)
        skin *= 1.0 - 0.10 * smoothstep(0.0, 1.0, vPart.x) * 0.5; rough = 0.52; col = skin;
        // vest: the trunk, cut in at the neck and the shoulders
        float torso = vPart.y + vPart2.y * step(-0.15, y), neck = 0.060 + 0.9 * max(0.0, 0.70 - y) * step(0.0, x) + 0.5 * max(0.0, 0.70 - y);
        float on = CUT(vPart.y - 0.40) * CUT(0.158 - z) * CUT(length(vec2(z, max(0.0, 0.675 - y) * (x > 0.0 ? 0.75 : 1.6))) - 0.066);
        vec3 cloth = ${C(vest)};
        cloth = mix(cloth, vec3(0.90), CUT(0.012 - abs(z - 0.112 + 0.10 * (y - 0.3))) * step(y, 0.62));
        col = mix(col, cloth, on); rough = mix(rough, 0.85, on);
        // shorts: hips and the upper half of the thighs
        float legs = CUT(0.045 - y) * CUT(y + 0.31) * CUT(vPart.y + vPart2.y - 0.5);
        vec3 sh = mix(${C(shorts)}, vec3(0.85), CUT(0.006 - abs(y + 0.29)));
        col = mix(col, sh, legs); rough = mix(rough, 0.8, legs);
        // socks and shoes
        float leg = CUT(vPart2.y + vPart2.z - 0.5), sock = leg * CUT(-0.79 - y); col = mix(col, vec3(0.86), sock);
        float shoe = leg * CUT(-0.885 - y); col = mix(col, ${C(0xd6402b)}, shoe); col = mix(col, vec3(0.92), leg * CUT(-0.972 - y)); rough = mix(rough, 0.5, shoe);
        // hair, eyebrows and eyes
        float hair = CUT(vPart.x - 0.5) * CUT(y - (0.775 + 0.112 * smoothstep(-0.022, 0.03, x) + 0.012 * smoothstep(0.03, 0.09, x)));
        col = mix(col, ${C(0x21160f)}, hair); rough = mix(rough, 0.72, hair);
        // sports glasses, wrapped round
        float gl = CUT(vPart.x - 0.6) * CUT(x - 0.012) * CUT(0.0145 * (0.55 + 0.45 * smoothstep(0.0, 0.06, x)) - 0.006 * smoothstep(0.012, 0.0, z) * step(y, 0.822) - abs(y - 0.822 - 0.004 * smoothstep(0.03, 0.07, z)));
        col = mix(col, vec3(0.012, 0.014, 0.02), gl); rough = mix(rough, 0.12, gl);
        // a leather glove on the left hand
        float glove = CUT(vPart.w - 0.5); col = mix(col, ${C(0x6b4a30)}, glove); rough = mix(rough, 0.75, glove);
        diffuseColor.rgb = col; diffuseColor.a = smoothstep(uFade.x, uFade.y, z);`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = rough;");
  };
  return m;
}
const clean = (n) => n.replace(/\./g, "");
/** The model made smooth and dressed: { mesh, bones, rest }. */
function prepare(scene, opts) {
  let mesh = null; scene.traverse((o) => { if (o.isSkinnedMesh && !mesh) mesh = o; });
  if (!mesh) throw new Error("the athlete model has no skinned mesh");
  const names = mesh.skeleton.bones.map((b) => clean(b.name));
  if (!mesh.geometry.userData.smooth) {
    const g = smooth(mesh.geometry, 2), n = g.attributes.position.count, a = new Float32Array(n * 4), b = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) {
      const w = g.attributes.skinWeight.getComponent(i, k); if (!w) continue;
      const nm = names[g.attributes.skinIndex.getComponent(i, k)], p = partOf(nm);
      if (p === 3) { if (/L$/.test(nm)) a[i * 4 + 3] += w; else b[i * 4] += w; } else if (p < 3) a[i * 4 + p] += w; else b[i * 4 + p - 3] += w;
    }
    g.setAttribute("part", new THREE.BufferAttribute(a, 4)); g.setAttribute("part2", new THREE.BufferAttribute(b, 4)); g.userData.smooth = true; mesh.geometry = g;
  }
  mesh.material = dress(opts); mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true;
  const bones = {}; mesh.skeleton.bones.forEach((b, i) => { bones[names[i]] = b; });
  return { mesh, bones, rest: mesh.skeleton.bones.map((b) => b.quaternion.clone()) };
}

// ---------- turning bones ----------
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qp = new THREE.Quaternion(), A = V(), B = V();
const wp = (b, v = V()) => b.getWorldPosition(v);
/** Turn a bone by a rotation given in world space. */
function spin(bone, q) { bone.getWorldQuaternion(qb).premultiply(q); bone.parent.getWorldQuaternion(qp).invert(); bone.quaternion.copy(qp.multiply(qb)); bone.updateMatrixWorld(true); }
const turn = (bone, axis, a) => spin(bone, qa.setFromAxisAngle(axis, a));
/** Turn a bone so that the line from it to its child points at target. */
function aim(bone, child, target) { wp(bone, A); wp(child, B); spin(bone, qa.setFromUnitVectors(B.sub(A).normalize(), V().copy(target).sub(A).normalize())); }
/** Two bones reaching: the end joint to target, the middle joint bending towards pole. Returns how far short it is. */
function reach(b0, b1, b2, target, pole, l0, l1, stretch = 1) {
  const S = wp(b0), dir = V().copy(target).sub(S), full = dir.length(); dir.divideScalar(full || 1);
  // a person with longer arms than the model: its arms grow a little, so the hands are still on the handle
  const g = Math.min(stretch, Math.max(1, full / (l0 + l1 - 0.004))); if (g > 1) { b1.position.multiplyScalar(g); b2.position.multiplyScalar(g); b0.updateMatrixWorld(true); l0 *= g; l1 *= g; }
  const d = Math.min(Math.max(full, Math.abs(l0 - l1) + 1e-3), l0 + l1 - 1e-3), c = (l0 * l0 + d * d - l1 * l1) / (2 * l0 * d);
  const p = V().copy(pole).addScaledVector(dir, -pole.dot(dir)); if (p.lengthSq() < 1e-8) p.set(0, -1, 0).addScaledVector(dir, dir.y); p.normalize();
  aim(b0, b1, V().copy(S).addScaledVector(dir, l0 * c).addScaledVector(p, l0 * Math.sqrt(Math.max(0, 1 - c * c))));
  aim(b1, b2, S.addScaledVector(dir, d)); return Math.max(0, full - (l0 + l1));
}
/** Close the fingers of one hand round a bar: k = 0 open, 1 closed. */
function curl(bones, S, k) {
  // the axis the fingers bend round: across the palm, from the little finger's knuckle to the first finger's
  const across = wp(bones[`f_index01${S}`]).sub(wp(bones[`f_pinky01${S}`])).normalize(), along = wp(bones[`f_middle01${S}`]).sub(wp(bones[`hand${S}`])).normalize();
  const palm = V().crossVectors(across, along).multiplyScalar(S === "L" ? -1 : 1).normalize();     // out of the palm
  const ax = V().crossVectors(along, palm).normalize();
  for (const fg of ["index", "middle", "ring", "pinky"]) [1.0, 1.45, 1.0].forEach((a, i) => { const b = bones[`f_${fg}0${i + 1}${S}`]; if (b) turn(b, ax, a * k); });
  const th = bones[`thumb01${S}`];
  if (th) { turn(th, along, (S === "L" ? 1 : -1) * 0.55 * k); turn(th, ax, 0.35 * k); if (bones[`thumb02${S}`]) turn(bones[`thumb02${S}`], across, (S === "L" ? 1 : -1) * 0.5 * k); }
  return { across, along, palm };
}

/**
 * The athlete, from the loaded model (gltf.scene). Returns { group, update(e, yaw, h, b) }: e the head (headset)
 * position, yaw the way the head faces (0: down the field, −z), h the hand on the handle or null for empty hands,
 * b the ball (or null). The pose depends only on these, so a recorded throw can be shown at any moment.
 */
export function makeModelAthlete(scene, opts = {}) {
  const { mesh, bones, rest } = prepare(scene, opts);
  const group = new THREE.Group(), body = new THREE.Group(), inner = new THREE.Group();
  group.add(body); body.add(inner); inner.add(scene);
  scene.updateMatrixWorld(true);
  const fwd = wp(bones.toeL).sub(wp(bones.footL)); fwd.y = 0; inner.rotation.y = -Math.atan2(fwd.x, fwd.z);   // the model faces +z of the body
  const sole = -0.9969, eyeY = wp(bones.spine005).y + 0.11, s = EYE / (eyeY - sole);
  inner.scale.setScalar(s); inner.position.y = -sole * s; inner.updateMatrixWorld(true);
  const len = (a, b) => wp(bones[a]).distanceTo(wp(bones[b]));
  const L = { ua: len("upper_armL", "forearmL"), fa: len("forearmL", "handL"), th: len("thighL", "shinL"), sh: len("shinL", "footL") };
  const ankle = wp(bones.footL).y, hipY = wp(bones.thighL).y, root = mesh.skeleton.bones.find((b) => clean(b.name) === "spine") || bones.spine001, rootAt = root.position.clone();
  group.updateMatrixWorld(true);
  const headAt = wp(bones.spine005);      // where the neck is, standing straight, from the middle of the feet
  const toLocal = V(), arms = ['forearmL', 'handL', 'forearmR', 'handR'].map((n) => [bones[n], bones[n].position.clone()]);
  function update(e, yaw, h, b = null, w = 1, turning = null) { let bend = 0; for (let i = 0; i < 4; i++) { const miss = pose(e, yaw, h, b, bend, w, turning); if (miss < 0.01 || bend > 0.55) break; bend += miss * 1.6; } }
  function pose(e, yaw, h, b, bend, w, turning) {     // turning: for a thrower who turns with the hammer: { held: true until the release, on: 0 standing … 1 turning }; w: how much the hands are on h (less than 1: on the way down after the throw)
    if (!h) w = 0;
    mesh.skeleton.bones.forEach((x, i) => x.quaternion.copy(rest[i])); root.position.copy(rootAt); for (const [x, p] of arms) x.position.copy(p);
    // the body stands under the head and faces the way the head faces
    const f = V().set(-Math.sin(yaw), 0, -Math.cos(yaw)), left = V().set(f.z, 0, -f.x);
    const mid = V().set(e[0], 0, e[2]).addScaledVector(f, -0.09 - headAt.z);
    // turning: round on the left foot (the right one if it goes clockwise); the other stays on the ground while the hammer is low, then swings round the
    // first leg and comes down again. Its place lags and leads the chest, and the hips are half way between them.
    const tr = turning && turning.on > 0 ? turning.on : 0, az = yaw - Math.PI, dr = turning && turning.dir < 0 ? -1 : 1, twist = dr * tr * -0.80 * Math.sin(dr * az + 0.25), air = tr && turning.held ? tr * 0.17 * Math.pow(Math.max(0, -Math.cos(dr * az - 0.15)), 0.8) : 0;
    if (turning && b && h) mid.addScaledVector(V().set(b[0] - h[0], 0, b[2] - h[2]).normalize(), 0.17 * tr);      // the head is back from the pull, the feet are not
    const hipYaw = yaw + twist * 0.5, stepLeft = V().set(-Math.cos(yaw + twist), 0, Math.sin(yaw + twist)), stepFwd = V().set(-Math.sin(yaw + twist), 0, -Math.cos(yaw + twist));
    body.position.copy(mid); body.rotation.set(0, hipYaw + Math.PI, 0); group.updateMatrixWorld(true);
    const feet = [["L", 1], ["R", -1]].map(([S, k]) => ({ S, k, at: V().copy(mid).addScaledVector(left, k * (0.13 + 0.11 * w)).addScaledVector(f, k * 0.03).setY(ankle - 0.012), f, left }));
    if (tr) { const r = feet[dr > 0 ? 1 : 0], l = feet[dr > 0 ? 0 : 1]; r.at.copy(l.at).addScaledVector(stepLeft, -dr * (0.13 + 0.11 * w) * 2 * (1 - 1.6 * air)).setY(ankle - 0.012 + air); r.f = stepFwd; r.left = stepLeft; r.air = air; }
    // the hips: a little lower with the knees bent, and away from the ball, against its pull
    const pull = V(); if (b && h) { pull.set(b[0] - h[0], 0, b[2] - h[2]); pull.multiplyScalar(1 / Math.max(1, pull.length())); }
    const drop = 0.012 + 0.063 * w, hip = V().copy(pull).multiplyScalar(-0.10 + 0.04 * tr); hip.y = -drop - 0.05 * tr * w;
    root.parent.updateMatrixWorld(true); toLocal.copy(wp(root)).add(hip); root.position.copy(root.parent.worldToLocal(toLocal)); root.updateMatrixWorld(true);
    // the trunk leans back over the feet, so the head stays where the headset is, and turns to the hands
    let tw = 0;
    if (h) { const dx = h[0] - mid.x, dz = h[2] - mid.z, far = Math.hypot(dx, dz), side = (dx * left.x + dz * left.z), ahead = dx * f.x + dz * f.z; tw = Math.atan2(side, Math.max(0.12, ahead + 0.15)) * Math.min(1, far / 0.3); tw = w * Math.max(-0.75, Math.min(0.75, tw)); }
    const lean = V().crossVectors(UP, V().copy(pull).multiplyScalar(0.16 - 0.34 * tr));
    const La = lean.length(); if (La > 1e-4) lean.divideScalar(La);
    for (const n of ["spine001", "spine002", "spine003"]) { if (La > 1e-4) turn(bones[n], lean, La * 0.75); turn(bones[n], UP, tw / 3 - (twist * 0.5) / 3); }
    if (h) turn(bones.spine002, left, h[1] < e[1] - 0.45 ? 0.10 * w : -0.05 * w);
    // arms too short to reach the handle: the trunk bends towards it
    if (bend) { const to = V().set(h[0] - mid.x, 0, h[2] - mid.z), ax = to.lengthSq() > 1e-4 ? V().crossVectors(UP, to.normalize()).normalize() : left; turn(bones.spine001, ax, bend * 0.6); turn(bones.spine003, ax, bend * 0.4); turn(bones.spine005, ax, -bend * 0.95); }
    // the head faces where the headset faced, whatever the chest does; looking up at raised hands a little
    turn(bones.spine005, UP, -tw * 0.8);
    for (const { S, k, at, f, left, air = 0 } of feet) {
      reach(bones[`thigh${S}`], bones[`shin${S}`], bones[`foot${S}`], at, V().copy(f).addScaledVector(left, k * 0.25), L.th, L.sh);
      // the foot flat on the ground, toes a little out
      const toe = wp(bones[`toe${S}`]).sub(wp(bones[`foot${S}`])), want = V().copy(f).addScaledVector(left, k * 0.28).normalize().multiplyScalar(Math.hypot(toe.x, toe.z) || 0.1); want.y = -(ankle - 0.035) - air * 0.5;
      spin(bones[`foot${S}`], qa.setFromUnitVectors(toe.normalize(), want.normalize()));
    }
    let miss = 0;
    for (const [S, k] of [["L", 1], ["R", -1]]) {
      const ua = bones[`upper_arm${S}`], fa = bones[`forearm${S}`], hd = bones[`hand${S}`];
      if (h) {   // the shoulder goes up and forward with the arm
        const c = bones[`shoulder${S}`], a0 = wp(ua).sub(wp(c)).normalize(), a1 = V().set(...h).sub(wp(ua)).normalize(), ax = V().crossVectors(a0, a1), an = Math.min(0.42, Math.asin(Math.min(1, ax.length())) * 0.45) * w;
        if (ax.lengthSq() > 1e-6) turn(c, ax.normalize(), an);
      }
      const sh = wp(ua);
      let target, dir;
      const low = V().copy(sh).addScaledVector(UP, -(L.ua + L.fa) * 0.96).addScaledVector(left, k * 0.10).addScaledVector(f, 0.10), down = V().copy(UP).multiplyScalar(-1).addScaledVector(f, 0.15).normalize();
      if (h) {
        // both hands round the handle, one over the other, the knuckles in line with the wire
        const g = V().set(...h), bd = V().copy(left).multiplyScalar(k * 0.012); g.add(bd);
        dir = b ? V().set(b[0] - h[0], b[1] - h[1], b[2] - h[2]).normalize() : V().copy(g).sub(sh).normalize();
        const reachDir = V().copy(g).sub(sh).normalize(); dir.lerp(reachDir, 0.45).normalize();
        target = g.addScaledVector(dir, -GRIP * 0.9 + (k < 0 ? 0.022 : 0));   // the right hand over the left
        if (w < 1) { target.lerp(low, 1 - w).addScaledVector(f, 0.35 * Math.sin(Math.PI * w)).addScaledVector(left, k * 0.12 * Math.sin(Math.PI * w)); dir.lerp(down, 1 - w).normalize(); }
        miss = Math.max(miss, reach(ua, fa, hd, target, V().copy(UP).multiplyScalar(-1).addScaledVector(left, k * 0.7), L.ua, L.fa, 1.22));
      } else {
        target = low; dir = down;
        reach(ua, fa, hd, target, V().copy(f).multiplyScalar(-1).addScaledVector(left, k * 0.3), L.ua, L.fa);
      }
      const mc = bones[`f_middle01${S}`]; spin(hd, qa.setFromUnitVectors(wp(mc).sub(wp(hd)).normalize(), dir));
      if (h) {   // turn the hand about its own length so the palm faces in, the bar across the fingers
        const ac = wp(bones[`f_index01${S}`]).sub(wp(bones[`f_pinky01${S}`])), want = V().copy(left).multiplyScalar(-k); ac.addScaledVector(dir, -ac.dot(dir)).normalize(); want.addScaledVector(dir, -want.dot(dir));
        if (want.lengthSq() > 1e-4) { want.normalize(); const an = Math.atan2(V().crossVectors(ac, want).dot(dir), ac.dot(want)); turn(hd, dir, an * w); }
      }
      curl(bones, S, h && b ? 1 : 0.28);
    }
    return miss;
  }
  return { group, update, bones, mesh, setColours(o) { mesh.material = dress(o); }, hideHead(on) { mesh.material.userData.noHead.value = on ? 1 : 0; } };
}

/**
 * The hands seen in the headset: the athlete's own forearms and hands, one for each controller. Give each its own
 * loaded copy of the model. side: "left" or "right". Returns { group, close(k) }: group goes on the controller's grip;
 * close(1) is a fist round the handle.
 */
export function makeHand(scene, side) {
  const S = side === "left" ? "L" : "R", { mesh, bones, rest } = prepare(scene, {});
  // keep only this forearm and hand
  const g = mesh.geometry.clone(), si = g.attributes.skinIndex, sw = g.attributes.skinWeight, keep = mesh.skeleton.bones.map((b) => new RegExp(`^(forearm|hand|f_.*|thumb.*)${S}$`).test(clean(b.name)));
  const share = (i) => { let w = 0; for (let k = 0; k < 4; k++) if (keep[si.getComponent(i, k)]) w += sw.getComponent(i, k); return w; };
  const ix = g.index.array, out = []; for (let i = 0; i < ix.length; i += 3) if (share(ix[i]) > 0.9 && share(ix[i + 1]) > 0.9 && share(ix[i + 2]) > 0.9) out.push(ix[i], ix[i + 1], ix[i + 2]);
  g.setIndex(out); mesh.geometry = g;
  // the forearm fades away towards the elbow, so its cut end never shows
  let lo = 9, hi = 0; for (const i of out) { const z = Math.abs(g.attributes.position.getZ(i)); lo = Math.min(lo, z); hi = Math.max(hi, z); }
  mesh.material.transparent = true; mesh.material.userData.fade.value.set(lo + 0.10 * (hi - lo), lo + 0.42 * (hi - lo)); mesh.castShadow = true;
  const group = new THREE.Group(), turnG = new THREE.Group(); group.add(turnG); turnG.add(scene); scene.scale.multiplyScalar(0.93);
  let was = -1;
  function close(k) {
    if (Math.abs(k - was) < 0.01) return; was = k;
    mesh.skeleton.bones.forEach((x, i) => x.quaternion.copy(rest[i]));
    const p = group.parent; if (p) p.remove(group);
    group.position.set(0, 0, 0); group.quaternion.identity(); turnG.position.set(0, 0, 0); turnG.quaternion.identity(); group.updateMatrixWorld(true);
    const o = curl(bones, S, 0.35 + 0.65 * k);
    // the grip's axes (WebXR): −z along the tube the fingers make, towards the thumb; x through the palm (out of the
    // left palm, into the right one)
    const z = V().copy(o.across).multiplyScalar(-1), x = V().copy(o.palm).multiplyScalar(S === "L" ? 1 : -1); x.addScaledVector(z, -x.dot(z)).normalize();
    const y = V().crossVectors(z, x), m = new THREE.Matrix4().makeBasis(x, y, z);
    const at = wp(bones[`f_middle01${S}`]).lerp(wp(bones[`hand${S}`]), 0.12).addScaledVector(o.palm, 0.024);
    turnG.quaternion.setFromRotationMatrix(m).invert(); turnG.position.copy(at.applyQuaternion(turnG.quaternion)).multiplyScalar(-1);
    if (p) p.add(group); group.updateMatrixWorld(true);
  }
  close(0);
  return { group, close, side };
}
