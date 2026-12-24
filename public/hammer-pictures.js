// vr.phylab.uk — Hammer throw, the picture page (/hammer/pictures/): choose a throw, stop it at any moment, look at it
// from anywhere, and save the picture (up to 3840 × 2160 and larger), for a paper or a talk.
//
// The throws are the recorded ones (the same list as the big screen), examples worked out by the page itself with the
// same physics (marked as such), or one opened from a file saved here before.
// When nothing moves, the picture is built up from many: each has the camera a fraction of a pixel aside, the sun at
// another point of its disc, and the light of the sky coming from another direction with its own shadows. Together they
// give smooth edges, soft shadows, and the darkening where things touch. A saved picture is always made this way.
import * as THREE from "/vendor/three/three.min.js";
import * as P from "/hammer-physics.js";
import { buildStadium, makeHammer, makeFlag, setLight, shared, SUN, texturesReady } from "/hammer-scene.js";
import { F, v3, frameAt, readRecord, ballPath, releaseOf, followThrough, turningAt, simulateThrow } from "/hammer-record.js";
import { connect } from "/hammer-net.js";

const SAMPLES = 160, SIZES = [["3840 × 2160 (16:9)", 3840, 2160], ["1920 × 1080 (16:9)", 1920, 1080], ["3600 × 2400 (3:2)", 3600, 2400], ["3200 × 2400 (4:3)", 3200, 2400], ["3000 × 3000 (square)", 3000, 3000], ["2400 × 3200 (upright)", 2400, 3200]];
const EXAMPLES = [["Let go at the right moment", { letGo: 0 }], ["Let go too early", { letGo: 0.45 }], ["Let go too late", { letGo: -0.45 }]];
const LAYERS = [["path", "Path of the ball", true], ["ghosts", "Hammer at equal times", false], ["dots", "Dots at equal times", false], ["ground", "Path seen on the ground", false], ["circle", "Circle of the last turn", false], ["arrow", "Velocity at the release", false], ["flag", "Flag at the landing", true], ["thrower", "Athlete", true], ["net", "Net", true], ["cage", "Masts of the net", true], ["crowd", "People in the stands", true]];

// ---------- lines as wide as asked for on the picture, whatever the distance ----------
function makeLines() {
  const geo = new THREE.InstancedBufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); geo.setIndex([0, 1, 2, 0, 2, 3]);
  const uAspect = { value: 1 }, uB = { value: 1 };
  // drawn twice: a dark line, and the coloured one inside it, a little nearer
  const [mat, edge] = [[0.0021, 0.0007, 1], [0.0032, 0.0003, 0]].map(([wide, near, ink]) => new THREE.ShaderMaterial({ uniforms: { uAspect, uB, uW: { value: wide }, uNear: { value: near }, uInk: { value: ink } }, side: THREE.DoubleSide,
    vertexShader: `attribute vec3 a, b, c; attribute float w; uniform float uAspect, uW, uNear; varying vec2 p, q, r; varying vec3 col; varying float vw;
      void main(){ vec4 A = modelViewMatrix * vec4(a, 1.0), B = modelViewMatrix * vec4(b, 1.0); float n = -0.05; if (A.z > n && B.z < n) A = mix(A, B, (A.z - n) / (A.z - B.z)); else if (B.z > n && A.z < n) B = mix(B, A, (B.z - n) / (B.z - A.z));
        A = projectionMatrix * A; B = projectionMatrix * B; vec2 s = vec2(uAspect, 1.0); q = A.xy / A.w * s; r = B.xy / B.w * s; vec2 d = r - q; d = length(d) > 1e-6 ? normalize(d) : vec2(1.0, 0.0); vw = uW * w * 2.0;
        p = (position.x < 0.0 ? q - d * vw : r + d * vw) + vec2(-d.y, d.x) * position.y * vw; vec4 e = position.x < 0.0 ? A : B; col = c;
        gl_Position = vec4(p / s * e.w, e.z - uNear * e.w, e.w); }`,
    fragmentShader: `uniform float uB, uInk; varying vec2 p, q, r; varying vec3 col; varying float vw; void main(){ vec2 d = r - q; float h = clamp(dot(p - q, d) / max(dot(d, d), 1e-9), 0.0, 1.0), l = length(p - q - d * h) / vw; if (l > 1.0) discard;
      gl_FragColor = vec4(mix(vec3(0.012, 0.016, 0.03), col, uInk) * uB, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` }));
  const mesh = new THREE.Mesh(geo, mat), back = new THREE.Mesh(geo, edge); mesh.add(back); mesh.frustumCulled = back.frustumCulled = false; mesh.renderOrder = 7; back.renderOrder = 6;
  let segs = [];
  return { mesh, mat, clear() { segs = []; },
    line(pts, colour, w = 1) { const c = new THREE.Color(colour); for (let i = 0; i + 1 < pts.length; i++) segs.push([pts[i], pts[i + 1], c, w]); },
    dash(pts, colour, w, on = 0.09, off = 0.06) { let s = 0; const c = new THREE.Color(colour); for (let i = 0; i + 1 < pts.length; i++) { const L = Math.hypot(...[0, 1, 2].map((k) => pts[i + 1][k] - pts[i][k])); if (s % (on + off) < on) segs.push([pts[i], pts[i + 1], c, w]); s += L; } },
    dot(p, colour, w = 2.4) { segs.push([p, p, new THREE.Color(colour), w]); },
    done() { const n = segs.length, A = new Float32Array(n * 3), B = new Float32Array(n * 3), C = new Float32Array(n * 3), W = new Float32Array(n);
      segs.forEach(([a, b, c, w], i) => { for (let k = 0; k < 3; k++) { A[i * 3 + k] = a[k]; B[i * 3 + k] = b[k]; } c.toArray(C, i * 3); W[i] = w; });
      for (const [k, x, m] of [["a", A, 3], ["b", B, 3], ["c", C, 3], ["w", W, 1]]) geo.setAttribute(k, new THREE.InstancedBufferAttribute(x, m)); geo.instanceCount = n; mesh.visible = n > 0; geo._maxInstanceCount = n; } };
}
/** A path [x, y, z, t] made finer with a smooth curve through its points. */
function fine(pts, k = 4) {
  if (pts.length < 3) return pts; const o = [];
  for (let i = 0; i + 1 < pts.length; i++) { const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let j = 0; j < k; j++) { const t = j / k; o.push([0, 1, 2].map((q) => 0.5 * (2 * p1[q] + (p2[q] - p0[q]) * t + (2 * p0[q] - 5 * p1[q] + 4 * p2[q] - p3[q]) * t * t + (3 * p1[q] - p0[q] - 3 * p2[q] + p3[q]) * t * t * t))); } }
  o.push(pts[pts.length - 1]); return o;
}
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

export async function startPictures(root) {
  root.innerHTML = `
    <aside class="pc-side"><h2>Examples, worked out by this page</h2><div class="pc-ex"></div><h2>Recorded throws <span class="pc-net"></span></h2><div class="pc-list"></div>
      <h2>Files</h2><div class="pc-grid"><button type="button" class="pc-keep">Save throw</button><button type="button" class="pc-open">Open throw</button></div><input type="file" accept=".json" hidden>
      <p class="pc-note"><a href="/hammer/screen/">Big screen</a> · <a href="/hammer/">Headset page</a></p></aside>
    <section class="pc-main"><div class="pc-view"></div><div class="pc-bar"><button type="button" class="pc-play">Play</button><button type="button" class="pc-rel">Release</button><input type="range" min="0" max="10000" value="0" aria-label="Moment of the throw"><span>0.00 s</span></div></section>
    <aside class="pc-side"><h2>Seen from</h2><div class="pc-grid pc-cams"></div><p class="pc-note">Drag to turn, right-drag to move, scroll to come closer.</p>
      <label>Zoom <input type="range" class="pc-fov" min="8" max="95" value="40" aria-label="Zoom"></label>
      <h2>Show</h2><div class="pc-layers"></div>
      <h2>Swing shown</h2><select class="pc-turns"><option value="1">The last turn</option><option value="2">The last two turns</option><option value="99">All of it</option></select>
      <h2>Equal times</h2><select class="pc-step"><option value="0.05">Every 0.05 s</option><option value="0.1" selected>Every 0.1 s</option><option value="0.2">Every 0.2 s</option></select>
      <h2>Save</h2><select class="pc-size">${SIZES.map((s, i) => `<option value="${i}">${s[0]}</option>`).join("")}</select>
      <button type="button" class="pc-save">Save picture</button><button type="button" class="pc-csv" style="width:100%">Save numbers (CSV)</button><p class="pc-note pc-say"></p></aside>`;
  const $ = (q) => root.querySelector(q), viewEl = $(".pc-view"), slider = $(".pc-bar input"), clockEl = $(".pc-bar span"), say = (t) => { $(".pc-say").textContent = t; };

  // ---------- the scene ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" }); viewEl.append(renderer.domElement);
  const scene = new THREE.Scene(), stadium = buildStadium(); scene.add(stadium.group);
  const light = setLight(renderer, scene, scene, { shadow: 4096, sky: 8192 }), sunColour = light.sun.intensity;
  // the light of the sky, one direction at a time (for the still picture)
  const skyLight = new THREE.DirectionalLight(0xc6dcff, 1); skyLight.castShadow = true; skyLight.visible = false; skyLight.shadow.mapSize.set(2048, 2048); skyLight.shadow.bias = -0.0004; skyLight.shadow.normalBias = 0.02;
  Object.assign(skyLight.shadow.camera, { left: -8.5, right: 8.5, bottom: -8.5, top: 8.5, near: 1, far: 60 }); scene.add(skyLight, skyLight.target);
  const hammer = makeHammer(), lines = makeLines(), ghosts = new THREE.Group(), pool = []; scene.add(hammer.group, lines.mesh, ghosts);
  const [{ GLTFLoader }, { MODEL_URL, makeModelAthlete }] = await Promise.all([import("/vendor/three/addons.min.js"), import("/hammer-athlete.js")]);
  const athlete = makeModelAthlete((await new GLTFLoader().loadAsync(MODEL_URL)).scene); scene.add(athlete.group);
  const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.05, 2000), controls = new THREE.OrbitControls(cam, renderer.domElement);
  controls.enableDamping = false; controls.minDistance = 0.2; controls.maxDistance = 160;
  const people = []; stadium.group.traverse((m) => { if (m.isInstancedMesh && m.material.vertexColors && m.count < 20000 && m.geometry.attributes.position.count > 40) people.push(m); });

  // ---------- what is shown ----------
  const on = Object.fromEntries(LAYERS.map(([k, , d]) => [k, d]));
  let th = null, track = [], rel = null, t = 0, playing = false, eyes = false, still = 0, busy = false, flag = null, size = SIZES[0];
  const touch = () => { still = 0; };
  function setThrow(x) {
    th = x; track = readRecord(x.track, x.fmt, x.turns); rel = releaseOf(track, x.v); if (flag) scene.remove(flag); flag = null;
    if (x.land && Math.hypot(...x.land) > P.CAGE_R) { flag = makeFlag([x.land[0], 0, x.land[1]], x.inSector && !x.net ? `${Number(x.distance).toFixed(2)} m` : "Out", { far: false }); scene.add(flag); }
    t = rel ? rel.t : track[0][0]; playing = false; drawPlay(); build();
  }
  const turnOf = (spin) => { const n = Number($(".pc-turns").value); if (n > 50) return spin; let a = 0, i = spin.length - 1; const h = (j) => { const f = frameAt(track, spin[j][3]); return Math.atan2(spin[j][2] - f[F.h + 2], spin[j][0] - f[F.h]); }; let w = i > 0 ? h(i) : 0;
    for (; i > 0 && Math.abs(a) < n * 2 * Math.PI; i--) { const q = h(i - 1); let d = w - q; d = Math.atan2(Math.sin(d), Math.cos(d)); a += d; w = q; } return spin.slice(i); };
  function putHammer(h, f, tm) {
    const b = v3(f, F.b); if (!f[F.st]) { h.update(v3(f, F.h), b); return; }
    const q = frameAt(track, Math.max(track[0][0], tm - 0.03)), d = b.map((x, i) => x - q[F.b + i]), L = Math.hypot(...d), u = L > 1e-4 ? d.map((x) => x / L) : [0, 0, 1];
    h.update([b[0] - u[0] * P.WIRE, Math.max(0.02, b[1] - u[1] * P.WIRE), b[2] - u[2] * P.WIRE], b);
  }
  /** Set everything for the moment t. */
  function build() {
    touch(); if (!track.length) return;
    const f = frameAt(track, t), flying = f[F.st] === 1;
    athlete.group.visible = on.thrower; const ft = flying ? followThrough(track, rel, t) : null; const tn = turningAt(track, f); if (ft) athlete.update(v3(f, F.e), f[F.y], ft.h, null, ft.k, tn); else athlete.update(v3(f, F.e), f[F.y], flying ? null : v3(f, F.h), flying ? null : v3(f, F.b), 1, tn); athlete.hideHead(eyes); putHammer(hammer, f, t);
    if (flag) flag.visible = on.flag && t >= track[track.length - 1][0] - 1e-3; if (flag) hammer.group.visible = !flag.visible; else hammer.group.visible = true;
    const path = ballPath(track, t), spin = turnOf(path.spin), fly = path.fly, step = Number($(".pc-step").value), WHITE = 0xffffff, GOLD = 0xffb400;
    lines.clear();
    if (on.path) { lines.line(fine(spin), WHITE); lines.line(fly.length ? fine(fly) : [], GOLD, 1.15); }
    if (on.ground) { const g = (q) => [q[0], 0.05, q[2]]; lines.line(fine(spin).map(g), 0x9fb4d0, 0.8); lines.line(fly.map(g), 0xd98f00, 0.9); }
    const from = spin.length ? spin[0][3] : track[0][0], times = []; const r0 = rel ? rel.t : t; for (let k = 0; r0 - k * step >= from - 1e-6; k++) if (r0 - k * step <= t + 1e-6) times.push(r0 - k * step); for (let k = 1; rel && r0 + k * step <= t + 1e-6; k++) times.push(r0 + k * step);
    if (on.dots) for (const x of times) { const q = frameAt(track, x); lines.dot(v3(q, F.b), q[F.st] ? GOLD : WHITE, 2.3); }
    ghosts.children.forEach((g) => { g.visible = false; });
    if (on.ghosts) times.slice(0, 90).forEach((x, i) => { if (Math.abs(x - t) < 0.004) return; if (!pool[i]) { pool[i] = makeHammer(); ghosts.add(pool[i].group); } pool[i].group.visible = true; putHammer(pool[i], frameAt(track, x), x); });
    if (rel && t >= rel.t - 1e-3 && (on.circle || on.arrow)) {
      const g = P.releaseGeometry3D(ballPath(track, rel.t).spin.map((q) => q.slice(0, 3)), rel.p, rel.v), c = g.circle;
      if (on.circle && c) { const pt = (a) => [0, 1, 2].map((k) => c.c[k] + c.r * (Math.cos(a) * c.u[k] + Math.sin(a) * c.w[k])), ring = []; for (let i = 0; i <= 480; i++) ring.push(pt((i / 480) * 2 * Math.PI)); lines.dash(ring, 0x36d1ff, 0.9); lines.line([c.c, rel.p], 0x36d1ff, 0.9); lines.dot(c.c, 0x36d1ff, 2); }
      if (on.arrow) { const k = 0.075, e = rel.p.map((x, i) => x + rel.v[i] * k), L = Math.hypot(...rel.v), d = rel.v.map((x) => x / L), s = new THREE.Vector3(...d).cross(new THREE.Vector3().subVectors(cam.position, new THREE.Vector3(...e))).normalize().toArray(), hd = 0.2; lines.line([rel.p, e], 0xff3b30, 1.5); for (const q of [1, -1]) lines.line([e, e.map((x, i) => x - d[i] * hd + s[i] * hd * 0.5 * q)], 0xff3b30, 1.5); lines.dot(rel.p, 0xff3b30, 2.4); }
    }
    lines.done();
    stadium.net.visible = on.net; stadium.frame.forEach((m) => { m.visible = on.cage; }); people.forEach((m) => { m.visible = on.crowd; });
    slider.value = Math.round(((t - track[0][0]) / (track[track.length - 1][0] - track[0][0])) * 10000); clockEl.textContent = `${(t - track[0][0]).toFixed(2)} s`;
    if (eyes) toEyes(f);
  }

  // ---------- cameras ----------
  const vantage = {
    "In front": () => [[1.3, 1.4, 2.95], [0.1, 1.42, 0], 62], "Side": () => [[-6.6, 1.6, 0.65], [0, 1.25, 0], 38],
    "On television": () => [[6.5, 3.9, 5.35], [-0.3, 1.25, -0.5], 38], "Down the field": () => [[1.85, 2.0, 5.9], [-0.5, 2.2, -8], 55],
    "Straight above": () => [[0, 26, 0.001], [0, 0, 0], 17], "Whole flight": () => { const x = th.land || [0, -50], m = [x[0] / 2, x[1] / 2]; return [[m[0] - 46, 15, m[1] + 16], [m[0], 4, m[1]], 52]; },
    "Above the field": () => { const x = th.land || [0, -50]; return [[x[0] / 2 + 0.001, 30.5, x[1] / 2], [x[0] / 2, 0, x[1] / 2], 92]; }, "Landing": () => { const x = th.land || [0, -50]; return [[x[0] + 2.6, 1.6, x[1] - 7], [x[0] - 0.4, 1.7, x[1] + 6], 50]; },
  };
  function toEyes(f) { const e = v3(f, F.e), y = f[F.y], p = f[F.p]; cam.position.set(...e); controls.target.set(e[0] - Math.sin(y) * Math.cos(p), e[1] + Math.sin(p), e[2] - Math.cos(y) * Math.cos(p)); cam.lookAt(controls.target); }
  function look(name) {
    eyes = name === "Thrower's eyes"; cam.up.set(0, 1, 0);
    root.querySelectorAll(".pc-cams button").forEach((b) => b.classList.toggle("on", b.textContent === name)); controls.enabled = !eyes;
    if (eyes) cam.fov = 88; else { const [p, a, fv] = vantage[name](); cam.position.set(...p); controls.target.set(...a); cam.fov = fv; controls.update(); }
    $(".pc-fov").value = cam.fov; cam.updateProjectionMatrix(); build();
  }
  controls.addEventListener("change", () => { touch(); });

  // ---------- building a still picture from many ----------
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), qs = new THREE.Scene(), qc = new THREE.Camera(); quad.frustumCulled = false; qs.add(quad);
  const VS = "varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
  const add = new THREE.ShaderMaterial({ uniforms: { t: { value: null } }, vertexShader: VS, fragmentShader: "uniform sampler2D t; varying vec2 v; void main(){ gl_FragColor = vec4(clamp(texture2D(t, v).rgb, 0.0, 12.0), 1.0); }", blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false, transparent: true });
  const show = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, n: { value: 1 } }, vertexShader: VS, depthTest: false, depthWrite: false, fragmentShader: `uniform sampler2D t; uniform float n; varying vec2 v; void main(){ gl_FragColor = vec4(texture2D(t, v).rgb / n, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0; }` });
  let one = null, sum = null, W = 0, H = 0;
  const floats = !!renderer.getContext().getExtension("EXT_float_blend");
  function sizeTo(w, h) { W = w; H = h; renderer.setSize(w, h, false); for (const r of [one, sum]) if (r) r.dispose(); one = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType }); sum = new THREE.WebGLRenderTarget(w, h, { type: floats ? THREE.FloatType : THREE.HalfFloatType, depthBuffer: false }); lines.mat.uniforms.uAspect.value = w / h; cam.aspect = w / h; cam.updateProjectionMatrix(); }
  // things that shine by themselves count once, with the sun's picture, and are black in the sky's
  const glow = []; stadium.group.traverse((m) => { const x = m.material; if (!m.isMesh) return; if (x.isMeshBasicMaterial) glow.push([x.color, x.color.clone(), new THREE.Color(0)]); if (x.emissiveIntensity && x.emissive && x.emissive.getHex()) glow.push([x, x.emissiveIntensity, 0]); });
  const parts = (black) => { for (const [o, a, b] of glow) if (o.isColor) o.copy(black ? b : a); else o.emissiveIntensity = black ? b : a; lines.mat.uniforms.uB.value = black ? 0 : 1; stadium.net.material.uniforms.uDim.value = black ? 0 : 1; light.dome.visible = !black; if (flag) flag.children.forEach((m) => { if (m.isSprite) m.material.color.setScalar(black ? 0 : 1); }); };
  const sunDir = new THREE.Vector3(), sx = new THREE.Vector3(), sy = new THREE.Vector3(), hemi0 = light.hemi.intensity, env0 = scene.environmentIntensity;
  function toTarget() { const p = controls.target, far = Math.hypot(p.x, p.z) > 9; return far ? [p.x, 0, p.z] : [0, 0, 0]; }
  function sample(i) {
    if (i === 0) plate();
    const c = toTarget(), base = new THREE.Vector3(c[0], 1.5, c[2]);
    cam.setViewOffset(W, H, halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5, W, H);
    // the sun, at one point of a disc a little larger than the real one
    const r = Math.sqrt(halton(i + 1, 5)) * 0.011, a = 6.2831853 * halton(i + 1, 7); sx.set(SUN.z, 0, -SUN.x).normalize(); sy.crossVectors(SUN, sx);
    sunDir.copy(SUN).addScaledVector(sx, r * Math.cos(a)).addScaledVector(sy, r * Math.sin(a)).normalize();
    light.sun.target.position.copy(base); light.sun.position.copy(base).addScaledVector(sunDir, 30); light.sun.shadow.radius = 1;
    light.hemi.intensity = hemi0 * 0.26; scene.environmentIntensity = env0 * 0.6; renderer.setRenderTarget(one); renderer.render(scene, cam); into(i === 0);
    // the sky, from one direction, with its shadows
    const u = halton(i + 1, 11), b = 6.2831853 * halton(i + 1, 13), sr = Math.sqrt(u); sunDir.set(sr * Math.cos(b), Math.sqrt(1 - u) + 0.02, sr * Math.sin(b)).normalize();
    parts(true); light.sun.visible = false; skyLight.visible = true; skyLight.intensity = 1.5; light.hemi.intensity = 0; scene.environmentIntensity = 0;
    skyLight.target.position.copy(base); skyLight.position.copy(base).addScaledVector(sunDir, 30); shared.uSun.value = sunDir;
    renderer.setRenderTarget(one); renderer.render(scene, cam); into(false);
    shared.uSun.value = SUN; skyLight.visible = false; light.sun.visible = true; parts(false);
  }
  const auto = () => renderer.autoClear;
  function into(first) { add.uniforms.t.value = one.texture; quad.material = add; renderer.setRenderTarget(sum); if (first) { renderer.setClearColor(0, 0); renderer.clear(); } const k = auto(); renderer.autoClear = false; renderer.render(qs, qc); renderer.autoClear = k; }
  function present(n) { show.uniforms.t.value = sum.texture; show.uniforms.n.value = n; quad.material = show; renderer.setRenderTarget(null); renderer.render(qs, qc); }
  /** The flag's plate is about as big on the picture from anywhere. */
  function plate() { if (!flag) return; const l = flag.userData.label, k = Math.max(0.22, cam.position.distanceTo(flag.children[0].position) * Math.tan((cam.fov * Math.PI) / 360) * 0.085); l.scale.set(2.0 * k, 0.69 * k, 1); l.position.y = 2.5 + 0.40 * k; }
  function plain() { plate(); cam.clearViewOffset(); light.follow(toTarget()); light.sun.shadow.radius = 2.5; light.hemi.intensity = hemi0; scene.environmentIntensity = env0; light.sun.intensity = sunColour; renderer.setRenderTarget(null); renderer.render(scene, cam); }

  function fit() {
    const w = viewEl.clientWidth || 800, h = viewEl.clientHeight || 450, a = size[1] / size[2], cw = Math.min(w, h * a), ch = cw / a, d = Math.min(window.devicePixelRatio || 1, 2);
    renderer.domElement.style.width = `${cw}px`; renderer.domElement.style.height = `${ch}px`; sizeTo(Math.round(cw * d), Math.round(ch * d)); touch();
  }
  new ResizeObserver(() => { if (!busy) fit(); }).observe(viewEl);

  /** The picture at the chosen size, as a PNG. */
  async function picture(n = SAMPLES, w = size[1], h = size[2]) {
    busy = true; playing = false; drawPlay();
    try {
      sizeTo(w, h);
      for (let i = 0; i < n; i++) { sample(i); if (i % 4 === 3) { say(`Making the picture: ${Math.round((100 * (i + 1)) / n)}%`); await new Promise((r) => setTimeout(r)); } }
      present(n); return await new Promise((r) => renderer.domElement.toBlob(r, "image/png"));
    } finally { busy = false; fit(); }
  }
  const save = (blob, name) => { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 20000); };
  const nameOf = () => `hammer ${th.name || new Date(th.at).toISOString().slice(0, 16).replace("T", " ").replace(":", ".")}`.toLowerCase();
  $(".pc-save").addEventListener("click", async () => { if (busy || !th) return; try { const b = await picture(); save(b, `${nameOf()} ${(t - track[0][0]).toFixed(2)} s.png`); say(`Saved, ${size[1]} × ${size[2]}.`); } catch (e) { say(`The picture could not be made (${e.message}). Try a smaller size.`); } });
  $(".pc-csv").addEventListener("click", () => {
    if (!th) return; const rows = ["time_s,ball_released,hand_x_m,hand_y_m,hand_z_m,ball_x_m,ball_y_m,ball_z_m,head_x_m,head_y_m,head_z_m,head_direction_rad,head_pitch_rad", ...track.map((q) => q.slice(0, 13).join(","))];
    save(new Blob([rows.join("\n")], { type: "text/csv" }), `${nameOf()}.csv`); say("Saved. x is to the right, y up, z back from the field; the middle of the circle is the origin.");
  });
  $(".pc-keep").addEventListener("click", () => { if (th) save(new Blob([JSON.stringify(th)], { type: "application/json" }), `${nameOf()}.json`); });
  const file = $("input[type=file]"); $(".pc-open").addEventListener("click", () => file.click());
  file.addEventListener("change", async () => { try { const x = JSON.parse(await file.files[0].text()); if (!Array.isArray(x.track) || !x.track.length) throw new Error("no throw in it"); sel = null; setThrow(x); drawList(); say(""); } catch (e) { say(`That file could not be opened (${e.message}).`); } file.value = ""; });

  // ---------- the panels ----------
  let throws = [], sel = "ex0"; const made = {};
  $(".pc-cams").innerHTML = [...Object.keys(vantage), "Thrower's eyes"].map((k) => `<button type="button">${k}</button>`).join("");
  $(".pc-cams").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b && th) look(b.textContent); });
  $(".pc-layers").innerHTML = LAYERS.map(([k, l, d]) => `<label><input type="checkbox" data-k="${k}" ${d ? "checked" : ""}>${l}</label>`).join("");
  $(".pc-layers").addEventListener("change", (e) => { on[e.target.dataset.k] = e.target.checked; build(); });
  $(".pc-fov").addEventListener("input", (e) => { cam.fov = Number(e.target.value); cam.updateProjectionMatrix(); touch(); });
  $(".pc-turns").addEventListener("change", build); $(".pc-step").addEventListener("change", build);
  $(".pc-size").addEventListener("change", (e) => { size = SIZES[e.target.value]; fit(); });
  const drawPlay = () => { $(".pc-play").textContent = playing ? "Pause" : "Play"; };
  $(".pc-play").addEventListener("click", () => { if (!track.length) return; playing = !playing; if (playing && t >= track[track.length - 1][0]) t = track[0][0]; drawPlay(); });
  $(".pc-rel").addEventListener("click", () => { if (rel) { t = rel.t; playing = false; drawPlay(); build(); } });
  slider.addEventListener("input", () => { if (!track.length) return; playing = false; drawPlay(); t = track[0][0] + (slider.value / 10000) * (track[track.length - 1][0] - track[0][0]); build(); });
  const result = (x) => (x.net ? "Net" : x.land && Math.hypot(...x.land) < P.CAGE_R ? "Dropped" : !x.inSector ? "Out of the sector" : `${Number(x.distance).toFixed(2)} m`);
  const example = (i) => (made[i] = made[i] || { ...simulateThrow(EXAMPLES[i][1]), demo: true, name: EXAMPLES[i][0] });
  function drawList() {
    $(".pc-ex").innerHTML = EXAMPLES.map(([n], i) => `<button type="button" class="pc-item ${sel === `ex${i}` ? "on" : ""}" data-ex="${i}">${n}<span>${result(example(i))} · ${example(i).speed.toFixed(1)} m/s</span></button>`).join("");
    const rec = throws.filter((x) => x.frames).slice().reverse();
    $(".pc-list").innerHTML = rec.length ? rec.map((x) => `<button type="button" class="pc-item ${sel === x.at ? "on" : ""}" data-at="${x.at}">${new Date(x.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}<span>${result(x)}${x.speed ? ` · ${Number(x.speed).toFixed(1)} m/s` : ""}${x.demo ? " · demo" : ""}</span></button>`).join("") : `<p class="pc-note">None yet.</p>`;
  }
  root.addEventListener("click", (e) => { const b = e.target.closest(".pc-item"); if (!b || busy) return; if (b.dataset.ex) { sel = `ex${b.dataset.ex}`; setThrow(example(b.dataset.ex)); } else { sel = Number(b.dataset.at); link.send({ t: "get", at: sel }); say("Loading the throw"); } drawList(); });
  const link = connect("screen", { onStatus: (s) => { $(".pc-net").textContent = s === "online" ? "" : "(connecting)"; }, onMessage: (m) => {
    if (m.t === "hello") { throws = m.throws || []; drawList(); } else if (m.t === "throw") { throws = throws.concat(m); drawList(); }
    else if (m.t === "track" && m.at === sel) { const x = throws.find((q) => q.at === m.at); if (x && m.track && m.track.length) { setThrow({ ...x, track: m.track }); say(""); } else say("This throw's record could not be found."); } } });

  // ---------- start ----------
  await texturesReady(); fit(); drawList(); setThrow(example(0)); look("On television");
  const clock = new THREE.Timer(); let manual = new URLSearchParams(location.search).has("hold");   // (for checking: draw nothing until asked)
  renderer.setAnimationLoop(() => {
    clock.update(); if (busy || manual) return; const dt = Math.min(clock.getDelta(), 0.1);
    if (playing) { t += dt; const e = track[track.length - 1][0]; if (t >= e) { t = e; playing = false; drawPlay(); } build(); }
    if (still < 6 || playing) { plain(); still++; return; }                // moving, or just stopped: one plain picture
    const n = still - 6; if (n < SAMPLES) { sample(n); if (n > 5) present(n + 1); still++; }
  });
  if (new URLSearchParams(location.search).has("debughammer")) window.hammerPics = { look, picture, on, build, setThrow, example, cam, controls, setT: (x) => { t = x; build(); }, get rel() { return rel; }, get track() { return track; }, set manual(v) { manual = v; }, set turns(v) { $(".pc-turns").value = v; } };
}
