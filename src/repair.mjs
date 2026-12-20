// Checks the meshes of a GLB and repairs what is wrong with them: holes, faces turned the wrong way, duplicate
// points, triangles with no area or repeated, loose specks, broken numbers and normals. Edges where three or more
// triangles meet are found and shown but not changed: separating them needs a remesh.
// It works on the file's own data (the glTF JSON and its binary chunk), so every point that stays keeps its UVs,
// colors, skin weights and shape keys. No drawing code, no three.js.
//   checkMesh(J, bin, opt)  -> report (counts, and the open and bad edges as line segments in model space)
//   repairMesh(J, bin, opt) -> { J, bin, fixed } with the fixed parts written as new data at the end of bin;
//                              the caller drops the data nothing uses any more.
// opt: weld, clean (zero-area and repeated triangles), wind (flipped faces), fill (holes), specks: each true unless
// set to false; holeEdges: the most edges round a hole that is filled (64; Infinity for any size); speckPct: the
// most triangles a loose speck has, as a share of all (0.01); normals: 'fix' (the ones pointing in; the default, or
// true), 'smooth' (all worked out again, smooth), 'flat' (every triangle its own normal) or 'keep' (or false);
// reduce: the share of triangles to keep (0.5 halves them), by folding edges whose loss changes the shape least.
export function checkMesh(J, bin, opt) {
  return meshWork(J, bin, opt || {}, false);
}
export function repairMesh(J, bin, opt) {
  return meshWork(J, bin, opt || {}, true);
}
function meshWork(J, bin, opt, apply) {
  const on = k => opt[k] !== false,
    holeEdges = opt.holeEdges == null ? 64 : opt.holeEdges,
    nMode = opt.normals === false || opt.normals === 'keep' ? 'keep' : opt.normals === 'smooth' || opt.normals === 'flat' ? opt.normals : 'fix',
    reduce = opt.reduce > 0 && opt.reduce < 1 ? opt.reduce : 1,
    speckPct = opt.speckPct == null ? 0.01 : opt.speckPct;
  const CB = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 },
    NCO = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
  const bdv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const readNum = (dv, o, ct) =>
    ct === 5126
      ? dv.getFloat32(o, true)
      : ct === 5120
        ? dv.getInt8(o)
        : ct === 5121
          ? dv.getUint8(o)
          : ct === 5122
            ? dv.getInt16(o, true)
            : ct === 5123
              ? dv.getUint16(o, true)
              : dv.getUint32(o, true);
  const unNorm = (v, ct) =>
    ct === 5120 ? Math.max(v / 127, -1) : ct === 5121 ? v / 255 : ct === 5122 ? Math.max(v / 32767, -1) : ct === 5123 ? v / 65535 : v;
  // every value of an accessor, one element after another with no gaps, sparse values put in
  const dense = ai => {
    const a = J.accessors[ai];
    if (!a || !NCO[a.type] || !CB[a.componentType]) throw new Error('an accessor of the file cannot be read');
    const comps = NCO[a.type],
      es = comps * CB[a.componentType],
      n = a.count,
      out = new Uint8Array(n * es);
    if (a.bufferView !== undefined) {
      const bv = J.bufferViews[a.bufferView];
      if (!bv || (bv.buffer || 0) !== 0) throw new Error('the file keeps its data in more than one place');
      const st = bv.byteStride || es,
        base = (bv.byteOffset || 0) + (a.byteOffset || 0);
      if (n && base + (n - 1) * st + es > bin.length) throw new Error('an accessor reaches past the end of the file');
      if (st === es) out.set(bin.subarray(base, base + n * es));
      else for (let i = 0; i < n; i++) out.set(bin.subarray(base + i * st, base + i * st + es), i * es);
    }
    if (a.sparse) {
      const s = a.sparse,
        iv = J.bufferViews[s.indices.bufferView],
        vv = J.bufferViews[s.values.bufferView],
        ict = s.indices.componentType,
        ib = (iv.byteOffset || 0) + (s.indices.byteOffset || 0),
        vb = (vv.byteOffset || 0) + (s.values.byteOffset || 0);
      for (let k = 0; k < s.count; k++) {
        const t = readNum(bdv, ib + k * CB[ict], ict);
        if (t < n) out.set(bin.subarray(vb + k * es, vb + k * es + es), t * es);
      }
    }
    return { u8: out, es, comps, ct: a.componentType, normalized: !!a.normalized, type: a.type };
  };
  const floats = d => {
    const dv = new DataView(d.u8.buffer),
      n = d.u8.length / d.es,
      f = new Float64Array(n * d.comps),
      cb = CB[d.ct];
    for (let i = 0; i < n; i++)
      for (let c = 0; c < d.comps; c++) {
        const v = readNum(dv, i * d.es + c * cb, d.ct);
        f[i * d.comps + c] = d.normalized ? unNorm(v, d.ct) : v;
      }
    return f;
  };

  // ---- where each mesh sits: the world matrix of the first node that shows it ----
  const mul = (a, b) => {
    const o = new Array(16);
    for (let c = 0; c < 4; c++)
      for (let r = 0; r < 4; r++) {
        let s = 0;
        for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
        o[c * 4 + r] = s;
      }
    return o;
  };
  const local = nd => {
    if (nd.matrix && nd.matrix.length === 16) return nd.matrix.slice();
    const t = nd.translation || [0, 0, 0],
      [x, y, z, w] = nd.rotation || [0, 0, 0, 1],
      s = nd.scale || [1, 1, 1];
    const x2 = x + x, y2 = y + y, z2 = z + z, xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    return [
      (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
      (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
      (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
      t[0], t[1], t[2], 1
    ];
  };
  const meshAt = new Map(),
    seen = new Set(),
    nodes = J.nodes || [];
  const walk = (i, P) => {
    if (seen.has(i) || !nodes[i]) return;
    seen.add(i);
    const M = mul(P, local(nodes[i]));
    if (nodes[i].mesh !== undefined && !meshAt.has(nodes[i].mesh)) meshAt.set(nodes[i].mesh, M);
    for (const c of nodes[i].children || []) walk(c, M);
  };
  const sc = (J.scenes || [])[J.scene || 0];
  for (const i of (sc && sc.nodes) || []) walk(i, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  // ---- read every triangle part ----
  const prims = [],
    skipped = {};
  const skip = why => (skipped[why] = (skipped[why] || 0) + 1);
  for (const [mi, M] of meshAt) {
    const mesh = (J.meshes || [])[mi];
    if (!mesh) continue;
    (mesh.primitives || []).forEach((pr, pi) => {
      if (pr.extensions && (pr.extensions.KHR_draco_mesh_compression || pr.extensions.EXT_meshopt_compression))
        return skip('compressed');
      if ((pr.mode == null ? 4 : pr.mode) !== 4) return skip('not made of separate triangles');
      if (!pr.attributes || pr.attributes.POSITION === undefined) return skip('no points');
      const pos = dense(pr.attributes.POSITION),
        P = floats(pos),
        n = P.length / 3;
      let idx;
      if (pr.indices !== undefined) {
        const di = dense(pr.indices),
          dv = new DataView(di.u8.buffer);
        idx = new Uint32Array(di.u8.length / di.es);
        for (let k = 0; k < idx.length; k++) idx[k] = readNum(dv, k * di.es, di.ct);
      } else {
        idx = new Uint32Array(n);
        for (let k = 0; k < n; k++) idx[k] = k;
      }
      if (idx.length % 3) idx = idx.subarray(0, idx.length - (idx.length % 3));
      const attrs = {};
      for (const k in pr.attributes) attrs[k] = dense(pr.attributes[k]);
      const targets = (pr.targets || []).map(t => {
        const o = {};
        for (const k in t) o[k] = dense(t[k]);
        return o;
      });
      const Wp = new Float64Array(n * 3);
      for (let v = 0; v < n; v++) {
        const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
        Wp[v * 3] = M[0] * x + M[4] * y + M[8] * z + M[12];
        Wp[v * 3 + 1] = M[1] * x + M[5] * y + M[9] * z + M[13];
        Wp[v * 3 + 2] = M[2] * x + M[6] * y + M[10] * z + M[14];
      }
      prims.push({ mi, pi, pr, P, Wp, n, idx, attrs, targets, changed: false });
    });
  }

  // ---- the size of the model, and points with broken numbers ----
  let lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity],
    brokenPts = 0;
  for (const p of prims) {
    p.bad = new Uint8Array(p.n);
    for (let v = 0; v < p.n; v++) {
      let ok = true;
      for (let c = 0; c < 3; c++) if (!Number.isFinite(p.P[v * 3 + c]) || !Number.isFinite(p.Wp[v * 3 + c])) ok = false;
      if (!ok) {
        p.bad[v] = 1;
        brokenPts++;
        continue;
      }
      for (let c = 0; c < 3; c++) {
        lo[c] = Math.min(lo[c], p.Wp[v * 3 + c]);
        hi[c] = Math.max(hi[c], p.Wp[v * 3 + c]);
      }
    }
  }
  const diag = Number.isFinite(lo[0]) ? Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1 : 1,
    tol = diag * 1e-6;

  // ---- points that are the same in every way (weld), and points at the same place (for how triangles join) ----
  const sameBytes = (p, v, w) => {
    for (const k in p.attrs) {
      const a = p.attrs[k], es = a.es;
      for (let i = 0; i < es; i++) if (a.u8[v * es + i] !== a.u8[w * es + i]) return false;
    }
    for (const t of p.targets)
      for (const k in t) {
        const a = t[k], es = a.es;
        for (let i = 0; i < es; i++) if (a.u8[v * es + i] !== a.u8[w * es + i]) return false;
      }
    return true;
  };
  const hashOf = (p, v) => {
    let h = 2166136261;
    const eat = a => {
      const es = a.es;
      for (let i = v * es, e = i + es; i < e; i++) h = Math.imul(h ^ a.u8[i], 16777619);
    };
    for (const k in p.attrs) eat(p.attrs[k]);
    for (const t of p.targets) for (const k in t) eat(t[k]);
    return h >>> 0;
  };
  const posId = new Map();
  let NP = 0,
    dupPts = 0;
  for (const p of prims) {
    p.rep = new Uint32Array(p.n);
    p.pid = new Int32Array(p.n).fill(-1);
    const byHash = new Map();
    for (let v = 0; v < p.n; v++) {
      p.rep[v] = v;
      if (p.bad[v]) continue;
      const q = Math.round(p.Wp[v * 3] / tol) + ',' + Math.round(p.Wp[v * 3 + 1] / tol) + ',' + Math.round(p.Wp[v * 3 + 2] / tol);
      let id = posId.get(q);
      if (id === undefined) posId.set(q, (id = NP++));
      p.pid[v] = id;
    }
    // only points some triangle uses count as duplicates
    const used = new Uint8Array(p.n);
    for (let k = 0; k < p.idx.length; k++) if (p.idx[k] < p.n) used[p.idx[k]] = 1;
    for (let v = 0; v < p.n; v++) {
      if (p.bad[v] || !used[v]) continue;
      const h = hashOf(p, v),
        list = byHash.get(h);
      if (!list) {
        byHash.set(h, [v]);
        continue;
      }
      const w = list.find(u => sameBytes(p, u, v));
      if (w === undefined) list.push(v);
      else {
        dupPts++;
        if (on('weld')) p.rep[v] = w;
      }
    }
  }

  // ---- triangles: broken, with no area, repeated ----
  let T = 0;
  for (const p of prims) T += p.idx.length / 3;
  const TP = new Int32Array(T), TV = new Uint32Array(T * 3), TQ = new Int32Array(T * 3), state = new Uint8Array(T); // state: 0 fine, 1 broken, 2 no area, 3 repeated
  let t = 0,
    brokenTris = 0,
    zeroTris = 0,
    repeatTris = 0;
  const repeated = new Set(),
    eps2 = (diag * 1e-7) ** 2;
  prims.forEach((p, k) => {
    p.t0 = t;
    for (let f = 0; f < p.idx.length; f += 3, t++) {
      TP[t] = k;
      let broken = false;
      for (let c = 0; c < 3; c++) {
        const v = p.idx[f + c];
        if (v >= p.n || p.bad[v]) {
          broken = true;
          TV[t * 3 + c] = 0;
          TQ[t * 3 + c] = -1;
        } else {
          TV[t * 3 + c] = p.rep[v];
          TQ[t * 3 + c] = p.pid[v];
        }
      }
      if (broken) {
        state[t] = 1;
        brokenTris++;
        continue;
      }
      const a = TQ[t * 3], b = TQ[t * 3 + 1], c = TQ[t * 3 + 2];
      const A = p.idx[f] * 3, B = p.idx[f + 1] * 3, C = p.idx[f + 2] * 3, W = p.Wp;
      const ux = W[B] - W[A], uy = W[B + 1] - W[A + 1], uz = W[B + 2] - W[A + 2], vx = W[C] - W[A], vy = W[C + 1] - W[A + 1], vz = W[C + 2] - W[A + 2];
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      if (a === b || b === c || a === c || cx * cx + cy * cy + cz * cz < eps2) {
        state[t] = 2;
        zeroTris++;
        continue;
      }
      // the same three corners in the same turn is a repeat; the other turn is the back of a two-sided card, and stays
      const m = Math.min(a, b, c),
        key = m === a ? a + ',' + b + ',' + c : m === b ? b + ',' + c + ',' + a : c + ',' + a + ',' + b;
      if (repeated.has(key)) {
        state[t] = 3;
        repeatTris++;
      } else repeated.add(key);
    }
  });
  const live = tt => state[tt] === 0;

  // ---- edges: how many triangles share each, and which ----
  const eIdx = new Map(),
    eCount = [],
    eT = [],
    eS = [],
    adj = new Int32Array(T * 3).fill(-1),
    same = new Uint8Array(T * 3);
  for (let tt = 0; tt < T; tt++) {
    if (!live(tt)) continue;
    for (let s = 0; s < 3; s++) {
      const a = TQ[tt * 3 + s], b = TQ[tt * 3 + ((s + 1) % 3)], key = a < b ? a * NP + b : b * NP + a;
      let e = eIdx.get(key);
      if (e === undefined) {
        eIdx.set(key, (e = eCount.length));
        eCount.push(0);
        eT.push(tt);
        eS.push(s);
      }
      if (++eCount[e] === 2) {
        const t1 = eT[e], s1 = eS[e], a1 = TQ[t1 * 3 + s1];
        adj[t1 * 3 + s1] = tt;
        adj[tt * 3 + s] = t1;
        same[t1 * 3 + s1] = same[tt * 3 + s] = a1 === a ? 1 : 0; // both run the edge the same way: one of them is turned
      } else if (eCount[e] === 3) {
        const t1 = eT[e], s1 = eS[e], t2 = adj[t1 * 3 + s1];
        adj[t1 * 3 + s1] = -1;
        if (t2 >= 0) for (let s2 = 0; s2 < 3; s2++) if (adj[t2 * 3 + s2] === t1) adj[t2 * 3 + s2] = -1;
      }
    }
  }
  let openEdges = 0,
    badEdges = 0;
  for (const c of eCount) {
    if (c === 1) openEdges++;
    else if (c >= 3) badEdges++;
  }

  // ---- pieces: triangles joined through shared points ----
  const par = new Int32Array(NP);
  for (let i = 0; i < NP; i++) par[i] = i;
  const find = x => {
    while (par[x] !== x) x = par[x] = par[par[x]];
    return x;
  };
  for (let tt = 0; tt < T; tt++)
    if (live(tt)) {
      const a = find(TQ[tt * 3]);
      for (let c = 1; c < 3; c++) {
        const b = find(TQ[tt * 3 + c]);
        if (a !== b) par[b] = a;
      }
    }
  const pieceOf = tt => find(TQ[tt * 3]);

  // ---- faces turned the wrong way: across each edge two triangles that share it run it opposite ways ----
  const flip = new Uint8Array(T),
    patch = new Int32Array(T).fill(-1);
  let patches = 0;
  if (on('wind') || !apply) {
    const q = new Int32Array(T);
    for (let s0 = 0; s0 < T; s0++) {
      if (!live(s0) || patch[s0] >= 0) continue;
      let h = 0,
        e = 0,
        flips = 0;
      q[e++] = s0;
      patch[s0] = patches;
      const members = [];
      while (h < e) {
        const tt = q[h++];
        members.push(tt);
        if (flip[tt]) flips++;
        for (let s = 0; s < 3; s++) {
          const u = adj[tt * 3 + s];
          if (u < 0 || patch[u] >= 0) continue;
          patch[u] = patches;
          flip[u] = flip[tt] ^ same[tt * 3 + s];
          q[e++] = u;
        }
      }
      if (flips * 2 > members.length) for (const tt of members) flip[tt] ^= 1; // the fewer are the turned ones
      patches++;
    }
    // a closed piece faces out: the volume it holds comes out positive
    const vol = new Map(),
      closed = new Map(),
      pPatch = new Map();
    for (let tt = 0; tt < T; tt++) {
      if (!live(tt)) continue;
      const pc = pieceOf(tt);
      if (!closed.has(pc)) closed.set(pc, true);
      for (let s = 0; s < 3; s++) {
        const a = TQ[tt * 3 + s], b = TQ[tt * 3 + ((s + 1) % 3)];
        if (eCount[eIdx.get(a < b ? a * NP + b : b * NP + a)] !== 2) closed.set(pc, false);
      }
      const pp = pPatch.get(pc);
      if (pp === undefined) pPatch.set(pc, patch[tt]);
      else if (pp !== patch[tt]) closed.set(pc, false);
      const p = prims[TP[tt]], f = (tt - p.t0) * 3, W = p.Wp;
      const A = p.idx[f] * 3, B = p.idx[f + (flip[tt] ? 2 : 1)] * 3, C = p.idx[f + (flip[tt] ? 1 : 2)] * 3;
      const v =
        W[A] * (W[B + 1] * W[C + 2] - W[B + 2] * W[C + 1]) -
        W[A + 1] * (W[B] * W[C + 2] - W[B + 2] * W[C]) +
        W[A + 2] * (W[B] * W[C + 1] - W[B + 1] * W[C]);
      vol.set(pc, (vol.get(pc) || 0) + v);
    }
    for (let tt = 0; tt < T; tt++) if (live(tt) && closed.get(pieceOf(tt)) && vol.get(pieceOf(tt)) < 0) flip[tt] ^= 1;
  }
  let flipped = 0;
  for (let tt = 0; tt < T; tt++) if (live(tt) && flip[tt]) flipped++;
  if (apply && !on('wind')) flip.fill(0);

  // ---- loose specks: a few triangles, small, and away from everything bigger ----
  const pieces = new Map();
  for (let tt = 0; tt < T; tt++) {
    if (!live(tt)) continue;
    const pc = pieceOf(tt);
    let r = pieces.get(pc);
    if (!r) pieces.set(pc, (r = { n: 0, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }));
    r.n++;
    const p = prims[TP[tt]], f = (tt - p.t0) * 3;
    for (let c = 0; c < 3; c++) {
      const v = p.idx[f + c] * 3;
      for (let d = 0; d < 3; d++) {
        r.lo[d] = Math.min(r.lo[d], p.Wp[v + d]);
        r.hi[d] = Math.max(r.hi[d], p.Wp[v + d]);
      }
    }
  }
  let liveTris = 0;
  for (const r of pieces.values()) liveTris += r.n;
  const size = r => Math.hypot(r.hi[0] - r.lo[0], r.hi[1] - r.lo[1], r.hi[2] - r.lo[2]);
  const small = [...pieces].filter(([, r]) => r.n < Math.max(1, liveTris * speckPct) && size(r) < diag * 0.02),
    smallSet = new Set(small.map(([pc]) => pc)),
    big = [...pieces].filter(([pc]) => !smallSet.has(pc)).map(([, r]) => r),
    specks = new Set();
  for (const [pc, r] of small) {
    const g = size(r) + tol;
    const near = big.some(b => [0, 1, 2].every(d => r.lo[d] - g <= b.hi[d] && r.hi[d] + g >= b.lo[d]));
    if (!near && big.length) specks.add(pc);
  }
  let speckTris = 0;
  for (const pc of specks) speckTris += pieces.get(pc).n;
  const dropped = tt => specks.has(pieceOf(tt)) && (on('specks') || !apply);

  // ---- holes: rings of open edges; small ones are closed with new triangles made from the points already there ----
  const fills = [];
  let holesFill = 0,
    holesOpen = 0;
  {
    const nextE = new Map(), // a point -> the edges a fill runs from it: [to, tri, corner of from, corner of to]
      multi = new Set();
    for (let tt = 0; tt < T; tt++) {
      if (!live(tt) || dropped(tt)) continue;
      for (let s = 0; s < 3; s++) {
        const a = TQ[tt * 3 + s], b = TQ[tt * 3 + ((s + 1) % 3)];
        if (eCount[eIdx.get(a < b ? a * NP + b : b * NP + a)] !== 1) continue;
        // the triangle runs from -> to (turned if it is flipped); a fill runs the other way
        let fc = s, tc = (s + 1) % 3;
        if (flip[tt]) [fc, tc] = [tc, fc];
        const from = TQ[tt * 3 + tc], to = TQ[tt * 3 + fc];
        if (nextE.has(from)) multi.add(from);
        else nextE.set(from, [to, tt, tc, fc]);
      }
    }
    const done = new Set();
    for (const [start] of nextE) {
      if (done.has(start)) continue;
      const ring = [];
      let v = start,
        ok = true;
      while (true) {
        if (done.has(v) || multi.has(v)) {
          ok = ok && v === start && ring.length >= 3;
          break;
        }
        const e = nextE.get(v);
        if (!e) {
          ok = false;
          break;
        }
        done.add(v);
        ring.push(e);
        v = e[0];
          if (ring.length > 100000) {
          ok = false;
          break;
        }
      }
      if (!ok || v !== start) {
        holesOpen++;
        continue;
      }
      const owner = TP[ring[0][1]],
        p = prims[owner];
      const P3 = ring.map(e => {
        const f = (e[1] - p.t0) * 3,
          lv = p.idx[f + e[2]];
        return [p.Wp[lv * 3], p.Wp[lv * 3 + 1], p.Wp[lv * 3 + 2]];
      });
      if (ring.some(e => TP[e[1]] !== owner) || ring.length > holeEdges) {
        holesOpen++;
        continue;
      }
      const tris = earClip(P3);
      if (!tris) {
        holesOpen++;
        continue;
      }
      holesFill++;
      const lv = ring.map(e => TV[e[1] * 3 + e[2]]);
      for (const [i, j, k] of tris) fills.push([owner, lv[i], lv[j], lv[k]]);
    }
  }

  // ---- normals: missing, or pointing into the model ----
  const finalTris = p => {
    const out = [],
      k = prims.indexOf(p);
    for (let tt = p.t0, e = p.t0 + p.idx.length / 3; tt < e; tt++) {
      if (state[tt] === 1) continue;
      if (state[tt] > 1 && on('clean')) continue;
      if (dropped(tt)) continue;
      const a = TV[tt * 3], b = TV[tt * 3 + 1], c = TV[tt * 3 + 2];
      out.push(flip[tt] ? [a, c, b] : [a, b, c]);
    }
    if (on('fill') || !apply) for (const f of fills) if (f[0] === k) out.push([f[1], f[2], f[3]]);
    return out;
  };
  let normalsMissing = 0,
    normalsTurned = 0;
  for (const p of prims) {
    const tris = finalTris(p),
      acc = new Float64Array(p.n * 3),
      mag = new Float64Array(p.n),
      P = p.P;
    for (const [a, b, c] of tris) {
      const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
      const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, m = Math.hypot(nx, ny, nz);
      for (const v of [a, b, c]) {
        acc[v * 3] += nx;
        acc[v * 3 + 1] += ny;
        acc[v * 3 + 2] += nz;
        mag[v] += m;
      }
    }
    p.tris = tris;
    const N = p.attrs.NORMAL;
    // no normals at all is not a fault: viewers draw such a part flat, and a low-poly model is often meant that way
    if (!N || N.comps !== 3) {
      normalsMissing++;
      continue;
    }
    const F = floats(N),
      used = new Uint8Array(p.n);
    for (const tr of tris) for (const v of tr) used[v] = 1;
    let any = false;
    for (let v = 0; v < p.n; v++) {
      if (!used[v]) continue;
      const m = Math.hypot(acc[v * 3], acc[v * 3 + 1], acc[v * 3 + 2]);
      if (!(m > mag[v] * 0.1)) continue; // the faces round it disagree (both sides of a card): leave it
      const d = F[v * 3] * acc[v * 3] + F[v * 3 + 1] * acc[v * 3 + 1] + F[v * 3 + 2] * acc[v * 3 + 2];
      const bad = !(Math.hypot(F[v * 3], F[v * 3 + 1], F[v * 3 + 2]) > 0.01) || d < 0;
      if (!bad) continue;
      normalsTurned++;
      any = true;
      for (let c = 0; c < 3; c++) F[v * 3 + c] = acc[v * 3 + c] / m;
    }
    if (any && (nMode === 'fix' || !apply)) p.newN = F;
  }
  // fewer triangles, before normals are worked out again for what is left
  if (apply && reduce < 1) for (const p of prims) p.tris = fold(p, Math.max(1, Math.round(p.tris.length * reduce)));
  // all normals worked out again, smooth: points at one place in a part share one normal, so UV seams do not show
  if (apply && nMode === 'smooth')
    for (const p of prims) {
      const P = p.P, byPos = new Map(), N = new Float64Array(p.n * 3);
      for (const [a, b, c] of p.tris) {
        const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
        const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
        const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        for (const v of [a, b, c]) {
          const k = p.pid[v];
          let s = byPos.get(k);
          if (!s) byPos.set(k, (s = [0, 0, 0]));
          s[0] += n[0];
          s[1] += n[1];
          s[2] += n[2];
        }
      }
      for (let v = 0; v < p.n; v++) {
        const s = byPos.get(p.pid[v]) || [0, 1, 0], m = Math.hypot(s[0], s[1], s[2]) || 1;
        for (let c = 0; c < 3; c++) N[v * 3 + c] = s[c] / m;
      }
      p.newN = N;
    }

  // ---- the edges to show: open (red) and shared by three or more (orange) ----
  const report = {
    parts: prims.length,
    skipped,
    points: prims.reduce((s, p) => s + p.n, 0),
    triangles: T,
    brokenPoints: brokenPts,
    brokenTriangles: brokenTris,
    duplicatePoints: dupPts,
    zeroAreaTriangles: zeroTris,
    repeatedTriangles: repeatTris,
    flippedFaces: flipped,
    openEdges,
    holesFillable: holesFill,
    holesLeftOpen: holesOpen,
    badEdges,
    specks: specks.size,
    speckTriangles: speckTris,
    normalsMissing,
    normalsTurned,
    size: diag
  };
  if (!apply) {
    const seg = (want, max) => {
      const out = [];
      for (let e = 0; e < eCount.length && out.length < max * 6; e++) {
        if (!want(eCount[e])) continue;
        const tt = eT[e], s = eS[e], p = prims[TP[tt]], f = (tt - p.t0) * 3;
        for (const c of [s, (s + 1) % 3]) {
          const v = p.idx[f + c] * 3;
          out.push(p.Wp[v], p.Wp[v + 1], p.Wp[v + 2]);
        }
      }
      return new Float32Array(out);
    };
    report.lines = { open: seg(c => c === 1, 200000), bad: seg(c => c >= 3, 200000) };
    return report;
  }

  // ---- write the parts that changed ----
  const fixed = {
    brokenPoints: brokenPts,
    brokenTriangles: brokenTris,
    duplicatePoints: on('weld') ? dupPts : 0,
    zeroAreaTriangles: on('clean') ? zeroTris : 0,
    repeatedTriangles: on('clean') ? repeatTris : 0,
    flippedFaces: on('wind') ? flipped : 0,
    holesFilled: on('fill') ? holesFill : 0,
    holesLeftOpen: holesOpen,
    badEdges,
    specks: on('specks') ? specks.size : 0,
    speckTriangles: on('specks') ? speckTris : 0,
    normalsTurned: nMode === 'fix' ? normalsTurned : 0,
    normals: nMode,
    reduced: reduce < 1,
    trianglesBefore: 0,
    trianglesAfter: 0,
    partsWritten: 0
  };
  const chunks = [];
  let off = (bin.length + 3) & ~3;
  const put = (u8, target, stride) => {
    const bv = { buffer: 0, byteOffset: off, byteLength: u8.length };
    if (target) bv.target = target;
    if (stride) bv.byteStride = stride;
    chunks.push([off, u8]);
    off = (off + u8.length + 3) & ~3;
    return J.bufferViews.push(bv) - 1;
  };
  // an attribute written again for the points that stay, each element on a 4-byte step as vertex data must be
  const writeAttr = (d, keep, name) => {
    const st = (d.es + 3) & ~3,
      out = new Uint8Array(keep.length * st);
    keep.forEach((v, i) => out.set(d.u8.subarray(v * d.es, v * d.es + d.es), i * st));
    const acc = { bufferView: put(out, 34962, st !== d.es ? st : 0), componentType: d.ct, count: keep.length, type: d.type };
    if (d.normalized) acc.normalized = true;
    if (name === 'POSITION') {
      const dv = new DataView(out.buffer), cb = CB[d.ct], mn = new Array(d.comps).fill(Infinity), mx = new Array(d.comps).fill(-Infinity);
      for (let i = 0; i < keep.length; i++)
        for (let c = 0; c < d.comps; c++) {
          const x = readNum(dv, i * st + c * cb, d.ct);
          mn[c] = Math.min(mn[c], x);
          mx[c] = Math.max(mx[c], x);
        }
      acc.min = keep.length ? mn : new Array(d.comps).fill(0);
      acc.max = keep.length ? mx : new Array(d.comps).fill(0);
    }
    return J.accessors.push(acc) - 1;
  };
  const encodeN = (d, F) => {
    const out = new Uint8Array(d.u8),
      dv = new DataView(out.buffer),
      cb = CB[d.ct],
      n = out.length / d.es;
    for (let v = 0; v < n; v++)
      for (let c = 0; c < 3; c++) {
        const x = F[v * 3 + c], o = v * d.es + c * cb;
        if (d.ct === 5126) dv.setFloat32(o, x, true);
        else if (d.ct === 5120) dv.setInt8(o, Math.round(Math.max(-1, Math.min(1, x)) * 127));
        else if (d.ct === 5122) dv.setInt16(o, Math.round(Math.max(-1, Math.min(1, x)) * 32767), true);
        else return null;
      }
    return Object.assign({}, d, { u8: out });
  };
  for (const p of prims) fixed.trianglesAfter += p.tris.length;
  fixed.trianglesBefore = T;
  prims.forEach(p => {
    const old = p.idx.length / 3;
    let changed = p.tris.length !== old || !!p.newN || nMode === 'flat';
    if (!changed)
      for (let i = 0; i < old && !changed; i++) {
        const tr = p.tris[i];
        if (tr[0] !== p.idx[i * 3] || tr[1] !== p.idx[i * 3 + 1] || tr[2] !== p.idx[i * 3 + 2]) changed = true;
      }
    if (!changed) return;
    fixed.partsWritten++;
    if (!p.tris.length) return (p.gone = true); // nothing left of it: the part goes
    let keep = [],
      map = new Int32Array(p.n).fill(-1);
    if (nMode === 'flat') {
      // every corner its own point, and every point the normal of its triangle
      const F = new Float64Array(p.tris.length * 9), P = p.P;
      p.tris = p.tris.map(([a, b, c], i) => {
        const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
        const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, m = Math.hypot(nx, ny, nz) || 1;
        for (let k = 0; k < 3; k++) F.set([nx / m, ny / m, nz / m], (i * 3 + k) * 3);
        keep.push(a, b, c);
        return [i * 3, i * 3 + 1, i * 3 + 2];
      });
      map = null;
      p.newN = F;
    } else {
      const used = new Uint8Array(p.n);
      for (const tr of p.tris) for (const v of tr) used[v] = 1;
      for (let v = 0; v < p.n; v++) if (used[v]) map[v] = keep.push(v) - 1;
    }
    const attrs = Object.assign({}, p.attrs);
    let ownN = null; // normals already one for each point written (flat)
    if (p.newN) {
      const N = p.attrs.NORMAL,
        enc = N && N.comps === 3 && nMode !== 'flat' ? encodeN(N, p.newN) : null;
      if (enc) attrs.NORMAL = enc;
      else {
        const f = new Float32Array(p.newN),
          u8 = new Uint8Array(f.buffer);
        attrs.NORMAL = { u8, es: 12, comps: 3, ct: 5126, normalized: false, type: 'VEC3' };
        if (nMode === 'flat') ownN = attrs.NORMAL;
      }
    }
    const pr = p.pr,
      seq = ownN ? keep.map((v, i) => i) : null;
    for (const name in attrs) pr.attributes[name] = writeAttr(attrs[name], ownN && name === 'NORMAL' ? seq : keep, name);
    if (pr.targets) pr.targets = p.targets.map(t => {
      const o = {};
      for (const name in t) o[name] = writeAttr(t[name], keep, name);
      return o;
    });
    const n = p.tris.length * 3,
      big32 = keep.length > 65535,
      ix = big32 ? new Uint32Array(n) : new Uint16Array(n);
    p.tris.forEach((tr, i) => {
      ix[i * 3] = map ? map[tr[0]] : tr[0];
      ix[i * 3 + 1] = map ? map[tr[1]] : tr[1];
      ix[i * 3 + 2] = map ? map[tr[2]] : tr[2];
    });
    pr.indices = J.accessors.push({ bufferView: put(new Uint8Array(ix.buffer), 34963), componentType: big32 ? 5125 : 5123, count: n, type: 'SCALAR' }) - 1;
  });
  // parts with nothing left go, and so do meshes with no parts left (and what pointed at them)
  if (prims.some(p => p.gone)) {
    const goneP = new Set(prims.filter(p => p.gone).map(p => p.pr));
    for (const m of J.meshes) m.primitives = m.primitives.filter(pr => !goneP.has(pr));
    const mMap = new Map(),
      meshes = J.meshes.filter((m, i) => m.primitives.length && (mMap.set(i, mMap.size), true));
    for (const nd of J.nodes || []) {
      if (nd.mesh === undefined) continue;
      if (mMap.has(nd.mesh)) nd.mesh = mMap.get(nd.mesh);
      else {
        delete nd.mesh;
        delete nd.skin;
        delete nd.weights;
      }
    }
    J.meshes = meshes;
    if (!meshes.length) delete J.meshes;
  }
  const nb = new Uint8Array(off);
  nb.set(bin, 0);
  for (const [o, u8] of chunks) nb.set(u8, o);
  if (J.buffers && J.buffers[0]) J.buffers[0].byteLength = nb.length;
  return { J, bin: fixed.partsWritten ? dropUnused(J, nb) : nb, fixed, report };
}

// the data no part of the file points at any more is left out (unless the file uses an extension that may point at
// data in its own way)
function dropUnused(J, bin) {
  const known = /^(KHR_materials_|KHR_texture_transform$|KHR_lights_punctual$|KHR_mesh_quantization$|EXT_texture_webp$|KHR_xmp)/;
  if ((J.extensionsUsed || []).some(x => !known.test(x)) || (J.buffers || []).length !== 1) return bin;
  const usedA = new Set(),
    add = i => Number.isInteger(i) && usedA.add(i);
  for (const m of J.meshes || [])
    for (const pr of m.primitives || []) {
      Object.values(pr.attributes || {}).forEach(add);
      add(pr.indices);
      for (const t of pr.targets || []) Object.values(t).forEach(add);
    }
  for (const sk of J.skins || []) add(sk.inverseBindMatrices);
  for (const a of J.animations || []) for (const sm of a.samplers || []) (add(sm.input), add(sm.output));
  const aMap = new Map();
  J.accessors = (J.accessors || []).filter((a, i) => usedA.has(i) && (aMap.set(i, aMap.size), true));
  const A = i => aMap.get(i);
  for (const m of J.meshes || [])
    for (const pr of m.primitives || []) {
      for (const k in pr.attributes || {}) pr.attributes[k] = A(pr.attributes[k]);
      if (pr.indices !== undefined) pr.indices = A(pr.indices);
      for (const t of pr.targets || []) for (const k in t) t[k] = A(t[k]);
    }
  for (const sk of J.skins || []) if (sk.inverseBindMatrices !== undefined) sk.inverseBindMatrices = A(sk.inverseBindMatrices);
  for (const a of J.animations || []) for (const sm of a.samplers || []) (sm.input = A(sm.input), sm.output = A(sm.output));
  const usedV = new Set(),
    addV = i => Number.isInteger(i) && usedV.add(i);
  for (const a of J.accessors) {
    addV(a.bufferView);
    if (a.sparse) (addV(a.sparse.indices.bufferView), addV(a.sparse.values.bufferView));
  }
  for (const im of J.images || []) addV(im.bufferView);
  const vMap = new Map(),
    views = (J.bufferViews || []).filter((v, i) => usedV.has(i) && (vMap.set(i, vMap.size), true)),
    V = i => vMap.get(i);
  for (const a of J.accessors) {
    if (a.bufferView !== undefined) a.bufferView = V(a.bufferView);
    if (a.sparse) (a.sparse.indices.bufferView = V(a.sparse.indices.bufferView), a.sparse.values.bufferView = V(a.sparse.values.bufferView));
  }
  for (const im of J.images || []) if (im.bufferView !== undefined) im.bufferView = V(im.bufferView);
  let off = 0;
  const at = views.map(v => {
    off = (off + 3) & ~3;
    const o = off;
    off += v.byteLength;
    return o;
  });
  const nb = new Uint8Array((off + 3) & ~3);
  views.forEach((v, i) => {
    nb.set(bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength), at[i]);
    v.byteOffset = at[i];
  });
  J.bufferViews = views;
  J.buffers[0].byteLength = nb.length;
  return nb;
}

// Fewer triangles: an edge is folded by moving one of its ends onto the other, cheapest first (by how far the
// surface moves, the planes of the triangles round each point added up). Only points with one set of values (not
// on a UV seam or hard edge) and not on an open or shared edge are moved, so no point is made up and every point
// left keeps all it had. A fold that would turn a triangle over or join two surfaces is not made.
function fold(p, want) {
  const tris = p.tris.map(t => t.slice()),
    P = p.P;
  let alive = tris.length;
  if (alive <= want) return tris;
  // points at one place are one corner (g); a corner with more than one point is a seam
  const gOf = new Map(),
    g = new Int32Array(p.n).fill(-1),
    pts = [];
  for (const t of tris)
    for (const v of t) {
      if (g[v] >= 0) continue;
      let k = gOf.get(p.pid[v]);
      if (k === undefined) gOf.set(p.pid[v], (k = pts.length)), pts.push([]);
      g[v] = k;
      pts[k].push(v);
    }
  const G = pts.length,
    triOf = Array.from({ length: G }, () => []),
    dead = new Uint8Array(tris.length),
    gone = new Uint8Array(G),
    ver = new Int32Array(G),
    lock = new Uint8Array(G),
    Q = new Float64Array(G * 10),
    pos = k => pts[k][0];
  const edges = new Map();
  tris.forEach((t, i) => {
    for (let s = 0; s < 3; s++) {
      const a = g[t[s]], b = g[t[(s + 1) % 3]], key = a < b ? a * G + b : b * G + a;
      edges.set(key, (edges.get(key) || 0) + 1);
    }
    for (const v of t) triOf[g[v]].push(i);
    // the triangle's plane, by its area, into each corner's sum
    const [a, b, c] = t, ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const m = Math.hypot(nx, ny, nz);
    if (!(m > 0)) return;
    const w = m / 2;
    nx /= m;
    ny /= m;
    nz /= m;
    const d = -(nx * P[a * 3] + ny * P[a * 3 + 1] + nz * P[a * 3 + 2]),
      q = [nx * nx, nx * ny, nx * nz, nx * d, ny * ny, ny * nz, ny * d, nz * nz, nz * d, d * d];
    for (const v of t) for (let k = 0; k < 10; k++) Q[g[v] * 10 + k] += q[k] * w;
  });
  for (const [key, n] of edges)
    if (n !== 2) {
      lock[Math.floor(key / G)] = 1;
      lock[key % G] = 1;
    }
  for (let k = 0; k < G; k++) if (pts[k].length > 1) lock[k] = 1;
  const cost = (u, v) => {
    const q = Q.subarray(u * 10, u * 10 + 10), r = Q.subarray(v * 10, v * 10 + 10), i = pos(v) * 3;
    const x = P[i], y = P[i + 1], z = P[i + 2], A = k => q[k] + r[k];
    return A(0) * x * x + 2 * A(1) * x * y + 2 * A(2) * x * z + 2 * A(3) * x + A(4) * y * y + 2 * A(5) * y * z + 2 * A(6) * y + A(7) * z * z + 2 * A(8) * z + A(9);
  };
  // a heap of folds: [cost, from, to, from's version, to's version]
  const H = [];
  const push = (u, v) => {
    if (lock[u] || gone[u] || gone[v] || u === v) return;
    H.push([cost(u, v), u, v, ver[u], ver[v]]);
    let i = H.length - 1;
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (H[j][0] <= H[i][0]) break;
      [H[i], H[j]] = [H[j], H[i]];
      i = j;
    }
  };
  const pop = () => {
    const top = H[0], last = H.pop();
    if (H.length) {
      H[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < H.length && H[l][0] < H[m][0]) m = l;
        if (r < H.length && H[r][0] < H[m][0]) m = r;
        if (m === i) break;
        [H[i], H[m]] = [H[m], H[i]];
        i = m;
      }
    }
    return top;
  };
  const around = u => {
    const out = new Set();
    for (const i of triOf[u]) if (!dead[i]) for (const v of tris[i]) if (g[v] !== u) out.add(g[v]);
    return out;
  };
  for (const [key] of edges) {
    const a = Math.floor(key / G), b = key % G;
    push(a, b);
    push(b, a);
  }
  const nrm = (a, b, c) => {
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  };
  while (alive > want && H.length) {
    const [, u, v, vu, vv] = pop();
    if (gone[u] || gone[v] || ver[u] !== vu || ver[v] !== vv) continue;
    const nu = around(u);
    if (!nu.has(v)) continue;
    // the two surfaces meet only along the edge: the corners next to both are the two across it
    const nv = around(v);
    let common = 0;
    for (const w of nu) if (nv.has(w)) common++;
    if (common !== 2) continue;
    // the point the triangles round u will use at v: the one in a triangle on the edge
    let pv = -1;
    for (const i of triOf[u]) if (!dead[i] && tris[i].some(x => g[x] === v)) pv = tris[i].find(x => g[x] === v);
    if (pv < 0) continue;
    // no triangle may turn over
    let ok = true;
    for (const i of triOf[u]) {
      if (dead[i] || tris[i].some(x => g[x] === v)) continue;
      const t = tris[i], o = nrm(t[0], t[1], t[2]), n2 = t.map(x => (g[x] === u ? pv : x)), n = nrm(n2[0], n2[1], n2[2]);
      // nor become a sliver: its area against its longest edge, so no corner closes up to a line
      const len2 = (x, y) => (P[x * 3] - P[y * 3]) ** 2 + (P[x * 3 + 1] - P[y * 3 + 1]) ** 2 + (P[x * 3 + 2] - P[y * 3 + 2]) ** 2,
        e2 = Math.max(len2(n2[0], n2[1]), len2(n2[1], n2[2]), len2(n2[2], n2[0]));
      if (o[0] * n[0] + o[1] * n[1] + o[2] * n[2] <= 0.2 * Math.hypot(...o) * Math.hypot(...n) || Math.hypot(...n) < 0.05 * e2) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    for (const i of triOf[u]) {
      if (dead[i]) continue;
      if (tris[i].some(x => g[x] === v)) {
        dead[i] = 1;
        alive--;
        continue;
      }
      tris[i] = tris[i].map(x => (g[x] === u ? pv : x));
      triOf[v].push(i);
    }
    gone[u] = 1;
    for (let k = 0; k < 10; k++) Q[v * 10 + k] += Q[u * 10 + k];
    ver[v]++;
    for (const w of around(v)) {
      push(v, w);
      push(w, v);
    }
  }
  return tris.filter((t, i) => !dead[i]);
}

// a ring of points in space, cut into triangles that keep its turn; null if it folds over itself
function earClip(P3) {
  const n = P3.length;
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < n; i++) {
    const a = P3[i], b = P3[(i + 1) % n];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const m = Math.hypot(nx, ny, nz);
  if (!(m > 0)) return null;
  nx /= m;
  ny /= m;
  nz /= m;
  // two directions across the ring's plane, so it turns counter-clockwise in them
  let ux = Math.abs(nx) < 0.9 ? 1 : 0, uy = ux ? 0 : 1, uz = 0;
  const d = ux * nx + uy * ny + uz * nz;
  ux -= d * nx;
  uy -= d * ny;
  uz -= d * nz;
  const um = Math.hypot(ux, uy, uz);
  ux /= um;
  uy /= um;
  uz /= um;
  const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;
  const X = P3.map(p => p[0] * ux + p[1] * uy + p[2] * uz),
    Y = P3.map(p => p[0] * vx + p[1] * vy + p[2] * vz);
  const cross = (a, b, c) => (X[b] - X[a]) * (Y[c] - Y[a]) - (Y[b] - Y[a]) * (X[c] - X[a]);
  const inside = (p, a, b, c) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
  const ring = [...Array(n).keys()],
    out = [];
  let guard = n * n + 10;
  while (ring.length > 3 && guard-- > 0) {
    let cut = false;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[(i + ring.length - 1) % ring.length], b = ring[i], c = ring[(i + 1) % ring.length];
      if (cross(a, b, c) <= 0) continue;
      let ear = true;
      for (const p of ring) if (p !== a && p !== b && p !== c && inside(p, a, b, c)) {
        ear = false;
        break;
      }
      if (!ear) continue;
      out.push([a, b, c]);
      ring.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) return null;
  }
  if (ring.length === 3) {
    if (cross(ring[0], ring[1], ring[2]) <= 0) return null;
    out.push(ring);
  }
  return out;
}
