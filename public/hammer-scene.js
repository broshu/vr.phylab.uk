// vr.phylab.uk — Hammer throw: the stadium, its light and the hammer (three.js), shared by the headset page (/hammer/),
// the big screen (/hammer/screen/) and the picture page (/hammer/pictures/), so all three show the same place.
//
// Everything is built in the throwing circle's frame (see hammer-physics.js): the centre of the circle is the origin,
// the landing sector opens towards −z. The circle stands in the infield near one end of a standard 400 m track, so the
// sector runs down the length of the field. Real sizes throughout.
//
// Light: one sun, with a real shadow map round the circle. Further out, the shadow of the stands and the roof on the
// seats, the track and the grass is worked out in the shaders from the stadium's shape (roofSun), so the whole
// stadium has its shadows without a giant shadow map. The sky is painted once by a shader, and also lights the metal.
import * as THREE from "/vendor/three/three.min.js";
import { CIRCLE_R, SECTOR_HALF, CAGE_R, CAGE_H, CAGE_OPEN, BALL_R } from "/hammer-physics.js";

const TEX = "/hammer/textures/";
// a standard 400 m track: two straights of 84.39 m, bends of radius 36.5 m (to the inside edge), 8 lanes of 1.22 m
export const TRACK = { straight: 84.39, r: 36.5, lanes: 8, lane: 1.22 };
export const TRACK_Z = -38;              // the centre of the track, from the centre of the circle
const OUTER = TRACK.r + TRACK.lanes * TRACK.lane;
// the stands: distances are from the track's centre line (a stadium shape), heights from the ground
const LOW = { r: OUTER + 7, y: 1.7, rows: 20, deep: 0.82, rise: 0.40 };
const UP = { r: 67.6, y: 13.2, rows: 22, deep: 0.8, rise: 0.56 };
const ROOF = { in: 62, out: 89, yIn: 33.5, yOut: 31.5 };
/** Towards the sun, in the circle's frame: behind the thrower, to the left (facing the sector). */
export const SUN = new THREE.Vector3(-0.56, 0.68, 0.47).normalize();

// ---------- small helpers ----------
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** Merge plain geometries (position, normal, optional colour) into one: one draw for many small parts. */
export function merge(list) {
  const pos = [], nor = [], uv = [], col = [], idx = []; let n = 0;
  const anyCol = list.some((g) => g.attributes.color);
  for (const g of list) {
    const p = g.attributes.position, k = g.attributes.normal, u = g.attributes.uv, c = g.attributes.color;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(k.getX(i), k.getY(i), k.getZ(i));
      uv.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0);
      if (anyCol) col.push(c ? c.getX(i) : 1, c ? c.getY(i) : 1, c ? c.getZ(i) : 1);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + n); else for (let i = 0; i < p.count; i++) idx.push(i + n);
    n += p.count;
  }
  const o = new THREE.BufferGeometry();
  o.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); o.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  o.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); if (anyCol) o.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  o.setIndex(idx); return o;
}
/** A round bar from p to q, as geometry. */
function bar(p, q, r0, r1 = r0, seg = 10) {
  const a = new THREE.Vector3(...p), d = new THREE.Vector3(...q).sub(a), L = d.length();
  const g = new THREE.CylinderGeometry(r1, r0, L, seg, 1);
  g.translate(0, L / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(L))); g.translate(a.x, a.y, a.z);
  return g;
}
const box = (w, h, d, x, y, z, ry = 0) => { const g = new THREE.BoxGeometry(w, h, d); if (ry) g.rotateY(ry); g.translate(x, y, z); return g; };

const loader = new THREE.TextureLoader(), cache = new Map(), waiting = [];
function tex(name, { srgb = true, repeat = true } = {}) {
  const key = name + srgb;
  if (cache.has(key)) return cache.get(key);
  let t; waiting.push(new Promise((ok) => { t = loader.load(TEX + name, ok, undefined, () => { console.warn(`hammer: ${name} didn't load`); ok(); }); }));
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 16; cache.set(key, t); return t;
}
/** Settles when every picture asked for so far has arrived (or failed). */
export const texturesReady = () => Promise.all(waiting);

// ---------- shared shader parts ----------
// uField turns world coordinates into the circle's frame (in VR the whole field is moved and turned under your feet)
export const shared = { uField: { value: new THREE.Matrix4() }, uSun: { value: SUN }, uTime: { value: 0 }, uCheer: { value: 0 } };
const f = (x) => (Number.isInteger(x) ? `${x}.0` : `${x}`);
let LIGHT = false;                       // for a headset: a little less work for each point of the ground
const NOISE = () => `
  float h21(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
  float vn(vec2 p){ vec2 i = floor(p), g = fract(p); g = g*g*(3.0-2.0*g);
    return mix(mix(h21(i), h21(i+vec2(1,0)), g.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), g.x), g.y); }
  float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < ${LIGHT ? 3 : 6}; i++){ s += a*vn(p); p = mat2(1.6,1.2,-1.2,1.6)*p; a *= 0.5; } return s; }`;
const ROOFSUN = () => `
  uniform vec3 uSun;
  float segD(vec3 q){ return length(vec2(q.x, q.z - clamp(q.z, ${f(TRACK_Z - TRACK.straight / 2)}, ${f(TRACK_Z + TRACK.straight / 2)}))); }
  // how much of the sun reaches point p of the stadium: 1 in the sun, less in the shadow of the roof or the upper stand
  float roofSun(vec3 p){
    float v = 1.0;
    if (p.y < 31.0) { float d = segD(p + uSun * ((32.5 - p.y) / uSun.y)); v *= 1.0 - smoothstep(61.5, 62.5, d) * (1.0 - smoothstep(88.0, 90.0, d)); }
    for (int i = 0; i < ${LIGHT ? 3 : 6}; i++) { float y = 13.5 + ${LIGHT ? "6.0" : "3.0"} * float(i);
      if (y > p.y + 0.7) { float d = segD(p + uSun * ((y - p.y) / uSun.y)); v *= 1.0 - smoothstep(0.0, 1.0, d - (${f(UP.r)} + (y - ${f(UP.y)}) * ${f(UP.deep / UP.rise)})) * step(d, 92.0); } }
    return mix(0.08, 1.0, v);
  }`;
/** Give a material the stadium's own shadows. per: "vertex" (many small parts) or "pixel" (big flat ground). */
function inStadium(mat, { per = "vertex", vert = "", frag = "", head = "", key = "" } = {}) {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>
      uniform mat4 uField; uniform float uTime, uCheer; varying vec3 vF; varying float vSunny; ${ROOFSUN()}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${vert}`)
      .replace("#include <project_vertex>", `#include <project_vertex>
      { vec4 wq = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wq = instanceMatrix * wq;
        #endif
        vF = (uField * modelMatrix * wq).xyz; vSunny = ${per === "vertex" ? "roofSun(vF)" : "1.0"}; }`);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
      varying vec3 vF; varying float vSunny; ${ROOFSUN()} ${head}`)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
      { float sn = ${per === "vertex" ? "vSunny" : "roofSun(vF)"}; reflectedLight.directDiffuse *= sn; reflectedLight.directSpecular *= sn; }`)
      .replace("#include <map_fragment>", frag ? `${frag}` : "#include <map_fragment>");
  };
  mat.customProgramCacheKey = () => `st-${per}-${key}`;
  return mat;
}

// ---------- sky and light ----------
const SKY = () => `${NOISE()}
  uniform vec3 uSun;
  vec3 sky(vec3 d){
    float e = max(d.y, 0.0), s = max(dot(d, uSun), 0.0);
    vec3 c = mix(vec3(0.42, 0.64, 0.92), vec3(0.045, 0.165, 0.50), pow(e, 0.50));
    c = mix(c, vec3(0.86, 0.90, 0.94), exp(-e * 11.0) * 0.6);
    c += vec3(1.0, 0.86, 0.64) * (0.20 * pow(s, 12.0) + 0.5 * pow(s, 160.0));
    if (d.y > 0.015) {
      vec2 p = d.xz / (d.y + 0.16) * 1.15 + vec2(3.7, 1.3);
      vec2 w = vec2(fbm(p * 1.1), fbm(p * 1.1 + 7.7));
      float n = fbm(p * 1.25 + w * 0.9), big = vn(p * 0.55 + 4.0);
      float den = smoothstep(0.565, 0.70, n + (big - 0.5) * 0.40);
      vec2 toSun = normalize(uSun.xz) * 0.10;
      float n2 = fbm((p + toSun) * 1.25 + w * 0.9);
      float light = clamp(0.62 + (n - n2) * 4.5, 0.0, 1.0);
      vec3 cl = mix(vec3(0.60, 0.66, 0.75), vec3(1.45, 1.40, 1.32), light);
      cl = mix(cl, vec3(0.72, 0.76, 0.82), smoothstep(0.75, 1.0, den) * 0.35);
      float ci = smoothstep(0.42, 0.95, fbm(p * vec2(0.5, 2.2) + w * 1.4 + 20.0)) * 0.22;
      c = mix(c, vec3(0.98), ci * smoothstep(0.02, 0.3, d.y));
      c = mix(c, cl, den * smoothstep(0.015, 0.14, d.y) * 0.94);
    }
    if (d.y < 0.0) c = mix(vec3(0.62, 0.68, 0.70), vec3(0.10, 0.15, 0.06), smoothstep(0.0, 0.12, -d.y));
    return c;
  }`;
/** Paint the sky once into a picture, and make the light that metal and glossy things reflect from it. */
function bakeSky(renderer, width) {
  const rt = new THREE.WebGLRenderTarget(width, width / 2, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping });
  const mat = new THREE.ShaderMaterial({ uniforms: { uSun: { value: SUN } }, depthTest: false, depthWrite: false,
    vertexShader: "varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: `varying vec2 v; ${SKY()} void main(){ float a = (v.x - 0.5) * 6.2831853, b = (v.y - 0.5) * 3.14159265; gl_FragColor = vec4(sky(vec3(cos(b) * cos(a), sin(b), cos(b) * sin(a))), 1.0); }` });
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); q.frustumCulled = false;
  const sc = new THREE.Scene(); sc.add(q);
  const old = renderer.getRenderTarget(), xr = renderer.xr.enabled; renderer.xr.enabled = false;
  renderer.setRenderTarget(rt); renderer.render(sc, new THREE.Camera()); renderer.setRenderTarget(old);
  rt.texture.mapping = THREE.EquirectangularReflectionMapping;
  const pm = new THREE.PMREMGenerator(renderer), env = pm.fromEquirectangular(rt.texture).texture;
  pm.dispose(); renderer.xr.enabled = xr;
  return { sky: rt.texture, env };
}
/**
 * The renderer's look and the light: filmic tones, the sun with its shadow, the sky's light. `field` is what holds
 * the stadium (moved in VR; the sun moves with it). Returns { sun, hemi, follow(p) }: follow puts the sharp shadows
 * round the point p of the field.
 */
export function setLight(renderer, scene, field, { shadow = 4096, sky = 4096 } = {}) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.92;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  const b = bakeSky(renderer, sky);
  scene.environment = b.env; scene.environmentIntensity = 0.55;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(900, 64, 32), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false,
    uniforms: { t: { value: b.sky } },
    vertexShader: "varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `uniform sampler2D t; varying vec3 d; void main(){ vec3 n = normalize(d); vec2 uv = vec2(atan(n.z, n.x) / 6.2831853 + 0.5, asin(n.y) / 3.14159265 + 0.5);
      gl_FragColor = vec4(textureLod(t, uv, 0.0).rgb, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` }));
  dome.position.z = TRACK_Z; dome.renderOrder = -10; dome.frustumCulled = false; field.add(dome);
  const hemi = new THREE.HemisphereLight(0xcfe2ff, 0x6f7a4e, 1.15); field.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d8, 3.6);
  sun.castShadow = true; sun.shadow.mapSize.set(shadow, shadow); sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.012; sun.shadow.radius = 2.5;
  const c = sun.shadow.camera; c.left = c.bottom = -8.5; c.right = c.top = 8.5; c.near = 1; c.far = 60;
  field.add(sun, sun.target);
  const follow = (p = [0, 0, 0]) => { sun.target.position.set(p[0], 1.5, p[2]); sun.position.copy(sun.target.position).addScaledVector(SUN, 30); };
  follow();
  return { sun, hemi, dome, follow };
}

// ---------- the stadium's shape ----------
/** The outline of the track at distance r from its centre line (a rectangle with two half circles), as a Shape in (x, z'). */
function stadiumPath(r, shape = new THREE.Shape()) {
  const h = TRACK.straight / 2;
  shape.moveTo(r, -h); shape.lineTo(r, h); shape.absarc(0, h, r, 0, Math.PI, false); shape.lineTo(-r, -h); shape.absarc(0, -h, r, Math.PI, 2 * Math.PI, false);
  return shape;
}
/** A flat shape on the ground; its texture coordinates are metres in the circle's frame. */
function flat(shape, mat, y, segs = 96) {
  const g = new THREE.ShapeGeometry(shape, segs); g.rotateX(-Math.PI / 2); g.translate(0, y, TRACK_Z);
  const m = new THREE.Mesh(g, mat); m.receiveShadow = true; return m;
}
function ringShape(r0, r1) { const s = stadiumPath(r1); s.holes.push(stadiumPath(r0, new THREE.Path())); return s; }
/** Points round the stadium at distance r: [x, z, outward x, outward z, metres along]. The straights and bends keep
 *  the same fractions for every r, so rows line up. `step`: about how far apart (m, at this r). */
const H = TRACK.straight / 2;
function around(r, k) {      // k in [0, 4): 0–1 right straight (towards −z), 1–2 far bend, 2–3 left straight, 3–4 near bend
  const s = Math.floor(k) % 4, u = k - Math.floor(k);
  if (s === 0) return [r, TRACK_Z + H - u * 2 * H, 1, 0];
  if (s === 1) { const a = u * Math.PI; return [r * Math.cos(a), TRACK_Z - H - r * Math.sin(a), Math.cos(a), -Math.sin(a)]; }
  if (s === 2) return [-r, TRACK_Z - H + u * 2 * H, -1, 0];
  const a = Math.PI + u * Math.PI; return [r * Math.cos(a), TRACK_Z + H - r * Math.sin(a), Math.cos(a), -Math.sin(a)];
}
const KS = (() => { const o = []; for (let s = 0; s < 4; s++) { const n = s % 2 ? 56 : 24; for (let i = 0; i < n; i++) o.push(s + i / n); } o.push(4); return o; })();
/** A surface swept round the stadium from a cross-section [[r, y], …] (each pair of points makes a flat strip). */
function sweep(profile, mat, { shadow = false } = {}) {
  const pos = [], nor = [], uv = [], idx = [];
  for (let j = 0; j + 1 < profile.length; j++) {
    const [r0, y0] = profile[j], [r1, y1] = profile[j + 1], L = Math.hypot(r1 - r0, y1 - y0) || 1, nr = -(y1 - y0) / L, ny = (r1 - r0) / L;
    const base = pos.length / 3; let along = 0, prev = null;
    KS.forEach((k, i) => {
      const a = around(r0, k), b = around(r1, k); if (prev) along += Math.hypot(a[0] - prev[0], a[1] - prev[1]); prev = a;
      pos.push(a[0], y0, a[1], b[0], y1, b[1]); for (let q = 0; q < 2; q++) nor.push(a[2] * nr, ny, a[3] * nr);
      uv.push(along, 0, along, L);
      if (i) { const v = base + 2 * i; idx.push(v - 2, v - 1, v, v, v - 1, v + 1); }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  const m = new THREE.Mesh(g, mat); m.castShadow = shadow; return m;
}

// ---------- the stands ----------
function seatGeometry() {
  // a seat pan and a back, facing +z; the edges curl a little so they catch the light
  const pan = new THREE.PlaneGeometry(0.44, 0.4, 1, 1); pan.rotateX(-Math.PI / 2 + 0.06); pan.translate(0, 0.42, 0.02);
  const back = new THREE.PlaneGeometry(0.44, 0.42, 1, 1); back.rotateX(-0.18); back.translate(0, 0.66, -0.22);
  return merge([pan, back]);
}
function personGeometry(fine) {
  const s = fine ? 8 : 6;
  const chest = new THREE.CylinderGeometry(0.19, 0.15, 0.5, s, 1, !fine); chest.scale(1, 1, 0.62); chest.translate(0, 0.74, -0.06);
  const arms = [1, -1].map((k) => { const g = bar([k * 0.21, 0.92, -0.05], [k * 0.2, 0.6, 0.16], 0.055, 0.06, 5); return g; });
  const legs = new THREE.BoxGeometry(0.34, 0.14, 0.42); legs.translate(0, 0.5, 0.14);
  const dark = (g, k) => { const n = g.attributes.position.count; g.setAttribute("color", new THREE.Float32BufferAttribute(new Array(n * 3).fill(k), 3)); return g; };
  const body = merge([dark(chest, 1), ...(fine ? arms.map((g) => dark(g, 0.92)) : []), dark(legs, 0.28)]);
  const head = new THREE.IcosahedronGeometry(0.115, fine ? 2 : 0); head.scale(0.88, 1.12, 1); head.translate(0, 1.14, -0.02);
  const p = head.attributes.position, c = [];
  for (let i = 0; i < p.count; i++) { const hair = p.getY(i) > 1.17 || p.getZ(i) < -0.05; c.push(...(hair ? [0.16, 0.12, 0.10] : [1, 1, 1])); }
  head.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
  return { body, head };
}
function buildStands(group, { fine, crowd }) {
  const concrete = inStadium(new THREE.MeshLambertMaterial({ color: 0xa3a6aa }), { key: "stand" });
  const white = inStadium(new THREE.MeshLambertMaterial({ color: 0xe9ecef, side: THREE.DoubleSide }), { key: "stand" });
  const dark = inStadium(new THREE.MeshLambertMaterial({ color: 0x2b3340, side: THREE.DoubleSide }), { key: "stand" });
  const steps = (t) => { const p = []; for (let i = 0; i < t.rows; i++) { const r = t.r + i * t.deep, y = t.y + i * t.rise; p.push([r, y], [r + t.deep, y], [r + t.deep, y + t.rise]); } return p; };
  group.add(sweep(steps(LOW), concrete), sweep(steps(UP), concrete));
  // the front wall with a coloured band, the balcony front of the upper stand with a band of light, the boxes between
  group.add(sweep([[LOW.r, 0], [LOW.r, LOW.y + 0.95], [LOW.r + 0.14, LOW.y + 0.95], [LOW.r + 0.14, LOW.y]], inStadium(new THREE.MeshLambertMaterial({ color: 0x1b3f78 }), { key: "stand" })));
  group.add(sweep([[LOW.r - 0.01, LOW.y + 0.72], [LOW.r - 0.01, LOW.y + 0.86]], inStadium(new THREE.MeshLambertMaterial({ color: 0xf2f4f6 }), { key: "stand" })));
  const lowTop = [LOW.r + LOW.rows * LOW.deep, LOW.y + LOW.rows * LOW.rise];
  group.add(sweep([lowTop, [lowTop[0] + 1.6, lowTop[1]], [lowTop[0] + 1.6, UP.y - 0.7]], inStadium(new THREE.MeshStandardMaterial({ color: 0x1c2733, roughness: 0.12, metalness: 0.2 }), { key: "glass" })));
  group.add(sweep([[UP.r - 0.2, UP.y - 0.75], [UP.r + 6, UP.y - 0.75]].reverse(), white));
  group.add(sweep([[UP.r - 0.2, UP.y - 0.75], [UP.r - 0.2, UP.y + 0.9], [UP.r - 0.02, UP.y + 0.9], [UP.r - 0.02, UP.y]], white));
  const led = new THREE.MeshBasicMaterial({ color: 0x3f7fe0 }); led.color.multiplyScalar(1.1);
  group.add(sweep([[UP.r - 0.22, UP.y - 0.45], [UP.r - 0.22, UP.y + 0.4]], led));
  const upTop = [UP.r + UP.rows * UP.deep, UP.y + UP.rows * UP.rise];
  group.add(sweep([upTop, [upTop[0], upTop[1] + 1.2], [upTop[0] + 2.4, upTop[1] + 1.2], [upTop[0] + 2.4, ROOF.yOut]], white), sweep([[upTop[0] + 2.8, ROOF.yOut], [upTop[0] + 2.8, 0]], dark));
  // the roof: a pale skin over trusses, a bright rim with lamps
  const skin = inStadium(new THREE.MeshLambertMaterial({ color: 0xf4f6f8, side: THREE.DoubleSide, emissive: 0xb9c6d6, emissiveIntensity: 0.34 }), { key: "stand" });
  group.add(sweep([[ROOF.in, ROOF.yIn], [ROOF.out, ROOF.yOut]], skin));
  group.add(sweep([[ROOF.in - 0.3, ROOF.yIn - 1.1], [ROOF.in - 0.3, ROOF.yIn + 0.5], [ROOF.in + 0.5, ROOF.yIn + 0.5]], white), sweep([[ROOF.in + 0.5, ROOF.yIn - 1.1], [ROOF.in - 0.3, ROOF.yIn - 1.1]], white));
  const parts = [], lamps = [];
  for (let s = 0; s < 4; s++) { const n = s % 2 ? 18 : 9; for (let i = 0; i < n; i++) {
    const k = s + i / n, at = (r, y) => { const q = around(r, k); return [q[0], y, q[1]]; };
    const I = (r) => ROOF.yIn + ((ROOF.yOut - ROOF.yIn) * (r - ROOF.in)) / (ROOF.out - ROOF.in);
    const low = (r) => I(r) - 0.6 - 1.9 * Math.sin((Math.PI * (r - ROOF.in)) / (ROOF.out - ROOF.in) * 0.62 + 0.2);
    let prev = null;
    for (let r = ROOF.in; r <= 86.1; r += 4) {
      const a = at(r, low(r)); if (prev) { parts.push(bar(at(prev, low(prev)), a, 0.13, 0.13, 6), bar(at(prev, I(prev) - 0.15), a, 0.07, 0.07, 5)); }
      parts.push(bar(a, at(r, I(r) - 0.1), 0.07, 0.07, 5)); prev = r;
    }
    parts.push(bar(at(86, 0), at(86, low(86)), 0.42, 0.3, 10));
    const q = around(ROOF.in + 0.1, k + 0.5 / n), L = box(1.7, 0.28, 0.5, 0, 0, 0, Math.atan2(q[2], q[3])); L.translate(q[0], ROOF.yIn - 1.25, q[1]); lamps.push(L);
  } }
  group.add(new THREE.Mesh(merge(parts), white));
  group.add(new THREE.Mesh(merge(lamps), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.55, 1.4) })));

  // seats and people: many copies of one shape, in 16 groups round the stadium so what's behind you isn't drawn
  const R = rng(7), G = 16, seats = Array.from({ length: G }, () => []), people = Array.from({ length: G }, () => []);
  const shirts = [0xcfd0d2, 0xe6e6e2, 0x23272f, 0x31456e, 0x9c3a35, 0x3f6c9e, 0xc4a24a, 0x55775b, 0x8b8f98, 0xa9694a, 0x67506f, 0x9ab3c8, 0x3b3f4a, 0xcbbda2, 0x1b1e24, 0x6d727b];
  const skins = [0xe3b491, 0xd09c78, 0xb07a55, 0x8a5a3c, 0x5d3b28, 0xecc6a6];
  const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), yAxis = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  for (const [ti, t] of [[0, LOW], [1, UP]]) for (let row = 0; row < t.rows; row++) {
    const r = t.r + row * t.deep + 0.5, y = t.y + row * t.rise;
    for (let s = 0; s < 4; s++) {
      const L = s % 2 ? Math.PI * r : 2 * H, blocks = s % 2 ? 9 : 6, n = Math.floor(L / 0.52);
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5) / n, b = (u * blocks) % 1, aisle = 0.65 / (L / blocks);
        if (b < aisle || b > 1 - aisle) continue;
        const a = around(r, s + u), yaw = Math.atan2(-a[2], -a[3]), g = Math.min(G - 1, Math.floor(((s + u) / 4) * G));
        // the seats' colours make a loose pattern of blues with paler ones scattered in, denser towards the top
        const mix = R(), pale = mix < 0.10 + 0.16 * (row / t.rows);
        seats[g].push([a[0], y, a[1], yaw, pale ? 0x9fb0c6 : mix < 0.55 ? 0x1c3f78 : 0x244f8e]);
        const block = Math.sin((Math.floor(u * blocks) + s * 11 + ti * 5) * 12.9) * 0.5 + 0.5;
        const full = (s === 0 ? 0.86 : s === 2 ? 0.7 : 0.42) * (0.75 + 0.35 * block) * (ti ? 0.85 : 1);
        if (R() < full) people[g].push([a[0] + (R() - 0.5) * 0.06, y, a[1] + (R() - 0.5) * 0.06, yaw + (R() - 0.5) * 0.7, shirts[(R() * shirts.length) | 0], skins[(R() * skins.length) | 0], 0.92 + R() * 0.16]);
      }
    }
  }
  const col = new THREE.Color(), seatGeo = seatGeometry(), { body, head } = personGeometry(fine);
  const seatMat = inStadium(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), { key: "seat" });
  const move = `{ float h = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
    float up = smoothstep(h * 0.75, h * 0.75 + 0.2, uCheer); transformed.y += up * (0.30 + 0.10 * abs(sin(uTime * 6.0 + h * 40.0)));
    transformed.x += (0.012 + 0.03 * up) * sin(uTime * (0.7 + h) + h * 40.0) * position.y; }`;
  const manMat = inStadium(new THREE.MeshLambertMaterial({ vertexColors: true }), { key: "man", vert: move });
  const fill = (geo, mat, list, colour, scale) => {
    const m = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((o, i) => { q4.setFromAxisAngle(yAxis, o[3]); m.setMatrixAt(i, m4.compose(v.set(o[0], o[1], o[2]), q4, scale ? one.setScalar(o[6]) : one.setScalar(1))); m.setColorAt(i, col.setHex(o[colour])); });
    m.computeBoundingSphere(); group.add(m); if (scale) crowd.push([m, list.length]);
  };
  for (const l of people) for (let i = l.length - 1; i > 0; i--) { const j = (R() * (i + 1)) | 0; [l[i], l[j]] = [l[j], l[i]]; }   // in no order, so any part of them is spread out
  for (let g = 0; g < G; g++) { fill(seatGeo, seatMat, seats[g], 4); fill(body, manMat, people[g], 4, true); fill(head, manMat, people[g], 5, true); }
}

// ---------- the ground ----------
function buildGround(group, { blades }) {
  const Z0 = f(TRACK_Z);
  const far = new THREE.Mesh(new THREE.CircleGeometry(850, 64), new THREE.MeshLambertMaterial({ color: 0x7c8288 }));
  far.rotation.x = -Math.PI / 2; far.position.set(0, -0.08, TRACK_Z); group.add(far);
  // grass: the picture at two sizes so it never shows its repeat, patches, and the mower's stripes both ways
  const grassMat = inStadium(new THREE.MeshLambertMaterial({ map: tex("grass_top.jpg") }), { per: "pixel", key: "grass", head: NOISE(), frag: `
    vec2 gp = vF.xz; mat2 rt = mat2(0.86, 0.5, -0.5, 0.86);
    vec3 g1 = texture2D(map, gp / 2.6).rgb, g2 = texture2D(map, rt * gp / 7.3).rgb, g3 = texture2D(map, rt * rt * gp / 31.0).rgb;
    float k = smoothstep(0.35, 0.65, vn(gp * 0.7));
    vec3 gc = mix(g1, g2, 0.25 + 0.4 * k); gc *= 0.72 + 0.62 * (g3.g / 0.38) * 0.45;
    gc *= 0.86 + 0.30 * fbm(gp * 0.16);
    float sx = smoothstep(-0.03, 0.03, sin((gp.y - ${Z0}) * 3.14159 / 5.5)), sz = smoothstep(-0.03, 0.03, sin(gp.x * 3.14159 / 5.5));
    gc *= mix(0.90, 1.09, sx) * mix(0.95, 1.05, sz);
    diffuseColor.rgb = mix(vec3(dot(gc, vec3(0.3, 0.6, 0.1))), gc, 0.80) * vec3(1.10, 1.08, 0.92);` });
  group.add(flat(stadiumPath(TRACK.r), grassMat, 0));
  const layer = (o, n) => ({ polygonOffset: true, polygonOffsetFactor: -n, polygonOffsetUnits: -n, ...o });
  const trackMat = inStadium(new THREE.MeshStandardMaterial(layer({ map: tex("track.jpg"), roughness: 0.86 }, 2)), { per: "pixel", key: "track", head: NOISE(),
    frag: `vec3 tc = mix(texture2D(map, vF.xz / 2.2).rgb, texture2D(map, vF.zx / 5.7).rgb, 0.45); diffuseColor.rgb = tc * vec3(1.05, 0.86, 0.82) * (0.9 + 0.2 * fbm(vF.xz * 0.12));` });
  group.add(flat(ringShape(TRACK.r, OUTER), trackMat, 0.008));
  const apron = inStadium(new THREE.MeshStandardMaterial(layer({ map: tex("track.jpg"), roughness: 0.9 }, 2)), { per: "pixel", key: "apron", head: NOISE(),
    frag: `float ag = dot(texture2D(map, vF.xz / 3.1).rgb, vec3(0.4)); diffuseColor.rgb = vec3(0.10, 0.21, 0.37) * (0.55 + 1.5 * ag);` });
  group.add(flat(ringShape(OUTER, LOW.r), apron, 0.006));
  const paintMat = (n = 4) => inStadium(new THREE.MeshLambertMaterial(layer({ color: 0xf2f2ee }, n)), { per: "pixel", key: "line" });
  const lineMat = paintMat();
  for (let i = 0; i <= TRACK.lanes; i++) { const r = TRACK.r + i * TRACK.lane; group.add(flat(ringShape(r - 0.025, r + 0.025), lineMat, 0.014, 128)); }
  // the kerb on the inside of the track
  group.add(sweep([[TRACK.r - 0.05, 0], [TRACK.r - 0.05, 0.05], [TRACK.r, 0.05], [TRACK.r, 0]], inStadium(new THREE.MeshLambertMaterial({ color: 0xe8e8e4 }), { key: "stand" })));

  // the pad: poured concrete with joints and wear, then the circle, smoother and darker, with its steel ring
  const PAD = CAGE_R + 1.35;
  const conc = (tint, scale, extra, n) => inStadium(new THREE.MeshStandardMaterial(layer({ map: tex("concrete_top.jpg"), bumpMap: tex("concrete_top.jpg", { srgb: false }), bumpScale: 0.6, roughness: 0.88 }, n)), { per: "pixel", key: `conc${n}`, head: NOISE(),
    frag: `vec2 cp = vF.xz; vec3 cc = mix(texture2D(map, cp / ${f(scale)}).rgb, texture2D(map, mat2(0.8,0.6,-0.6,0.8) * cp / ${f(scale * 2.7)}).rgb, 0.4);
      diffuseColor.rgb = cc * ${tint} * (0.80 + 0.36 * fbm(cp * 1.7)); ${extra}` });
  const disc = (r, mat, y, seg = 128) => { const g = new THREE.CircleGeometry(r, seg), u = g.attributes.uv, p = g.attributes.position; for (let i = 0; i < u.count; i++) u.setXY(i, p.getX(i) / 1.4, p.getY(i) / 1.4); g.rotateX(-Math.PI / 2); g.translate(0, y, 0); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; group.add(m); return m; };
  disc(PAD, conc("vec3(0.74, 0.73, 0.70)", 1.9, `
      { float a = atan(cp.y, cp.x) * 8.0 / 6.2831853 + 0.5, rr = length(cp); float j = abs(fract(a) - 0.5) * 6.2831853 / 8.0 * rr;
        float jn = min(j, abs(rr - 2.55)); if (rr > 1.2) diffuseColor.rgb *= mix(0.42, 1.0, smoothstep(0.004, 0.012, jn)); diffuseColor.rgb *= mix(0.72, 1.0, smoothstep(0.0, 0.5, ${f(PAD)} - rr + 0.1)); }`, 2), 0.02);
  disc(CIRCLE_R, conc("vec3(0.44, 0.44, 0.45)", 1.3, `
      { float rr = length(cp), s = fbm(vec2(atan(cp.y, cp.x) * 2.0, rr * 9.0)); diffuseColor.rgb *= 0.86 + 0.34 * s; diffuseColor.rgb *= 1.0 - 0.18 * smoothstep(0.75, 0.2, abs(rr - 0.45) * 2.4); }`, 4), 0.024);
  const steel = inStadium(new THREE.MeshStandardMaterial(layer({ color: 0xf4f4f1, roughness: 0.42, metalness: 0.1 }, 6)), { per: "pixel", key: "line" });
  const rim = new THREE.Mesh(new THREE.LatheGeometry([[CIRCLE_R, 0.02], [CIRCLE_R, 0.036], [CIRCLE_R + 0.006, 0.04], [CIRCLE_R + 0.03, 0.04], [CIRCLE_R + 0.036, 0.036], [CIRCLE_R + 0.036, 0.02]].reverse().map((q) => new THREE.Vector2(...q)), 160), steel); rim.material.side = THREE.DoubleSide;
  rim.receiveShadow = rim.castShadow = true; group.add(rim);
  const strip = (w, L, x, y, z, ry, mat = lineMat) => { const g = new THREE.PlaneGeometry(w, L); g.rotateX(-Math.PI / 2); g.rotateY(ry); g.translate(x, y, z); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; group.add(m); };
  const over = paintMat(7);
  for (const s of [1, -1]) strip(0.75, 0.05, s * (CIRCLE_R + 0.036 + 0.375), 0.027, 0, 0, over);
  // the sector lines (5 cm wide), and an arc every 10 m
  for (const s of [1, -1]) { const a = s * SECTOR_HALF, L = 90 - CIRCLE_R - 0.04, mid = CIRCLE_R + 0.04 + L / 2; strip(0.05, L, mid * Math.sin(a), 0.029, -mid * Math.cos(a), -a, over); }
  for (let d = 10; d <= 80; d += 10) {
    const r = d + CIRCLE_R, g = new THREE.RingGeometry(r - 0.035, r + 0.035, 96, 1, Math.PI / 2 - SECTOR_HALF, 2 * SECTOR_HALF); g.rotateX(-Math.PI / 2); g.translate(0, 0.02, 0);
    const m = new THREE.Mesh(g, lineMat); m.receiveShadow = true; group.add(m);
  }
  // mown grass standing up round the pad, where you look at it from close by
  const R = rng(3), blade = [];
  for (let i = 0; i < 9; i++) {
    const a = R() * 6.283, x = (R() - 0.5) * 0.1, z = (R() - 0.5) * 0.1, h = 0.016 + R() * 0.018, w = 0.0028 + R() * 0.002, lx = (R() - 0.5) * 0.03, lz = (R() - 0.5) * 0.03, cx = Math.cos(a) * w, cz = Math.sin(a) * w;
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute([x - cx, 0, z - cz, x + cx, 0, z + cz, x + lx, h, z + lz], 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3)); g.setAttribute("color", new THREE.Float32BufferAttribute([0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 1.35, 1.35, 1.2], 3)); blade.push(g);
  }
  const tuft = merge(blade), tm = new THREE.InstancedMesh(tuft, inStadium(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), { key: "seat" }), blades);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), sc = new THREE.Vector3(), c = new THREE.Color();
  for (let i = 0; i < blades; i++) {
    const u = R(), r = PAD - 0.02 + (blades > 20000 ? 9 : 4.5) * Math.pow(u, 1.5), a = R() * 6.2832; const k = (0.8 + R() * 0.7) * Math.pow(1 - u, 0.35) + 0.05;
    p.set(r * Math.sin(a), 0, r * Math.cos(a));
    const az = Math.abs(Math.atan2(p.x, -p.z)); if (Math.abs(r * Math.sin(az - SECTOR_HALF)) < 0.09 && p.z < 0) sc.setScalar(0.001); else sc.set(1.2, k, 1.2);
    tm.setMatrixAt(i, m4.compose(p, q.setFromAxisAngle(Y, R() * 6.283), sc)); tm.setColorAt(i, c.setRGB(0.115 + R() * 0.06, 0.20 + R() * 0.07, 0.036 + R() * 0.03));
  }
  tm.receiveShadow = true; group.add(tm);
}

/** The distance markers: white wedges on the grass beside the sector lines. */
function buildSigns(group) {
  for (let d = 10; d <= 80; d += 10) {
    const cv = document.createElement("canvas"); cv.width = 512; cv.height = 300; const g = cv.getContext("2d");
    g.fillStyle = "#fbfbf9"; g.fillRect(0, 0, 512, 300); g.fillStyle = "#15305e"; g.fillRect(0, 262, 512, 38);
    g.font = "700 220px Arial, Helvetica, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(`${d}`, 256, 140);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16;
    const face = inStadium(new THREE.MeshLambertMaterial({ map: t }), { key: "stand" }), side = inStadium(new THREE.MeshLambertMaterial({ color: 0xe3e5e6 }), { key: "stand" });
    for (const s of [1, -1]) {
      const r = d + CIRCLE_R, a = s * (SECTOR_HALF + 0.85 / r), w = 0.95, h = 0.56, dp = 0.3, o = new THREE.Group();
      const f0 = new THREE.Mesh(new THREE.PlaneGeometry(w, Math.hypot(h, dp * 0.7)), face); f0.rotation.x = -Math.atan2(dp * 0.7, h); f0.position.set(0, h / 2, dp * 0.35);
      const b = new THREE.Mesh(new THREE.PlaneGeometry(w, h), side); b.rotation.y = Math.PI;
      const tri = (x, n) => { const q = new THREE.BufferGeometry(); q.setAttribute("position", new THREE.Float32BufferAttribute(n > 0 ? [x, 0, 0, x, h, 0, x, 0, dp * 0.7] : [x, 0, 0, x, 0, dp * 0.7, x, h, 0], 3)); q.computeVertexNormals(); return new THREE.Mesh(q, side); };
      o.add(f0, b, tri(w / 2, 1), tri(-w / 2, -1)); o.traverse((m) => { m.castShadow = true; });
      o.position.set(r * Math.sin(a), 0, -r * Math.cos(a)); o.rotation.y = -a; group.add(o);
    }
  }
}

/** The safety cage: a net 7 m high round the back and sides (open ±45° at the front), hung inside steel masts with arms. */
function buildCage(group) {
  const span = 2 * Math.PI - 2 * CAGE_OPEN, th0 = Math.PI + CAGE_OPEN, at = (th, r, y) => [r * Math.sin(th), y, r * Math.cos(th)];
  const geo = new THREE.CylinderGeometry(CAGE_R, CAGE_R, CAGE_H, 128, 1, true, th0, span);
  // the net's cords are drawn by the shader, each as wide as a real one (3 mm, 45 mm apart): sharp near by, and a
  // smooth veil further off, with no flicker
  const net = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, extensions: { derivatives: true },
    uniforms: { uLen: { value: CAGE_R * span }, uH: { value: CAGE_H }, uK: { value: 1 }, uDim: { value: 1 } },
    vertexShader: "varying vec2 v; varying vec3 n; void main(){ v = uv; n = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `uniform float uLen, uH, uK, uDim; varying vec2 v; varying vec3 n;
      float cord(float x){ const float P = 0.045, W = 0.0032; float fw = max(fwidth(x), 1e-6), d = abs(fract(x / P) - 0.5) * P;
        float sharp = clamp((W * 0.5 - (P * 0.5 - d)) / fw + 0.5, 0.0, 1.0) * min(1.0, W / fw + 0.25); return mix(sharp, W / P, smoothstep(0.25, 0.6, fw / P)); }
      void main(){ vec2 p = v * vec2(uLen, uH); p.y += 0.06 * sin(v.x * 50.265) * v.y;
        float a = cord((p.x + p.y) * 0.7071), b = cord((p.x - p.y) * 0.7071), c = 1.0 - (1.0 - a) * (1.0 - b);
        float edge = smoothstep(0.03, 0.02, min(min(p.y, uH - p.y), min(p.x, uLen - p.x))); c = max(c, edge);
        vec3 col = vec3(0.60, 0.63, 0.66) * (0.7 + 0.3 * abs(n.x)); gl_FragColor = vec4(col * uDim, c * uK);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` }));
  net.position.y = CAGE_H / 2 + 0.03; net.renderOrder = 5; group.add(net);
  const steel = new THREE.MeshStandardMaterial({ color: 0xaab1b9, metalness: 0.75, roughness: 0.42 });
  const parts = [], pads = [], N = 8, RM = CAGE_R + 0.62, top = CAGE_H + 0.35;
  for (let i = 0; i <= N; i++) {
    const th = th0 + (span * i) / N;
    parts.push(bar(at(th, RM, 0.02), at(th, RM, top), 0.052, 0.042, 20), bar(at(th, RM, top - 0.05), at(th, CAGE_R, CAGE_H + 0.05), 0.032, 0.028, 12), bar(at(th, RM, top - 0.9), at(th, CAGE_R + 0.2, CAGE_H + 0.13), 0.02, 0.02, 8));
    const b = box(0.34, 0.025, 0.34, 0, 0.035, 0, th); b.translate(RM * Math.sin(th), 0, RM * Math.cos(th)); parts.push(b);
    for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { const q = new THREE.CylinderGeometry(0.014, 0.014, 0.03, 6); q.translate(x * 0.12, 0.06, z * 0.12); q.rotateY(th); q.translate(RM * Math.sin(th), 0, RM * Math.cos(th)); parts.push(q); }
    const pad = new THREE.CylinderGeometry(0.1, 0.1, 1.7, 24); pad.translate(RM * Math.sin(th), 0.95, RM * Math.cos(th)); pads.push(pad);
  }
  const hoop = (y, r, w) => { const pts = []; for (let i = 0; i <= 90; i++) pts.push(new THREE.Vector3(...at(th0 + (span * i) / 90, r, y))); return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 180, w, 8, false); };
  parts.push(hoop(CAGE_H + 0.05, CAGE_R, 0.016), hoop(top - 0.08, RM, 0.026));
  const m = new THREE.Mesh(merge(parts), steel); m.castShadow = m.receiveShadow = true; group.add(m);
  const pm = new THREE.Mesh(merge(pads), new THREE.MeshStandardMaterial({ color: 0x1f57a8, roughness: 0.62 })); pm.castShadow = pm.receiveShadow = true; group.add(pm);
  return { net, frame: [m, pm] };
}

/** Things standing about: the rack with spare hammers, a bench, marker cones. */
function buildProps(group) {
  const steel = new THREE.MeshStandardMaterial({ color: 0x8f98a3, metalness: 0.7, roughness: 0.4 }), black = new THREE.MeshStandardMaterial({ color: 0x24272c, metalness: 0.5, roughness: 0.35 });
  const rack = new THREE.Group(), fr = [], balls = [];
  for (const x of [-0.8, 0.8]) fr.push(bar([x, 0, 0.22], [x, 0.95, 0], 0.02), bar([x, 0, -0.22], [x, 0.95, 0], 0.02));
  fr.push(bar([-0.86, 0.95, 0], [0.86, 0.95, 0], 0.02), bar([-0.8, 0.12, 0.19], [0.8, 0.12, 0.19], 0.014), bar([-0.8, 0.12, -0.19], [0.8, 0.12, -0.19], 0.014));
  for (let i = 0; i < 5; i++) { const x = -0.6 + i * 0.3, s = new THREE.SphereGeometry(BALL_R, 32, 20); s.translate(x, 0.16, 0); balls.push(s); fr.push(bar([x, 0.21, 0], [x, 0.92, 0], 0.003, 0.003, 6)); }
  rack.add(new THREE.Mesh(merge(fr), steel), new THREE.Mesh(merge(balls), black)); rack.position.set(5.9, 0, 2.6); rack.rotation.y = -1.15; group.add(rack);
  const bench = new THREE.Group(), wood = new THREE.MeshStandardMaterial({ color: 0xb98a58, roughness: 0.7 });
  bench.add(new THREE.Mesh(merge([0, 1, 2].map((i) => box(1.8, 0.035, 0.11, 0, 0.45, -0.13 + i * 0.13))), wood), new THREE.Mesh(merge([-0.7, 0.7].flatMap((x) => [bar([x, 0, -0.17], [x, 0.43, -0.12], 0.02), bar([x, 0, 0.17], [x, 0.43, 0.12], 0.02)])), steel));
  bench.position.set(6.6, 0, 0.3); bench.rotation.y = -1.45; group.add(bench);
  const cones = [];
  for (const [x, z] of [[-5.4, -4.2], [5.4, -4.2], [-6.8, 1.2], [-6.2, 3.4]]) { const c = new THREE.ConeGeometry(0.11, 0.42, 24, 1, true); c.translate(x, 0.23, z); cones.push(c, box(0.3, 0.025, 0.3, x, 0.013, z, 0.4)); }
  group.add(new THREE.Mesh(merge(cones), new THREE.MeshStandardMaterial({ color: 0xf0641e, roughness: 0.6 })));
  for (const g of [rack, bench]) g.traverse((m) => { m.castShadow = m.receiveShadow = true; }); group.children[group.children.length - 1].castShadow = true;
}

/**
 * The stadium, in the circle's frame. fine: more detail in the crowd and the grass (for a computer; a headset draws
 * everything twice, 90 times a second, so it gets a little less). Returns { group, net, frame, tick(dt), cheer(k) }.
 */
export function buildStadium({ fine = true } = {}) {
  LIGHT = !fine;
  const group = new THREE.Group(), crowd = [];
  buildGround(group, { blades: fine ? 60000 : 9000 });
  buildSigns(group);
  buildStands(group, { fine, crowd });
  const { net, frame } = buildCage(group);
  buildProps(group);
  let want = 0;
  return { group, net, frame,
    /** How much of the crowd is there, 0 to 1 (a headset that can't keep up gets fewer people). */
    setCrowd(k) { for (const [m, n] of crowd) m.count = Math.round(n * k); },
    /** Run the crowd: small movements, and standing up after a good throw. */
    tick(dt) { shared.uTime.value += dt; want = Math.max(0, want - dt * 0.28); shared.uCheer.value += (Math.min(1, want) - shared.uCheer.value) * Math.min(1, dt * 4); },
    cheer(k = 1) { want = 0.4 + 1.2 * k; } };
}

// ---------- the hammer ----------
/**
 * The hammer: a steel ball, a swivel, 3 mm wire and a triangular handle. update(handle, ball, axis) puts the handle's
 * bar at one point and the ball at the other, with the wire between them; axis: the way the bar lies (in the hand).
 */
export function makeHammer() {
  const group = new THREE.Group();
  const iron = new THREE.MeshStandardMaterial({ map: tex("ball.jpg", { repeat: false }), color: 0xa9adb5, metalness: 0.82, roughness: 0.3 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xc3c8ce, metalness: 0.9, roughness: 0.26 });
  const ball = new THREE.Group();            // the ball with its swivel on top (+y towards the handle)
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 64, 40), iron);
  const neck = merge([new THREE.CylinderGeometry(0.009, 0.014, 0.018, 20).translate(0, BALL_R + 0.006, 0), new THREE.TorusGeometry(0.008, 0.0028, 10, 24).translate(0, BALL_R + 0.022, 0)]);
  ball.add(sphere, new THREE.Mesh(neck, steel));
  // the handle: a rounded triangle of steel rod with a grip on the bar you hold (the bar along x, the point at −y)
  const handle = new THREE.Group(), W = 0.058, D = 0.095;
  const pts = [[-W, 0], [W, 0], [W * 0.92, -0.012], [0.008, -D], [-0.008, -D], [-W * 0.92, -0.012]].map(([x, y]) => new THREE.Vector3(x, y, 0));
  const rod = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true, "catmullrom", 0.12), 120, 0.0042, 10, true), steel);
  const grip = new THREE.Mesh(new THREE.CapsuleGeometry(0.0105, 0.088, 8, 20).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x23211f, roughness: 0.85 }));
  handle.add(rod, grip, new THREE.Mesh(new THREE.TorusGeometry(0.007, 0.0022, 8, 20).rotateY(Math.PI / 2).translate(0, -D - 0.004, 0), steel));
  const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, 1, 10, 1), steel);
  // away from the circle (out of the sharp shadow map) a soft shadow under the ball
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(BALL_R * 1.6, 32), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { k: { value: 0.5 } },
    vertexShader: "varying vec2 v; void main(){ v = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }", fragmentShader: "uniform float k; varying vec2 v; void main(){ gl_FragColor = vec4(0.0, 0.01, 0.0, k * smoothstep(1.0, 0.35, length(v))); }" }));
  shadow.rotation.x = -Math.PI / 2;
  group.add(ball, handle, wire, shadow);
  group.traverse((m) => { if (m.isMesh && m !== shadow) { m.castShadow = m.receiveShadow = true; m.frustumCulled = false; } });
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), x = new THREE.Vector3(), z = new THREE.Vector3(), m = new THREE.Matrix4();
  function update(handleP, ballP, axis = null) {
    a.fromArray(handleP); b.fromArray(ballP); d.subVectors(a, b); const L = d.length() || 1; d.divideScalar(L);    // d: from the ball to the handle
    ball.position.copy(b); ball.quaternion.setFromUnitVectors(up, d);
    x.fromArray(axis || [-d.z, 0, d.x]); x.addScaledVector(d, -x.dot(d)); if (x.lengthSq() < 1e-6) x.set(1, 0, 0).addScaledVector(d, -d.x); x.normalize();
    z.crossVectors(x, d); handle.quaternion.setFromRotationMatrix(m.makeBasis(x, d, z)); handle.position.copy(a);
    const p0 = BALL_R + 0.03, p1 = L - D - 0.008, len = Math.max(0.01, p1 - p0);
    wire.position.copy(b).addScaledVector(d, p0 + len / 2); wire.quaternion.copy(ball.quaternion); wire.scale.set(1, len, 1);
    const h = Math.max(0, b.y - BALL_R), out = Math.hypot(b.x, b.z) > 8;
    shadow.visible = out; shadow.position.set(b.x - (SUN.x / SUN.y) * b.y, 0.034, b.z - (SUN.z / SUN.y) * b.y);
    shadow.material.uniforms.k.value = 0.6 / (1 + h * 0.12); shadow.scale.setScalar(1 + h * 0.03);
  }
  return { group, ball: sphere, handle, wire, update };
}

/** A landed hammer's ball with its flag: the distance on a yellow plate that always faces you. far: made bigger with
 *  the distance from the circle, so it can be read from there. */
let ballLook = null;
export function makeFlag(p, text, { far = true } = {}) {
  const g = new THREE.Group();      // the plate is g.userData.label
  ballLook = ballLook || { geo: new THREE.SphereGeometry(BALL_R, 48, 32), mat: new THREE.MeshStandardMaterial({ map: tex("ball.jpg", { repeat: false }), color: 0xa9adb5, metalness: 0.82, roughness: 0.3 }) };
  const b = new THREE.Mesh(ballLook.geo, ballLook.mat); b.position.set(p[0], BALL_R, p[2]); g.add(b);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 2.5, 10), new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.4 }));
  pole.position.set(p[0] + 0.12, 1.25, p[2]); pole.castShadow = true; g.add(pole);
  const cv = document.createElement("canvas"); cv.width = 640; cv.height = 220;
  const c = cv.getContext("2d"); c.fillStyle = "#f6c445"; c.beginPath(); c.roundRect(4, 4, 632, 212, 40); c.fill();
  c.fillStyle = "#141a28"; c.font = "700 128px Arial, Helvetica, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(text, 320, 116);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const k = far ? Math.max(1, Math.hypot(p[0], p[2]) / 22) : 1;
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, toneMapped: false })); label.scale.set(2.0 * k, 0.69 * k, 1); label.position.set(p[0] + 0.12, 2.6 + 0.36 * k, p[2]); g.add(label); g.userData.label = label;
  return g;
}
