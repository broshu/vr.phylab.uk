// vr.phylab.uk — Hammer throw (/hammer/), the headset page.
//
// The student stands in the throwing circle of a real-size stadium. The hammer lies on the ground beside them.
// One trigger does everything: reach down to the handle and press the trigger to pick the hammer up; keep holding it
// to keep hold of the hammer; swing the controller round in a small circle (standing still, not turning on the spot)
// and the ball goes round in a big circle on its wire; let go of the trigger to throw. The ball flies off along the
// tangent and lands; the distance is measured as in a real competition.
// Everything the headset sees is sent live to the big screen (/hammer/screen/), which draws it from above.
// There is nothing to point at in the headset: the headset's own recentring (hold the Meta button) puts the circle
// under your feet again, and the headset's own menu leaves VR.
import * as THREE from "/vendor/three/three.min.js";
import { sessionGranted } from "/xr-nav.js";
import * as P from "/hammer-physics.js";
import { buildStadium, makeHammer, makeFlag, setLight, shared } from "/hammer-scene.js";
import { makeSound } from "/hammer-sound.js";
import { makeThrower, atTheBack } from "/hammer-record.js";
import { connect, pack } from "/hammer-net.js";
const { OrbitControls } = THREE;

const PICK_R = 0.42;          // to pick the hammer up, the controller must be this near the handle, seen from above (m),
const PICK_Y = 0.95;          // and lower than this (m): bend down to it, no need to crouch to the floor
const NEW_HAMMER = 1.6;       // seconds after a landing until a new hammer lies by your feet
const KEEP_MARKS = 8;         // landed hammers left on the field, with their distance
const PATH_S = 3;             // seconds of the ball's path kept for the big screen
const TRACK_HELD_S = 15;      // the record of a throw for the big screen's replay: every frame, the last 15 s of swinging
// While the hammer is swung, the ball is worked out 12 times a frame; four of those go to the big screen with every
// frame (the ball's line stays round however fast the swing). The headset is asked for 90 frames a second.
const FRAME_RATE = 90;

export function startHammer(root, { rec } = {}) {
  root.classList.add("v3");
  root.innerHTML = `
    <div class="v3-note" hidden></div>
    <div class="v3-stage"><p class="v3-flash" hidden></p></div>
    <div class="v3-bar">
      <p class="v3-hint">A preview: drag to look round, scroll to zoom. <b>Demo throw</b> swings and throws the hammer by itself, and shows on the <a href="/hammer/screen/">big screen</a>. Pictures of any throw: <a href="/hammer/pictures/">Pictures</a>.</p>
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
  const rig = new THREE.Group(); scene.add(rig);
  const camera = new THREE.PerspectiveCamera(60, 1.6, 0.03, 2000); rig.add(camera);

  // field: everything in the circle's frame. In VR it is placed so the circle is under your feet, sector ahead.
  const field = new THREE.Group(); scene.add(field);
  // a headset draws everything twice, 90 times a second: a little less in the crowd and the grass there
  const inHeadset = /OculusBrowser|Quest|Pico|Wolvic/i.test(navigator.userAgent);
  const stadium = buildStadium({ fine: !inHeadset });
  field.add(stadium.group);
  setLight(renderer, scene, field, { shadow: inHeadset ? 2048 : 4096, sky: 4096 });
  renderer.xr.setFoveation(0.6);
  const sound = makeSound();
  const hammer = makeHammer(); field.add(hammer.group);
  const glow = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.008, 8, 32), new THREE.MeshBasicMaterial({ color: 0xffd24a }));
  glow.rotation.x = Math.PI / 2; field.add(glow);
  const TRAIL = 6000, trailPos = new THREE.BufferAttribute(new Float32Array(TRAIL * 3), 3), trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute("position", trailPos); trailGeo.setDrawRange(0, 0);
  let trailN = 0;
  const clearTrail = () => { trailN = 0; trailGeo.setDrawRange(0, 0); };
  const addTrail = (p) => { if (trailN < TRAIL) { trailPos.setXYZ(trailN++, p[0], p[1], p[2]); trailPos.needsUpdate = true; trailGeo.setDrawRange(0, trailN); } };
  const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75 }));
  trail.frustumCulled = false; field.add(trail);
  const marks = [];

  // the last throw's result (the flag where it landed shows it in the headset; kept here for checking)
  const last = { text: "", sub: "" };

  // ---------- the hammer's state ----------
  // rest: lying on the ground; held: in a hand; flying; landed (a new hammer comes after NEW_HAMMER s)
  let st = "rest", s = P.restingHammer(), holder = null, handPrev = null, flightT = 0, newAt = 0, throwId = 0;
  let path = [], release = null, track = [], trackT0 = 0, trackAt = -1, yaw = 0, pitch = 0;
  const tmp = new THREE.Vector3();
  function putRest() {
    st = "rest"; s = P.restingHammer(); holder = null; path = []; clearTrail();
    hammer.update(s.handle, s.p);
  }
  putRest();

  function grab(hand, c) {
    if (st !== "rest") return false;
    if (Math.hypot(hand[0] - s.handle[0], hand[2] - s.handle[2]) > PICK_R || hand[1] > PICK_Y) return false;
    st = "held"; holder = c; handPrev = hand.slice(); path = []; throwId++;
    track = []; trackT0 = performance.now() / 1000; trackAt = -1;
    sound.start(); log("pick up");
    return true;
  }
  function letGo() {
    if (st !== "held") return;
    st = "flying"; holder = null; flightT = 0; s.net = false;
    release = { p: s.p.slice(), v: s.v.slice() };
    clearTrail(); addTrail(s.p);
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
    if (far) addMark(hit.p, m.inSector ? `${m.distance.toFixed(2)} m` : "Out");
    trackAt = -1; recordFrame(performance.now() / 1000);   // the landing, as the last frame of the record
    const out = { t: "throw", id: throwId, p: pack(release.p), v: pack(release.v), path: lastPath(), land: pack([hit.p[0], hit.p[2]]),
      distance: +m.distance.toFixed(2), inSector: m.inSector, net: !!s.net, speed: +speed.toFixed(2), fmt: 2, track };
    if (demo) out.demo = out.turns = true;                         // thrown by the page itself, not by a person
    demo = null;
    sound.thud(Math.hypot(hit.p[0], hit.p[2]));
    const joy = m.inSector ? Math.min(1, 0.35 + m.distance / 60) : 0;
    if (joy) { stadium.cheer(joy); sound.cheer(joy); } else if (far) sound.cheer(0.12);
    link.send(out);
    log("landed", { distance: out.distance, inSector: out.inSector, net: out.net, speed: out.speed });
  }
  function addMark(p, text) {
    const g = makeFlag(p, text);
    field.add(g); marks.push(g);
    while (marks.length > KEEP_MARKS) field.remove(marks.shift());
  }

  // ---------- the link to the big screen ----------
  const link = connect("headset", {
    onStatus: (x) => { netEl.textContent = x === "online" ? "Big screen: linked" : x === "replaced" ? "Big screen: another headset page is linked (enter VR here to take over)" : "Big screen: connecting"; },
  });
  let poseDue = 0, poseMid = [], trackMid = [];   // poseDue: the next pose when nothing is happening; the ball between frames, not sent yet
  const head = new THREE.Vector3();
  function sendPose(now) {
    const busy = st === "held" || st === "flying";
    if (!busy) { if (now < poseDue) return; poseDue = now + 0.5; }   // every frame while busy, twice a second otherwise
    else poseDue = 0;
    const hp = st === "held" ? hammerHand : s.handle;
    const m = { t: "pose", s: st, h: pack(hp), b: pack(s.p), e: pack(headAt()), y: r2(yaw), q: r2(pitch) };
    if (demo) m.r = 1;                                 // the page's own thrower, who turns with the hammer
    if (st === "held" && poseMid.length > 3) m.m = poseMid.slice(0, -3).map(r2);   // the ball between this frame and the last one sent
    poseMid = [];
    link.send(m);
  }
  // where the student's head is, in the circle's frame (in the preview: a student standing in the middle of the circle)
  const headAt = () => (renderer.xr.isPresenting ? [head.x, head.y, head.z] : (demo ? demo.head : [0, 1.65, 0]));
  // one frame of the throw's record (see hammer-record.js)
  const r2 = (x) => Math.round(x * 100) / 100;
  function recordFrame(now) {
    if (trackAt >= 0 && now - trackAt < 0.004) return;    // one frame of the record per rendered frame
    trackAt = now;
    const hp = st === "held" ? hammerHand : s.p, e = headAt();
    // while swung, the ball's points between frames follow the frame (x y z each, before this frame's ball)
    const mid = st === "held" && trackMid.length > 3 ? trackMid.slice(0, -3).map(r2) : [];
    trackMid = [];
    track.push([r2(now - trackT0), st === "held" ? 0 : 1, ...hp.map(r2), ...s.p.map(r2), ...e.map(r2), r2(yaw), r2(pitch), ...mid]);
    if (st === "held") while (track.length && track[track.length - 1][0] - track[0][0] > TRACK_HELD_S) track.shift();
  }

  // ---------- hands ----------
  // the thrower's own hands, one on each controller (loaded once; until then the controllers show nothing)
  const hands = {}, ctrls = [];
  Promise.all([import("/vendor/three/addons.min.js"), import("/hammer-athlete.js")]).then(async ([{ GLTFLoader }, A]) => {
    for (const side of ["left", "right"]) hands[side] = A.makeHand((await new GLTFLoader().loadAsync(A.MODEL_URL)).scene, side);
    ctrls.forEach(wear);
  }).catch((e) => console.warn("hammer: the hands didn't load", e));
  function wear(c) {
    const side = c.userData.source && c.userData.source.handedness;
    for (const h of Object.values(hands)) if (h.group.parent === c.userData.grip && h.side !== side) c.userData.grip.remove(h.group);
    if (hands[side]) c.userData.grip.add(hands[side].group);
  }
  /** The way the handle's bar lies: along the tube the fingers make (the grip's z axis), in the field's frame. */
  const ax = new THREE.Vector3(), fq = new THREE.Quaternion();
  function barAxis() { if (!holder || !holder.userData) return null; ax.set(0, 0, 1).transformDirection(holder.userData.grip.matrixWorld).applyQuaternion(field.getWorldQuaternion(fq).invert()); return [ax.x, ax.y, ax.z]; }
  [0, 1].forEach((i) => {
    const c = renderer.xr.getController(i), grip = renderer.xr.getControllerGrip(i);
    c.userData = { grip, source: null, close: 0 };
    c.addEventListener("connected", (e) => { c.userData.source = e.data; wear(c); });
    c.addEventListener("disconnected", () => { c.userData.source = null; wear(c); if (holder === c) letGo(); });
    c.addEventListener("selectstart", () => {
      if (st === "rest" && grab(handOf(c), c)) return;
      if (st === "rest") flash("Reach down to the glowing handle");
    });
    c.addEventListener("selectend", () => { if (holder === c) letGo(); });
    rig.add(c, grip); ctrls.push(c);
  });
  /** A controller's grip position, in the field's frame. */
  function handOf(c) {
    c.userData.grip.updateMatrixWorld(true);
    c.userData.grip.getWorldPosition(tmp);
    field.worldToLocal(tmp);
    return [tmp.x, tmp.y, tmp.z];
  }
  // ---------- demo throw (preview, or to try the big screen without a headset) ----------
  let demo = null;
  root.querySelector(".v3-demo").addEventListener("click", () => {
    if (st !== "rest" || renderer.xr.isPresenting) return;
    atTheBack(s);                                       // it starts from the back of the circle
    demo = makeThrower({ letGo: (Math.random() - 0.5) * 0.36, speed: 21 + Math.random() * 4 });
    hammerHand = s.handle.slice();
    grab(hammerHand, "demo");
  });

  // ---------- VR ----------
  const supported = navigator.xr ? navigator.xr.isSessionSupported("immersive-vr").catch(() => false) : Promise.resolve(false);
  const XR_OPTIONS = { optionalFeatures: ["local-floor", "hand-tracking"] };
  let placeNext = false;
  async function use(session, how) { await renderer.xr.setSession(session); sound.start(); log("enter", { how }); }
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
  function resetView() { field.position.set(0, 0, 0); field.rotation.set(0, 0, 0); camera.position.set(1.5, 1.75, 3.0); controls.target.set(0, 1.35, -2); controls.update(); }
  renderer.xr.addEventListener("sessionstart", () => { link.claim(); controls.enabled = false; camera.position.set(0, 0, 0); camera.quaternion.identity(); placeNext = true;
    // ask for 90 frames a second where the headset offers it (Quest: 72 by default)
    const session = renderer.xr.getSession();
    const rates = session && session.supportedFrameRates ? Array.from(session.supportedFrameRates) : [];
    const want = rates.filter((r) => r <= FRAME_RATE).sort((a, b) => b - a)[0];
    if (want && session.updateTargetFrameRate) session.updateTargetFrameRate(want).catch(() => {});
    // the headset's own recentring (hold the Meta button on the right controller) puts the circle under your feet again
    const space = renderer.xr.getReferenceSpace();
    if (space && space.addEventListener) space.addEventListener("reset", () => { placeNext = true; log("recentred"); });
  });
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
  // if the headset can't keep up with the frames asked for, part of the crowd goes home
  let people = 1, beat = 0, beats = 0;
  function keepUp(dt) {
    beat += dt; beats++; if (beat < 2.5) return;
    const session = renderer.xr.getSession(), want = (session && session.frameRate) || 72, got = beats / beat; beat = beats = 0;
    if (got < want * 0.88 && people > 0.1) { people *= 0.6; stadium.setCrowd(people); renderer.xr.setFoveation(1); log("fewer people", { people: +people.toFixed(2), frames: Math.round(got) }); }
  }
  const clock = new THREE.Timer(), fwd = new THREE.Vector3();
  renderer.setAnimationLoop(() => {
    const dt = Math.min((clock.update(), clock.getDelta()), 0.05), now = performance.now() / 1000, xr = renderer.xr.isPresenting;
    if (dt < 1e-4) { renderer.render(scene, camera); return; }   // two frames at the same moment: nothing has moved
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
      yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw)); pitch = Math.asin(Math.max(-1, Math.min(1, fwd.y)));
    } else { controls.update(); camera.getWorldPosition(head); yaw = demo ? demo.yaw : 0; pitch = demo ? demo.pitch : 0; }
    field.updateMatrixWorld(); shared.uField.value.copy(field.matrixWorld).invert();
    stadium.tick(dt);
    if (xr) keepUp(dt);

    // the hammer
    if (st === "held") {
      const hand = demo ? demo.step(s, dt) : handOf(holder);
      const mid = [];
      const pull = demo ? 0 : P.stepSwing(s, handPrev, hand, dt, 12, mid);
      poseMid.push(...mid); trackMid.push(...mid);
      handPrev = hand; hammerHand = hand;
      path.push([s.p[0], s.p[1], s.p[2], now]);
      if (path.length > 600) path.splice(0, path.length - 600);
      const gp = holder && holder.userData && holder.userData.source && holder.userData.source.gamepad;
      const act = gp && gp.hapticActuators && gp.hapticActuators[0];
      if (act && act.pulse) act.pulse(Math.min(1, pull / 2500), 30);
      if (demo && demo.done(s)) { recordFrame(now); letGo(); }
    } else if (st === "flying") {
      flightT += dt; if (demo) demo.after(dt);
      const hit = P.stepFlight(s, dt);
      addTrail(s.p);
      if (hit && hit.kind === "net") { sound.net(); sound.cheer(0.15); }
      if (hit && hit.kind === "ground") landed(hit);
      if (flightT > 30) landed({ p: s.p });
    } else if (st === "landed" && now > newAt) putRest();
    { const sp = st === "held" || st === "flying" ? Math.hypot(...s.v) : 0, dx = s.p[0] - head.x, dz = s.p[2] - head.z, far = Math.hypot(dx, dz);
      sound.ball(sp, far, far > 0.1 ? (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / far : 0); }
    // the hands close round the handle
    for (const c of ctrls) { const h = c.userData.source && hands[c.userData.source.handedness]; if (h) { const gp = c.userData.source.gamepad, on = holder === c ? 1 : gp && gp.buttons[0] ? gp.buttons[0].value : 0; c.userData.close += (on - c.userData.close) * Math.min(1, dt * 18); h.close(c.userData.close); } }
    if (st === "held") hammer.update(hammerHand, s.p, barAxis());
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
