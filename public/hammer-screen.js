// vr.phylab.uk — Hammer throw, the big screen (/hammer/screen/).
//
// Open it on the classroom computer and project it. It joins the one hammer room by itself and draws, from directly
// above, what the student in the headset is doing: the same stadium, the ball going round, the throw flying out.
// Left: close up on the circle. Right: the whole field.
// When the student lets go, the close-up stops at that moment and draws the ball's last turn, the circle through it,
// the radius to the ball and the ball's velocity: the velocity points along the tangent, at 90° to the radius.
// Every throw of the lesson stays on the screen, faintly, until someone presses Clear.
import * as THREE from "/vendor/three/three.min.js";
import * as P from "/hammer-physics.js";
import { buildStadium } from "/hammer-scene.js";
import { connect } from "/hammer-net.js";

const NEAR = { cx: 0, cz: -0.4, half: 4.4 };     // the close-up: centre and half its height, in metres
const FAR = { cx: 0, cz: -42, half: 52 };        // the field
const INK = "#ffffff", BALL = "#ffd24a", HAND = "#7fd4ff", ARROW = "#ff5a4f", RADIUS = "#7fd4ff", PATH = "#ffffff";

export function startScreen(root) {
  root.innerHTML = `
    <canvas class="hs-gl"></canvas><canvas class="hs-2d"></canvas>
    <div class="hs-top"><span class="hs-net">Connecting</span><button type="button" class="hs-clear">Clear</button></div>`;
  const glCanvas = root.querySelector(".hs-gl"), cv = root.querySelector(".hs-2d"), g = cv.getContext("2d");
  const netEl = root.querySelector(".hs-net");

  // ---------- the stadium, from above ----------
  const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setScissorTest(true);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1c2130);
  scene.add(new THREE.HemisphereLight(0xeaf3ff, 0x6b6a5c, 1.7));
  const sun = new THREE.DirectionalLight(0xfff4e0, 1.6); sun.position.set(-40, 80, 30); scene.add(sun);
  scene.add(buildStadium({ top: true }).group);
  const cam = () => { const c = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 400); c.position.set(0, 200, 0); c.up.set(0, 0, -1); c.lookAt(0, 0, 0); return c; };
  const near = { ...NEAR, cam: cam() }, far = { ...FAR, cam: cam() };

  let W = 0, H = 0;
  function layout() {
    W = root.clientWidth; H = root.clientHeight;
    renderer.setSize(W, H, false);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = W * dpr; cv.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const gap = 6, nw = Math.round(Math.min(W * 0.48, H));      // close-up on the left, field on the right
    Object.assign(near, { x: 0, y: 0, w: nw, h: H });
    Object.assign(far, { x: nw + gap, y: 0, w: W - nw - gap, h: H });
    for (const v of [near, far]) {
      const a = v.w / v.h;
      v.cam.left = -v.half * a; v.cam.right = v.half * a; v.cam.top = v.half; v.cam.bottom = -v.half;
      v.cam.position.set(v.cx, 200, v.cz); v.cam.lookAt(v.cx, 0, v.cz); v.cam.updateProjectionMatrix();
      v.k = v.h / (2 * v.half);
    }
  }
  new ResizeObserver(layout).observe(root); layout();
  // a point of the field to a pixel of the screen (sector up: -z is up, +x is right)
  const px = (v, x, z) => [v.x + v.w / 2 + (x - v.cx) * v.k, v.y + v.h / 2 + (z - v.cz) * v.k];

  // ---------- what we know ----------
  let headset = false, pose = null, poseAt = 0;
  let live = [];                    // the ball's path while it is held: [x, z]
  let flight = [];                  // the ball in the air (field view): [x, z, y]
  let frozen = null;                // the moment of the release: { p, v, path, circle, angle }
  let throws = [];                  // every throw of the lesson
  let lastState = "rest";

  const link = connect("screen", {
    onStatus: (s) => { if (s !== "online") { headset = false; } status(s); },
    onMessage: (m) => {
      if (m.t === "hello") { headset = !!m.headset; throws = m.throws || []; status("online"); }
      else if (m.t === "headset") { headset = !!m.on; status("online"); if (!headset) pose = null; }
      else if (m.t === "cleared") { throws = []; frozen = null; flight = []; }
      else if (m.t === "pose") onPose(m);
      else if (m.t === "release") onRelease(m);
      else if (m.t === "throw") { throws = throws.filter((x) => x.id !== m.id || x.at !== m.at).concat(m).slice(-60); }
    },
  });
  function status(s) {
    netEl.textContent = s !== "online" ? "No connection to vr.phylab.uk" : headset ? "Headset linked" : "Waiting for the headset";
    netEl.classList.toggle("on", s === "online" && headset);
  }
  function onPose(m) {
    pose = m; poseAt = performance.now();
    if (m.s === "held") {
      if (lastState !== "held") { live = []; frozen = null; flight = []; }   // a new throw: let go of the old picture
      live.push(m.b.slice()); if (live.length > 120) live.shift();
    } else if (m.s === "flying") flight.push([m.b[0], m.b[2], m.b[1]]);
    lastState = m.s;
  }
  function onRelease(m) {
    const path = m.path && m.path.length ? m.path : live;
    const g3 = P.releaseGeometry3D(path, m.p, m.v);
    frozen = { p: m.p, v: m.v, path: (g3.turn || path).map((q) => [q[0], q[2]]), circle: g3.circle, angle: g3.angle, tilt: g3.tilt, speed: Math.hypot(...m.v) };
    flight = [[m.p[0], m.p[2], m.p[1]]]; lastState = "flying";
  }
  root.querySelector(".hs-clear").addEventListener("click", () => {
    if (!throws.length && !frozen) return;
    if (confirm("Clear every throw from the screen?")) link.send({ t: "clear" });
  });

  // ---------- drawing ----------
  function dot(v, x, z, r, color, ring) {
    const [a, b] = px(v, x, z); g.beginPath(); g.arc(a, b, r, 0, 2 * Math.PI);
    g.fillStyle = color; g.fill(); if (ring) { g.lineWidth = 2; g.strokeStyle = "#1a2030"; g.stroke(); }
  }
  function line(v, pts, color, width, dash) {
    if (pts.length < 2) return;
    g.beginPath(); pts.forEach(([x, z], i) => { const [a, b] = px(v, x, z); if (i) g.lineTo(a, b); else g.moveTo(a, b); });
    g.strokeStyle = color; g.lineWidth = width; g.setLineDash(dash || []); g.stroke(); g.setLineDash([]);
  }
  function arrow(v, x0, z0, x1, z1, color, width) {
    const [a, b] = px(v, x0, z0), [c, d] = px(v, x1, z1), ang = Math.atan2(d - b, c - a), hl = Math.max(12, width * 4);
    g.strokeStyle = g.fillStyle = color; g.lineWidth = width; g.lineCap = "round";
    g.beginPath(); g.moveTo(a, b); g.lineTo(c - Math.cos(ang) * hl * 0.6, d - Math.sin(ang) * hl * 0.6); g.stroke();
    g.beginPath(); g.moveTo(c, d); g.lineTo(c - hl * Math.cos(ang - 0.42), d - hl * Math.sin(ang - 0.42));
    g.lineTo(c - hl * Math.cos(ang + 0.42), d - hl * Math.sin(ang + 0.42)); g.closePath(); g.fill();
  }
  function label(v, x, z, text, { color = INK, size = 22, dx = 0, dy = 0, align = "left" } = {}) {
    const [a, b] = px(v, x, z);
    g.font = `700 ${size}px Arial, Helvetica, sans-serif`; g.textAlign = align; g.textBaseline = "middle";
    g.lineWidth = 5; g.strokeStyle = "rgba(20,24,36,0.85)"; g.strokeText(text, a + dx, b + dy);
    g.fillStyle = color; g.fillText(text, a + dx, b + dy);
  }
  const dirOf = (t) => { const h = Math.hypot(t.v[0], t.v[2]) || 1; return [t.v[0] / h, t.v[2] / h]; };

  function drawNear() {
    const v = near;
    g.save(); g.beginPath(); g.rect(v.x, v.y, v.w, v.h); g.clip();
    // every earlier throw: where the ball was let go, and which way it went
    for (const t of throws) {
      const [ux, uz] = dirOf(t);
      g.globalAlpha = 0.45;
      arrow(v, t.p[0], t.p[2], t.p[0] + ux * 1.6, t.p[2] + uz * 1.6, "#ffb3ad", 3);
      dot(v, t.p[0], t.p[2], 5, BALL);
      g.globalAlpha = 1;
    }
    if (frozen) {
      const f = frozen, c = f.circle;
      line(v, f.path, PATH, 3);
      if (c) {
        // the circle the ball went round (tilted, so an ellipse from above), its centre and the radius to the ball
        const ring = [];
        for (let i = 0; i <= 96; i++) { const t = (i / 96) * 2 * Math.PI; ring.push([0, 2].map((k) => c.c[k] + c.r * (Math.cos(t) * c.u[k] + Math.sin(t) * c.w[k]))); }
        line(v, ring, RADIUS, 2.5, [10, 8]);
        dot(v, c.c[0], c.c[2], 6, RADIUS);
        line(v, [[c.c[0], c.c[2]], [f.p[0], f.p[2]]], RADIUS, 4);
        label(v, (c.c[0] + f.p[0]) / 2, (c.c[2] + f.p[2]) / 2, "r", { color: RADIUS, size: 30, dx: 10, dy: -14 });
        // the right-angle mark, in the plane of the circle, when the angle is near 90°
        if (f.angle != null && Math.abs(f.angle - 90) < 10) {
          const inPlane = (d) => { const a = d[0] * c.u[0] + d[1] * c.u[1] + d[2] * c.u[2], b = d[0] * c.w[0] + d[1] * c.w[1] + d[2] * c.w[2], l = Math.hypot(a, b) || 1;
            return [0, 1, 2].map((k) => (a * c.u[k] + b * c.w[k]) / l); };
          const toC = inPlane([c.c[0] - f.p[0], c.c[1] - f.p[1], c.c[2] - f.p[2]]), along = inPlane(f.v), m = 0.22;
          const a1 = [f.p[0] + toC[0] * m, f.p[2] + toC[2] * m], a2 = [f.p[0] + along[0] * m, f.p[2] + along[2] * m];
          line(v, [a1, [a1[0] + along[0] * m, a1[1] + along[2] * m], a2], INK, 2.5);
        }
      }
      const [ux, uz] = dirOf(f), len = Math.min(3.2, 0.11 * f.speed + 0.5);
      arrow(v, f.p[0], f.p[2], f.p[0] + ux * len, f.p[2] + uz * len, ARROW, 6);
      label(v, f.p[0] + ux * len, f.p[2] + uz * len, `v = ${f.speed.toFixed(1)} m/s`, { color: ARROW, size: 28, dx: 14, dy: -18 });
      dot(v, f.p[0], f.p[2], 9, BALL, true);
      if (f.angle != null) {
        label(v, v.cx, v.cz + v.half - 0.55, `Angle between r and v: ${Math.round(f.angle)}°`, { size: 30, align: "center" });
        if (f.tilt > 10) label(v, v.cx, v.cz + v.half - 0.2, `in the plane of the circle, which is tilted ${Math.round(f.tilt)}°`, { size: 20, align: "center", color: "#dfe6f2" });
      }
    } else if (pose && pose.s === "held") {
      line(v, live.map((q) => [q[0], q[2]]), "rgba(255,255,255,0.7)", 3);
      line(v, [[pose.h[0], pose.h[2]], [pose.b[0], pose.b[2]]], "#c8ccd2", 2);
      dot(v, pose.h[0], pose.h[2], 7, HAND, true);
      dot(v, pose.b[0], pose.b[2], 9, BALL, true);
    } else if (pose && pose.s === "rest") {
      line(v, [[pose.h[0], pose.h[2]], [pose.b[0], pose.b[2]]], "#c8ccd2", 2);
      dot(v, pose.b[0], pose.b[2], 8, BALL, true);
    }
    if (pose && headset) dot(v, pose.e[0], pose.e[2], 11, "rgba(127,212,255,0.55)");   // the student, from above
    label(v, v.cx - v.half * (v.w / v.h) + 0.25, v.cz - v.half + 0.35, "Circle, from above", { size: 24, color: "#dfe6f2" });
    g.restore();
  }

  function drawFar() {
    const v = far;
    g.save(); g.beginPath(); g.rect(v.x, v.y, v.w, v.h); g.clip();
    throws.forEach((t, i) => {
      const newest = i === throws.length - 1 && !frozen ? true : false;
      const ok = !t.net && t.inSector;
      g.globalAlpha = newest ? 1 : 0.55;
      line(v, [[t.p[0], t.p[2]], t.land], ok ? "rgba(255,255,255,0.75)" : "rgba(255,140,130,0.6)", 2, [6, 6]);
      dot(v, t.land[0], t.land[1], newest ? 8 : 6, ok ? BALL : "#ff8c82", true);
      if (ok && (newest || throws.length <= 12)) label(v, t.land[0], t.land[1], `${t.distance.toFixed(1)} m`, { size: newest ? 26 : 18, dx: 12 });
      g.globalAlpha = 1;
    });
    if (flight.length) {
      line(v, flight, BALL, 3);
      const q = flight[flight.length - 1]; dot(v, q[0], q[1], 8, BALL, true);
    }
    if (frozen) {   // this throw: the straight line it flies along, seen from above
      const f = frozen, [ux, uz] = dirOf(f);
      line(v, [[f.p[0], f.p[2]], [f.p[0] + ux * 90, f.p[2] + uz * 90]], "rgba(255,90,79,0.5)", 2, [4, 8]);
      const t = throws.find((x) => Math.abs(x.p[0] - f.p[0]) < 1e-3 && Math.abs(x.p[2] - f.p[2]) < 1e-3);
      if (t) {
        dot(v, t.land[0], t.land[1], 10, t.inSector && !t.net ? BALL : "#ff8c82", true);
        label(v, t.land[0], t.land[1], t.net ? "Net" : t.inSector ? `${t.distance.toFixed(2)} m` : "Out of the sector", { size: 32, dx: 16 });
      }
    }
    label(v, v.cx - v.half * (v.w / v.h) + 2, v.cz - v.half + 3, `Field, from above · ${throws.length} throw${throws.length === 1 ? "" : "s"}`, { size: 24, color: "#dfe6f2" });
    g.restore();
  }

  renderer.setAnimationLoop(() => {
    if (pose && performance.now() - poseAt > 4000 && pose.s !== "rest") pose = { ...pose, s: "rest" };
    for (const v of [near, far]) {
      const y = H - v.y - v.h;
      renderer.setViewport(v.x, y, v.w, v.h); renderer.setScissor(v.x, y, v.w, v.h);
      renderer.render(scene, v.cam);
    }
    g.clearRect(0, 0, W, H);
    drawNear(); drawFar();
  });
}
