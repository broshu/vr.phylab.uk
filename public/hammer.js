// vr.phylab.uk — Hammer throw (/hammer/), the headset page.
//
// The student stands in the throwing circle of a real-size stadium. The hammer lies on the ground beside them.
// One trigger does everything: reach down to the handle and press the trigger to pick the hammer up; keep holding it
// to keep hold of the hammer; swing the controller round in a small circle (standing still, not turning on the spot)
// and the ball goes round in a big circle on its wire; let go of the trigger to throw. The ball flies off along the
// tangent and lands; the distance is measured as in a real competition.
// Everything the headset sees is sent live to the big screen (/hammer/screen/), which draws it from above.
import * as THREE from "/vendor/three/three.min.js";
import { sessionGranted, goInVR } from "/xr-nav.js";
import { makeBoard, write, SOFT } from "/lab-text.js";
import * as P from "/hammer-physics.js";
import { buildStadium, makeHammer } from "/hammer-scene.js";
import { connect, pack } from "/hammer-net.js";
const { OrbitControls } = THREE;

const PICK_R = 0.42;          // to pick the hammer up, the controller must be this near the handle, seen from above (m),
const PICK_Y = 0.95;          // and lower than this (m): bend down to it, no need to crouch to the floor
const NEW_HAMMER = 1.6;       // seconds after a landing until a new hammer lies by your feet
const KEEP_MARKS = 8;         // landed hammers left on the field, with their distance
const PATH_S = 3;             // seconds of the ball's path kept for the big screen
const TRACK_HZ = 60, TRACK_HELD_S = 15; // the record of a throw for the big screen's replay: 60 frames a second, the last 15 s of swinging
const POSE_HZ = 60;           // the live view on the big screen while the hammer is held or flying (twice a second otherwise)

export function startHammer(root, { rec } = {}) {
  root.classList.add("v3");
  root.innerHTML = `
    <div class="v3-note" hidden></div>
    <div class="v3-stage"><p class="v3-flash" hidden></p></div>
    <div class="v3-bar">
      <p class="v3-hint">A preview: drag to look round, scroll to zoom. <b>Demo throw</b> swings and throws the hammer by itself, and shows on the big screen (vr.phylab.uk/hammer/screen/).</p>
      <div class="v3-tools"><span class="v3-net">Big screen: connecting</span><button type="button" class="btn ghost v3-demo">Demo throw</button><button type="button" class="btn ghost v3-view">Reset view</button></div>
    </div>`;
  const stageEl = root.querySelector(".v3-stage"), note = root.querySelector(".v3-note"), flashEl = root.querySelector(".v3-flash");
  const netEl = root.querySelector(".v3-net");
  const log = (action, d = {}) => rec && rec.event("hammer", { action, ...d });
  function flash(msg) { flashEl.textContent = msg; flashEl.hidden = false; clearTimeout(flash.t); flash.t = setTimeout(() => { flashEl.hidden = true; }, 2500); }

  // ---------- renderer and scene ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType("local-floor");
  stageEl.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xcfe0f0);
  const rig = new THREE.Group(); scene.add(rig);
  const camera = new THREE.PerspectiveCamera(60, 1.6, 0.03, 2000); rig.add(camera);
  scene.add(new THREE.HemisphereLight(0xeaf3ff, 0x6b6a5c, 1.6));
  const sun = new THREE.DirectionalLight(0xfff4e0, 2.2); sun.position.set(-40, 80, 30); scene.add(sun);

  // field: everything in the circle's frame. In VR it is placed so the circle is under your feet, sector ahead.
  const field = new THREE.Group(); scene.add(field);
  const { group: stadium } = buildStadium();
  field.add(stadium);
  const hammer = makeHammer(); field.add(hammer.group);
  const glow = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.008, 8, 32), new THREE.MeshBasicMaterial({ color: 0xffd24a }));
  glow.rotation.x = Math.PI / 2; field.add(glow);
  const trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 }));
  trail.frustumCulled = false; field.add(trail);
  const marks = [];

  // ---------- the board: the last throw, and two buttons ----------
  const last = { text: "", sub: "" };
  const board = makeBoard(0.9, 0.56, (g, W, H, btn) => {
    const M = 26;
    let y = write(g, "**Hammer throw**", M, 12, W - 2 * M, { size: 40, face: "serif" });
    if (last.text) {
      y = write(g, `**${last.text}**`, M, y + 4, W - 2 * M, { size: 64 });
      write(g, last.sub, M, y - 8, W - 2 * M, { size: 28, color: SOFT });
    } else write(g, "Trigger: hold to pick up and hold the hammer. Let go to throw.\nSwing a tilted circle: low behind you, high in front.", M, y + 6, W - 2 * M, { size: 26, color: SOFT });
    const bh = 64, bw = (W - 2 * M - 14) / 2;
    btn("reset", "Reset position", M, H - bh - 22, bw, bh, { size: 26 });
    btn("home", "Projects", M + bw + 14, H - bh - 22, bw, bh, { size: 26 });
  }, { ppm: 800 });
  board.mesh.position.set(-1.9, 1.35, -2.4); board.mesh.rotation.set(-0.1, Math.atan2(1.9, 2.4), 0, "YXZ");
  field.add(board.mesh);
  const pickables = [board.mesh];

  // ---------- the hammer's state ----------
  // rest: lying on the ground; held: in a hand; flying; landed (a new hammer comes after NEW_HAMMER s)
  let st = "rest", s = P.restingHammer(), holder = null, handPrev = null, flightT = 0, newAt = 0, throwId = 0;
  let path = [], trailPts = [], release = null, track = [], trackT0 = 0, trackAt = -1, yaw = 0;
  const tmp = new THREE.Vector3();
  function putRest() {
    st = "rest"; s = P.restingHammer(); holder = null; path = []; trailPts = []; trail.geometry.setFromPoints([]);
    hammer.update(s.handle, s.p);
  }
  putRest();

  function grab(hand, c) {
    if (st !== "rest") return false;
    if (Math.hypot(hand[0] - s.handle[0], hand[2] - s.handle[2]) > PICK_R || hand[1] > PICK_Y) return false;
    st = "held"; holder = c; handPrev = hand.slice(); path = []; throwId++;
    track = []; trackT0 = performance.now() / 1000; trackAt = -1;
    log("pick up");
    return true;
  }
  function letGo() {
    if (st !== "held") return;
    st = "flying"; holder = null; flightT = 0; s.net = false;
    release = { p: s.p.slice(), v: s.v.slice() };
    trailPts = [new THREE.Vector3().fromArray(s.p)];
    const speed = Math.hypot(...s.v);
    link.send({ t: "release", id: throwId, p: pack(s.p), v: pack(s.v), path: lastPath() });
    log("release", { speed: +speed.toFixed(2) });
  }
  const lastPath = () => path.filter((q) => q[3] > performance.now() / 1000 - PATH_S).map((q) => pack(q.slice(0, 3)));
  function landed(hit) {
    st = "landed"; newAt = performance.now() / 1000 + NEW_HAMMER;
    const m = P.measure(hit.p, s.net), speed = Math.hypot(...release.v);
    const far = Math.hypot(hit.p[0], hit.p[2]) > P.CAGE_R;
    if (s.net) { last.text = "Net"; last.sub = `Speed at release ${speed.toFixed(1)} m/s`; }
    else if (!far) { last.text = "Dropped"; last.sub = "Swing it round, then let go."; }
    else if (!m.inSector) { last.text = "Out of the sector"; last.sub = `Speed at release ${speed.toFixed(1)} m/s`; }
    else { last.text = `${m.distance.toFixed(2)} m`; last.sub = `Speed at release ${speed.toFixed(1)} m/s`; }
    board.redraw();
    if (far) addMark(hit.p, m.inSector ? `${m.distance.toFixed(2)} m` : "Out");
    trackAt = -1; recordFrame(performance.now() / 1000);   // the landing, as the last frame of the record
    const out = { t: "throw", id: throwId, p: pack(release.p), v: pack(release.v), path: lastPath(), land: pack([hit.p[0], hit.p[2]]),
      distance: +m.distance.toFixed(2), inSector: m.inSector, net: !!s.net, speed: +speed.toFixed(2), track };
    link.send(out);
    log("landed", { distance: out.distance, inSector: out.inSector, net: out.net, speed: out.speed });
  }
  function addMark(p, text) {
    const g = new THREE.Group();
    const b = new THREE.Mesh(hammer.ball.geometry, hammer.ball.material); b.position.set(p[0], P.BALL_R, p[2]); g.add(b);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.4, 6), new THREE.MeshLambertMaterial({ color: 0xf2b53c }));
    pole.position.set(p[0], 1.2, p[2]); g.add(pole);
    const cv = document.createElement("canvas"); cv.width = 512; cv.height = 160;
    const c = cv.getContext("2d"); c.fillStyle = "#f2b53c"; c.fillRect(0, 0, 512, 160);
    c.fillStyle = "#1a2030"; c.font = "700 92px Arial, Helvetica, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(text, 256, 84);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: t })); label.scale.set(4, 1.25, 1); label.position.set(p[0], 3.0, p[2]); g.add(label);
    field.add(g); marks.push(g);
    while (marks.length > KEEP_MARKS) field.remove(marks.shift());
  }

  // ---------- the link to the big screen ----------
  const link = connect("headset", {
    onStatus: (x) => { netEl.textContent = x === "online" ? "Big screen: linked" : x === "replaced" ? "Big screen: another headset took over" : "Big screen: connecting"; },
  });
  let poseDue = 0;                       // when the next pose is due (a schedule, so the rate holds whatever the headset's frame rate)
  const head = new THREE.Vector3();
  function sendPose(now) {
    const busy = st === "held" || st === "flying";
    const period = busy ? 1 / POSE_HZ : 0.5;
    if (poseDue > now + period) poseDue = now;   // the rate has just gone up (the hammer was picked up): send now
    if (now < poseDue - 0.002) return;
    poseDue = Math.max(poseDue + period, now);
    const hp = st === "held" ? hammerHand : s.handle;
    link.send({ t: "pose", s: st, h: pack(hp), b: pack(s.p), e: pack(headAt()), y: Math.round(yaw * 100) / 100 });
  }
  // where the student's head is, in the circle's frame (in the preview: a student standing in the middle of the circle)
  const headAt = () => (renderer.xr.isPresenting ? [head.x, head.y, head.z] : [0, 1.65, 0]);
  // one frame of the throw's record: [time (s), 0 held / 1 in the air, hand x y z, ball x y z, head x y z, the way the head faces]
  const r2 = (x) => Math.round(x * 100) / 100;
  function recordFrame(now) {
    const period = 1 / TRACK_HZ;           // trackAt: when the next frame is due (-1: now)
    if (trackAt >= 0 && now < trackAt - 0.002) return;
    trackAt = trackAt < 0 ? now + period : Math.max(trackAt + period, now);
    const hp = st === "held" ? hammerHand : s.p, e = headAt();
    track.push([r2(now - trackT0), st === "held" ? 0 : 1, ...hp.map(r2), ...s.p.map(r2), ...e.map(r2), r2(yaw)]);
    if (st === "held") while (track.length && track[track.length - 1][0] - track[0][0] > TRACK_HELD_S) track.shift();
  }

  // ---------- hands ----------
  const ray = new THREE.Raycaster(), tmpM = new THREE.Matrix4();
  const ctrls = [0, 1].map((i) => {
    const c = renderer.xr.getController(i), grip = renderer.xr.getControllerGrip(i);
    const beam = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]),
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 }));
    beam.visible = false; c.add(beam);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.025, 16, 12), new THREE.MeshStandardMaterial({ color: 0x2a3042, roughness: 0.6 }));
    grip.add(knob);
    c.userData = { beam, grip, source: null };
    c.addEventListener("connected", (e) => { c.userData.source = e.data; });
    c.addEventListener("disconnected", () => { c.userData.source = null; beam.visible = false; if (holder === c) letGo(); });
    c.addEventListener("selectstart", () => {
      if (st === "rest" && grab(handOf(c), c)) return;
      const h = pointAt(c);
      if (h && st !== "held") press(board.at(h.uv));
      else if (st === "rest") flash("Reach down to the glowing handle");
    });
    c.addEventListener("selectend", () => { if (holder === c) letGo(); });
    rig.add(c, grip);
    return c;
  });
  /** A controller's grip position, in the field's frame. */
  function handOf(c) {
    c.userData.grip.updateMatrixWorld(true);
    c.userData.grip.getWorldPosition(tmp);
    field.worldToLocal(tmp);
    return [tmp.x, tmp.y, tmp.z];
  }
  function pointAt(c) {
    c.updateMatrixWorld(true);
    tmpM.identity().extractRotation(c.matrixWorld);
    ray.ray.origin.setFromMatrixPosition(c.matrixWorld);
    ray.ray.direction.set(0, 0, -1).applyMatrix4(tmpM);
    return ray.intersectObjects(pickables, false)[0] || null;
  }
  function press(id) {
    if (!id) return;
    log("press", { id });
    if (id === "reset") { if (renderer.xr.isPresenting) placeNext = true; else resetView(); }
    else if (id === "home") { if (renderer.xr.isPresenting) goInVR("/"); else location.href = "/"; }
  }

  // ---------- demo throw (preview, or to try the big screen without a headset) ----------
  // a hand that goes round a small tilted circle (low behind, high in front), keeping a little ahead of the ball,
  // as a person does; after a few seconds it lets go when the ball is heading down the field
  let demo = null;
  root.querySelector(".v3-demo").addEventListener("click", () => {
    if (st !== "rest" || renderer.xr.isPresenting) return;
    demo = { t: 0, ph: 0, until: 3.5 + Math.random() * 2, tilt: 0.18 + Math.random() * 0.1, ccw: 1 };
    hammerHand = [s.handle[0], s.handle[1] + 0.02, s.handle[2]];
    grab(hammerHand, "demo");
  });
  function demoHand(dt) {
    demo.t += dt;
    const R = 0.3, ba = Math.atan2(s.p[2], s.p[0]);
    let d = ba + demo.ccw * 1.2 - demo.ph;
    while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    const max = 2 * Math.PI * 2.4 * dt; demo.ph += Math.max(-max, Math.min(max, d));
    const lift = Math.min(1, demo.t / 0.6);
    return [R * Math.cos(demo.ph) * lift + s.handle[0] * (1 - lift), 0.02 + (1.28 - demo.tilt * Math.sin(demo.ph)) * lift, R * Math.sin(demo.ph) * lift + s.handle[2] * (1 - lift)];
  }

  // ---------- VR ----------
  const supported = navigator.xr ? navigator.xr.isSessionSupported("immersive-vr").catch(() => false) : Promise.resolve(false);
  const XR_OPTIONS = { optionalFeatures: ["local-floor", "hand-tracking"] };
  let placeNext = false;
  async function use(session, how) { await renderer.xr.setSession(session); log("enter", { how }); }
  async function enter(how = "button") {
    if (renderer.xr.isPresenting) return;
    try { await use(await navigator.xr.requestSession("immersive-vr", XR_OPTIONS), how); }
    catch (err) { flash(`Could not start VR: ${err.message || err}`); }
  }
  function offer() {
    if (!navigator.xr || !navigator.xr.offerSession || renderer.xr.isPresenting) return;
    navigator.xr.offerSession("immersive-vr", XR_OPTIONS).then((x) => use(x, "browser bar")).catch(() => {});
  }
  supported.then(async (ok) => {
    note.innerHTML = ok
      ? `<p><b>Put the headset on, then start.</b> Stand with space round you, put the controller's strap on your wrist, and swing only your arm: do not turn round on the spot.</p><button type="button" class="btn v3-enter">Start VR</button>`
      : `<p><b>This browser cannot open VR.</b> Open vr.phylab.uk/hammer/ in the browser of a VR headset (for example Meta Quest). Below is a preview you can turn with the mouse.</p>`;
    note.hidden = false;
    const b = note.querySelector(".v3-enter");
    if (b) b.addEventListener("click", () => enter());
    if (!ok) return;
    if (await sessionGranted()) enter("handed on"); else offer();
  });
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.maxPolarAngle = Math.PI / 2 - 0.02; controls.maxDistance = 120;
  function resetView() { field.position.set(0, 0, 0); field.rotation.set(0, 0, 0); camera.position.set(1.2, 1.7, 3.2); controls.target.set(0, 0.9, -2); controls.update(); }
  renderer.xr.addEventListener("sessionstart", () => { controls.enabled = false; camera.position.set(0, 0, 0); camera.quaternion.identity(); placeNext = true; ctrls.forEach((c) => (c.userData.beam.visible = true)); });
  renderer.xr.addEventListener("sessionend", () => { if (st === "held") letGo(); controls.enabled = true; resetView(); log("exit"); offer(); });
  root.querySelector(".v3-view").addEventListener("click", resetView);

  // ---------- size and the frame loop ----------
  function resize() {
    if (renderer.xr.isPresenting) return;
    const w = stageEl.clientWidth, h = stageEl.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(stageEl); resize(); resetView();

  let hammerHand = s.handle.slice(), flyDir = [0, 0, -1];
  const norm2 = (d) => { const h = Math.hypot(d[0], d[2]) || 1; return [d[0] / h, 0, d[2] / h]; };
  const clock = new THREE.Clock(), fwd = new THREE.Vector3();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.05), now = performance.now() / 1000, xr = renderer.xr.isPresenting;
    if (xr) {
      const xc = renderer.xr.getCamera();
      if (placeNext && xc.matrixWorld.elements[13] > 0.3) {   // the head is known: the circle under your feet, sector ahead
        xc.getWorldPosition(head); xc.getWorldDirection(fwd);
        field.position.set(head.x, 0, head.z); field.rotation.set(0, Math.atan2(-fwd.x, -fwd.z), 0);
        if (st === "rest") putRest();
        placeNext = false; log("placed");
      }
      xc.getWorldPosition(head); field.worldToLocal(head);
      xc.getWorldDirection(fwd); yaw = Math.atan2(-fwd.x, -fwd.z) - field.rotation.y;   // 0: facing down the field
      yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
      let hover = null;
      for (const c of ctrls) {
        if (!c.userData.source) continue;
        const h = holder ? null : pointAt(c), { beam } = c.userData;
        beam.visible = !holder; beam.scale.z = h ? h.distance : 1.2;
        if (h && !hover) hover = board.at(h.uv);
      }
      board.setHover(hover);
    } else { controls.update(); camera.getWorldPosition(head); yaw = 0; }

    // the hammer
    if (st === "held") {
      const hand = demo ? demoHand(dt) : handOf(holder);
      const pull = P.stepSwing(s, handPrev, hand, dt);
      handPrev = hand; hammerHand = hand;
      path.push([s.p[0], s.p[1], s.p[2], now]);
      if (path.length > 600) path.splice(0, path.length - 600);
      const gp = holder && holder.userData && holder.userData.source && holder.userData.source.gamepad;
      const act = gp && gp.hapticActuators && gp.hapticActuators[0];
      if (act && act.pulse) act.pulse(Math.min(1, pull / 2500), 30);
      if (demo && demo.t > demo.until && (Math.abs(P.azimuth(s.v[0], s.v[2])) < 0.12 || demo.t > demo.until + 3)) { demo = null; letGo(); }
    } else if (st === "flying") {
      flightT += dt;
      const hit = P.stepFlight(s, dt);
      trailPts.push(new THREE.Vector3().fromArray(s.p)); trail.geometry.setFromPoints(trailPts);
      if (hit && hit.kind === "ground") landed(hit);
      if (flightT > 30) landed({ p: s.p });
    } else if (st === "landed" && now > newAt) putRest();
    if (st === "held") hammer.update(hammerHand, s.p);
    else if (st === "flying" || st === "landed") {
      // in the air the handle trails behind the ball on its wire; on the ground it lies behind it
      const sp = Math.hypot(...s.v);
      if (st === "flying" && sp > 0.5) flyDir = [s.v[0] / sp, s.v[1] / sp, s.v[2] / sp];
      const d = st === "landed" ? norm2(flyDir) : flyDir;
      hammer.update([s.p[0] - d[0] * P.WIRE, Math.max(0.02, s.p[1] - d[1] * P.WIRE), s.p[2] - d[2] * P.WIRE], s.p);
    }
    // the handle glows while it waits to be picked up
    glow.visible = st === "rest";
    if (glow.visible) { glow.position.set(s.handle[0], 0.03, s.handle[2]); glow.scale.setScalar(1 + 0.15 * Math.sin(now * 5)); }
    if (st === "held" || st === "flying") recordFrame(now);
    sendPose(now);
    renderer.render(scene, camera);
  });

  // for checking: /hammer/?debughammer exposes the page in the console
  if (new URLSearchParams(location.search).has("debughammer"))
    window.hammer = { get state() { return st; }, get s() { return s; }, get last() { return last; }, camera, controls, field, link };
}
