// Reads the shape of a model that has no skeleton and proposes one. Points in, joints out: no drawing, no model files.
// Axes as glTF has them: +Y up, +Z the creature's front, +X its left. The points should cover the surface evenly.
//   readShape(pts, rootName, { type }) -> { type, kind, joints: [{ name, parent, at: [x, y, z], role }], notes: [] }
// type: 'auto' (decide from the shape), 'legs', 'upright', 'wings', 'float', 'wheels', 'long'.
// Roles the editor and the movement code know: none, chain, dangle, foot, leg (top of a walking leg), wheel, wing,
// hover (a body that bobs in the air), slither (a link of a body that waves along its length).
export function readShape(pts, rootName, opt = {}) {
  const want = opt.type || 'auto',
    n = (pts.length / 3) | 0,
    notes = [];
  if (n < 30) return null;
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = pts[i * 3],
      y = pts[i * 3 + 1],
      z = pts[i * 3 + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  const H = y1 - y0,
    L = z1 - z0,
    Wb = x1 - x0,
    big = Math.max(Wb, H, L);
  if (!(big > 0) || !isFinite(big)) return null;
  // the body's own middle and width, not the box's: a tail curled to one side would pull the box off the body
  const xs = new Float32Array(n);
  for (let i = 0; i < n; i++) xs[i] = pts[i * 3];
  xs.sort();
  const mid = xs[n >> 1],
    W = Math.max(xs[Math.floor(n * 0.97)] - xs[Math.floor(n * 0.03)], big * 0.02);
  const cell = big * 0.03,
    band = y0 + H * 0.05;
  const r5 = v => Math.round(v * 1e5) / 1e5;
  const J = [];
  const add = (name, parent, p, role) => {
    J.push({ name, parent, at: [r5(p[0]), r5(p[1]), r5(p[2])], role: role || 'none' });
    return name;
  };
  const dbg = {};
  const done = (type, kind) =>
    opt.debug ? { type, kind, joints: J, notes, debug: dbg } : { type, kind, joints: J, notes };

  // ---- measuring tools ----
  // the middle of the body at a place along an axis: all points of a thin slice there
  const slice = (ax, at, half, keep) => {
    let sx = 0,
      sy = 0,
      sz = 0,
      c = 0,
      lo = Infinity,
      hi = -Infinity,
      wl = Infinity,
      wh = -Infinity,
      fl = Infinity,
      fh = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = pts[i * 3],
        y = pts[i * 3 + 1],
        z = pts[i * 3 + 2];
      if (Math.abs((ax === 1 ? y : ax === 0 ? x : z) - at) > half || (keep && !keep(x, y, z))) continue;
      sx += x;
      sy += y;
      sz += z;
      c++;
      if (y < lo) lo = y;
      if (y > hi) hi = y;
      if (x < wl) wl = x;
      if (x > wh) wh = x;
      if (z < fl) fl = z;
      if (z > fh) fh = z;
    }
    return c ? { x: sx / c, y: sy / c, z: sz / c, lo, hi, wl, wh, fl, fh, c } : null;
  };
  // the points inside an upright tube: their middle and how many
  const tube = (cx, cz, rad, ylo, yhi) => {
    let sx = 0,
      sy = 0,
      sz = 0,
      c = 0;
    const r2 = rad * rad;
    for (let i = 0; i < n; i++) {
      const y = pts[i * 3 + 1];
      if (y < ylo || y > yhi) continue;
      const dx = pts[i * 3] - cx,
        dz = pts[i * 3 + 2] - cz;
      if (dx * dx + dz * dz > r2) continue;
      sx += pts[i * 3];
      sy += y;
      sz += pts[i * 3 + 2];
      c++;
    }
    return c ? { x: sx / c, y: sy / c, z: sz / c, c } : null;
  };
  // how far the trunk reaches to each side: outward from the middle, the surface thins out where only limbs are left
  const xr = Math.max(mid - x0, x1 - mid) + 1e-9,
    NB = 36,
    den = new Float32Array(NB);
  for (let i = 0; i < n; i++) den[Math.min(NB - 1, Math.floor((Math.abs(pts[i * 3] - mid) / xr) * NB))]++;
  let hw = xr;
  {
    let pk = 0;
    for (let b = 0; b < NB; b++) {
      const v = (den[b] + (den[b + 1] || 0)) / (b + 1 < NB ? 2 : 1);
      if (v > pk) pk = v;
      else if (b > 1 && v < pk * 0.3) {
        hw = (b / NB) * xr;
        break;
      }
    }
  }
  {
    // and where its cross-section collapses: a wing is thin one way, an arm both ways, however much surface it has
    const ys = [],
      zs = [];
    for (let b = 0; b < NB; b++) {
      ys.push([]);
      zs.push([]);
    }
    for (let i = 0; i < n; i++) {
      const b = Math.min(NB - 1, Math.floor((Math.abs(pts[i * 3] - mid) / xr) * NB));
      ys[b].push(pts[i * 3 + 1]);
      zs[b].push(pts[i * 3 + 2]);
    }
    const span = a =>
      a.length < 8 ? 0 : (a.sort((p, q) => p - q), a[Math.floor(a.length * 0.95)] - a[Math.floor(a.length * 0.05)]);
    let pk = 0;
    for (let b = 0; b < NB; b++) {
      const v = span(ys[b]) * span(zs[b]);
      if (v > pk) pk = v;
      else if (b > 1 && v < pk * 0.3) {
        hw = Math.min(hw, (b / NB) * xr);
        break;
      }
    }
  }
  hw = Math.max(hw, big * 0.02);
  // the trunk from back to front: the same reading along the body, over the strip down its middle
  const strip = [];
  for (let i = 0; i < n; i++)
    if (Math.abs(pts[i * 3] - mid) < hw * 0.6 && pts[i * 3 + 1] > band) strip.push(pts[i * 3 + 2]);
  strip.sort((a, b) => a - b);
  const zs0 = strip.length ? strip[Math.floor(strip.length * 0.01)] : z0,
    zs1 = strip.length ? strip[Math.floor(strip.length * 0.99)] : z1;
  let zT0 = zs0,
    zT1 = zs1;
  if (strip.length > 60) {
    const NZ = 30,
      zd = new Float32Array(NZ),
      zr = zs1 - zs0 + 1e-9;
    for (const z of strip) if (z >= zs0 && z <= zs1) zd[Math.min(NZ - 1, Math.floor(((z - zs0) / zr) * NZ))]++;
    let pb = 0;
    for (let b = 1; b < NZ; b++) if (zd[b] > zd[pb]) pb = b;
    let a = pb,
      c = pb;
    while (a > 0 && zd[a - 1] >= zd[pb] * 0.3) a--;
    while (c < NZ - 1 && zd[c + 1] >= zd[pb] * 0.3) c++;
    zT0 = zs0 + (a / NZ) * zr;
    zT1 = zs0 + ((c + 1) / NZ) * zr;
  }

  // ---- where it touches the floor ----
  const G = new Map(),
    key = (i, j) => i * 4096 + j;
  for (let i = 0; i < n; i++) {
    if (pts[i * 3 + 1] > band) continue;
    const k = key(Math.floor((pts[i * 3] - x0) / cell), Math.floor((pts[i * 3 + 2] - z0) / cell));
    const g = G.get(k) || [0, 0, 0];
    g[0] += pts[i * 3];
    g[1] += pts[i * 3 + 2];
    g[2]++;
    G.set(k, g);
  }
  const seen = new Set(),
    groups = [];
  for (const k of G.keys()) {
    if (seen.has(k)) continue;
    const st = [k],
      g = { x: 0, z: 0, c: 0, xl: Infinity, xh: -Infinity, zl: Infinity, zh: -Infinity };
    seen.add(k);
    while (st.length) {
      const q = st.pop(),
        v = G.get(q),
        ci = Math.floor(q / 4096),
        cj = q % 4096,
        px = v[0] / v[2],
        pz = v[1] / v[2];
      g.x += v[0];
      g.z += v[1];
      g.c += v[2];
      g.xl = Math.min(g.xl, px);
      g.xh = Math.max(g.xh, px);
      g.zl = Math.min(g.zl, pz);
      g.zh = Math.max(g.zh, pz);
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++) {
          const k2 = key(ci + a, cj + b);
          if (G.has(k2) && !seen.has(k2)) {
            seen.add(k2);
            st.push(k2);
          }
        }
    }
    g.x /= g.c;
    g.z /= g.c;
    groups.push(g);
  }
  const most = Math.max(1, ...groups.map(g => g.c));
  const touch = groups.filter(g => g.c >= Math.max(3, most * 0.08));
  // a wheel shows a circle from the side, standing on the floor, and is thinner than it is tall
  const wheelAt = g => {
    const hx = (g.xh - g.xl) / 2 + cell * 0.7,
      P = [];
    for (let i = 0; i < n; i++) {
      if (Math.abs(pts[i * 3] - g.x) > hx) continue;
      const dz = pts[i * 3 + 2] - g.z,
        y = pts[i * 3 + 1] - y0;
      if (Math.abs(dz) < big * 0.4 && y < big * 0.8) P.push(dz, y);
    }
    if (P.length < 80) return null;
    const run = (yy, dy) => {
      const zs = [];
      for (let i = 0; i < P.length; i += 2) if (Math.abs(P[i + 1] - yy) < dy) zs.push(P[i]);
      if (zs.length < 2) return null;
      zs.sort((a, b) => a - b);
      let m = 0;
      for (let i = 1; i < zs.length; i++) if (Math.abs(zs[i]) < Math.abs(zs[m])) m = i;
      if (Math.abs(zs[m]) > cell * 2) return null;
      let a = m,
        b = m;
      while (a > 0 && zs[a] - zs[a - 1] < cell * 1.2) a--;
      while (b < zs.length - 1 && zs[b + 1] - zs[b] < cell * 1.2) b++;
      return [zs[a], zs[b]];
    };
    // try circles standing on the floor here, small to large: a wheel's rim is there most of the way round, and
    // there is little just outside it below the axle
    let best = null;
    const half0 = Math.max((g.zh - g.zl) / 2, cell * 0.5),
      NA = 24;
    for (let r = Math.max(half0 * 0.9, big * 0.035); r <= big * 0.55; r *= 1.09) {
      for (const cf of [0, -0.15, 0.15, -0.3, 0.3]) {
        const c = cf * r,
          bins = new Uint8Array(NA);
        let rim = 0,
          out = 0,
          ins = 0;
        for (let i = 0; i < P.length; i += 2) {
          const dz = P[i] - c,
            dy = P[i + 1] - r,
            d = Math.hypot(dz, dy);
          if (d > r * 1.32) continue;
          if (d >= r * 0.86 && d <= r * 1.07) {
            rim++;
            bins[Math.min(NA - 1, Math.floor(((Math.atan2(dy, dz) + Math.PI) / (2 * Math.PI)) * NA))] = 1;
          } else if (d > r * 1.12 && dy < r * 0.15) out++;
          else if (d < r * 0.86) ins++;
        }
        let cover = 0;
        for (let k = 0; k < NA; k++) cover += bins[k];
        if (opt.debug && (!g.near || cover - (out / rim) * 10 > g.near[1] - g.near[2] * 10))
          g.near = [r, cover, out / (rim || 1), rim, ins];
        if (rim < 40 || cover < NA * 0.8 || out > rim * 0.12) continue;
        const score = cover / NA - out / rim;
        if (!best || score > best.score + 0.02) best = { r, c, score };
      }
    }
    if (!best) return null;
    // the search above moves in coarse steps: now fit the circle to the rim itself, in a band that narrows each
    // time, so the bone sits on the axle and the whole wheel lies inside the circle
    let r = best.r,
      c = best.c,
      cy = best.r;
    for (const band of [0.2, 0.13, 0.08, 0.05, ...new Array(16).fill(0.03)]) {
      let k = 0,
        sz = 0,
        sy = 0,
        sw = 0,
        szz = 0,
        syy = 0,
        szy = 0,
        szw = 0,
        syw = 0;
      for (let i = 0; i < P.length; i += 2) {
        const d = Math.hypot(P[i] - c, P[i + 1] - cy);
        if (d < r * (1 - band) || d > r * (1 + band)) continue;
        const z = P[i] - c,
          y = P[i + 1] - cy,
          w = z * z + y * y;
        k++;
        sz += z;
        sy += y;
        sw += w;
        szz += z * z;
        syy += y * y;
        szy += z * y;
        szw += z * w;
        syw += y * w;
      }
      if (k < 40) break;
      const a11 = szz - (sz * sz) / k,
        a12 = szy - (sz * sy) / k,
        a22 = syy - (sy * sy) / k,
        b1 = (szw - (sz * sw) / k) / 2,
        b2 = (syw - (sy * sw) / k) / 2,
        det = a11 * a22 - a12 * a12;
      if (!(Math.abs(det) > 1e-12)) break;
      const uz = (b1 * a22 - b2 * a12) / det,
        uy = (a11 * b2 - a12 * b1) / det,
        nr = Math.sqrt(Math.max(0, uz * uz + uy * uy + (sw - 2 * uz * sz - 2 * uy * sy) / k));
      // a fit that runs off is a fit to something else: keep what the search found
      if (!(Math.hypot(c + uz - best.c, cy + uy - best.r) < best.r * 0.3 && nr > best.r * 0.7 && nr < best.r * 1.3)) {
        r = best.r;
        c = best.c;
        cy = best.r;
        break;
      }
      c += uz;
      cy += uy;
      r = nr;
      if (band < 0.04 && Math.hypot(uz, uy) < r * 0.002) break;
    }
    // its thickness: the reach to each side of the points inside the circle
    const wx = [];
    for (let i = 0; i < n; i++) {
      const dz = pts[i * 3 + 2] - g.z - c,
        y = pts[i * 3 + 1] - y0,
        dx = pts[i * 3] - g.x;
      if (Math.abs(dx) < r * 1.6 && Math.hypot(dz, y - cy) <= r * 1.05) wx.push(dx);
    }
    wx.sort((a, b) => a - b);
    const thick = wx.length ? wx[Math.floor(wx.length * 0.95)] - wx[Math.floor(wx.length * 0.05)] : 0;
    return { r, y: cy, z: g.z + c, x: g.x, thick };
  };
  // how far a thing standing on the floor rises as its own thin column before it joins something bigger
  const rise = g => {
    const rad = Math.max((g.xh - g.xl) / 2, (g.zh - g.zl) / 2) + cell * 1.1,
      step = Math.max(H * 0.04, cell * 0.8),
      path = [];
    let cx = g.x,
      cz = g.z;
    for (let y = y0 + step * 0.5; y < y1; y += step) {
      const a = tube(cx, cz, rad, y - step / 2, y + step / 2);
      if (!a) break;
      const b = tube(cx, cz, rad * 2.6, y - step / 2, y + step / 2);
      if (b.c > a.c * 2.4 && path.length > 0) break;
      cx = a.x;
      cz = a.z;
      path.push([a.x, y, a.z]);
    }
    return { h: path.length * step, path, rad };
  };
  for (const g of touch) {
    g.side =
      Math.abs(g.x - mid) > W * 0.07 && !(g.xl < mid - W * 0.05 && g.xh > mid + W * 0.05) ? (g.x > mid ? 1 : -1) : 0;
    g.wheel = wheelAt(g);
    g.rise = rise(g);
    g.wide = (g.side === 0 && g.xh - g.xl > W * 0.45) || g.zh - g.zl > Math.max(L * 0.45, big * 0.3);
  }
  dbg.box = [Wb, H, L];
  dbg.hw = hw;
  dbg.W = W;
  dbg.trunk = [zT0, zT1, zs0, zs1];
  dbg.touch = touch.map(g => ({
    x: g.x - mid,
    z: g.z,
    c: g.c,
    side: g.side,
    sx: g.xh - g.xl,
    sz: g.zh - g.zl,
    wheel: g.wheel,
    why: g.why,
    near: g.near,
    rise: g.rise.h,
    wide: g.wide
  }));
  dbg.small = groups.filter(g => !touch.includes(g)).map(g => [g.x - mid, g.z, g.c]);
  // one thing on the floor that rolls is a ball; a paw is as thick as it is round, a wheel is not
  const wheels = touch.filter(g => g.wheel && (g.wheel.thick <= g.wheel.r * 1.85 || touch.length === 1));
  const isWheel = new Set(wheels);
  let feet = touch.filter(g => !isWheel.has(g) && g.side !== 0 && !g.wide);
  let posts = touch.filter(
    g => !isWheel.has(g) && g.side === 0 && !g.wide && g.rise.h >= Math.max(H * 0.12, cell * 2) && g.rise.h < H * 0.92
  );

  // told how many legs it has: the places that stand tallest as their own columns are its feet, that many of them
  const nLegs = want === 'legs' || want === 'upright' ? Math.max(0, Math.min(12, opt.legs | 0)) : 0;
  if (nLegs) {
    const pick = touch
      .filter(g => !g.wide)
      .sort((a, b) => b.rise.h - a.rise.h || b.c - a.c)
      .slice(0, nLegs);
    feet = pick.filter(g => g.side !== 0);
    posts = pick.filter(g => g.side === 0);
    if (pick.length < nLegs)
      notes.push(
        'Only ' +
          pick.length +
          ' of the ' +
          nLegs +
          ' legs were found standing on the floor: add the bones of the others by hand, or lower the feet that hang in the air.'
      );
  }

  // ---- what sticks out to the sides without reaching the floor: arms and wings ----
  const sideParts = [];
  {
    const c3 = big * 0.04,
      V = new Map(),
      k3 = (a, b, c) => (a * 128 + b) * 128 + c,
      lim = hw * 1.12 + c3 * 0.3;
    for (let i = 0; i < n; i++) {
      const dx = pts[i * 3] - mid;
      if (Math.abs(dx) < lim) continue;
      const k = k3(
        Math.floor((pts[i * 3] - x0) / c3) + 1,
        Math.floor((pts[i * 3 + 1] - y0) / c3) + 1,
        Math.floor((pts[i * 3 + 2] - z0) / c3) + 1
      );
      let v = V.get(k);
      if (!v) V.set(k, (v = []));
      v.push(i);
    }
    const got = new Set();
    for (const k of V.keys()) {
      if (got.has(k)) continue;
      const st = [k],
        idx = [];
      got.add(k);
      while (st.length) {
        const q = st.pop(),
          a = Math.floor(q / 16384),
          b = Math.floor(q / 128) % 128,
          c = q % 128;
        for (const i of V.get(q)) idx.push(i);
        for (let da = -1; da <= 1; da++)
          for (let db = -1; db <= 1; db++)
            for (let dc = -1; dc <= 1; dc++) {
              const k2 = k3(a + da, b + db, c + dc);
              if (V.has(k2) && !got.has(k2)) {
                got.add(k2);
                st.push(k2);
              }
            }
      }
      if (idx.length < Math.max(20, n * 0.004)) continue;
      let far = 0,
        lowY = Infinity,
        sgn = 1;
      for (const i of idx) {
        const dx = pts[i * 3] - mid;
        if (Math.abs(dx) > far) {
          far = Math.abs(dx);
          sgn = Math.sign(dx) || 1;
        }
        if (pts[i * 3 + 1] < lowY) lowY = pts[i * 3 + 1];
      }
      const span = far - hw;
      if (span < Math.max(big * 0.07, hw * 0.35)) continue;
      // its own long direction (the way its points spread most), from the end at the body out to its tip
      let ax = 0,
        ay = 0,
        az = 0;
      for (const i of idx) {
        ax += pts[i * 3];
        ay += pts[i * 3 + 1];
        az += pts[i * 3 + 2];
      }
      ax /= idx.length;
      ay /= idx.length;
      az /= idx.length;
      const C = [0, 0, 0, 0, 0, 0];
      for (const i of idx) {
        const a = pts[i * 3] - ax,
          b = pts[i * 3 + 1] - ay,
          c = pts[i * 3 + 2] - az;
        C[0] += a * a;
        C[1] += b * b;
        C[2] += c * c;
        C[3] += a * b;
        C[4] += a * c;
        C[5] += b * c;
      }
      let u = [sgn, 0.3, 0.2];
      for (let it = 0; it < 30; it++) {
        const v = [
            C[0] * u[0] + C[3] * u[1] + C[4] * u[2],
            C[3] * u[0] + C[1] * u[1] + C[5] * u[2],
            C[4] * u[0] + C[5] * u[1] + C[2] * u[2]
          ],
          l = Math.hypot(v[0], v[1], v[2]) || 1;
        u = [v[0] / l, v[1] / l, v[2] / l];
      }
      const ts = idx.map(i => (pts[i * 3] - ax) * u[0] + (pts[i * 3 + 1] - ay) * u[1] + (pts[i * 3 + 2] - az) * u[2]),
        sorted = ts.slice().sort((a, b) => a - b);
      let t0 = sorted[Math.floor(sorted.length * 0.02)],
        t1 = sorted[Math.floor(sorted.length * 0.98)];
      // which end is at the body: the one nearer the middle line; when neither is, the higher one (an arm hangs from its shoulder)
      const endAt = t => [ax + u[0] * t, ay + u[1] * t, az + u[2] * t],
        e0 = endAt(t0),
        e1 = endAt(t1);
      const d0 = Math.abs(e0[0] - mid),
        d1 = Math.abs(e1[0] - mid),
        flip = Math.abs(d0 - d1) > (t1 - t0) * 0.25 ? d0 > d1 : e0[1] < e1[1];
      const part = (f0, f1) => {
        let sx = 0,
          sy = 0,
          sz = 0,
          c = 0;
        idx.forEach((i, k) => {
          let t = (ts[k] - t0) / (t1 - t0 || 1);
          if (flip) t = 1 - t;
          if (t < f0 || t > f1) return;
          sx += pts[i * 3];
          sy += pts[i * 3 + 1];
          sz += pts[i * 3 + 2];
          c++;
        });
        return c ? [sx / c, sy / c, sz / c] : null;
      };
      const root = part(-1, 0.14),
        tip = part(0.88, 2),
        half = part(0.42, 0.58) || null;
      if (!root || !tip) continue;
      if (flip) u = [-u[0], -u[1], -u[2]];
      const ul = Math.hypot(tip[0] - root[0], tip[1] - root[1], tip[2] - root[2]) || 1;
      // flat and broad (a wing) or round (an arm): how its points spread across its length, widest way against thinnest
      let cxx = 0,
        cyy = 0,
        czz = 0,
        cxy = 0,
        cxz = 0,
        cyz = 0,
        mx = 0,
        my = 0,
        mz = 0;
      const R = [];
      for (const i of idx) {
        const a = pts[i * 3] - root[0],
          b = pts[i * 3 + 1] - root[1],
          c = pts[i * 3 + 2] - root[2],
          t = a * u[0] + b * u[1] + c * u[2];
        const rx = a - t * u[0],
          ry = b - t * u[1],
          rz = c - t * u[2];
        R.push(rx, ry, rz);
        mx += rx;
        my += ry;
        mz += rz;
      }
      const m = idx.length;
      mx /= m;
      my /= m;
      mz /= m;
      for (let i = 0; i < R.length; i += 3) {
        const a = R[i] - mx,
          b = R[i + 1] - my,
          c = R[i + 2] - mz;
        cxx += a * a;
        cyy += b * b;
        czz += c * c;
        cxy += a * b;
        cxz += a * c;
        cyz += b * c;
      }
      cxx /= m;
      cyy /= m;
      czz /= m;
      cxy /= m;
      cxz /= m;
      cyz /= m;
      const tr = cxx + cyy + czz,
        minors = cxx * cyy - cxy * cxy + cxx * czz - cxz * cxz + cyy * czz - cyz * cyz;
      const disc = Math.sqrt(Math.max(0, tr * tr - 4 * minors)),
        l2 = (tr + disc) / 2,
        l3 = Math.max(0, (tr - disc) / 2);
      const broad = Math.sqrt(l2) / ul,
        flat = Math.sqrt(l3 / (l2 || 1));
      // a wing fills the flat it lies in; a bent arm only draws a line across it
      const Cr = [cxx, cyy, czz, cxy, cxz, cyz];
      let v = [u[1], u[2], u[0]];
      for (let it = 0; it < 30; it++) {
        const w = [
            Cr[0] * v[0] + Cr[3] * v[1] + Cr[4] * v[2],
            Cr[3] * v[0] + Cr[1] * v[1] + Cr[5] * v[2],
            Cr[4] * v[0] + Cr[5] * v[1] + Cr[2] * v[2]
          ],
          l = Math.hypot(w[0], w[1], w[2]) || 1;
        v = [w[0] / l, w[1] / l, w[2] / l];
      }
      const q = Math.max(ul / 14, 1e-9),
        cells = new Set();
      let sLo = Infinity,
        sHi = -Infinity,
        tLo = Infinity,
        tHi = -Infinity;
      for (let i = 0; i < R.length; i += 3) {
        const k = idx[i / 3],
          t = (pts[k * 3] - root[0]) * u[0] + (pts[k * 3 + 1] - root[1]) * u[1] + (pts[k * 3 + 2] - root[2]) * u[2],
          sv = R[i] * v[0] + R[i + 1] * v[1] + R[i + 2] * v[2];
        const a = Math.floor(t / q),
          b = Math.floor(sv / q);
        cells.add(a * 1000 + b);
        if (a < tLo) tLo = a;
        if (a > tHi) tHi = a;
        if (b < sLo) sLo = b;
        if (b > sHi) sHi = b;
      }
      const fill = cells.size / ((tHi - tLo + 1) * (sHi - sLo + 1));
      sideParts.push({
        sgn,
        span,
        len: ul,
        root,
        half,
        tip,
        u,
        lowY,
        floor: lowY <= band,
        wing: broad >= 0.085 && fill >= 0.42 && (flat < 0.15 || (flat < 0.32 && m / n >= 0.14)),
        broad,
        flat,
        fill,
        c: m
      });
    }
  }
  dbg.side = sideParts.map(p => [
    p.sgn,
    +p.len.toFixed(3),
    p.wing ? 'W' : 'a',
    +p.broad.toFixed(3),
    +p.flat.toFixed(3),
    +p.fill.toFixed(2),
    +(p.c / n).toFixed(3),
    p.floor ? 'F' : '-'
  ]);
  const wingsFound = sideParts.filter(p => p.wing && !p.floor).sort((a, b) => b.c - a.c);
  const armsFound = sideParts.filter(p => !p.wing && !p.floor && p.len > big * 0.1);

  // ---- parts shared by the bodies below ----
  const upright = H > L * 1.25;
  const sideName = s => (s > 0 ? 'L' : s < 0 ? 'R' : 'C');
  // wings: three links from the body out along the wing's middle; found ones first, made-up ones when it is told it flies
  const putWings = (parent, made) => {
    let c = 0;
    const bySide = { 1: [], '-1': [] };
    for (const w of wingsFound) bySide[w.sgn].push(w);
    for (const sg of [1, -1]) {
      bySide[sg].sort((a, b) => b.root[2] - a.root[2] || b.root[1] - a.root[1]);
      bySide[sg].slice(0, 2).forEach((w, i) => {
        const nm = 'wing' + (i ? i + 1 : '') + sideName(sg),
          a = [w.root[0] - w.u[0] * w.len * 0.06, w.root[1] - w.u[1] * w.len * 0.06, w.root[2] - w.u[2] * w.len * 0.06];
        const j1 = add(nm + '1', parent, a, 'wing'),
          j2 = add(
            nm + '2',
            j1,
            w.half || [(a[0] + w.tip[0]) / 2, (a[1] + w.tip[1]) / 2, (a[2] + w.tip[2]) / 2],
            'wing'
          );
        add(
          nm + '3',
          j2,
          [
            w.root[0] + (w.tip[0] - w.root[0]) * 0.86,
            w.root[1] + (w.tip[1] - w.root[1]) * 0.86,
            w.root[2] + (w.tip[2] - w.root[2]) * 0.86
          ],
          'chain'
        );
        c++;
      });
    }
    if (!c && made) {
      for (const sg of [1, -1]) {
        const j1 = add('wing' + sideName(sg) + '1', parent, made(sg, 0), 'wing'),
          j2 = add('wing' + sideName(sg) + '2', j1, made(sg, 1), 'wing');
        add('wing' + sideName(sg) + '3', j2, made(sg, 2), 'chain');
      }
      notes.push(
        'No wings stand out from the body, so two folded wings were placed on its back: drag them to where the wings are.'
      );
      c = 2;
    }
    return c;
  };
  // arms that stand out to the side: shoulder, elbow, wrist
  const putArms = (parentAt, max, skip) => {
    let c = 0;
    for (const sg of [1, -1]) {
      armsFound
        .filter(a => a.sgn === sg && !(skip && skip(a)))
        .sort((a, b) => b.root[1] - a.root[1] || b.root[2] - a.root[2])
        .slice(0, max)
        .forEach((a, i) => {
          const nm = 'arm' + (i ? i + 1 : '') + sideName(sg),
            s = [
              a.root[0] - a.u[0] * a.len * 0.06,
              a.root[1] - a.u[1] * a.len * 0.06,
              a.root[2] - a.u[2] * a.len * 0.06
            ];
          const el = a.half || [(s[0] + a.tip[0]) / 2, (s[1] + a.tip[1]) / 2, (s[2] + a.tip[2]) / 2];
          const j1 = add(nm, parentAt(a.root), s),
            j2 = add('fore' + nm, j1, el);
          add('hand' + (i ? i + 1 : '') + sideName(sg), j2, [
            a.root[0] + (a.tip[0] - a.root[0]) * 0.9,
            a.root[1] + (a.tip[1] - a.root[1]) * 0.9,
            a.root[2] + (a.tip[2] - a.root[2]) * 0.9
          ]);
          c++;
        });
    }
    return c;
  };
  // wheels: one bone at each wheel's middle, turning about the line across the body
  const putWheels = (parent, list) => {
    const by = { 1: [], '-1': [], 0: [] };
    for (const g of list) by[g.side].push(g);
    for (const s of [1, -1, 0])
      by[s]
        .sort((a, b) => b.z - a.z)
        .forEach((g, i) => {
          add('wheel' + sideName(s) + (i + 1), parent, [g.wheel.x, y0 + (g.wheel.y || g.wheel.r), g.wheel.z], 'wheel');
          // the wheel itself, so the skin can be cut to it: what lies outside this disc belongs to the body
          J[J.length - 1].disc = { r: g.wheel.r, thick: g.wheel.thick || g.wheel.r * 1.2 };
        });
    return list.length;
  };
  const count = k =>
    [
      'no',
      'one',
      'two',
      'three',
      'four',
      'five',
      'six',
      'seven',
      'eight',
      'nine',
      'ten',
      'eleven',
      'twelve',
      'thirteen',
      'fourteen'
    ][k] || String(k);

  // ---- which kind of body ----
  let type = want;
  const legCount = feet.length + posts.length;
  const twoFeet = feet.some(g => g.side > 0) && feet.some(g => g.side < 0);
  let flies = want === 'wings';
  if (type === 'auto') {
    if (wingsFound.length >= 2 && legCount < 2 && wheels.length < 2) type = 'wings';
    else if (wheels.length && wheels.length * 2 >= touch.length) type = 'wheels';
    else if (upright && twoFeet && legCount <= 2) type = 'upright';
    else if (legCount) type = 'legs';
    else if (upright && armsFound.length) type = 'upright';
    else if (Math.max(L, Wb) > Math.max(H, Math.min(L, Wb)) * 2.2 || H > Math.max(L, Wb) * 2.2) type = 'long';
    else type = 'solid';
  }
  if ((type === 'wings' || (type === 'legs' && legCount === 2)) && upright && twoFeet) type = 'upright';

  // ---- it rolls ----
  if (type === 'wheels') {
    let list = wheels;
    if (want === 'wheels') {
      // told it rolls: every other place it touches the floor is taken for a wheel too
      const more = touch.filter(g => !g.wide && !isWheel.has(g)).slice(0, 12 - list.length);
      for (const g of more) g.wheel = { r: Math.max((g.zh - g.zl) / 2 + cell * 0.5, big * 0.04), x: g.x, z: g.z };
      if (more.length)
        notes.push(
          'Not every wheel shows as a clean circle, so a wheel bone was put at each place it touches the floor: check their size and place.'
        );
      list = list.concat(more);
    }
    if (!list.length)
      notes.push('Nothing to roll on was found: add the wheel bones by hand and give them the job "a wheel".');
    const top = Math.max(...list.map(g => g.wheel.r * 2), 0),
      bc = slice(1, y0 + (top + H) / 2, Math.max(H * 0.15, cell)) || { x: mid, z: (z0 + z1) / 2 };
    const body = add('body', rootName, [mid, Math.min(y1 - H * 0.2, y0 + Math.max(top * 1.05, H * 0.5)), bc.z]);
    let last = body;
    if (H > Math.max(L, Wb) * 1.3) {
      // a tall machine on wheels: a back up to a head
      const c = f => {
        const s2 = slice(1, y0 + H * f, H * 0.03, x => Math.abs(x - mid) < hw) || bc;
        return [mid, y0 + H * f, s2.z];
      };
      last = add('chest', body, c(0.72));
      add('head', last, c(0.9));
    }
    const na = putArms(() => last, 2);
    putWheels(body, list.slice(0, 12));
    return done(
      'wheels',
      (list.length === 1
        ? 'a body that rolls on one ball or wheel'
        : 'a body on ' + count(Math.min(list.length, 12)) + ' wheels') + (na ? ' with arms' : '')
    );
  }

  // ---- it stands upright on two feet (or on one base): a body like ours ----
  if (type === 'upright') {
    const Lf = feet.filter(g => g.side > 0).sort((a, b) => b.c - a.c),
      Rf = feet.filter(g => g.side < 0).sort((a, b) => b.c - a.c);
    const at = f =>
      slice(1, y0 + H * f, H * 0.03, x => Math.abs(x - mid) < W * 0.2) || { x: mid, z: (z0 + z1) / 2, fl: z0, fh: z1 };
    const c = f => [mid, y0 + H * f, at(f).z];
    const hips = add('hips', rootName, c(0.53)),
      spine = add('spine', hips, c(0.62)),
      chest = add('chest', spine, c(0.72)),
      neck = add('neck', chest, c(0.86));
    add('head', neck, c(0.92));
    const two = Lf.length && Rf.length;
    if (two)
      for (const [f, sd] of [
        [Lf[0], 'L'],
        [Rf[0], 'R']
      ]) {
        const hx = mid + (f.x - mid) * 0.85,
          hz = at(0.5).z;
        const th = add('thigh' + sd, hips, [hx, y0 + H * 0.5, hz]),
          sh = add('shin' + sd, th, [mid + (f.x - mid) * 0.95, y0 + H * 0.27, hz + H * 0.012]);
        const ft = add('foot' + sd, sh, [f.x, y0 + H * 0.045, hz - H * 0.01]);
        add('toe' + sd, ft, [f.x, y0 + H * 0.012, Math.max(f.z, hz + H * 0.05)]);
      }
    else notes.push('Two feet were not found, so it has no leg bones: it stands on its base.');
    // arms: the ones that stand clear of the body first; else the farthest point to each side above the hips is the hand
    const high = a => a.root[1] > y0 + H * 0.3;
    let na = putArms(
      p => (p[1] > y0 + H * 0.67 ? chest : spine),
      3,
      a => !high(a)
    );
    for (const [sg, sd] of [
      [1, 'L'],
      [-1, 'R']
    ]) {
      if (armsFound.some(a => a.sgn === sg && high(a))) continue;
      let best = null,
        far = 0;
      for (let i = 0; i < n; i++) {
        const y = pts[i * 3 + 1],
          dx = (pts[i * 3] - mid) * sg;
        if (y > y0 + H * 0.3 && y < y0 + H * 0.95 && dx > far) {
          far = dx;
          best = i;
        }
      }
      if (
        best === null ||
        far < H * 0.1 ||
        wingsFound.some(w => w.sgn === sg && far <= Math.abs(w.tip[0] - mid) + cell)
      )
        continue;
      let hx = 0,
        hy = 0,
        hz = 0,
        c2 = 0;
      for (let i = 0; i < n; i++) {
        const y = pts[i * 3 + 1],
          dx = (pts[i * 3] - mid) * sg;
        if (y > y0 + H * 0.3 && dx > far - H * 0.04) {
          hx += pts[i * 3];
          hy += y;
          hz += pts[i * 3 + 2];
          c2++;
        }
      }
      hx /= c2;
      hy /= c2;
      hz /= c2;
      const sx = mid + sg * Math.min(H * 0.105, far * 0.5),
        sp = [sx, y0 + H * 0.81, at(0.8).z],
        hand = [hx - sg * H * 0.03, hy, hz];
      const el = [(sp[0] + hand[0]) / 2, (sp[1] + hand[1]) / 2, (sp[2] + hand[2]) / 2 - H * 0.01];
      const ua = add('arm' + sd, chest, sp),
        fa = add('forearm' + sd, ua, el);
      add('hand' + sd, fa, hand);
      na++;
    }
    // a tail: something thin reaching well behind the hips
    const back = at(0.45),
      tailPts = slice(
        1,
        y0 + H * 0.35,
        H * 0.3,
        (x, y, z) => Math.abs(x - mid) < hw * 0.5 && z < back.fl + (back.fh - back.fl) * 0.1 - H * 0.08
      );
    let tail = false;
    if (tailPts && tailPts.c > n * 0.006 && back.fl - tailPts.fl > H * 0.14) {
      const zb = back.fl + (back.fh - back.fl) * 0.2,
        zr = zb - tailPts.fl,
        tp = f => {
          const s2 = slice(2, zb - zr * f, zr * 0.1, (x, y) => Math.abs(x - mid) < hw * 0.5 && y < y0 + H * 0.7);
          return s2 ? [s2.x, (s2.lo + s2.hi) / 2, zb - zr * f] : [mid, y0 + H * 0.4, zb - zr * f];
        };
      const t1 = add('tail1', hips, tp(0.12)),
        t2 = add('tail2', t1, tp(0.45), 'chain');
      add('tail3', t2, tp(0.75), 'chain');
      tail = true;
    }
    const zb = at(0.75).fl,
      nw = putWings(
        chest,
        flies
          ? (sg, i) => [
              mid + sg * H * [0.05, 0.11, 0.13][i],
              y0 + H * [0.78, 0.7, 0.55][i],
              zb - H * [0, 0.03, 0.04][i]
            ]
          : null
      );
    return done(
      'upright',
      (two ? 'a body on two legs' : 'an upright body on one base') +
        (na ? ' with ' + (na > 2 ? count(na) + ' arms' : 'arms') : '') +
        (nw ? ' and wings' : '') +
        (tail ? ' and a tail' : '')
    );
  }

  // ---- it hangs in the air: one body that bobs, and whatever hangs from it ----
  if (type === 'float' || type === 'solid') {
    const fl = type === 'float';
    let sy = 0,
      sz = 0,
      c = 0;
    for (let i = 0; i < n; i++)
      if (pts[i * 3 + 1] > y0 + H * 0.35) {
        sy += pts[i * 3 + 1];
        sz += pts[i * 3 + 2];
        c++;
      }
    const hangs = !fl
      ? []
      : touch
          .filter(
            g => !g.wide && g.rise.h >= Math.max(H * 0.15, cell * 2) && g.rise.h < H * 0.9 && g.rise.path.length >= 3
          )
          .sort((a, b) => b.rise.h - a.rise.h)
          .slice(0, 8);
    const top = hangs.length ? Math.min(...hangs.map(g => y0 + g.rise.h)) : y0;
    let by = 0,
      bz = 0,
      bc = 0;
    for (let i = 0; i < n; i++)
      if (pts[i * 3 + 1] > top) {
        by += pts[i * 3 + 1];
        bz += pts[i * 3 + 2];
        bc++;
      }
    const body = add(
      'body',
      rootName,
      bc ? [mid, by / bc, bz / bc] : [mid, c ? sy / c : y0 + H * 0.6, c ? sz / c : (z0 + z1) / 2],
      fl ? 'hover' : 'none'
    );
    // order them around the body so their names run in a circle
    hangs.sort((a, b) => Math.atan2(a.x - mid, a.z - (z0 + z1) / 2) - Math.atan2(b.x - mid, b.z - (z0 + z1) / 2));
    hangs.forEach((g, i) => {
      const P = g.rise.path,
        m = P.length,
        pick = f => P[Math.max(0, Math.min(m - 1, Math.round((m - 1) * f)))];
      const a = add('hang' + (i + 1) + 'a', body, pick(1), 'dangle'),
        b = add('hang' + (i + 1) + 'b', a, pick(0.62), 'chain');
      add('hang' + (i + 1) + 'c', b, pick(0.25), 'chain');
    });
    const na = putArms(() => body, 3),
      nw = putWings(body, null);
    if (!fl)
      notes.push(
        'No legs, wheels or wings were found. If it floats, flies or rolls, choose that above and press again.'
      );
    else if (!hangs.length && !na && !nw)
      notes.push(
        'It reads as one solid body, so it got one bone that bobs in the air. Add bones for any part that should move by itself.'
      );
    return done(
      type,
      (fl ? 'a body that floats' : 'one solid body') +
        (hangs.length ? ' with ' + count(hangs.length) + ' hanging part' + (hangs.length > 1 ? 's' : '') : '') +
        (na ? (hangs.length ? ' and arms' : ' with arms') : '') +
        (nw ? ' and wings' : '')
    );
  }

  // ---- no limbs: a chain of links from head to tail that waves along its length ----
  if (type === 'long') {
    const tall = H > Math.max(L, Wb) * 1.3,
      sideways = !tall && Wb > L * 1.15;
    const len = tall ? H : sideways ? Wb : L,
      other = tall ? Math.max(L, Wb) : Math.max(H, sideways ? L : Math.min(Wb, W));
    const K = Math.max(4, Math.min(9, Math.round((len / Math.max(other, 1e-9)) * 1.4)));
    if (tall) {
      // a post or a stalk: links from the floor up, each following the one below
      let last = rootName;
      for (let i = 0; i < K; i++) {
        const f = 0.08 + (0.84 * i) / (K - 1),
          s2 = slice(1, y0 + H * f, H * 0.04) || { x: mid, z: (z0 + z1) / 2 };
        last = add('link' + (i + 1), last, [s2.x, y0 + H * f, s2.z], i ? 'chain' : 'none');
      }
      return done('long', 'an upright stalk of ' + count(K) + ' links');
    }
    if (sideways)
      notes.push(
        'It lies across, not front to back: its head was taken to be at its left end (+X). Turn the model to face +Z if that is wrong.'
      );
    let last = rootName;
    for (let i = 0; i < K; i++) {
      const f = 0.93 - (0.86 * i) / (K - 1),
        a = sideways ? x0 + Wb * f : z0 + L * f,
        s2 = slice(sideways ? 0 : 2, a, len * 0.035);
      const p = s2
        ? sideways
          ? [a, (s2.lo + s2.hi) / 2, s2.z]
          : [s2.x, (s2.lo + s2.hi) / 2, a]
        : sideways
          ? [a, y0 + H / 2, (z0 + z1) / 2]
          : [mid, y0 + H / 2, a];
      last = add(i === 0 ? 'head' : i === K - 1 ? 'tail' : 'body' + i, last, p, i ? 'slither' : 'none');
    }
    const nw = putWings(J[1].name, null);
    return done('long', 'a long body with no legs, in ' + count(K) + ' links' + (nw ? ', with fins or wings' : ''));
  }

  // ---- it lies along the ground: a back from tail to head, with legs under it, wings on it, or neither ----
  {
    const legsOn = type === 'legs' || (type === 'wings' && twoFeet);
    const Lf = legsOn
      ? feet
          .filter(g => g.side > 0)
          .sort((a, b) => b.z - a.z)
          .slice(0, 6)
      : [];
    const Rf = legsOn
      ? feet
          .filter(g => g.side < 0)
          .sort((a, b) => b.z - a.z)
          .slice(0, 6)
      : [];
    const Cf = legsOn ? posts.sort((a, b) => b.z - a.z).slice(0, 3) : [];
    const all = [...Lf, ...Rf, ...Cf],
      even = Lf.length === Rf.length && !Cf.length;
    const body = z => {
      const s2 = slice(2, z, L * 0.03, x => Math.abs(x - mid) < W * 0.22) ||
        slice(2, z, L * 0.06) || { y: y0 + H * 0.6, lo: y0, hi: y1 };
      return [mid, s2.lo + (s2.hi - s2.lo) * 0.62, z];
    };
    // legs spread wide around a small body (a spider, a crab, a tripod): the back runs only as far as the trunk does
    const zmax = all.length ? Math.max(...all.map(g => g.z)) : z1,
      zmin = all.length ? Math.min(...all.map(g => g.z)) : z0;
    const ring = all.length >= 3 && (zmax - zmin > (zT1 - zT0) * 1.25 || all.some(g => Math.abs(g.x - mid) > hw * 1.6));
    const zA = ring ? Math.max(z0, zT0) : z0,
      zB = ring ? Math.min(z1, Math.max(zT1, zs1 < zT1 + (zT1 - zT0) * 0.35 ? zs1 : zT1)) : z1,
      Lb = zB - zA;
    const pairs = Math.min(Lf.length, Rf.length),
      one = all.length > 0 && all.length <= 2 && !ring,
      none = !all.length;
    const zF = none ? zA + Lb * 0.68 : ring ? zA + Lb * 0.66 : zmax,
      zH = none ? zA + Lb * 0.3 : ring ? zA + Lb * 0.34 : one ? zF : zmin;
    const zc = one ? zF + (zB - zF) * 0.35 : zF,
      hips = add('hips', rootName, body(zH), none && type === 'wings' ? 'hover' : 'none');
    let last = hips;
    if (!one && zF - zH > Lb * 0.18) last = add('waist', hips, body((zH + zF) / 2));
    const waist = last,
      chest = add('chest', last, body(zc));
    const fs = zB - zc,
      neck = fs > Lb * 0.12 ? add('neck', chest, body(zc + fs * 0.38)) : chest;
    add('head', neck, body(zc + fs * (fs > Lb * 0.12 ? 0.68 : 0.5)));
    const ts = zH - (ring ? zs0 : z0);
    const tl = z => {
      const s2 = slice(2, z, L * 0.035, ring ? x => Math.abs(x - mid) < hw * 0.6 : null);
      return s2 ? [s2.x, (s2.lo + s2.hi) / 2, z] : body(z);
    };
    let tail = false;
    if (ts > Math.max(L * 0.14, ring ? Lb * 0.45 : 0)) {
      const t1 = add('tail1', hips, tl(zH - ts * 0.3)),
        t2 = add('tail2', t1, tl(zH - ts * 0.55), 'chain');
      add('tail3', t2, tl(zH - ts * 0.8), 'chain');
      tail = true;
    }
    // a leg: hip on the trunk, knee where the leg itself is halfway, ankle just off the floor
    const spineAt = [
      [hips, zH],
      [chest, zc]
    ];
    if (waist !== hips) spineAt.push([waist, (zH + zF) / 2]);
    const leg = (f, nm, bend, center) => {
      let par = spineAt[0];
      for (const s of spineAt) if (Math.abs(s[1] - f.z) < Math.abs(par[1] - f.z)) par = s;
      const zt = ring ? par[1] + Math.max(-Lb * 0.2, Math.min(Lb * 0.2, f.z - par[1])) : f.z,
        top = body(zt);
      const hy = Math.max(y0 + H * 0.12, top[1] - (top[1] - y0) * 0.25),
        len = hy - y0,
        dx = f.x - mid,
        wide = Math.abs(dx) > hw * 1.25 || ring;
      const hx = mid + Math.sign(dx) * Math.min(Math.abs(dx) * 0.8, wide ? hw * 0.85 : Infinity);
      const hip = [center ? mid : hx, hy, zt],
        foot = [f.x, y0 + len * 0.08, f.z];
      let knee = [mid + dx * 0.95, y0 + len * 0.5, f.z + bend * len * 0.14];
      if (wide || center) {
        // the leg arches away from the straight line: its knee is where the leg's own surface is, halfway out
        const kx = (hip[0] + foot[0]) / 2,
          kz = (hip[2] + foot[2]) / 2,
          k = tube(
            kx,
            kz,
            Math.max(f.rise.rad, Math.hypot(foot[0] - hip[0], foot[2] - hip[2]) * 0.16),
            y0 + len * 0.15,
            y1
          );
        knee = k ? [k.x, k.y, k.z] : [kx, (hip[1] + foot[1]) / 2, kz];
      }
      const a = add(nm + '1', par[0], hip, center ? 'leg' : 'none'),
        b = add(nm + '2', a, knee);
      add(nm + '3', b, foot);
    };
    if (even) {
      if (pairs === 1) {
        leg(Lf[0], 'legL', -1);
        leg(Rf[0], 'legR', -1);
      } else
        for (let i = 0; i < pairs; i++) {
          const nm = i === 0 ? 'front' : i === pairs - 1 ? 'hind' : 'mid' + i,
            bend = i < pairs / 2 ? -1 : 1;
          leg(Lf[i], nm + 'L', bend);
          leg(Rf[i], nm + 'R', bend);
        }
    } else {
      Lf.forEach((f, i) => leg(f, 'legL' + (i + 1) + '_', i < Lf.length / 2 ? -1 : 1));
      Rf.forEach((f, i) => leg(f, 'legR' + (i + 1) + '_', i < Rf.length / 2 ? -1 : 1));
      Cf.forEach((f, i) => leg(f, 'legC' + (i + 1) + '_', 0, true));
    }
    const nw = putWings(
      chest,
      type === 'wings'
        ? (sg, i) => {
            const t = body(zc);
            return [mid + sg * hw * [0.7, 0.85, 0.8][i], t[1] + (y1 - t[1]) * 0.3, zc - Lb * [0, 0.16, 0.32][i]];
          }
        : null
    );
    const na = putArms(
      () => chest,
      2,
      a => a.root[2] < zc - Lb * 0.12
    );
    if (type === 'legs' && none)
      notes.push('No legs were found standing on the floor, so it has a back and no leg bones.');
    const what = none
      ? nw
        ? 'a body that flies'
        : 'a long body with no legs found'
      : 'a body on ' + count(all.length) + ' leg' + (all.length > 1 ? 's' : '');
    return done(
      nw && none ? 'wings' : 'legs',
      what +
        (nw && !none ? ' with wings' : '') +
        (na ? (nw && !none ? ' and arms' : ' with arms') : '') +
        (tail ? ' and a tail' : '')
    );
  }
}
