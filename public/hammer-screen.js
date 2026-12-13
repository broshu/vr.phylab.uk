// vr.phylab.uk — Hammer throw, the big screen (/hammer/screen/).
//
// Open it on the classroom computer and project it. It joins the one hammer room by itself.
// It opens on "Live": a 3D athlete does what the student in the headset is doing right now (moved by the headset and
// the controller), swings the hammer and lets go, and the ball leaves a line behind it: round and round while it is
// swung, then out after the release. While it is swung the camera is above and behind the thrower, to one side; at the
// release the picture stops, the camera rises to straight above, and the circle, its radius and the tangent are drawn
// before the flight goes on, seen from above.
// Every throw is kept with its record (the head, the hand and the ball every frame, the ball four times a frame while swung, from the swinging until the
// ball lands). The list on the left shows the throws by time; pick one and it plays twice: at real speed in the same
// way, then at half speed from straight above. Seen from above, gravity only changes the height, so the line after
// the release simply goes on along the tangent of the circle: nothing is drawn for that, it is where the ball went.
// "All throws today" puts every release and landing of the day on one field.
import * as THREE from "/vendor/three/three.min.js";
import * as P from "/hammer-physics.js";
import { buildStadium, makeHammer } from "/hammer-scene.js";
import { connect } from "/hammer-net.js";
import { MODEL_URL, makeModelAthlete } from "/hammer-athlete.js";

const SPIN = "rgba(255,255,255,0.92)", FLY = "#ffd24a", FLY_SOFT = "rgba(255,210,74,0.55)", BAD = "#ff8c82", INK = "#ffffff";
// The camera hangs straight above the circle, where the athlete stands, high enough that the view is nearly a plan
// but still shows a little perspective: the top of the net looks wider than its foot, so its walls show as a band.
const CAM_H = 30;
const HALF = (P.CAGE_R * CAM_H) / (CAM_H - P.CAGE_H) + 0.25;   // half the height of the view on the ground: the top of the net fills the screen's height
const FOV = (2 * Math.atan(HALF / CAM_H) * 180) / Math.PI;
// Seen from the side while the hammer is swung (from behind the thrower and above, as on television), then the camera
// rises to straight above at the release, stops there with the circle, the radius and the tangent drawn, and the
// flight goes on from above.
const SIDE = { at: [0, 1.1, 0], from: [7.1, 6.8, 4.1], fov: 40 };   // down the field (-z) is to the right here too
const RISE = 1.2, HOLD = 2.2, BETWEEN = 1.5;   // seconds: the camera going up, the stop at the release, the pause between the two times of a replay
const ease = (k) => k * k * (3 - 2 * k);
const RADIUS = "#7fd3ff", TANGENT = "#ff7a5c";
/** The circle nearest to a set of points on the ground (least squares, Kåsa's method), or null. */
export function fitCircle(pts) {
  if (pts.length < 8) return null;
  let sx = 0, sz = 0, sxx = 0, szz = 0, sxz = 0, sxr = 0, szr = 0, sr = 0;
  for (const [x, z] of pts) { const r = x * x + z * z; sx += x; sz += z; sxx += x * x; szz += z * z; sxz += x * z; sxr += x * r; szr += z * r; sr += r; }
  const n = pts.length, A = [[sxx, sxz, sx], [sxz, szz, sz], [sx, sz, n]], b = [-sxr, -szr, -sr];
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D0 = det(A); if (Math.abs(D0) < 1e-9) return null;
  const col = (k) => det(A.map((row, i) => row.map((v, j) => (j === k ? b[i] : v))));
  const D = col(0) / D0, E = col(1) / D0, Fc = col(2) / D0, x = -D / 2, z = -E / 2, r2 = x * x + z * z - Fc;
  if (!(r2 > 0)) return null;
  const r = Math.sqrt(r2);
  return r > 0.5 && r < 4 ? { x, z, r } : null;
}
const HEAD = [0, 1.65, 0];

// ---------- a frame of a throw's record ----------
// [t, 0 swinging / 1 in the air, hand x y z, ball x y z, head x y z, the way the head faces (0: down the field),
//  then, while swinging, the ball's points since the frame before (x y z each), for a round line]
const F = { t: 0, st: 1, h: 2, b: 5, e: 8, y: 11 };
const v3 = (f, i) => [f[i], f[i + 1], f[i + 2]];
export function frameAt(track, t) {
  if (!track.length) return null;
  if (t <= track[0][0]) return track[0].slice(0, 12);
  const n = track.length;
  if (t >= track[n - 1][0]) return track[n - 1].slice(0, 12);
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (track[m][0] <= t) lo = m; else hi = m; }
  const a = track[lo], b = track[hi], k = (t - a[0]) / (b[0] - a[0] || 1);
  if (a[F.st] !== b[F.st]) return (k < 0.5 ? a : b).slice(0, 12);      // never blend across the release
  const out = a.slice(0, 12).map((x, i) => x + (b[i] - x) * k);
  let dy = b[F.y] - a[F.y]; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); out[F.y] = a[F.y] + dy * k;
  out[F.st] = a[F.st];
  return out;
}
const releaseIndex = (track) => { const i = track.findIndex((f) => f[F.st] === 1); return i < 0 ? track.length : i; };

// ---------- the stand-in athlete ----------
function makeAthlete() {
  const g = new THREE.Group();
  const lam = (c) => new THREE.MeshLambertMaterial({ color: c });
  const shirt = lam(0x2f6fd6), skin = lam(0xe2b48c), dark = lam(0x2a2f3a);
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.56, 0.24), shirt);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 14), skin);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.09, 0.1), dark);   // the headset, showing where the head faces
  const legs = [0, 1].map(() => new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.9, 10), dark));
  const unit = new THREE.CylinderGeometry(0.045, 0.04, 1, 10);
  const arms = [0, 1].map(() => new THREE.Mesh(unit, shirt));
  const hands = [0, 1].map(() => new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), skin));
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.42, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  g.add(torso, head, visor, ...legs, ...arms, ...hands, shadow);
  const up = new THREE.Vector3(0, 1, 0), a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
  function limb(m, p, q) {
    a.fromArray(p); b.fromArray(q); d.subVectors(b, a); const L = Math.max(0.02, d.length());
    m.position.copy(a).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(up, d.divideScalar(L)); m.scale.set(1, L, 1);
  }
  /** e: head position, yaw: the way the head faces, h: the hand, or null when the hands are empty (both hands hold the handle, as a thrower does). */
  function update(e, yaw, h) {
    const fy = [-Math.sin(yaw), -Math.cos(yaw)];                 // the head's forward, seen from above
    const body = [e[0] - fy[0] * 0.08, e[2] - fy[1] * 0.08];      // the middle of the body, a little behind the face
    const ty = Math.max(0.6, e[1] - 0.42);
    if (!h) h = [body[0] + fy[0] * 0.18, ty - 0.3, body[1] + fy[1] * 0.18];   // empty hands hang in front
    // the chest turns to face the hands (a thrower faces the hammer); if the hands are close in, to face where the head looks
    let fx = h[0] - body[0], fz = h[2] - body[1]; const fl = Math.hypot(fx, fz);
    if (fl > 0.12) { fx /= fl; fz /= fl; } else { fx = fy[0]; fz = fy[1]; }
    const side = [-fz, fx];
    torso.position.set(body[0], ty, body[1]); torso.rotation.set(0, Math.atan2(fx, fz), 0);
    head.position.set(e[0], e[1], e[2]);
    visor.position.set(e[0] + fy[0] * 0.09, e[1], e[2] + fy[1] * 0.09); visor.rotation.set(0, yaw, 0);
    legs.forEach((m, i) => { const s = i ? 1 : -1; m.position.set(body[0] + side[0] * 0.11 * s, 0.45, body[1] + side[1] * 0.11 * s); });
    arms.forEach((m, i) => {
      const s = i ? 1 : -1, sh = [body[0] + side[0] * 0.2 * s, ty + 0.22, body[1] + side[1] * 0.2 * s];
      const hand = [h[0] + side[0] * 0.03 * s, h[1], h[2] + side[1] * 0.03 * s];
      limb(m, sh, hand); hands[i].position.fromArray(hand);
    });
    shadow.position.set(body[0], 0.02, body[1]);
  }
  return { group: g, update };
}

export function startScreen(root) {
  root.innerHTML = `
    <aside class="hs-side">
      <div class="hs-head"><b>Throws</b><span class="hs-net">Connecting</span></div>
      <div class="hs-list"></div>
    </aside>
    <section class="hs-main">
      <canvas class="hs-gl"></canvas><canvas class="hs-2d"></canvas>
      <button type="button" class="hs-home" hidden>Back to the circle</button>
      <div class="hs-bar" hidden>
        <button type="button" class="hs-play">Pause</button>
        <span class="hs-speeds"><button type="button" data-pass="1">1× · from the side, then above</button><button type="button" data-pass="2">0.5× · from above</button></span>
        <input type="range" class="hs-time" min="0" max="1000" value="0" aria-label="Time in the throw">
        <span class="hs-clock">0.0 s</span>
      </div>
    </section>`;
  const main = root.querySelector(".hs-main"), glCanvas = root.querySelector(".hs-gl"), cv = root.querySelector(".hs-2d"), g = cv.getContext("2d");
  const listEl = root.querySelector(".hs-list"), netEl = root.querySelector(".hs-net"), bar = root.querySelector(".hs-bar");
  const playBtn = root.querySelector(".hs-play"), slider = root.querySelector(".hs-time"), clockEl = root.querySelector(".hs-clock");

  // ---------- the stadium from directly above, the athlete and the hammer ----------
  const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1c2130);
  scene.add(new THREE.HemisphereLight(0xeaf3ff, 0x6b6a5c, 1.7));
  const sun = new THREE.DirectionalLight(0xfff4e0, 1.6); sun.position.set(-20, 80, 30); scene.add(sun);
  const stadium = buildStadium({ top: true });
  scene.add(stadium.group);
  let athlete = makeAthlete();
  const hammer = makeHammer();
  scene.add(athlete.group, hammer.group);
  // the 3D athlete takes the plain stand-in's place once its model has loaded (the stand-in stays if it can't load)
  import("/vendor/three/addons.min.js")
    .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(MODEL_URL))
    .then((gltf) => {
      const a = makeModelAthlete(gltf.scene);
      a.group.visible = athlete.group.visible;
      scene.remove(athlete.group); scene.add(a.group); athlete = a;
    })
    .catch((e) => console.warn("hammer screen: the 3D athlete didn't load, so the plain one stays", e));
  const cam = new THREE.PerspectiveCamera(FOV, 1, 1, 400);
  cam.up.set(-1, 0, 0);                     // the throw goes to the right across the screen (down the field, -z, is screen right)
  // One view at one scale: the net fills the screen's height. Drag (or scroll) to look along the field; the view
  // goes back to the circle by itself when a new hammer is picked up or another throw is chosen.
  const view = { cx: 0, cz: 0, k: 1 };
  const pan = { x: 0, z: 0 };
  let W = 0, H = 0, jump = true, lift = 1;   // lift: 0 seen from the side, 1 from straight above
  function layout() {
    W = main.clientWidth || 1; H = main.clientHeight || 1;
    renderer.setSize(W, H, false);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = W * dpr; cv.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  if (window.ResizeObserver) new ResizeObserver(layout).observe(main); else window.addEventListener("resize", layout);
  layout();
  function aim() {
    const k = jump ? 1 : 0.3; jump = false;
    view.cx += (pan.x - view.cx) * k; view.cz += (pan.z - view.cz) * k;
    cam.aspect = W / H;
    const u = ease(Math.max(0, Math.min(1, lift))), mix = (a, b) => a + (b - a) * u;
    if (u < 1) { pan.x = pan.z = 0; view.cx = view.cz = 0; }          // looking along the field is for the view from above
    cam.position.set(mix(SIDE.from[0], view.cx), mix(SIDE.from[1], CAM_H), mix(SIDE.from[2], view.cz));
    cam.up.set(-u, 1 - u, 0).normalize();
    cam.fov = mix(SIDE.fov, FOV);
    cam.lookAt(mix(SIDE.at[0], view.cx), mix(SIDE.at[1], 0), mix(SIDE.at[2], view.cz));
    cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    view.k = H / (2 * HALF);            // pixels to a metre on the ground, from above
    stadium.net.visible = u < 0.5;      // the net picture from the side; from above its strands are drawn (drawNet)
    home.hidden = u < 1 || Math.hypot(pan.x, pan.z) < 1;
  }
  // a point of the field (x, z, at height y) to the screen: down the field (-z) is to the right, +x is down
  const pv = new THREE.Vector3();
  const px = (x, z, y = 0) => { pv.set(x, y, z).project(cam); return [((pv.x + 1) / 2) * W, ((1 - pv.y) / 2) * H]; };
  const home = root.querySelector(".hs-home");
  function goHome() { pan.x = pan.z = 0; }
  home.addEventListener("click", goHome);
  let drag = null;
  cv.addEventListener("pointerdown", (e) => { if (lift < 1) return; drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x: pan.x, z: pan.z }; cv.setPointerCapture?.(e.pointerId); cv.classList.add("drag"); });
  cv.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    pan.z = drag.z + (e.clientX - drag.sx) / view.k; pan.x = drag.x - (e.clientY - drag.sy) / view.k; clampPan(); jump = true;
  });
  const endDrag = () => { drag = null; cv.classList.remove("drag"); };
  cv.addEventListener("pointerup", endDrag); cv.addEventListener("pointercancel", endDrag);
  cv.addEventListener("wheel", (e) => { e.preventDefault(); if (lift < 1) return; pan.z -= (e.deltaX || e.deltaY) / view.k; if (e.deltaX) pan.x += e.deltaY / view.k; clampPan(); }, { passive: false });
  function clampPan() { pan.z = Math.max(-110, Math.min(20, pan.z)); pan.x = Math.max(-45, Math.min(45, pan.x)); }

  // ---------- the list of throws ----------
  let throws = [], headset = false, mode = "live", sel = null;
  const tracks = new Map();                 // at -> record
  const when = (at) => {
    const d = new Date(at);
    return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).replace(/\s+/, "").toLowerCase()}`;
  };
  const result = (t) => {
    if (t.net) return "Net";
    if (t.land && Math.hypot(t.land[0], t.land[1]) < P.CAGE_R) return "Dropped";
    if (!t.inSector) return "Out of the sector";
    return `${Number(t.distance).toFixed(2)} m`;
  };
  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
  function drawList() {
    const today = throws.filter((t) => sameDay(t.at, Date.now())).length;
    const items = [
      `<button type="button" class="hs-item ${mode === "live" ? "on" : ""}" data-mode="live"><b>Live</b><span>${headset ? "The headset is linked" : "Waiting for the headset"}</span></button>`,
      `<button type="button" class="hs-item ${mode === "all" ? "on" : ""}" data-mode="all"><b>All throws today</b><span>${today} throw${today === 1 ? "" : "s"}</span></button>`,
    ];
    for (const t of throws.slice().reverse())
      items.push(`<button type="button" class="hs-item ${mode === "replay" && sel === t.at ? "on" : ""} ${t.frames ? "" : "old"}" data-at="${t.at}"><b>${when(t.at)}</b><span>${result(t)}${t.speed ? ` · ${Number(t.speed).toFixed(1)} m/s` : ""}</span></button>`);
    listEl.innerHTML = items.join("");
  }
  listEl.addEventListener("click", (e) => {
    const b = e.target.closest(".hs-item"); if (!b) return;
    if (b.dataset.mode) pick(b.dataset.mode); else pick("replay", Number(b.dataset.at));
  });
  function pick(m, at = null) {
    mode = m; sel = at; bar.hidden = m !== "replay"; replay = null; goHome(); jump = true; drawList();
    if (m === "replay") {
      const t = throws.find((x) => x.at === at);
      if (t && t.frames) { if (tracks.has(at)) startReplay(at); else link.send({ t: "get", at }); }
    }
  }

  // ---------- replay: played twice by itself, first at real speed with the camera rising at the release, then at
  // half speed from above (from a little before the release) ----------
  let replay = null;
  /** The release in a record: when the ball was last on the wire, and its velocity as it left (from the throw if given). */
  function releaseOf(track, v) {
    const r = releaseIndex(track), last = track[Math.max(0, r - 1)];
    if (!v && r < track.length && r > 0) {
      const a = track[r - 1], b = track[r], dt = b[0] - a[0] || 1 / 60;
      v = [(b[F.b] - a[F.b]) / dt, (b[F.b + 1] - a[F.b + 1]) / dt, (b[F.b + 2] - a[F.b + 2]) / dt];
    }
    return { has: r < track.length, t: last[0], p: v3(last, F.b), v };
  }
  function startReplay(at, pass = 1) {
    const track = tracks.get(at), th = throws.find((x) => x.at === at);
    if (!track || !track.length) { replay = null; return; }
    const rel = releaseOf(track, th && th.v), t0 = track[0][0];
    replay = { at, track, t0, end: track[track.length - 1][0], rel, pass, playing: true, wait: 0,
      speed: pass === 1 ? 1 : 0.5, t: pass === 1 ? t0 : Math.max(t0, rel.t - 3), phase: pass === 1 && rel.has ? "side" : "above", k: 0 };
    playBtn.textContent = "Pause"; goHome(); jump = true; showPass();
  }
  const showPass = () => root.querySelectorAll("[data-pass]").forEach((b) => b.classList.toggle("on", !!replay && Number(b.dataset.pass) === replay.pass));
  root.querySelectorAll("[data-pass]").forEach((b) => b.addEventListener("click", () => { if (replay) startReplay(replay.at, Number(b.dataset.pass)); }));
  function setPlaying(on) { if (replay) { replay.playing = on; playBtn.textContent = on ? "Pause" : "Play"; } }
  function toggle() {
    if (!replay) return;
    if (!replay.playing && replay.t >= replay.end && replay.pass === 2) { startReplay(replay.at, 1); return; }
    setPlaying(!replay.playing);
  }
  playBtn.addEventListener("click", toggle);
  slider.addEventListener("input", () => {
    if (!replay) return;
    replay.t = replay.t0 + (replay.end - replay.t0) * (slider.value / 1000); replay.wait = 0;
    if (replay.pass === 1 && replay.rel.has) { replay.phase = replay.t < replay.rel.t ? "side" : "above"; replay.k = 0; }
    setPlaying(false);
  });
  /** One step of a camera story (a replay's or the live view's): the swing seen from the side until time reaches the
   *  release, then the stop with the camera rising, the stop from above, then on from above. Returns the time to show. */
  function story(o, dt, t, rel) {
    if (o.phase === "side" && rel && rel.has && t >= rel.t) { o.phase = "rise"; o.k = 0; }
    if (o.phase === "rise") { o.k += dt; if (o.k >= RISE) { o.phase = "hold"; o.k = 0; } }
    else if (o.phase === "hold") { o.k += dt; if (o.k >= HOLD) { o.phase = "above"; o.k = 0; } }
    lift = o.phase === "side" ? 0 : o.phase === "rise" ? o.k / RISE : 1;
    return o.phase === "rise" || o.phase === "hold" ? rel.t : t;
  }
  window.addEventListener("keydown", (e) => {
    if (e.target && e.target.tagName === "INPUT") return;
    if (e.key === " ") { e.preventDefault(); toggle(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const order = ["live", "all", ...throws.slice().reverse().map((t) => t.at)];
      const i = order.indexOf(mode === "replay" ? sel : mode), j = Math.max(0, Math.min(order.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
      const o = order[j]; if (typeof o === "string") pick(o); else pick("replay", o);
      const on = listEl.querySelector(".on"); if (on) on.scrollIntoView({ block: "nearest" });
    }
  });

  // ---------- live: the throw happening now, kept on screen until the next pick-up ----------
  // The live view follows the headset while the hammer is swung. At the release it stops there while the camera
  // rises and the circle, radius and tangent are drawn, then plays the flight from the release at real speed, a few
  // seconds behind, until it has caught up.
  let live = [], liveT0 = 0, pose = null, lastState = "rest", liveRel = null;
  let liveStory = { phase: "side", k: 0, t: 0 };
  function onPose(m) {
    pose = m;
    const busy = m.s === "held" || m.s === "flying";
    if (m.s === "held" && lastState !== "held") { live = []; liveT0 = performance.now() / 1000; liveRel = null; liveStory = { phase: "side", k: 0, t: 0 }; if (mode === "live") goHome(); }
    if (busy && m.h && m.b) live.push([performance.now() / 1000 - liveT0, m.s === "held" ? 0 : 1, ...m.h, ...m.b, ...(m.e || HEAD), m.y || 0, ...(Array.isArray(m.m) ? m.m : [])]);
    if (live.length > 4000) live.shift();
    lastState = m.s;
  }

  // ---------- the link ----------
  const link = connect("screen", {
    onStatus: (s) => { if (s !== "online") headset = false; status(s); },
    onMessage: (m) => {
      if (m.t === "hello") { headset = !!m.headset; throws = m.throws || []; status("online"); drawList(); }
      else if (m.t === "headset") { headset = !!m.on; if (!headset) pose = null; status("online"); drawList(); }
      else if (m.t === "pose") onPose(m);
      else if (m.t === "release" && Array.isArray(m.v)) liveRel = m.v;
      else if (m.t === "throw") { throws = throws.filter((x) => x.at !== m.at).concat(m).slice(-500); drawList(); }
      else if (m.t === "track") { tracks.set(m.at, m.track || []); if (mode === "replay" && sel === m.at) startReplay(m.at); }
    },
  });
  function status(s) {
    netEl.textContent = s !== "online" ? "No connection" : headset ? "Headset linked" : "No headset";
    netEl.classList.toggle("on", s === "online" && headset);
  }

  // ---------- drawing ----------
  // a smooth curve through the points (Catmull-Rom, drawn as Bézier pieces), so the ball's round path looks round
  // between the samples without sending more of them
  // points are [x, z] or [x, z, height]: from above everything is drawn on the ground (straight below the ball), from
  // the side at its real height
  const at2 = ([x, z, y = 0]) => px(x, z, y * (1 - ease(Math.min(1, lift))));
  function line(pts, color, width) {
    if (pts.length < 2) return;
    const q = pts.map(at2), n = q.length;
    g.beginPath(); g.moveTo(q[0][0], q[0][1]);
    for (let i = 0; i < n - 1; i++) {
      const p0 = q[Math.max(0, i - 1)], p1 = q[i], p2 = q[i + 1], p3 = q[Math.min(n - 1, i + 2)];
      g.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
    }
    g.strokeStyle = color; g.lineWidth = width; g.lineJoin = "round"; g.lineCap = "round"; g.stroke();
  }
  function dot(x, z, r, color, y = 0) { const [a, b] = at2([x, z, y]); g.beginPath(); g.arc(a, b, r, 0, 2 * Math.PI); g.fillStyle = color; g.fill(); g.lineWidth = 2; g.strokeStyle = "#1a2030"; g.stroke(); }
  function label(x, z, text, { size = 30, dx = 14 } = {}) {
    const [a, b] = px(x, z);
    g.font = `700 ${size}px Arial, Helvetica, sans-serif`; g.textAlign = "left"; g.textBaseline = "middle";
    g.lineWidth = 6; g.strokeStyle = "rgba(20,24,36,0.85)"; g.strokeText(text, a + dx, b); g.fillStyle = INK; g.fillText(text, a + dx, b);
  }
  function corner(text, sub) {
    g.textAlign = "left"; g.textBaseline = "top"; g.lineWidth = 6; g.strokeStyle = "rgba(20,24,36,0.85)";
    g.font = "700 32px Arial, Helvetica, sans-serif"; g.strokeText(text, 22, 18); g.fillStyle = INK; g.fillText(text, 22, 18);
    if (sub) { g.font = "400 22px Arial, Helvetica, sans-serif"; g.strokeText(sub, 22, 60); g.fillStyle = "#dfe6f2"; g.fillText(sub, 22, 60); }
  }

  /** Move the athlete and the hammer to frame f of a record (with the frames before it, for the handle in the air). */
  function pose3D(track, f) {
    const flying = f[F.st] === 1, e = v3(f, F.e), h = v3(f, F.h), b = v3(f, F.b);
    athlete.group.visible = hammer.group.visible = true;
    athlete.update(e, f[F.y], flying ? null : h);
    if (!flying) hammer.update(h, b);
    else {
      // in the air the handle trails behind the ball on its wire
      let i = track.length - 1; while (i > 0 && track[i][0] > f[0]) i--;
      const q = track[Math.max(0, i - 2)], d = [b[0] - q[F.b], b[1] - q[F.b + 1], b[2] - q[F.b + 2]], L = Math.hypot(...d);
      const u = L > 1e-4 ? d.map((x) => x / L) : [0, 0, 1];
      hammer.update([b[0] - u[0] * P.WIRE, Math.max(0.02, b[1] - u[1] * P.WIRE), b[2] - u[2] * P.WIRE], b);
    }
    aim();
  }
  /** The ball's line up to time t: white while it is swung round, yellow after it is let go, a dot at the release. */
  function trail(track, t, endText) {
    const spin = [], fly = [];
    for (const q of track) {
      if (q[0] > t) break;
      const to = q[F.st] ? fly : spin;
      for (let i = 12; i + 2 < q.length; i += 3) to.push([q[i], q[i + 2], q[i + 1]]);   // the ball between this frame and the one before
      to.push([q[F.b], q[F.b + 2], q[F.b + 1]]);
    }
    const f = frameAt(track, t);
    if (f) (f[F.st] ? fly : spin).push([f[F.b], f[F.b + 2], f[F.b + 1]]);
    line(spin, SPIN, 3);
    if (fly.length) {
      if (spin.length) fly.unshift(spin[spin.length - 1]);
      line(fly, FLY, 4);
      dot(fly[0][0], fly[0][1], 7, FLY, fly[0][2]);
    }
    // the lines are drawn on the ground (straight below the ball), so the flight stays a straight line along the
    // tangent; the ball itself is up in the air, and a dashed line joins it to the point on the ground below it
    const above = lift >= 0.999;
    if (above && f && f[F.st] && f[F.b + 1] > 0.3 && f[F.b + 1] < CAM_H - 3) {
      const [a, b] = px(f[F.b], f[F.b + 2], f[F.b + 1]), [c, d] = px(f[F.b], f[F.b + 2]);
      g.save(); g.setLineDash([6, 6]); g.beginPath(); g.moveTo(a, b); g.lineTo(c, d);
      g.strokeStyle = FLY_SOFT; g.lineWidth = 2; g.stroke(); g.restore();
    }
    if (endText) { const z = track[track.length - 1]; dot(z[F.b], z[F.b + 2], 7, FLY); label(z[F.b], z[F.b + 2], endText); if (above) pointTo(z[F.b], z[F.b + 2], endText); }
    else if (fly.length && above) { const z = fly[fly.length - 1]; pointTo(z[0], z[1], ""); }
  }
  /** At the release, seen from above: an arrow along the way the ball went off, and the circle that touches its path
   *  there, with the size of its last turn (fitted to where it was in the last 0.6 s on the wire), its centre, the
   *  radius to the point where it was let go and the right angle between radius and tangent. The hammer's real path
   *  is a tilted, wandering loop, so a circle fitted to the whole turn is off by up to about 20 degrees at the
   *  release; this one is the circle the ball was moving on at that moment. a: how strongly they are drawn (0 to 1). */
  function releaseMarks(track, rel, a) {
    if (!rel || !rel.has || a <= 0.01) return;
    const pts = [];
    for (const q of track) {
      if (q[0] > rel.t || q[F.st]) break;
      if (q[0] < rel.t - 0.6) continue;
      for (let i = 12; i + 2 < q.length; i += 3) pts.push([q[i], q[i + 2]]);
      pts.push([q[F.b], q[F.b + 2]]);
    }
    let c = fitCircle(pts);
    const p = [rel.p[0], rel.p[2]];
    let d = rel.v ? [rel.v[0], rel.v[2]] : null, sq = null;
    const L = d ? Math.hypot(d[0], d[1]) : 0;
    if (c && L > 0.5) {
      // the circle through the release point that the flight leaves along the tangent, on the side of the turn
      let n = [-d[1] / L, d[0] / L];
      if (n[0] * (c.x - p[0]) + n[1] * (c.z - p[1]) < 0) n = [-n[0], -n[1]];
      c = { x: p[0] + n[0] * c.r, z: p[1] + n[1] * c.r, r: c.r };
      sq = n;
    }
    g.save(); g.globalAlpha = a; g.lineCap = "round";
    if (c) {
      const ring = []; for (let i = 0; i <= 72; i++) { const th = (i / 72) * 2 * Math.PI; ring.push(px(c.x + c.r * Math.cos(th), c.z + c.r * Math.sin(th))); }
      g.beginPath(); ring.forEach(([u, v], i) => (i ? g.lineTo(u, v) : g.moveTo(u, v)));
      g.setLineDash([10, 8]); g.strokeStyle = "rgba(255,255,255,0.9)"; g.lineWidth = 3; g.stroke(); g.setLineDash([]);
      const [cu, cw] = px(c.x, c.z), [pu, pw] = px(p[0], p[1]);
      g.beginPath(); g.moveTo(cu, cw); g.lineTo(pu, pw); g.strokeStyle = RADIUS; g.lineWidth = 4; g.stroke();
      g.beginPath(); g.arc(cu, cw, 6, 0, 2 * Math.PI); g.fillStyle = RADIUS; g.fill();
      mark((cu + pu) / 2, (cw + pw) / 2, "radius", RADIUS);
      if (sq) {
        // the right angle at the release point, 0.35 m a side
        const t = [d[0] / L, d[1] / L], k = 0.35, q = (a, b) => px(p[0] + sq[0] * a + t[0] * b, p[1] + sq[1] * a + t[1] * b);
        const [a1, b1] = q(k, 0), [a2, b2] = q(k, k), [a3, b3] = q(0, k);
        g.beginPath(); g.moveTo(a1, b1); g.lineTo(a2, b2); g.lineTo(a3, b3); g.strokeStyle = "rgba(255,255,255,0.95)"; g.lineWidth = 2.5; g.stroke();
      }
    }
    if (L > 0.5) {
      d = [d[0] / L, d[1] / L];
      const [u0, v0] = px(p[0], p[1]), [u1, v1] = px(p[0] + d[0] * 3.5, p[1] + d[1] * 3.5), ang = Math.atan2(v1 - v0, u1 - u0);
      g.beginPath(); g.moveTo(u0, v0); g.lineTo(u1, v1); g.strokeStyle = TANGENT; g.lineWidth = 5; g.stroke();
      g.save(); g.translate(u1, v1); g.rotate(ang); g.beginPath(); g.moveTo(14, 0); g.lineTo(-12, -12); g.lineTo(-12, 12); g.closePath(); g.fillStyle = TANGENT; g.fill(); g.restore();
      mark(u1, v1, "tangent", TANGENT);
    }
    g.beginPath(); { const [u, v] = px(p[0], p[1]); g.arc(u, v, 8, 0, 2 * Math.PI); } g.fillStyle = FLY; g.fill(); g.lineWidth = 2; g.strokeStyle = "#1a2030"; g.stroke();
    g.restore();
  }
  function mark(u, v, text, color) {
    g.font = "700 26px Arial, Helvetica, sans-serif"; g.textAlign = "left"; g.textBaseline = "middle";
    g.lineWidth = 6; g.strokeStyle = "rgba(20,24,36,0.85)"; g.strokeText(text, u + 12, v - 16); g.fillStyle = color; g.fillText(text, u + 12, v - 16);
  }
  /** When a point is off the screen, an arrow at the edge shows which way to drag to see it. */
  function pointTo(x, z, text) {
    const [a, b] = px(x, z), m = 40, bottom = H - (bar.hidden ? m : 100);
    if (a >= m && a <= W - m && b >= m && b <= bottom) return;
    const c = [W / 2, H / 2], d = [a - c[0], b - c[1]];
    const k = Math.min(d[0] > 0 ? (W - m - c[0]) / d[0] : d[0] < 0 ? (m - c[0]) / d[0] : Infinity, d[1] > 0 ? (bottom - c[1]) / d[1] : d[1] < 0 ? (m - c[1]) / d[1] : Infinity);
    const e = [c[0] + d[0] * k, c[1] + d[1] * k], ang = Math.atan2(d[1], d[0]);
    g.save(); g.translate(e[0], e[1]); g.rotate(ang);
    g.beginPath(); g.moveTo(16, 0); g.lineTo(-12, -13); g.lineTo(-12, 13); g.closePath();
    g.fillStyle = FLY; g.fill(); g.lineWidth = 2; g.strokeStyle = "#1a2030"; g.stroke(); g.restore();
    if (text) {
      g.font = "700 28px Arial, Helvetica, sans-serif"; g.textBaseline = "middle"; g.textAlign = e[0] > W / 2 ? "right" : "left";
      const tx = e[0] + (e[0] > W / 2 ? -26 : 26), ty = Math.max(m, Math.min(bottom, e[1] + (Math.abs(Math.sin(ang)) > 0.7 ? (e[1] > H / 2 ? -30 : 30) : 0)));
      g.lineWidth = 6; g.strokeStyle = "rgba(20,24,36,0.85)"; g.strokeText(text, tx, ty); g.fillStyle = INK; g.fillText(text, tx, ty);
    }
  }
  // The net, drawn on the overlay: from straight above its walls are seen nearly edge on, so the net picture used in
  // the headset thins out to nothing; here each strand is a line. The foot of the net is a circle of 3.5 m, its top
  // (nearer the camera) a wider circle, and the strands run between them: up the wall every 0.35 m round it, and
  // round it every 0.5 m up.
  const netLines = (() => {
    const span = 2 * Math.PI - 2 * P.CAGE_OPEN, th0 = Math.PI + P.CAGE_OPEN, at = (th, y) => [P.CAGE_R * Math.sin(th), y, P.CAGE_R * Math.cos(th)];
    const up = [], round = [], foot = [], top = [], nUp = Math.round((P.CAGE_R * span) / 0.35), nTh = 96;
    for (let i = 0; i <= nUp; i++) { const th = th0 + (span * i) / nUp; up.push([at(th, 0), at(th, P.CAGE_H)]); }
    for (let y = 0.5; y < P.CAGE_H; y += 0.5) { const r = []; for (let i = 0; i <= nTh; i++) r.push(at(th0 + (span * i) / nTh, y)); round.push(r); }
    for (let i = 0; i <= nTh; i++) { foot.push(at(th0 + (span * i) / nTh, 0)); top.push(at(th0 + (span * i) / nTh, P.CAGE_H)); }
    return { up, round, band: foot.concat(top.reverse()) };
  })();
  function drawNet() {
    const k = ease(Math.min(1, lift)); if (k < 0.02) return;
    const pt = (q) => px(q[0], q[2], q[1]);
    g.save(); g.globalAlpha = k;
    g.beginPath(); netLines.band.forEach((q, i) => { const [a, b] = pt(q); if (i) g.lineTo(a, b); else g.moveTo(a, b); }); g.closePath();
    g.fillStyle = "rgba(18,22,30,0.28)"; g.fill();
    g.beginPath();
    for (const [p0, p1] of netLines.up) { const [a, b] = pt(p0), [c, d] = pt(p1); g.moveTo(a, b); g.lineTo(c, d); }
    for (const r of netLines.round) r.forEach((q, i) => { const [a, b] = pt(q); if (i) g.lineTo(a, b); else g.moveTo(a, b); });
    g.strokeStyle = "rgba(235,240,245,0.5)"; g.lineWidth = 1; g.stroke();
    g.restore();
  }
  /** The distance of each arc (every 10 m), written beside the sector lines, since the field's own signs don't show from above. */
  function arcLabels() {
    g.font = "700 22px Arial, Helvetica, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    for (let d = 10; d <= 90; d += 10) for (const s of [1, -1]) {
      const r = d + P.CIRCLE_R, a = s * (P.SECTOR_HALF + 0.9 / r);
      const [u, v] = px(r * Math.sin(a), -r * Math.cos(a));
      if (pv.z > 1 || u < -40 || u > W + 40 || v < -20 || v > H + 20) continue;
      g.lineWidth = 5; g.strokeStyle = "rgba(20,24,36,0.8)"; g.strokeText(`${d} m`, u, v); g.fillStyle = "#f4f4f0"; g.fillText(`${d} m`, u, v);
    }
  }

  function drawAll() {
    const today = throws.filter((t) => sameDay(t.at, Date.now()));
    for (const t of today) {
      if (!t.land || !t.p) continue;
      const ok = t.inSector && !t.net;
      line([[t.p[0], t.p[2]], t.land], ok ? FLY_SOFT : "rgba(255,140,130,0.5)", 2);
      dot(t.land[0], t.land[1], 6, ok ? FLY : BAD);
    }
    const best = today.filter((t) => t.inSector && !t.net && t.land).sort((a, b) => b.distance - a.distance)[0];
    if (best) label(best.land[0], best.land[1], `Longest ${Number(best.distance).toFixed(2)} m`, { size: 26, dx: 12 });
    corner("All throws today", `${today.length} throw${today.length === 1 ? "" : "s"}, each line from the release to where the ball landed · drag to look along the field`);
    if (best) pointTo(best.land[0], best.land[1], `Longest ${Number(best.distance).toFixed(2)} m`);
  }

  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    let draw2D = () => {};
    if (mode === "replay") {
      const th = throws.find((x) => x.at === sel);
      if (replay) {
        const r = replay, step = r.playing ? dt : 0;
        if (r.wait > 0) { r.wait -= step; if (r.wait <= 0) startReplay(r.at, 2); }
        const o = replay;   // a new object once the second time has started
        let t = o.t;
        if (o.pass === 1) { t = story(o, step, o.t, o.rel); if (o.phase === "rise" || o.phase === "hold") o.t = t; }
        else lift = 1;
        if (o.playing && o.wait <= 0 && o.phase !== "rise" && o.phase !== "hold") {
          o.t += step * o.speed;
          if (o.t >= o.end) { o.t = o.end; if (o.pass === 1) o.wait = BETWEEN; else setPlaying(false); }
          t = o.t;
        }
        const f = frameAt(o.track, t), done = t >= o.end;
        pose3D(o.track, f);
        slider.value = Math.round(((t - o.t0) / (o.end - o.t0 || 1)) * 1000);
        clockEl.textContent = `${(t - o.t0).toFixed(1)} s`;
        const marks = o.pass === 1 ? (o.phase === "side" ? 0 : o.phase === "rise" ? Math.max(0, (o.k / RISE - 0.6) / 0.4) : 1) : t >= o.rel.t ? 1 : 0;
        draw2D = () => {
          trail(o.track, t, done && th ? result(th) : "");
          releaseMarks(o.track, o.rel, marks);
          const how = o.wait > 0 ? "Next: half speed, from above" : o.pass === 1 ? (o.phase === "hold" || o.phase === "rise" ? "Let go: the ball goes off along the tangent" : "Real speed, from the side, then from above") : "Half speed, from above";
          corner(th ? when(th.at) : "", `${how}${th && th.speed ? ` · ${Number(th.speed).toFixed(1)} m/s at the release` : ""}`);
        };
      } else {
        lift = 1; athlete.group.visible = hammer.group.visible = false; aim();
        draw2D = () => corner(th ? when(th.at) : "", th && !th.frames ? "This throw was made before throws were recorded, so it can't be replayed" : "Loading");
      }
    } else if (mode === "live") {
      const busy = pose && (pose.s === "held" || pose.s === "flying"), lastT = live.length ? live[live.length - 1][0] : 0;
      const ri = live.length ? releaseIndex(live) : 0, o = liveStory;
      let rel = null;
      if (live.length && ri < live.length) {
        rel = releaseOf(live, liveRel);
        story(o, dt, o.t, rel);
        if (o.phase === "rise" || o.phase === "hold") o.t = rel.t;
        else o.t = Math.min(lastT, Math.max(o.t, rel.t) + dt);   // the flight at real speed, a little behind, until it catches up
      } else if (live.length && busy) { o.phase = "side"; o.t = lastT; lift = 0; }
      else lift = live.length ? 1 : 0;   // nothing thrown yet: from the side; after a throw: from above
      const playing = live.length && (busy || o.t < lastT);
      if (playing) pose3D(live, frameAt(live, o.t));
      else if (pose && pose.e) {
        // hands empty, or a new hammer on the ground: the athlete stands as the headset does, the hammer lies where it is
        athlete.group.visible = hammer.group.visible = true;
        athlete.update(pose.e, pose.y || 0, null); hammer.update(pose.h, pose.b);
        aim();
      } else { athlete.group.visible = hammer.group.visible = false; aim(); }
      const last = throws[throws.length - 1], end = live.length && !playing;
      const marks = !rel ? 0 : o.phase === "rise" ? Math.max(0, (o.k / RISE - 0.6) / 0.4) : o.phase === "side" ? 0 : 1;
      draw2D = () => {
        if (live.length) trail(live, playing ? o.t : lastT, end && last && Date.now() - last.at < 60000 ? result(last) : "");
        if (rel) releaseMarks(live, rel, marks);
        corner("Live", !headset ? "Waiting for the headset: open vr.phylab.uk/hammer/ in it"
          : o.phase === "rise" || o.phase === "hold" ? "Let go: the ball goes off along the tangent" : "From the side while the hammer goes round, from above once it is let go");
      };
    } else {
      lift = 1;
      athlete.group.visible = hammer.group.visible = false;
      aim();
      draw2D = drawAll;
    }
    renderer.render(scene, cam);
    g.clearRect(0, 0, W, H);
    drawNet();
    arcLabels();
    draw2D();
  });

  drawList();
  if (new URLSearchParams(location.search).has("debughammer")) window.hammerScreen = { get throws() { return throws; }, get replay() { return replay; }, get mode() { return mode; }, get lift() { return lift; }, get liveStory() { return liveStory; }, pick, tracks };
}
