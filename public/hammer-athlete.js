// vr.phylab.uk — Hammer throw: the athlete on the big screen, a 3D person moved by the headset and the controller.
//
// The model is "Male Base Mesh" by Orange Juice Games (public domain, CC0 1.0), taken from
// github.com/BoQsc/Godot-Male-Base-Mesh and kept as /hammer/models/athlete.glb. It has a skeleton but no colours, so
// the shirt, skin, trousers and shoes are painted here from the bone each part of the body moves with.
// What moves it: the whole body stands under the headset and turns to face the hands (a thrower faces the hammer),
// the head turns the way the headset looks, and both arms reach for the handle (two-bone reach, elbows bending down
// and out).
import * as THREE from "/vendor/three/three.min.js";

export const MODEL_URL = "/hammer/models/athlete.glb";

const EYE = 1.62;
const GRIP = 0.08;             // from the wrist to the middle of the grip
const LEAN = 0.35;             // how far the body may move toward hands it can't otherwise reach              // the model is scaled so its eyes are about this high
const SHIRT = 0x2f6fd6, SKIN = 0xe2b48c, TROUSERS = 0x2a2f3a, SHOES = 0xe8e8e8, HAIR = 0x2b1d14;
function partColour(name) {
  if (/^(spine005|spine004)$/.test(name)) return SKIN;                          // head and neck
  if (/^(forearm|hand|f_|thumb|palm)/.test(name)) return SKIN;                  // short sleeves
  if (/^(spine00[1-3]|shoulder|upper_arm|breast)/.test(name)) return SHIRT;
  if (/^(foot|toe|heel)/.test(name)) return SHOES;
  return TROUSERS;                                                              // hips and legs
}

/**
 * Build the athlete from the loaded model's scene (gltf.scene). Returns { group, update(e, yaw, h) } like the plain
 * stand-in: e is the head (headset) position, yaw the way the head faces (0: down the field, -z), h the hand holding
 * the handle, or null for empty hands.
 */
export function makeModelAthlete(scene) {
  const group = new THREE.Group();          // what the screen adds to its scene
  const body = new THREE.Group();           // stands at the middle of the body and turns to face the hands
  const inner = new THREE.Group();          // turns the model to face +z and scales it
  group.add(body); body.add(inner); inner.add(scene);
  let mesh = null; scene.traverse((o) => { if (o.isSkinnedMesh && !mesh) mesh = o; });
  if (!mesh) throw new Error("the athlete model has no skinned mesh");
  const bones = {}; mesh.skeleton.bones.forEach((b) => { bones[b.name] = b; });
  const need = ["spine003", "spine005", "upper_armL", "forearmL", "handL", "upper_armR", "forearmR", "handR", "footL", "toeL", "heel02L"];
  for (const n of need) if (!bones[n]) throw new Error(`the athlete model has no bone ${n}`);

  // paint each vertex the colour of the bone that moves it most
  const geo = mesh.geometry, pos = geo.attributes.position, si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight, n = si.count;
  const col = new Float32Array(n * 3), c = new THREE.Color();
  let top = -Infinity; for (let i = 0; i < n; i++) top = Math.max(top, pos.getY(i));
  const hairY = top - 0.09;                  // the model is 1.95 units tall: the top 9 cm or so of the head
  for (let i = 0; i < n; i++) {
    let best = 0, w = -1;
    for (let k = 0; k < 4; k++) { const x = sw.getComponent(i, k); if (x > w) { w = x; best = si.getComponent(i, k); } }
    const name = mesh.skeleton.bones[best].name;
    c.setHex(name === "spine005" && pos.getY(i) > hairY ? HAIR : partColour(name)).toArray(col, i * 3);   // hair on the top of the head, what shows from above
  }
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  mesh.material = new THREE.MeshLambertMaterial({ vertexColors: true });
  mesh.frustumCulled = false;                // the bones move the body far from where it was made

  // which way the model faces, how tall it is, and the rest pose to start from each time
  scene.updateMatrixWorld(true);
  const wp = (b, v = new THREE.Vector3()) => b.getWorldPosition(v);
  const fwd = wp(bones.toeL).sub(wp(bones.footL)); fwd.y = 0; fwd.normalize();
  inner.rotation.y = -Math.atan2(fwd.x, fwd.z);            // the model's forward becomes +z of the group
  const feet = wp(bones.heel02L).y, head = wp(bones.spine005);
  const eyeY = head.y + 0.11;                               // eyes a little above the top of the neck
  const s = EYE / (eyeY - feet);
  inner.scale.setScalar(s); inner.position.y = -feet * s;
  inner.updateMatrixWorld(true);
  const rest = mesh.skeleton.bones.map((b) => b.quaternion.clone());
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.42, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.02;
  body.add(shadow);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.09, 0.1), new THREE.MeshLambertMaterial({ color: 0x202430 }));   // the headset
  group.add(visor);

  // reusable scratch
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), D = new THREE.Vector3(), T = new THREE.Vector3();
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qp = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const len = (a, b) => wp(a, A).distanceTo(wp(b, B));
  const upper = len(bones.upper_armL, bones.forearmL), lower = len(bones.forearmL, bones.handL);   // already scaled

  /** Turn bone so that the line from it to its child points at target (all in world space). */
  function aim(bone, child, target) {
    wp(bone, A); wp(child, B);
    const dc = B.sub(A).normalize(), dd = C.copy(target).sub(A).normalize();
    qa.setFromUnitVectors(dc, dd);
    bone.getWorldQuaternion(qb).premultiply(qa);
    bone.parent.getWorldQuaternion(qp).invert();
    bone.quaternion.copy(qp.multiply(qb));
    bone.updateMatrixWorld(true);
  }
  /** Rotate a bone about the world's up by angle a. */
  function turn(bone, a) {
    qa.setFromAxisAngle(up, a);
    bone.getWorldQuaternion(qb).premultiply(qa);
    bone.parent.getWorldQuaternion(qp).invert();
    bone.quaternion.copy(qp.multiply(qb));
    bone.updateMatrixWorld(true);
  }
  /** Two-bone reach: the hand (its grip, a little past the wrist) to target, the elbow bending down and out. */
  function reach(ua, fa, hand, target, out) {
    const S = wp(ua, new THREE.Vector3());
    const d0 = T.copy(target).sub(S), full = d0.length(), dir = d0.clone().divideScalar(full || 1);
    const dist = Math.max(1e-3, full - GRIP);
    const d = Math.min(Math.max(dist, Math.abs(upper - lower) + 1e-3), upper + lower - 1e-3);
    const cosA = (upper * upper + d * d - lower * lower) / (2 * upper * d), sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    // the elbow goes down, out to the side and a little back
    const pole = D.copy(out).multiplyScalar(0.6).add(up.clone().multiplyScalar(-1));
    pole.addScaledVector(dir, -pole.dot(dir));
    if (pole.lengthSq() < 1e-8) pole.set(0, -1, 0).addScaledVector(dir, -dir.y);
    pole.normalize();
    const elbow = S.clone().addScaledVector(dir, upper * cosA).addScaledVector(pole, upper * sinA);
    aim(ua, fa, elbow);
    aim(fa, hand, S.addScaledVector(dir, d));
    return Math.max(0, dist - (upper + lower));          // how far the hand still is from the target
  }

  let bodyYaw = null;
  /** e: head position, yaw: the way the head faces (0: down the field), h: the hand on the handle or null. */
  function update(e, yaw, h) {
    const fy = [-Math.sin(yaw), -Math.cos(yaw)];
    const mid0 = [e[0] - fy[0] * 0.08, e[2] - fy[1] * 0.08];
    const handsY = Math.max(0.5, e[1] - 0.72);
    if (!h) h = [mid0[0] + fy[0] * 0.25, handsY, mid0[1] + fy[1] * 0.25];
    let fx = h[0] - mid0[0], fz = h[2] - mid0[1]; const fl = Math.hypot(fx, fz);
    if (fl > 0.12) { fx /= fl; fz /= fl; } else { fx = fy[0]; fz = fy[1]; }
    bodyYaw = Math.atan2(fx, fz);
    // a shorter headset means bent knees: lower the body (never raise it above standing)
    inner.position.y = -feet * s - Math.max(0, Math.min(0.5, EYE - e[1]));
    // pose it; if the hands can't reach the handle, move the body toward it (the thrower leans out) and pose again
    let shift = 0;
    for (let pass = 0; pass < 2; pass++) {
      const miss = pose(e, yaw, h, [mid0[0] + fx * shift, mid0[1] + fz * shift], fx, fz);
      if (miss < 0.01 || shift >= LEAN) break;
      shift = Math.min(LEAN, shift + miss);
    }
    visor.position.set(e[0] + fy[0] * 0.09, e[1], e[2] + fy[1] * 0.09); visor.rotation.set(0, yaw, 0);
  }
  function pose(e, yaw, h, at, fx, fz) {
    mesh.skeleton.bones.forEach((b, i) => b.quaternion.copy(rest[i]));
    body.position.set(at[0], 0, at[1]); body.rotation.set(0, bodyYaw, 0);
    group.updateMatrixWorld(true);
    // the head turns the way the headset looks, at most 75° from the chest
    const torsoYaw = Math.atan2(-fx, -fz);
    let rel = yaw - torsoYaw; rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    turn(bones.spine005, Math.max(-1.3, Math.min(1.3, rel)));
    // both hands on the handle, a little apart
    const side = new THREE.Vector3(fz, 0, -fx);          // the body's left
    const mid = wp(bones.spine003, new THREE.Vector3());
    let miss = 0;
    for (const [ua, fa, hd, sg] of [[bones.upper_armL, bones.forearmL, bones.handL, 1], [bones.upper_armR, bones.forearmR, bones.handR, -1]]) {
      const out = wp(ua, new THREE.Vector3()).sub(mid); out.y = 0; out.normalize();
      miss = Math.max(miss, reach(ua, fa, hd, new THREE.Vector3(h[0] + side.x * 0.035 * sg, h[1], h[2] + side.z * 0.035 * sg), out));
    }
    return miss;
  }
  return { group, update, bones, reachLength: upper + lower };
}
