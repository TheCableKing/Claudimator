// Procedural movement for rigged creatures: feet that stay planted (gait clock + two-bone IK), spine and tail that
// follow a turn, wheels that roll by distance, casters that trail, pistons that aim, parts that lag on a spring;
// with hand-made action clips layered on top (bone turns in model axes, so a clip reads the same on any rig).
//   const P = makeProc(THREE); const c = new P.Creature(gltf.scene, cfg); scene.add(c.ent);
//   each frame: move c.ent (position, rotation.y), then c.update(dt).
// Model axes (glTF): +Z front, +Y up, +X the creature's left. Turns in clips are degrees about those axes:
// X+ nods down, Y+ turns left, Z+ rolls to the right.
// Bones that move without keys: cfg.follow [{bone, of, delay, gain}] repeats another bone's keys a moment later (one
// more link of a tail), cfg.level [{bone, w}] keeps a bone flat while its limb swings (a foot), a spring with
// local: true wobbles from its own bone's movement (an ear). extendCfg() adds these for bones given a role.
// cfg.grips [{up, lo, hand, to}] keeps a hand on another bone where it held it at rest (both hands on a mop handle):
// the arm bends to reach it, the elbow bowing the way it did at rest; a clip lets go with "$grip|<hand>": 0.
export function makeProc(THREE) {
  const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z),
    qt = () => new THREE.Quaternion();
  const T1 = v3(),
    T2 = v3(),
    T3 = v3(),
    T4 = v3(),
    Q1 = qt(),
    Q2 = qt(),
    Q3 = qt(),
    E1 = new THREE.Euler(),
    M1 = new THREE.Matrix4();
  const D2R = Math.PI / 180,
    clamp = (x, a, b) => Math.min(b, Math.max(a, x)),
    frac = x => x - Math.floor(x);
  const ease = t => t * t * (3 - 2 * t);
  const angDiff = (a, b) => {
    let d = (a - b) % (2 * Math.PI);
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    return d;
  };

  // value of a keyframe track [[t, v], ...] at time t (v a number or an array); eased between keys
  function sample(keys, t) {
    if (t <= keys[0][0]) return keys[0][1];
    const n = keys.length;
    if (t >= keys[n - 1][0]) return keys[n - 1][1];
    let i = 1;
    while (keys[i][0] < t) i++;
    const a = keys[i - 1],
      b = keys[i],
      lin = b[2] === 'lin',
      k = (t - a[0]) / (b[0] - a[0]),
      u = lin ? k : b[2] === 'in' ? k * k : b[2] === 'out' ? 1 - (1 - k) * (1 - k) : ease(k);
    if (typeof a[1] === 'number') return a[1] + (b[1] - a[1]) * u;
    return a[1].map((x, j) => x + (b[1][j] - x) * u);
  }

  // A config with the bones that were given a role added to its movement. ops: [{op: 'add', name, role}, {op: 'role',
  // name, role}, {op: 'remove', name}] in the order they were made; role is 'foot', 'chain', 'dangle' or 'none'.
  // parentOf(name) gives the bone it hangs on now. The config passed in is not changed.
  function extendCfg(cfg, ops, parentOf, sideOf) {
    const roles = new Map();
    for (const op of ops || []) {
      if ((op.op === 'add' || op.op === 'role') && op.role) roles.set(op.name, op.role);
      else if (op.op === 'remove') roles.delete(op.name);
    }
    for (const [n, r] of roles) if (r === 'none' || r === 'leg' || !parentOf(n)) roles.delete(n);
    if (!roles.size) return cfg;
    const c = Object.assign({}, cfg, {
      legs: (cfg.legs || []).map(L => Object.assign({}, L)),
      spine: (cfg.spine || []).map(s => Object.assign({}, s)),
      springs: (cfg.springs || []).map(s => Object.assign({}, s)),
      follow: (cfg.follow || []).slice(),
      level: (cfg.level || []).slice(),
      wheels: (cfg.wheels || []).slice(),
      waves: (cfg.waves || []).slice(),
      ends: Object.assign({}, cfg.ends || {})
    });
    const driven = n =>
      c.legs.some(L => L.up === n || L.lo === n || L.mid === n || L.foot === n) ||
      c.spine.some(s => s.bone === n) ||
      c.springs.some(s => s.bone === n) ||
      c.follow.some(s => s.bone === n) ||
      c.level.some(s => s.bone === n) ||
      c.wheels.some(s => s.bone === n || s.caster === n) ||
      c.waves.some(s => s.bone === n) ||
      (cfg.motors || []).some(s => s.bone === n) ||
      (c.hover && c.hover.bone === n) ||
      n === c.body;
    for (const [n, role] of roles) {
      if (driven(n)) continue;
      const par = parentOf(n);
      if (role === 'foot') {
        // the leg's own foot when it hangs on the shin and the leg ended in a bare point; else a bone kept flat
        const L = c.legs.find(l => l.lo === par && c.ends[l.foot] && c.ends[l.foot].on === par);
        if (L) {
          c.ends[L.foot] = Object.assign({}, c.ends[L.foot], { on: n });
          L.tip = L.foot;
          L.foot = n;
          if (L.toe == null) L.toe = 18;
        } else c.level.push({ bone: n, w: 0.85 });
      } else if (role === 'chain') {
        const sp = c.spine.find(s => s.bone === par);
        if (sp) {
          const gp = c.spine.find(s => s.bone === parentOf(par));
          c.spine.push(
            Object.assign({}, sp, { bone: n, lag: (sp.lag || 0) + (gp ? (sp.lag || 0) - (gp.lag || 0) : 0.17) })
          );
        }
        c.follow.push({ bone: n, of: par, delay: 0.07, gain: 1 });
      } else if (role === 'dangle') c.springs.push({ bone: n, local: true });
      else if (role === 'wheel')
        c.wheels.push({ bone: n, radius: 0 }); // radius 0: the caller fills it from the bone's height
      else if (role === 'hover') c.hover = { bone: n, amp: 0, hz: 0.45 };
      else if (role === 'wing' || role === 'slither') {
        // how many links of the same kind lie between it and the body: each link beats a little later than the one before
        let depth = 0;
        for (let x = par; x && roles.get(x) === role; x = parentOf(x)) depth++;
        if (role === 'wing')
          c.waves.push({
            bone: n,
            z: (depth ? 14 : 24) * ((sideOf && sideOf(n)) || 1),
            hz: 1.6,
            lag: depth * 0.12,
            still: 0.35
          });
        else c.spine.push({ bone: n, turn: 0.18, wave: 0.2, lag: 0.16 * (depth + 1), idle: 2, idleHz: 0.5 });
      }
    }
    return c;
  }

  class Creature {
    constructor(model, cfg) {
      this.cfg = cfg;
      this.model = model;
      this.ent = new THREE.Group();
      this.ent.add(model);
      this.bones = {};
      this.rest = {};
      model.updateMatrixWorld(true);
      model.traverse(o => {
        if (o.isBone) this.bones[(o.userData && o.userData.name) || o.name] = o;
        if (o.isSkinnedMesh) o.frustumCulled = false;
      }); // the loader strips dots from names: keep the rig's own
      // a leg whose rig stops at the shin gets a foot point hung on that bone: {name: {on: bone, at: [x, y, z] in model axes}}
      const stale = [];
      model.traverse(o => o.userData.procEnd && stale.push(o));
      for (const o of stale) o.removeFromParent(); // foot points left by an earlier build of this same model
      for (const [n, e] of Object.entries(cfg.ends || {})) {
        const o = new THREE.Object3D(),
          on = this.bones[e.on];
        if (!on) continue;
        o.userData.procEnd = true;
        on.add(o);
        o.position.copy(on.worldToLocal(v3().fromArray(e.at)));
        o.updateMatrixWorld(true);
        this.bones[n] = o;
      }
      for (const [n, b] of Object.entries(this.bones)) {
        const pw = qt();
        b.parent.getWorldQuaternion(pw);
        this.rest[n] = {
          p: b.position.clone(),
          q: b.quaternion.clone(),
          s: b.scale.clone(),
          wq: b.getWorldQuaternion(qt()),
          wp: b.getWorldPosition(v3()),
          wmi: b.matrixWorld.clone().invert(),
          pwq: pw,
          pwqi: pw.clone().invert()
        };
      }
      this.modelRest = { p: model.position.clone(), q: model.quaternion.clone() };
      // how thick the body is around each bone (median distance of its skin from the bone), for the ragdoll
      this.ragR = {};
      {
        const nameOf = new Map(Object.entries(this.bones).map(([n, o]) => [o, n])),
          acc = {},
          hull = {},
          A = v3(),
          B = v3(),
          V = v3();
        model.traverse(o => {
          if (!o.isSkinnedMesh) return;
          const g = o.geometry,
            pos = g.attributes.position,
            si = g.attributes.skinIndex,
            sw = g.attributes.skinWeight,
            step = Math.max(1, Math.floor(pos.count / 4000));
          for (let i = 0; i < pos.count; i += step) {
            let bw = -1,
              bi = 0;
            for (let k = 0; k < 4; k++) {
              const w = sw.getComponent(i, k);
              if (w > bw) {
                bw = w;
                bi = si.getComponent(i, k);
              }
            }
            const bone = o.skeleton.bones[bi],
              n = nameOf.get(bone);
            if (!n) continue;
            V.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
            A.copy(this.rest[n].wp);
            const kid = bone.children.find(c => nameOf.has(c));
            const par = nameOf.get(bone.parent);
            B.copy(kid ? this.rest[nameOf.get(kid)].wp : par ? A.clone().multiplyScalar(2).sub(this.rest[par].wp) : A);
            const ab = B.clone().sub(A),
              l2 = ab.lengthSq(),
              t = l2 > 1e-10 ? clamp(V.clone().sub(A).dot(ab) / l2, 0, 1) : 0;
            (acc[n] = acc[n] || []).push(V.distanceTo(A.clone().addScaledVector(ab, t)));
            // the outermost skin points around the bone, kept as the body's hull
            const H = (hull[n] = hull[n] || {
              ax: l2 > 1e-10 ? ab.clone().normalize() : v3(0, 0, 1),
              pts: new Array(14).fill(null),
              best: new Array(14).fill(-1e9)
            });
            if (!H.u) {
              H.u = v3(0, 1, 0).addScaledVector(H.ax, -H.ax.y);
              if (H.u.lengthSq() < 1e-4) H.u.set(1, 0, 0).addScaledVector(H.ax, -H.ax.x);
              H.u.normalize();
              H.w = v3().crossVectors(H.ax, H.u);
            }
            const rel = V.clone().sub(A),
              du = rel.dot(H.u),
              dw = rel.dot(H.w),
              da = rel.dot(H.ax),
              sc = [du, -du, dw, -dw, da, -da];
            for (let c = 0; c < 8; c++) sc.push((c & 1 ? du : -du) + (c & 2 ? dw : -dw) + (c & 4 ? da : -da));
            for (let k = 0; k < 14; k++)
              if (sc[k] > H.best[k]) {
                H.best[k] = sc[k];
                H.pts[k] = V.clone();
              }
          }
        });
        for (const n in acc) {
          acc[n].sort((x, y) => x - y);
          this.ragR[n] = acc[n][Math.floor(acc[n].length * 0.8)];
        }
        let big = 0;
        for (const n in this.ragR) big = Math.max(big, this.ragR[n]);
        this.ragHull = {};
        for (const n in hull) if (this.ragR[n] >= big * 0.5) this.ragHull[n] = hull[n].pts.filter(Boolean);
      }
      this.rag = null;
      this.t = 0;
      this.phase = 0;
      this.moving = 0;
      this.turn = 0;
      this.turnSlow = 0;
      this.speed = 0;
      this.prev = null;
      this.vel = v3();
      this.acc = v3();
      this.thump = 0;
      this.thumpV = 0;
      this.clip = null;
      this.clipT = 0;
      this.clipW = 0;
      this.hold = null;
      this.onPlant = null;
      this.gaitOn = 1;
      this.legs = (cfg.legs || []).map(L => this._leg(L));
      this.wheels = (cfg.wheels || []).map(w => ({ ...w, spin: 0, yaw: 0, prev: null }));
      this.grips = (cfg.grips || [])
        .filter(g => this.bones[g.up] && this.bones[g.lo] && this.bones[g.hand] && this.bones[g.to])
        .map(g => {
          const ru = this.rest[g.up], rl = this.rest[g.lo], rh = this.rest[g.hand], rt = this.rest[g.to];
          const ti = rt.wq.clone().invert(), dir = rh.wp.clone().sub(ru.wp).normalize(), el = rl.wp.clone().sub(ru.wp);
          el.addScaledVector(dir, -el.dot(dir));
          const pb = this.bones[g.up].parent, pq = pb && pb.isBone ? this.rest[pb.name].wq : this.modelRest.q;
          return { ...g, at: rh.wp.clone().sub(rt.wp).applyQuaternion(ti), hq: ti.clone().multiply(rh.wq), l1: rl.wp.distanceTo(ru.wp), l2: rh.wp.distanceTo(rl.wp),
            pole: (el.length() > 1e-4 ? el.normalize() : v3(0, 0, 1)).applyQuaternion(pq.clone().invert()) };
        });
      this.pistons = (cfg.pistons || []).map(p => {
        const b = this.rest[p.bone],
          to = this.rest[p.to],
          tail = v3().fromArray(p.tail);
        return {
          ...p,
          len: tail.distanceTo(b.wp),
          dir: tail.clone().sub(b.wp).normalize(),
          at: tail.clone().sub(to.wp).applyQuaternion(to.wq.clone().invert())
        };
      });
      this.springs = (cfg.springs || [])
        .filter(s => this.bones[s.bone])
        .map(s => {
          const o = { ...s, a: v3(), v: v3() };
          if (s.local) {
            // a part that hangs from its own bone: how fast it swings comes from how long it is
            const b = this.bones[s.bone],
              r = this.rest[s.bone],
              kid = b.children.find(ch => ch.isBone || (ch.userData && ch.userData.procEnd)),
              par = b.parent && b.parent.isBone ? b.parent.getWorldPosition(v3()) : null;
            o.len = Math.max(
              1e-3,
              kid ? kid.getWorldPosition(v3()).distanceTo(r.wp) : par ? par.distanceTo(r.wp) : 0.05
            );
            if (s.k == null) o.k = clamp(9.8 / o.len, 40, 400);
            if (s.c == null) o.c = 0.5 * Math.sqrt(o.k);
            if (s.gain == null) o.gain = 0.6;
            o.lp = null;
            o.lv = v3();
            o.la = v3();
            o.fresh = 0;
          }
          return o;
        });
      this.follow = (cfg.follow || []).filter(f => this.bones[f.bone]);
      this.level = (cfg.level || []).filter(f => this.bones[f.bone]);
      this.fire = [];
      model.traverse(o => {
        if (o.isMesh)
          for (const m of [].concat(o.material))
            if (m && /fire/.test(m.name)) {
              m.color = new THREE.Color(0.05, 0.01, 0);
              m.roughness = 1;
              m.metalness = 0;
              m.emissive = new THREE.Color(1, 0.34, 0.05);
              m.userData.e0 = 1.05;
              m.emissiveIntensity = 1.05;
              this.fire.push(m);
            }
      });
    }

    _leg(L) {
      const a = this.rest[L.up].wp,
        b0 = this.rest[L.lo].wp,
        c = this.rest[L.foot].wp;
      // a leg of three bones (hip, knee, hock: "mid") solves like a dog's hind leg: the lowest bone keeps its
      // rest angle to the thigh, so thigh + lowest bone act as one fixed bone and the leg is two-bone IK again
      let M = null,
        b = b0;
      if (L.mid && this.rest[L.mid]) {
        const m = this.rest[L.mid].wp,
          s1 = b0.distanceTo(a),
          s3 = c.distanceTo(m),
          u1 = b0.clone().sub(a).normalize(),
          u3 = c.clone().sub(m).normalize(),
          w = u1.clone().multiplyScalar(s1).addScaledVector(u3, s3);
        let n = u1.clone().cross(u3);
        if (n.length() < 1e-4) n = u1.clone().cross(c.clone().sub(a));
        if (n.length() < 1e-4) n = v3(1, 0, 0);
        n.normalize();
        const ang = (x, y) => Math.atan2(n.dot(x.clone().cross(y)), x.dot(y));
        M = { s1, s3, al: ang(u1, u3), ph: ang(u1, w.clone().normalize()), nRest: n };
        b = a.clone().add(w); // the elbow of the two-bone stand-in
      }
      const ac = c.clone().sub(a),
        l = ac.length(),
        d = ac.clone().normalize(),
        k = b.clone().sub(a);
      let pole = k.sub(d.clone().multiplyScalar(k.dot(d)));
      if (L.pole) pole = v3().fromArray(L.pole);
      else if (pole.length() < 0.02 * l) pole = v3(Math.sign(a.x) || 1, 0.6, 0);
      const home = c.clone();
      if (L.home) home.add(v3().fromArray(L.home));
      const g = this.cfg.gait || {};
      if (g.autoHome) {
        // keep the whole stance inside what the leg can reach: pull the home in under the hip if it must
        const hh = a.y + (g.drop || 0) - home.y,
          full = (b.distanceTo(a) + c.distanceTo(b)) * 0.97,
          r = Math.sqrt(Math.max(0, full * full - hh * hh));
        const half = (((g.stride || 0.2) * (1 - (g.swing || 0.5))) / 2) * 1.15,
          off = v3(home.x - a.x, 0, home.z - a.z),
          lim = Math.max(0, r - half);
        if (off.length() > lim) {
          off.setLength(lim);
          home.x = a.x + off.x;
          home.z = a.z + off.z;
        }
        L = { ...L, reach: r };
      }
      const par = this.bones[L.up].parent,
        homeP =
          par && par.isBone
            ? home.clone().applyMatrix4(par.matrixWorld.clone().invert().multiply(this.ent.matrixWorld))
            : null;
      if (M) {
        // which way round the leg plane turns, taken from the rest pose
        const d0 = c.clone().sub(a).normalize();
        M.sg = Math.sign(M.nRest.dot(d0.clone().cross(pole.clone().normalize()))) || 1;
      }
      return {
        ...L,
        par,
        homeP,
        M,
        l1: b.distanceTo(a),
        l2: c.distanceTo(b),
        pole: pole.normalize(),
        home,
        h: home.y,
        plant: null,
        from: v3(),
        s: 1,
        swing: false,
        dur: 0.2,
        footQ: this.rest[L.foot].wq.clone(),
        hw: v3(),
        ho: v3(),
        over: false,
        hprev: null,
        hv: v3(),
        lastLp: 0
      };
    }

    // ---- small bone helpers (all in the entity's model axes, about the bone's own head) ----
    _turn(name, ex, ey, ez, w = 1) {
      const b = this.bones[name];
      if (!b) return;
      const r = this.rest[name];
      Q1.setFromEuler(E1.set(ex * D2R * w, ey * D2R * w, ez * D2R * w, 'YXZ'));
      Q2.copy(r.pwqi).multiply(Q1).multiply(r.pwq);
      b.quaternion.premultiply(Q2);
    }
    _shift(name, x, y, z) {
      const b = this.bones[name];
      if (!b) return;
      b.position.add(T1.set(x, y, z).applyQuaternion(this.rest[name].pwqi));
    }
    // hands kept on what they hold (two-bone IK to their spot on the held bone); weight(hand) 0 lets go
    _grips(weight) {
      // a held thing swung out of an arm's reach turns back about its own joint until every hand holding it can reach it
      // again; if the hands pull against each other it eases back toward how it was held at rest (where all could reach)
      const live = this.grips.filter(G => clamp(weight(G.hand), 0, 1) > 0);
      const miss = G => {
        const to = this.bones[G.to], a = this.bones[G.up].getWorldPosition(v3()), h = to.getWorldPosition(v3());
        const t = G.at.clone().applyQuaternion(to.getWorldQuaternion(qt())).add(h);
        return { a, h, t, over: t.distanceTo(a) - (G.l1 + G.l2) * 0.995 };
      };
      for (let k = 0; k < 6; k++) {
        let any = false;
        for (const G of live) {
          const m = miss(G);
          if (m.over <= 0) continue;
          any = true;
          const dl = m.t.distanceTo(m.a), want = m.a.clone().add(m.t.clone().sub(m.a).multiplyScalar((dl - m.over) / dl));
          this._aim(this.bones[G.to], m.t.clone().sub(m.h), want.sub(m.h));
        }
        if (!any) break;
      }
      for (const n of new Set(live.map(G => G.to))) {
        const hold = live.filter(G => G.to === n), to = this.bones[n];
        if (!hold.some(G => miss(G).over > 0)) continue;
        const q0 = to.quaternion.clone(), qr = this.rest[n].q;
        let lo = 0, hi = 1;
        for (let k = 0; k < 8; k++) {
          const mid = (lo + hi) / 2;
          to.quaternion.copy(q0).slerp(qr, mid);
          to.updateWorldMatrix(false, true);
          if (hold.some(G => miss(G).over > 0)) lo = mid;
          else hi = mid;
        }
        to.quaternion.copy(q0).slerp(qr, hi);
        to.updateWorldMatrix(false, true);
      }
      for (const G of this.grips) {
        const gw = clamp(weight(G.hand), 0, 1);
        if (gw <= 0) continue;
        const up = this.bones[G.up], lo = this.bones[G.lo], hd = this.bones[G.hand], to = this.bones[G.to];
        const fU = up.quaternion.clone(), fL = lo.quaternion.clone(), fH = hd.quaternion.clone();
        const tq = to.getWorldQuaternion(qt()), a = up.getWorldPosition(v3()), t = G.at.clone().applyQuaternion(tq).add(to.getWorldPosition(v3()));
        const dir = t.clone().sub(a), dl = dir.length(), d = clamp(dl, Math.abs(G.l1 - G.l2) + 1e-4, (G.l1 + G.l2) * 0.999);
        dir.divideScalar(dl || 1);
        const x = (G.l1 * G.l1 - G.l2 * G.l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, G.l1 * G.l1 - x * x));
        const pole = G.pole.clone().applyQuaternion(up.parent.getWorldQuaternion(qt()));
        pole.addScaledVector(dir, -pole.dot(dir));
        if (pole.lengthSq() < 1e-8) pole.set(0, 0, 1);
        pole.normalize();
        const knee = a.clone().addScaledVector(dir, x).addScaledVector(pole, h);
        this._aim(up, lo.getWorldPosition(v3()).sub(a), knee.clone().sub(a));
        const kb = lo.getWorldPosition(v3()), end = a.clone().addScaledVector(dir, d);
        this._aim(lo, hd.getWorldPosition(v3()).sub(kb), end.sub(kb));
        this._setWorldQ(hd, tq.clone().multiply(G.hq));
        if (gw < 1) {
          up.quaternion.copy(fU.slerp(up.quaternion, gw));
          lo.quaternion.copy(fL.slerp(lo.quaternion, gw));
          hd.quaternion.copy(fH.slerp(hd.quaternion, gw));
          up.updateWorldMatrix(false, true);
        }
      }
    }
    _setWorldQ(b, wq) {
      b.parent.getWorldQuaternion(Q3);
      b.quaternion.copy(Q3.invert().multiply(wq));
      b.updateWorldMatrix(false, true);
    }
    _aim(b, from, to) {
      // turn bone b (in world) so that direction `from` becomes `to`
      Q1.setFromUnitVectors(T1.copy(from).normalize(), T2.copy(to).normalize());
      b.getWorldQuaternion(Q2);
      this._setWorldQ(b, Q1.multiply(Q2));
    }

    // Ragdoll for a dead soft creature: one point per joint, sticks for the bones, the floor under it. Built from
    // the pose it died in; the bones are then turned to follow the points.
    _ragBuild(clip) {
      const cfg = this.cfg,
        rc = cfg.rag || {},
        rootN = rc.root || cfg.body,
        root = this.bones[rootN];
      if (!root) return null;
      this.ent.updateMatrixWorld(true);
      const nameOf = new Map(Object.entries(this.bones).map(([n, o]) => [o, n])),
        P = [],
        idx = {},
        kids = {},
        bend = rc.bend || 0.5,
        pin = new Set(rc.pin || []),
        floor = this.ent.position.y;
      const add = (n, wp, rw, r) => {
        idx[n] = P.length;
        // rag.pin: joints that stay where they are (an arm held in a wall), the rest hangs from them
        P.push({
          n,
          p: wp.clone(),
          q: wp.clone(),
          rw: rw.clone(),
          r: clamp(r, 0.002, Math.max(0.002, rw.y)),
          fix: pin.has(n)
        });
      };
      const walk = (b, pr) => {
        const n = nameOf.get(b),
          r = rc.r && rc.r[n] ? rc.r[n] : b.isBone ? this.ragR[n] || pr * 0.7 : pr * 0.5;
        add(n, b.getWorldPosition(v3()), this.rest[n].wp, r);
        kids[n] = [];
        for (const c of b.children)
          if (nameOf.has(c)) {
            kids[n].push(nameOf.get(c));
            walk(c, r);
          }
        if (!kids[n].length && b.isBone) {
          const par = nameOf.get(b.parent),
            tip =
              rc.tips && rc.tips[n]
                ? v3().fromArray(rc.tips[n])
                : this.rest[n].wp.clone().multiplyScalar(2).sub(this.rest[par].wp),
            rp = this.rest[n].wp;
          // a foot's made-up tip must not start under the floor (the floor would throw the whole leg into the air)
          if (tip.y < 0.004 && rp.y > 0.004)
            tip
              .sub(rp)
              .multiplyScalar((rp.y - 0.004) / (rp.y - tip.y))
              .add(rp);
          const off = tip
            .clone()
            .sub(this.rest[n].wp)
            .applyQuaternion(this.rest[n].wq.clone().invert())
            .applyQuaternion(b.getWorldQuaternion(qt()));
          add(n + '$tip', b.getWorldPosition(v3()).add(off), tip, r * 0.6);
          kids[n].push(n + '$tip');
          kids[n + '$tip'] = [];
        }
      };
      walk(root, 0.01);
      const hulls = {},
        loose = new Set(rc.loose || []);
      for (const n of Object.keys(kids)) {
        const b = this.bones[n],
          H = this.ragHull[n];
        if (!H || !b || !b.isBone || loose.has(n)) continue; // a slack part has no stiff shell: it hangs from its joint
        hulls[n] = H.map((pt, i) => {
          const hn = n + '$h' + i;
          add(hn, pt.clone().applyMatrix4(this.rest[n].wmi).applyMatrix4(b.matrixWorld), pt, 0.002);
          return hn;
        });
      }
      const S = [],
        d = (a, b) => P[idx[a]].rw.distanceTo(P[idx[b]].rw),
        stick = (a, b, lo, hi, k = 1) => {
          const l = d(a, b);
          if (l > 1e-5) S.push({ a: P[idx[a]], b: P[idx[b]], min: l * lo, max: l * hi, k });
        };
      for (const n in kids) {
        const K = kids[n];
        for (let i = 0; i < K.length; i++) {
          stick(n, K[i], 1, 1);
          for (let j = i + 1; j < K.length; j++) stick(K[i], K[j], 1, 1);
          for (const g of kids[K[i]]) stick(n, g, kids[K[i]].length >= 2 ? 0.93 : bend, 1e9);
          if (kids[K[i]].length >= 2 && K.length >= 2)
            for (const s of K) if (s !== K[i]) for (const t of kids[K[i]]) stick(s, t, 0.85, 1.15, 0.5);
        }
      }
      for (const n in hulls) {
        const G = [n, ...kids[n], ...hulls[n]];
        // each hull point is pinned to the bone, its children and the first four hull points
        const own = 1 + kids[n].length;
        for (let i = 0; i < own + 4; i++) for (let j = Math.max(i + 1, own); j < G.length; j++) stick(G[i], G[j], 1, 1);
      }
      // a gripping hand stays fixed to what it holds (the grips keep it there afterwards; this lets the floor hold both)
      for (const G of this.grips || []) {
        const A = [G.hand, ...(hulls[G.hand] || []).slice(0, 4)].filter(n => n in idx),
          B = [G.to, ...(kids[G.to] || []), ...(hulls[G.to] || []).slice(0, 4)].filter(n => n in idx);
        for (const a of A) for (const b of B) stick(a, b, 1, 1);
      }
      // thick parts cannot twist or fold far against the thick part before them (a head on its neck, chest on waist)
      const parentOf = {};
      for (const n in kids) for (const c of kids[n]) parentOf[c] = n;
      const anchors = (n, skip) =>
        hulls[n] ? hulls[n].slice(0, 4) : kids[n].length >= 2 ? kids[n].filter(c => c !== skip) : null;
      const slack = new Set(rc.slack || []); // these keep their shell but hang freely from the part before them
      for (const n in hulls) {
        if (slack.has(n)) continue;
        let via = n,
          up = parentOf[n],
          hops = 1;
        while (up && !anchors(up, via) && hops < 3) {
          via = up;
          up = parentOf[up];
          hops++;
        }
        const A = up && anchors(up, via);
        if (A)
          for (const h of hulls[n].slice(0, 4)) for (const t of A) stick(h, t, 1 - 0.22 * hops, 1 + 0.22 * hops, 0.5);
      }
      // which children give each bone its direction and its roll
      const size = n => 1 + kids[n].reduce((a, c) => a + size(c), 0),
        frames = {};
      for (const n in kids) {
        const K = kids[n];
        if (!K.length || !this.bones[n] || !this.bones[n].isBone) continue;
        const k1 = K.slice().sort((a, b) => size(b) - size(a))[0],
          v1 = P[idx[k1]].rw.clone().sub(P[idx[n]].rw);
        let k2 = null,
          best = 1e-6;
        for (const c of K) {
          if (c === k1) continue;
          const x = P[idx[c]].rw.clone().sub(P[idx[n]].rw).cross(v1).length();
          if (x > best) {
            best = x;
            k2 = c;
          }
        }
        if (!k2 && hulls[n])
          for (const c of hulls[n]) {
            const x = P[idx[c]].rw.clone().sub(P[idx[n]].rw).cross(v1).length();
            if (x > best) {
              best = x;
              k2 = c;
            }
          }
        if (v1.length() < 1e-5) continue;
        frames[n] = { k1: P[idx[k1]], k2: k2 && P[idx[k2]], me: P[idx[n]] };
      }
      // it keeps the speed it had, plus the knock that killed it (model axes: x left, y up, z forward), stronger higher up
      let top = 1e-4;
      for (const p of P) top = Math.max(top, p.rw.y);
      const push = v3()
        .fromArray(clip.push || [0.5, 0, -0.3])
        .applyQuaternion(this.ent.quaternion);
      for (const p of P) {
        const v = this.vel.clone().addScaledVector(push, (p.rw.y / top) * (0.8 + 0.4 * Math.random()));
        p.q.copy(p.p).addScaledVector(v, -1 / 120);
      }
      // a small body falls its own height in a blink: slow gravity for small ones so the fall can be seen
      const g = 9.8 * (rc.g || clamp(top / 0.5, 0.35, 1));
      return { P, S, frames, rootN, floor, g, acc: 0, t: 0, still: 0, order: P.map(p => p.n).filter(n => frames[n]) };
    }
    _ragFrame(a, b, out) {
      const x = T1.copy(a).normalize(),
        z = T2.crossVectors(x, b).normalize(),
        y = T3.crossVectors(z, x);
      return out.setFromRotationMatrix(M1.makeBasis(x, y, z));
    }
    _ragUpdate(dt) {
      const R = this.rag,
        h = 1 / 120;
      R.t += dt;
      if (R.still < 0.6) {
        R.acc += dt;
        let moved = 0;
        while (R.acc >= h) {
          R.acc -= h;
          for (const p of R.P) {
            if (p.fix) continue;
            const vx = (p.p.x - p.q.x) * 0.992,
              vy = (p.p.y - p.q.y) * 0.992,
              vz = (p.p.z - p.q.z) * 0.992;
            p.q.copy(p.p);
            p.p.x += vx;
            p.p.y += vy - R.g * h * h;
            p.p.z += vz;
          }
          for (let it = 0; it < 12; it++) {
            for (const s of R.S) {
              const dx = s.b.p.x - s.a.p.x,
                dy = s.b.p.y - s.a.p.y,
                dz = s.b.p.z - s.a.p.z,
                l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9,
                want = l < s.min ? s.min : l > s.max ? s.max : l;
              if (want === l) continue;
              const wa = s.a.fix ? 0 : 1,
                wb = s.b.fix ? 0 : 1;
              if (!(wa + wb)) continue;
              const f = (((l - want) / l) * s.k) / (wa + wb);
              s.a.p.x += dx * f * wa;
              s.a.p.y += dy * f * wa;
              s.a.p.z += dz * f * wa;
              s.b.p.x -= dx * f * wb;
              s.b.p.y -= dy * f * wb;
              s.b.p.z -= dz * f * wb;
            }
            for (const p of R.P) if (!p.fix && p.p.y < R.floor + p.r) p.p.y = R.floor + p.r;
          }
          for (const p of R.P) {
            if (p.p.y <= R.floor + p.r + 1e-5) {
              p.q.x += (p.p.x - p.q.x) * 0.4;
              p.q.z += (p.p.z - p.q.z) * 0.4;
              if (p.q.y < p.p.y) p.q.y = p.p.y;
            }
            moved = Math.max(moved, p.p.distanceTo(p.q) / h);
          }
        }
        if (R.t > 6 || (R.t > 0.5 && moved < 0.03)) R.still += dt;
        else R.still = 0;
      }
      // turn the bones to follow the points, parents first
      for (const n of R.order) {
        const b = this.bones[n],
          r = this.rest[n],
          f = R.frames[n];
        if (n === R.rootN) {
          b.position.copy(b.parent.worldToLocal(T1.copy(f.me.p)));
          b.updateWorldMatrix(false, false);
        } else b.position.copy(r.p);
        if (f.k2) {
          this._ragFrame(v3().subVectors(f.k1.rw, f.me.rw), v3().subVectors(f.k2.rw, f.me.rw), Q1);
          this._ragFrame(v3().subVectors(f.k1.p, f.me.p), v3().subVectors(f.k2.p, f.me.p), Q2);
          this._setWorldQ(b, Q2.clone().multiply(Q1.invert()).multiply(r.wq));
        } else {
          b.parent.getWorldQuaternion(Q1);
          const base = Q1.clone().multiply(r.q),
            d0 = v3()
              .subVectors(f.k1.rw, f.me.rw)
              .normalize()
              .applyQuaternion(Q2.copy(r.wq).invert())
              .applyQuaternion(base),
            d1 = v3().subVectors(f.k1.p, f.me.p).normalize();
          this._setWorldQ(b, Q2.setFromUnitVectors(d0, d1).multiply(base));
        }
      }
      // a dead hand keeps its hold (a hand fused to what it carried would tear away from it)
      this._grips(() => 1);
    }

    play(name, opts = {}) {
      const c = this.cfg.clips && this.cfg.clips[name];
      if (!c) return false;
      if (c.ragdoll) this.rag = this._ragBuild(c);
      this.clip = c;
      this.clipName = name;
      this.clipT = 0;
      this.clipHold = !!c.hold;
      this.clipDone = !!this.rag;
      this.hold = null;
      return true;
    }
    stopClip() {
      this.rag = null;
      this.clip = null;
      this.hold = null;
      this.clipDone = false;
    }
    // the fastest it may turn on the spot without its farthest foot outrunning its walk
    turnCap(rate, speed) {
      let r = 0;
      for (const L of this.legs) r = Math.max(r, Math.hypot(L.home.x, L.home.z));
      return r > 1e-4 ? Math.min(rate, (speed * (this.cfg.turnFoot || 1)) / r) : rate;
    }
    get busy() {
      return !!this.clip && !this.clipDone && !this.clip.loop;
    }
    get down() {
      return !!this.clip && this.clipDone && this.clipHold;
    }

    update(dt) {
      const cfg = this.cfg,
        ent = this.ent;
      if (!(dt > 0)) return;
      dt = Math.min(dt, 0.05);
      this.t += dt;
      if (this.rag) return this._ragUpdate(dt);
      ent.updateMatrixWorld(true);
      // how the body moved since last frame
      const yaw = ent.rotation.y;
      if (!this.prev) this.prev = { p: ent.position.clone(), yaw };
      const nv = T1.copy(ent.position)
        .sub(this.prev.p)
        .divideScalar(dt || 1e-3);
      this.acc
        .copy(nv)
        .sub(this.vel)
        .divideScalar(dt || 1e-3);
      this.vel.copy(nv);
      const om = angDiff(yaw, this.prev.yaw) / (dt || 1e-3);
      this.prev.p.copy(ent.position);
      this.prev.yaw = yaw;
      this.turn += (om - this.turn) * Math.min(1, dt * 8);
      this.turnSlow += (om - this.turnSlow) * Math.min(1, dt * 3);
      this.speed = this.vel.length();
      this.going =
        (this.going || 0) +
        ((this.speed > ((cfg.gait || {}).minSpeed || 0.01) ? 1 : 0) - (this.going || 0)) * Math.min(1, dt * 6);
      const fwd = T2.set(0, 0, 1).applyQuaternion(ent.quaternion),
        fsp = this.vel.dot(fwd);

      // clip time
      let clip = this.clip,
        ct = 0;
      if (clip) {
        this.clipT += dt;
        if (clip.loop) ct = this.clipT % clip.dur;
        else {
          ct = Math.min(this.clipT, clip.dur);
          if (this.clipT >= clip.dur) {
            this.clipDone = true;
            if (!this.clipHold) {
              this.clip = clip = null;
            }
          }
        }
      }
      const tr = clip ? clip.tracks : null,
        fade =
          clip && !clip.hold && !clip.loop && !clip.raw ? Math.min(1, ct / 0.1, (clip.dur - ct) / 0.12 + 0.001) : 1;
      const cv = (k, def) => (tr && tr[k] ? sample(tr[k], ct) : def);
      // an animation that came with the file moves its own legs: the planted feet take over only while it walks
      const own = clip && clip.raw && this.going < 0.02; // it stands and plays the file's animation as it is
      const ikw = clamp(cv('$ik', clip && clip.raw ? this.going : 1), 0, 1);
      this.gaitOn = cv('$gait', own ? 0 : 1) > 0.5 ? 1 : 0;
      // "$root": the action carries the whole creature along at this speed (meters a second, its own left/up/front),
      // so it walks there on its own feet (backing up while it drags, say); in the game the server's moves do this
      const rv = tr && tr.$root ? sample(tr.$root, ct) : null;
      this.rootMove = !!rv;
      if (rv && (rv[0] || rv[1] || rv[2])) {
        ent.position.addScaledVector(T1.set(rv[0], rv[1], rv[2]).applyQuaternion(ent.quaternion), dt);
        ent.updateMatrixWorld(true);
      }

      // reset to rest
      for (const n in this.bones) {
        const b = this.bones[n],
          r = this.rest[n];
        b.position.copy(r.p);
        b.quaternion.copy(r.q);
        b.scale.copy(r.s);
      }
      this.model.position.copy(this.modelRest.p);
      this.model.quaternion.copy(this.modelRest.q);

      // legs: home points, stepping
      let sp = 0;
      const legs = this.legs;
      for (const L of legs) {
        L.hw.copy(L.home).applyMatrix4(ent.matrixWorld);
        if (L.homeP && cfg.gait && cfg.gait.hipFollow) {
          // the stance follows the part of the body the leg hangs from (as it was posed last frame), so a bent spine carries its feet with it
          T1.copy(L.homeP)
            .applyMatrix4(L.par.matrixWorld)
            .sub(L.hw)
            .setY(0)
            .multiplyScalar(cfg.gait.hipFollow)
            .applyQuaternion(Q1.copy(ent.quaternion).invert());
          L.ho.lerp(T1, Math.min(1, dt * (cfg.gait.hipRate || 4)));
          L.hw.add(T1.copy(L.ho).applyQuaternion(ent.quaternion));
        }
        if (!L.hprev) {
          L.hprev = L.hw.clone();
          L.plant = L.hw.clone();
        }
        L.hv
          .copy(L.hw)
          .sub(L.hprev)
          .divideScalar(dt || 1e-3);
        L.hprev.copy(L.hw);
        sp = Math.max(sp, L.hv.length());
      }
      if (this.wheels.length || !legs.length) sp = Math.max(sp, this.speed); // nothing to step with: it is as fast as it is carried
      const g = cfg.gait || {},
        stride = g.stride || 0.2,
        sf = g.swing || 0.5,
        moving = sp > (g.minSpeed || 0.01) && this.gaitOn;
      this.moving += ((moving ? 1 : 0) - this.moving) * Math.min(1, dt * 6);
      if (moving) this.phase += (sp / stride) * dt;
      // surge: it does not travel evenly. In each stride the body stands, is thrown most of the way, then creeps up the
      // rest, around the even path it is carried along; the feet keep to the even path, so one lands just ahead of the throw.
      let surge = 0,
        thrown = 0;
      if (g.surge) {
        const u = frac(this.phase),
          a = g.surge.at,
          b = g.surge.to,
          k = g.surge.part;
        const d = u < a ? 0 : u < b ? k * ease((u - a) / (b - a)) : k + (1 - k) * ease((u - b) / (1 - b));
        // only while it is being carried along: a stance that follows the hips would otherwise keep the throw going by itself
        const on = Math.min(this.moving, this.going == null ? 1 : this.going);
        surge = (d - u + (g.surge.bias || 0)) * stride * on;
        // how far into the throw it is: up as it goes, held a moment, then back as it rights itself
        const h = g.surge.hold || 0.05,
          r = g.surge.back || 0.35;
        thrown =
          (u < a ? 0 : u < b ? ease((u - a) / (b - a)) : u < b + h ? 1 : 1 - ease(Math.min(1, (u - b - h) / r))) * on;
      }
      let lift = 0;
      const lean = T4.set(0, 0, 0);
      let anySwing = null;
      for (const L of legs) if (L.swing) anySwing = L;
      for (const L of legs) {
        const lp = frac(this.phase + L.phase),
          tol = g.tol || stride * 0.25;
        if (!L.swing && this.gaitOn) {
          const off = T1.copy(L.plant).sub(L.hw).setY(0).length();
          let go = false;
          if (moving) go = (lp < sf && (L.lastLp >= sf || L.lastLp > lp)) || off > (g.maxOff || stride * 0.9) || L.over;
          else go = (off > tol || L.over) && (!anySwing || anySwing.phase === L.phase);
          if (go) {
            L.swing = true;
            L.s = 0;
            L.from.copy(L.plant);
            L.dur = moving ? clamp((sf * stride) / sp, g.minDur || 0.06, g.maxDur || 0.5) : g.settleDur || 0.18;
            anySwing = L;
          }
        }
        L.lastLp = lp;
        if (L.swing) {
          L.s += dt / L.dur;
          const rem = Math.max(0, 1 - L.s) * L.dur,
            hs = L.hv.length();
          const tgt = T1.copy(L.hw).addScaledVector(L.hv, rem);
          // the foot is set down ahead of where it will be needed. The lead is a fixed reach, so it fades with `this.moving`:
          // cut off the instant the body stops, a foot in mid-air would jump back by the whole lead in one frame
          if (hs > 1e-4 && sp > 1e-4 && this.gaitOn)
            tgt.addScaledVector(L.hv, (((1 - sf) * stride) / 2 / sp) * (g.lead == null ? 1 : g.lead) * this.moving);
          const s = clamp(L.s, 0, 1),
            e = g.snap ? 1 - (1 - s) * (1 - s) : ease(s);
          L.plant.lerpVectors(L.from, tgt, e);
          L.lift =
            Math.sin(Math.PI * s) *
            (g.lift || 0.02) *
            (0.5 + 0.5 * Math.min(1, L.from.distanceTo(tgt) / (stride * 0.5)));
          if (L.s >= 1) {
            L.swing = false;
            L.lift = 0;
            L.plant.copy(tgt);
            this.thumpV -= g.thump || 0;
            if (this.onPlant) this.onPlant(L, L.plant);
          } else {
            lift += L.lift;
            const w = Math.sin(Math.PI * s);
            lean.x += w * Math.sign(L.home.x);
            lean.z += w * Math.sign(L.home.z);
          }
        } else L.lift = 0;
        L.plant.y = L.hw.y - L.home.y + L.h; // the floor is flat under the entity
      }

      // body: bob, lean away from a lifted foot, landing thump, then the clip
      const m = this.moving,
        B = cfg.body;
      this.thumpV += (-(g.thumpK || 120) * this.thump - (g.thumpC || 14) * this.thumpV) * dt;
      this.thump += this.thumpV * dt;
      // lurch: the body is thrown forward and down as a named leg reaches (how hard per leg), then hauls itself back up
      let lurch = 0;
      if (g.lurch) {
        let want = g.lurch.thrown ? thrown : 0; // with the surge, or as a named leg reaches
        for (const L of this.legs)
          if (L.swing) want = Math.max(want, ((g.lurch.legs || {})[L.name] || 0) * clamp(L.s, 0, 1) ** 2);
        const k = want > (this.lurch || 0) ? g.lurch.fall || 30 : g.lurch.rise || 4;
        lurch = this.lurch = (this.lurch || 0) + (want - (this.lurch || 0)) * Math.min(1, k * dt);
      }
      if (B) {
        const bob = (g.bob || 0) * m * Math.cos(2 * Math.PI * (g.beats || 2) * this.phase);
        this._shift(
          B,
          -lean.x * (g.leanShift || 0),
          (g.drop || 0) * (g.dropGoing ? this.going || 0 : 1) + bob + this.thump - lurch * ((g.lurch || 0).drop || 0), // dropGoing: it sinks into its stride only while it walks
          -lean.z * (g.leanShift || 0) * 0.6 + lurch * ((g.lurch || 0).shift || 0) + surge
        );
        this._turn(
          B,
          lean.z * (g.leanPitch || 0) +
            (g.pitchBySpeed || 0) * clamp(fsp / (cfg.speed || 1), -1, 1) +
            lurch * ((g.lurch || 0).pitch || 0),
          0,
          lean.x * (g.leanRoll || 0) +
            (g.rollByTurn || 0) * this.turn +
            (g.rollWave || 0) * m * Math.sin(2 * Math.PI * this.phase)
        );
        if (g.rattle) {
          const a = g.rattle * m;
          this._turn(B, a * Math.sin(this.t * 31.7), 0, a * Math.sin(this.t * 23.3 + 1));
          this._shift(B, 0, a * 0.0006 * Math.sin(this.t * 40.1), 0);
        }
        // crawl: a slug's way of going. The front pushes out while the tail holds its ground, then the tail draws in
        // while the head holds: a quarter stride each way, and the body is carried so that the held end does not slide
        if (g.crawl) {
          const th = frac(this.phase) * 2 * Math.PI,
            D = (stride / 4) * m,
            sn = Math.sin(th),
            G = th < Math.PI / 2 ? sn : th < 1.5 * Math.PI ? 2 - sn : 4 + sn;
          this._shift(B, 0, 0, D * (G - (2 * th) / Math.PI));
          for (const n of g.crawl.front || []) this._shift(n, 0, 0, (D * sn) / (g.crawl.front.length || 1));
          for (const n of g.crawl.back || []) this._shift(n, 0, 0, (-D * sn) / (g.crawl.back.length || 1));
          const bb = this.bones[B],
            h = (g.crawl.hump || 0) * sn * m; // short and tall, long and low
          if (bb) bb.scale.set(bb.scale.x * (1 - h * 0.5), bb.scale.y * (1 - h), bb.scale.z);
        }
        const bp = cv('$body|pos', null),
          br = cv('$body|rot', null);
        if (bp) this._shift(B, bp[0] * fade, bp[1] * fade, bp[2] * fade);
        if (br) this._turn(B, br[0], br[1], br[2], fade);
      }
      // spine and tail: bend into the turn, ripple with the stride
      const wave = cfg.wave || {};
      for (const s of cfg.spine || []) {
        const y =
          (s.turn || 0) * (s.slow ? this.turnSlow : this.turn) +
          (s.wave || 0) * m * Math.sin(2 * Math.PI * (this.phase * (wave.per || 1) - (s.lag || 0)));
        const idle = (s.idle || 0) * (1 - m) * Math.sin(this.t * (s.idleHz || 1.3) * 2 * Math.PI + (s.lag || 0) * 6);
        this._turn(
          s.bone,
          (s.idleX || 0) * (1 - m) * Math.sin(this.t * (s.idleHz || 1.3) * 2 * Math.PI + (s.lag || 0) * 6) +
            (s.lurch || 0) * lurch + // degrees: thrown forward with the body's lurch
            (s.waveX || 0) * m * Math.sin(2 * Math.PI * (this.phase * (wave.per || 1) - (s.lag || 0))), // degrees: an arm swinging with the stride
          y * 57.3 + idle,
          (s.waveZ || 0) * m * Math.sin(2 * Math.PI * (this.phase * (wave.per || 1) - (s.lag || 0))) // degrees: shoulders rocking
        );
      }
      // parts that beat by themselves (wings): slower and smaller while it stays in place
      const beat = cv('$beat', 1); // a clip can still the wings (0) or beat them harder
      for (const w of cfg.waves || []) {
        const k = ((w.still == null ? 1 : w.still) * (1 - m) + m) * beat,
          a = Math.sin((this.t * (w.hz || 1) - (w.lag || 0)) * 2 * Math.PI) * k;
        const o = w.off,
          ok = Math.min(1, beat); // "off": where the beat is centered, away from the pose the model came in
        this._turn(
          w.bone,
          (w.x || 0) * a + (o ? o[0] * ok : 0),
          (w.y || 0) * a + (o ? o[1] * ok : 0),
          (w.z || 0) * a + (o ? o[2] * ok : 0)
        );
      }
      // parts a motor turns all the time (brushes, fans): degrees a second around each axis; a clip slows or stops them
      // with "$motor" (1 = full speed, 0 = stopped), and they take a moment to spin up and down
      if (cfg.motors && cfg.motors.length) {
        const want = cv('$motor', 1);
        this._motorV =
          (this._motorV == null ? want : this._motorV) +
          (want - (this._motorV == null ? want : this._motorV)) * Math.min(1, dt * 2.5);
        this._motorA = this._motorA || {};
        for (const w of cfg.motors) {
          const A = (this._motorA[w.bone] = this._motorA[w.bone] || [0, 0, 0]);
          A[0] = (A[0] + (w.x || 0) * this._motorV * dt) % 360;
          A[1] = (A[1] + (w.y || 0) * this._motorV * dt) % 360;
          A[2] = (A[2] + (w.z || 0) * this._motorV * dt) % 360;
          this._turn(w.bone, A[0], A[1], A[2]);
        }
      }
      // a body that hangs in the air: it rises and sinks slowly
      // "rise" is how high it flies above where the model stands; a clip brings it down with "$rise" (0 = landed)
      if (cfg.hover && (cfg.hover.amp || cfg.hover.rise)) {
        const up = cv('$rise', 1);
        this._shift(
          cfg.hover.bone,
          0,
          (cfg.hover.rise || 0) * up +
            (cfg.hover.amp || 0) * Math.min(1, up) * Math.sin(this.t * (cfg.hover.hz || 0.45) * 2 * Math.PI),
          0
        );
      }
      // parts that lag on a spring (arms, aerials): driven by the body's acceleration
      const ax = this.acc.dot(T1.set(1, 0, 0).applyQuaternion(ent.quaternion)),
        az = this.acc.dot(fwd);
      for (const s of this.springs) {
        const k = s.k || 60,
          c = s.c || 7,
          gn = s.gain || 1;
        if (s.local) {
          // driven by how its own bone was thrown about last frame (in the entity's axes), as a hanging weight would be
          const lx = clamp(s.la.dot(T1.set(1, 0, 0).applyQuaternion(ent.quaternion)) / s.len, -900, 900),
            lz = clamp(s.la.dot(fwd) / s.len, -900, 900);
          s.v.x += (-k * s.a.x - c * s.v.x - gn * lz * 57.3) * dt;
          s.v.z += (-k * s.a.z - c * s.v.z + gn * lx * 57.3) * dt;
          s.a.x = clamp(s.a.x + s.v.x * dt, -55, 55);
          s.a.z = clamp(s.a.z + s.v.z * dt, -55, 55);
          if (Math.abs(s.a.x) === 55) s.v.x = 0;
          if (Math.abs(s.a.z) === 55) s.v.z = 0;
        } else {
          s.v.x += (-k * s.a.x - c * s.v.x - gn * clamp(az, -6, 6)) * dt;
          s.a.x += s.v.x * dt;
          s.v.z += (-k * s.a.z - c * s.v.z + gn * clamp(ax, -6, 6) - gn * 2 * this.thumpV * 0) * dt;
          s.a.z += s.v.z * dt;
        }
        this._turn(s.bone, -s.a.x, 0, -s.a.z);
      }
      // breathing: parts that swell and settle all the time (a soft mass with no limbs); a clip stills or deepens it with "$breath"
      if (cfg.breath) {
        const deep = cv('$breath', 1);
        for (const w of cfg.breath) {
          const b = this.bones[w.bone];
          if (!b) continue;
          const k = deep * Math.sin(this.t * (w.hz || 0.15) * 2 * Math.PI - (w.lag || 0));
          b.scale.set(b.scale.x * (1 + w.amp[0] * k), b.scale.y * (1 + w.amp[1] * k), b.scale.z * (1 + w.amp[2] * k));
        }
      }
      // the clip's bone turns and shifts
      if (tr)
        for (const k in tr) {
          if (k[0] === '$') continue;
          const [bn, kind] = k.split('|');
          const val = sample(tr[k], ct);
          if (kind === 'pos') this._shift(bn, val[0] * fade, val[1] * fade, val[2] * fade);
          else if (kind === 'scale') {
            // a part that swells or shrinks: 1 = as modeled, per axis, on top of its breathing
            const b = this.bones[bn];
            if (b)
              b.scale.set(
                b.scale.x * (1 + (val[0] - 1) * fade),
                b.scale.y * (1 + (val[1] - 1) * fade),
                b.scale.z * (1 + (val[2] - 1) * fade)
              );
          } else this._turn(bn, val[0], val[1], val[2], fade);
        }
      // bones that repeat the keys of the bone they hang on, a moment later (unless they have keys of their own)
      if (tr)
        for (const f of this.follow) {
          if (tr[f.bone]) continue;
          let src = f,
            delay = 0,
            gain = 1,
            hops = 0;
          while (src && !tr[src.of] && hops++ < 16) {
            delay += src.delay || 0;
            gain *= src.gain == null ? 1 : src.gain;
            src = this.follow.find(x => x.bone === src.of);
          }
          if (!src || !tr[src.of]) continue;
          delay += src.delay || 0;
          gain *= src.gain == null ? 1 : src.gain;
          const t = clip.loop ? (((ct - delay) % clip.dur) + clip.dur) % clip.dur : Math.max(0, ct - delay),
            val = sample(tr[src.of], t);
          this._turn(f.bone, val[0] * gain, val[1] * gain, val[2] * gain, fade);
        }
      const rp = cv('$root|pos', null),
        rr = cv('$root|rot', null);
      if (rp) this.model.position.add(T1.set(rp[0], rp[1], rp[2]));
      if (rr) {
        Q1.setFromEuler(E1.set(rr[0] * D2R, rr[1] * D2R, rr[2] * D2R, 'YXZ'));
        this.model.quaternion.premultiply(Q1);
      }
      ent.updateMatrixWorld(true);

      // legs: two-bone IK to the planted ankle, foot kept level
      for (const L of legs) {
        const up = this.bones[L.up],
          lo = this.bones[L.lo],
          ft = this.bones[L.foot];
        const md = L.M ? this.bones[L.mid] : null,
          fkU = up.quaternion.clone(),
          fkL = lo.quaternion.clone(),
          fkM = md ? md.quaternion.clone() : null,
          fkF = ft.quaternion.clone();
        // one leg can be let go by itself ("$ik|<leg name>": 0), so paws lift while the other feet stay planted
        const lw = ikw * clamp(cv('$ik|' + L.name, 1), 0, 1);
        if (lw > 0) {
          const a = up.getWorldPosition(v3()),
            t = T3.copy(L.plant);
          t.y += L.lift || 0;
          const dir = t.clone().sub(a),
            dl = dir.length(),
            d = clamp(dl, Math.abs(L.l1 - L.l2) + 1e-4, (L.l1 + L.l2) * 0.999);
          dir.divideScalar(dl || 1);
          const x = (L.l1 * L.l1 - L.l2 * L.l2 + d * d) / (2 * d),
            h = Math.sqrt(Math.max(0, L.l1 * L.l1 - x * x));
          const pole = v3().copy(L.pole).applyQuaternion(ent.quaternion);
          pole.addScaledVector(dir, -pole.dot(dir)).normalize();
          const knee = a.clone().addScaledVector(dir, x).addScaledVector(pole, h);
          if (md) {
            // hip -> knee along u1, knee -> hock (the middle bone), hock -> ankle along u3
            const G = L.M,
              n = dir.clone().cross(pole).normalize().multiplyScalar(G.sg),
              u1 = knee.clone().sub(a).normalize().applyAxisAngle(n, -G.ph),
              u3 = u1.clone().applyAxisAngle(n, G.al),
              pK = a.clone().addScaledVector(u1, G.s1),
              end = a.clone().addScaledVector(dir, d),
              hock = end.clone().addScaledVector(u3, -G.s3);
            this._aim(up, lo.getWorldPosition(v3()).sub(a), pK.sub(a));
            const kb = lo.getWorldPosition(v3());
            this._aim(lo, md.getWorldPosition(v3()).sub(kb), hock.clone().sub(kb));
            const hb = md.getWorldPosition(v3());
            this._aim(md, ft.getWorldPosition(v3()).sub(hb), end.sub(hb));
          } else {
            this._aim(up, lo.getWorldPosition(v3()).sub(a), knee.clone().sub(a));
            const kb = lo.getWorldPosition(v3()),
              end = a.clone().addScaledVector(dir, d);
            this._aim(lo, ft.getWorldPosition(v3()).sub(kb), end.sub(kb));
          }
          const full = L.l1 + L.l2;
          L.over = !L.swing && dl > full * 1.02;
          if (dl > full * 0.999 && !md) {
            // a little past its reach: let the leg give, like a stretched joint, instead of leaving the floor
            const ex = Math.min(dl, full * (g.stretch || 1.18)) - full * 0.999;
            lo.getWorldPosition(T1).addScaledVector(dir, (ex * L.l1) / full);
            lo.parent.worldToLocal(T1);
            lo.position.copy(T1);
            lo.updateWorldMatrix(false, true);
            ft.getWorldPosition(T1).addScaledVector(dir, (ex * L.l2) / full);
            ft.parent.worldToLocal(T1);
            ft.position.copy(T1);
            ft.updateWorldMatrix(false, true);
          }
          Q1.copy(ent.quaternion).multiply(L.footQ);
          const toe = L.toe != null ? L.toe : g.toe;
          if (toe) {
            const s = L.swing ? clamp(L.s, 0, 1) : 0;
            Q2.setFromAxisAngle(T1.set(1, 0, 0).applyQuaternion(ent.quaternion), Math.sin(2 * Math.PI * s) * toe * D2R);
            Q1.premultiply(Q2);
          }
          this._setWorldQ(ft, Q1);
          if (tr && tr[L.foot] && ft.isBone) {
            // a foot that is keyed as well turns from where the ground put it
            const val = sample(tr[L.foot], ct);
            this._turn(L.foot, val[0], val[1], val[2], fade);
            ft.updateWorldMatrix(false, true);
          }
          if (lw < 1) {
            // (slerpQuaternions writes its first value into the target first, so the target cannot be the second)
            up.quaternion.copy(fkU.slerp(up.quaternion, lw));
            lo.quaternion.copy(fkL.slerp(lo.quaternion, lw));
            if (md) md.quaternion.copy(fkM.slerp(md.quaternion, lw));
            ft.quaternion.copy(fkF.slerp(ft.quaternion, lw));
            up.updateWorldMatrix(false, true);
          }
        }
      }
      // bones kept flat while the limb they hang on swings (a foot that is not part of a walking leg)
      if (this.level.length) {
        Q3.copy(this.model.quaternion).multiply(Q1.copy(this.modelRest.q).invert());
        const base = qt().copy(ent.quaternion).multiply(Q3);
        for (const f of this.level) {
          const b = this.bones[f.bone];
          b.getWorldQuaternion(Q2);
          Q1.copy(base).multiply(this.rest[f.bone].wq);
          this._setWorldQ(b, Q2.slerp(Q1, f.w == null ? 1 : f.w).clone());
          if (tr && tr[f.bone]) {
            const val = sample(tr[f.bone], ct);
            this._turn(f.bone, val[0], val[1], val[2], fade);
            b.updateWorldMatrix(false, true);
          }
        }
      }
      this._grips(n => cv('$grip|' + n, 1));
      // how each hanging part's own bone was thrown about this frame, for its spring next frame
      for (const s of this.springs) {
        if (!s.local) continue;
        const p = this.bones[s.bone].getWorldPosition(T1);
        if (s.lp && dt > 1e-4) {
          const vx = (p.x - s.lp.x) / dt,
            vy = (p.y - s.lp.y) / dt,
            vz = (p.z - s.lp.z) / dt;
          if (s.fresh > 1) {
            T2.set(vx - s.lv.x, vy - s.lv.y, vz - s.lv.z).divideScalar(dt);
            const cap = 60;
            if (T2.length() > cap) T2.setLength(cap);
            s.la.lerp(T2, 0.5);
          }
          s.lv.set(vx, vy, vz);
          s.lp.copy(p);
        } else s.lp = p.clone();
        s.fresh++;
      }
      // wheels roll by the distance their own spot on the floor moved; casters trail
      for (const w of this.wheels) {
        const piv = this.bones[w.caster || w.bone],
          p = piv.getWorldPosition(v3());
        if (!w.prev) w.prev = p.clone();
        const dv = T1.copy(p).sub(w.prev);
        w.prev.copy(p);
        dv.y = 0;
        const dist = dv.length();
        const lx = dv.dot(T2.set(1, 0, 0).applyQuaternion(ent.quaternion)),
          lz = dv.dot(T3.set(0, 0, 1).applyQuaternion(ent.quaternion));
        let dirn = 1;
        if (w.caster) {
          if (dist > 1e-5) {
            const want = Math.atan2(lx, lz);
            w.yaw += angDiff(want, w.yaw) * Math.min(1, dt * (w.trail || 9));
          }
          w.yaw += (w.shake || 0) * this.moving * Math.sin(this.t * 37 + w.spin) * dt;
          this._turn(w.caster, 0, w.yaw * 57.2958, 0);
        } else dirn = Math.sign(lz) || 1;
        if (!w.free) w.spin += (dirn * dist) / (w.radius || 1); // free: a blade or fan, turned only by "$spin"
        w.freeV = (w.freeV || 0) + (cv('$spin', w.rest || 0) * (w.freeK || 1) - (w.freeV || 0)) * Math.min(1, dt * 1.5);
        w.spin += w.freeV * dt;
        if (w.axis) {
          // an axle that is not square to the body (a saw blade carried at a slant)
          const b = this.bones[w.bone],
            r = this.rest[w.bone];
          Q1.setFromAxisAngle(T1.fromArray(w.axis).normalize(), w.spin);
          b.quaternion.premultiply(Q2.copy(r.pwqi).multiply(Q1).multiply(r.pwq));
        } else this._turn(w.bone, w.spin * 57.2958, 0, 0);
      }
      if (this.wheels.length) ent.updateMatrixWorld(true);
      // pistons: hinge at their head, aim at a spot on another bone, stretch to reach it
      for (const p of this.pistons) {
        const b = this.bones[p.bone],
          to = this.bones[p.to];
        const h = b.getWorldPosition(v3()),
          t = T4.copy(p.at).applyQuaternion(to.getWorldQuaternion(Q1)).add(to.getWorldPosition(T3));
        b.getWorldQuaternion(Q2);
        const cur = v3(0, 1, 0).applyQuaternion(Q2);
        this._aim(b, cur, t.clone().sub(h));
        b.scale.y = this.rest[p.bone].s.y * (t.distanceTo(h) / p.len);
      }
      // lights the clip drives
      const fw = cv('$fire', null);
      const fl = 0.86 + 0.09 * Math.sin(this.t * 13.1) + 0.05 * Math.sin(this.t * 31.7 + 1.3);
      for (const mt of this.fire) mt.emissiveIntensity = mt.userData.e0 * fl * (fw == null ? 1 : fw);
      this.glow = cv('$glow', null);
      ent.updateMatrixWorld(true);
    }
  }
  return { Creature, sample, extendCfg };
}
