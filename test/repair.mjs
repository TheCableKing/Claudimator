// Checks of the mesh repair (src/repair.mjs) on a model built here with every fault it should find, and on the samples.
// Run: node test/repair.mjs  (gltf-validator from npm install; GLTF_VALIDATOR can point at another copy)
import { checkMesh, repairMesh } from '../src/repair.mjs';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const validator = require(process.env.GLTF_VALIDATOR || 'gltf-validator');
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

const fails = [];
const need = (ok, what) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + what);
  if (!ok) fails.push(what);
};
const parts = buf => {
  const dv = new DataView(buf.buffer, buf.byteOffset), n = dv.getUint32(12, true);
  const J = JSON.parse(new TextDecoder().decode(buf.subarray(20, 20 + n)));
  return { J, bin: buf.subarray(20 + n + 8, 20 + n + 8 + dv.getUint32(20 + n, true)) };
};
const join = (J, bin) => {
  const js = Buffer.from(JSON.stringify(J)), jp = (4 - (js.length % 4)) % 4, bp = (4 - (bin.length % 4)) % 4;
  const head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + js.length + jp + bin.length + bp, 8);
  head.writeUInt32LE(js.length + jp, 12); head.writeUInt32LE(0x4e4f534a, 16);
  mid.writeUInt32LE(bin.length + bp, 0); mid.writeUInt32LE(0x004e4942, 4);
  return new Uint8Array(Buffer.concat([head, js, Buffer.alloc(jp, 0x20), mid, Buffer.from(bin), Buffer.alloc(bp)]));
};
const validate = async u8 => {
  const r = await validator.validateBytes(u8, { maxIssues: 50 });
  return { err: r.issues.numErrors, first: (r.issues.messages.find(m => m.severity === 0) || {}).message };
};

// a sphere of 64 x 32 with its seam and poles split by UV (as exporters write them), and a small box beside it
// with no normals; then faults put in
function broken() {
  const P = [], N = [], UV = [], I = [], S = 64, R = 32;
  for (let r = 0; r <= R; r++)
    for (let s = 0; s <= S; s++) {
      const th = (Math.PI * r) / R, ph = (2 * Math.PI * s) / S, x = Math.sin(th) * Math.cos(ph), y = Math.cos(th), z = -Math.sin(th) * Math.sin(ph);
      P.push(x, y + 1.2, z); N.push(x, y, z); UV.push(s / S, r / R);
    }
  const at = (r, s) => r * (S + 1) + s;
  for (let r = 0; r < R; r++)
    for (let s = 0; s < S; s++) {
      const a = at(r, s), b = at(r + 1, s), c = at(r + 1, s + 1), d = at(r, s + 1);
      if (r > 0) I.push(a, b, d);
      if (r < R - 1) I.push(b, c, d);
    }
  const good = I.length / 3;
  // a hole: two triangles by the equator taken out
  const hq = (R / 2) * S * 2 - S + 10;
  I.splice(hq * 3, 6);
  // five faces turned the wrong way
  for (const f of [100, 400, 900, 1500, 2600]) [I[f * 3 + 1], I[f * 3 + 2]] = [I[f * 3 + 2], I[f * 3 + 1]];
  // a point copied exactly, and one triangle using the copy
  const v0 = I[3000 * 3], nv = P.length / 3;
  P.push(P[v0 * 3], P[v0 * 3 + 1], P[v0 * 3 + 2]); N.push(N[v0 * 3], N[v0 * 3 + 1], N[v0 * 3 + 2]); UV.push(UV[v0 * 2], UV[v0 * 2 + 1]);
  I[3000 * 3] = nv;
  // a triangle with no area, and a triangle given twice
  I.push(I[0], I[0], I[1]);
  I.push(I[600], I[601], I[602]);
  // normals turned in at three points
  for (const f of [2000, 2001]) { const v = I[f * 3]; for (let c = 0; c < 3; c++) N[v * 3 + c] = -N[v * 3 + c]; }
  // a point with a broken number, and a triangle on it
  const nb = P.length / 3;
  P.push(NaN, 0, 0); N.push(0, 1, 0); UV.push(0, 0);
  I.push(nb, I[3], I[4]);
  // a loose speck far off: a tiny tetrahedron
  const sp = P.length / 3, e = 0.01;
  for (const [x, y, z] of [[3, 0, 3], [3 + e, 0, 3], [3, e, 3], [3, 0, 3 + e]]) { P.push(x, y, z); N.push(0, 1, 0); UV.push(0, 0); }
  I.push(sp, sp + 2, sp + 1, sp, sp + 1, sp + 3, sp, sp + 3, sp + 2, sp + 1, sp + 2, sp + 3);
  // the box: 8 shared corners, no normals, sitting against the sphere
  const BP = [], BI = [], c0 = [0.97, 1.2, 0], h = 0.06;
  for (let k = 0; k < 8; k++) BP.push(c0[0] + (k & 1 ? h : -h), c0[1] + (k & 2 ? h : -h), c0[2] + (k & 4 ? h : -h));
  for (const [a, b, c, d] of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) BI.push(a, b, c, a, c, d);
  // pack
  const bufs = [], views = [], accs = [];
  let off = 0;
  const add = (arr, type, comp, target, mm) => {
    const u8 = new Uint8Array(arr.buffer); views.push({ buffer: 0, byteOffset: off, byteLength: u8.length, target }); bufs.push(u8);
    const pad = (4 - (u8.length % 4)) % 4; if (pad) bufs.push(new Uint8Array(pad)); off += u8.length + pad;
    const a = { bufferView: views.length - 1, componentType: comp, count: arr.length / { SCALAR: 1, VEC2: 2, VEC3: 3 }[type], type };
    if (mm) { a.min = [0, 1, 2].map(c => Math.min(...[...arr].filter((x, i) => i % 3 === c && Number.isFinite(x)))); a.max = [0, 1, 2].map(c => Math.max(...[...arr].filter((x, i) => i % 3 === c && Number.isFinite(x)))); }
    return accs.push(a) - 1;
  };
  const pA = add(new Float32Array(P), 'VEC3', 5126, 34962, true), nA = add(new Float32Array(N), 'VEC3', 5126, 34962), uA = add(new Float32Array(UV), 'VEC2', 5126, 34962), iA = add(new Uint16Array(I), 'SCALAR', 5123, 34963);
  const bpA = add(new Float32Array(BP), 'VEC3', 5126, 34962, true), biA = add(new Uint16Array(BI), 'SCALAR', 5123, 34963);
  const bin = new Uint8Array(off); let o = 0; for (const b of bufs) { bin.set(b, o); o += b.length; }
  const J = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }], nodes: [{ mesh: 0 }, { mesh: 1 }],
    meshes: [{ primitives: [{ attributes: { POSITION: pA, NORMAL: nA, TEXCOORD_0: uA }, indices: iA }] }, { primitives: [{ attributes: { POSITION: bpA }, indices: biA }] }],
    accessors: accs, bufferViews: views, buffers: [{ byteLength: bin.length }] };
  return { J, bin, good };
}

const { J, bin, good } = broken();
fs.mkdirSync(path.join(ROOT, 'test/out'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'test/out/broken.glb'), join(JSON.parse(JSON.stringify(J)), bin)); // for the browser checks
const r = checkMesh(JSON.parse(JSON.stringify(J)), bin);
need(r.brokenPoints === 1 && r.brokenTriangles === 1, 'finds the point with a broken number and its triangle (' + r.brokenPoints + ', ' + r.brokenTriangles + ')');
need(r.duplicatePoints === 1, 'finds the duplicate point (' + r.duplicatePoints + ')');
need(r.zeroAreaTriangles === 1 && r.repeatedTriangles === 1, 'finds the triangle with no area and the repeated one (' + r.zeroAreaTriangles + ', ' + r.repeatedTriangles + ')');
need(r.flippedFaces === 5, 'finds the 5 faces turned the wrong way (' + r.flippedFaces + ')');
need(r.holesFillable === 1 && r.holesLeftOpen === 0 && r.openEdges === 4, 'finds the hole, 4 open edges, small enough to fill (' + r.holesFillable + ', ' + r.openEdges + ')');
need(r.specks === 1 && r.speckTriangles === 4, 'finds the loose speck, and keeps the small box against the sphere (' + r.specks + ')');
need(r.normalsTurned === 2 && r.normalsMissing === 1, 'finds the 2 normals pointing in, and notes the part with no normals (' + r.normalsTurned + ', ' + r.normalsMissing + ')');
need(r.badEdges === 0, 'no edges shared by three triangles (' + r.badEdges + ')');
need(r.lines.open.length === 4 * 6, 'gives the open edges to draw (' + r.lines.open.length / 6 + ')');

const out = repairMesh(JSON.parse(JSON.stringify(J)), bin);
const file = join(out.J, out.bin), v = await validate(file);
need(v.err === 0, 'the repaired file is valid glTF' + (v.err ? ' (' + v.first + ')' : ''));
const again = checkMesh(out.J, out.bin);
const left = ['brokenPoints', 'brokenTriangles', 'duplicatePoints', 'zeroAreaTriangles', 'repeatedTriangles', 'flippedFaces', 'openEdges', 'specks', 'normalsTurned'].filter(k => again[k]);
need(!left.length, 'checked again, nothing is left' + (left.length ? ' (' + left.map(k => k + ' ' + again[k]).join(', ') + ')' : ''));
need(again.triangles === good + 12, 'the sphere has all its triangles back and the box keeps its 12 (' + again.triangles + ' of ' + (good + 12) + ')');
const uvAcc = out.J.accessors[out.J.meshes[0].primitives[0].attributes.TEXCOORD_0];
need(uvAcc && uvAcc.count === again.points - 8, 'every point kept its UVs (' + (uvAcc && uvAcc.count) + ')');
fs.mkdirSync(path.join(ROOT, 'test/out'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'test/out/repaired.glb'), file);

// the choices: hole size, normals, fewer triangles
const floatsOf = (J, bin, ai) => {
  const a = J.accessors[ai], bv = J.bufferViews[a.bufferView], n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type], st = bv.byteStride || n * 4;
  const dv = new DataView(bin.buffer, bin.byteOffset), out = new Float64Array(a.count * n);
  for (let i = 0; i < a.count; i++) for (let c = 0; c < n; c++) out[i * n + c] = dv.getFloat32((bv.byteOffset || 0) + (a.byteOffset || 0) + i * st + c * 4, true);
  return out;
};
{
  const small = repairMesh(JSON.parse(JSON.stringify(J)), bin, { holeEdges: 3 });
  need(small.fixed.holesFilled === 0 && small.fixed.holesLeftOpen === 1, 'with holes up to 3 edges, the 4-edge hole is left open (' + small.fixed.holesFilled + ' filled)');
  const sm = repairMesh(JSON.parse(JSON.stringify(J)), bin, { normals: 'smooth' }), pr = sm.J.meshes[0].primitives[0];
  const P = floatsOf(sm.J, sm.bin, pr.attributes.POSITION), N = floatsOf(sm.J, sm.bin, pr.attributes.NORMAL);
  let worst = 1;
  for (let i = 0; i < P.length / 3; i++) { const x = P[i * 3], y = P[i * 3 + 1] - 1.2, z = P[i * 3 + 2], m = Math.hypot(x, y, z); worst = Math.min(worst, (x * N[i * 3] + y * N[i * 3 + 1] + z * N[i * 3 + 2]) / m); }
  need(worst > 0.98 && (await validate(join(sm.J, sm.bin))).err === 0, 'smooth normals: every normal of the sphere points straight out (worst ' + worst.toFixed(3) + ')');
  const fl = repairMesh(JSON.parse(JSON.stringify(J)), bin, { normals: 'flat' }), pf = fl.J.meshes[0].primitives[0];
  const nPts = fl.J.accessors[pf.attributes.POSITION].count, nTri = fl.J.accessors[pf.indices].count / 3, box = fl.J.meshes[1].primitives[0];
  need(nPts === nTri * 3 && box.attributes.NORMAL !== undefined && (await validate(join(fl.J, fl.bin))).err === 0, 'flat normals: every triangle has its own three points, and the box gets normals too (' + nPts + ' points, ' + nTri + ' triangles)');
  // halve the repaired sphere
  const fixedOnce = repairMesh(JSON.parse(JSON.stringify(J)), bin), half = repairMesh(JSON.parse(JSON.stringify(fixedOnce.J)), fixedOnce.bin, { reduce: 0.5 });
  const h2 = checkMesh(half.J, half.bin), before = checkMesh(fixedOnce.J, fixedOnce.bin).triangles, vh = await validate(join(half.J, half.bin));
  const hp = half.J.meshes[0].primitives[0], HP = floatsOf(half.J, half.bin, hp.attributes.POSITION);
  let off = 0; for (let i = 0; i < HP.length / 3; i++) off = Math.max(off, Math.abs(Math.hypot(HP[i * 3], HP[i * 3 + 1] - 1.2, HP[i * 3 + 2]) - 1));
  need(h2.triangles <= before * 0.55 && h2.triangles >= before * 0.4, 'fewer triangles: the sphere goes from ' + before + ' to ' + h2.triangles);
  need(vh.err === 0 && !h2.openEdges && !h2.flippedFaces && !h2.badEdges, 'fewer triangles: the file is valid, and no holes, flipped faces or shared edges were made (' + JSON.stringify({ open: h2.openEdges, flipped: h2.flippedFaces, bad: h2.badEdges }) + ')');
  need(off < 1e-6 && floatsOf(half.J, half.bin, hp.attributes.TEXCOORD_0).length / 2 === HP.length / 3, 'fewer triangles: every point left is one the sphere had, with its UVs');
}
{
  const { J: Jf, bin: bf } = parts(new Uint8Array(fs.readFileSync(path.join(ROOT, 'test/out/a-fox.glb')).length ? fs.readFileSync(path.join(ROOT, 'test/out/a-fox.glb')) : fs.readFileSync(path.join(ROOT, 'samples/fox.glb'))));
  const t0 = Date.now(), o = repairMesh(Jf, bf, { reduce: 0.5 }), c = checkMesh(o.J, o.bin), vf = await validate(join(o.J, o.bin)), pr = o.J.meshes[0].primitives[0];
  need(vf.err === 0 && c.triangles <= o.fixed.trianglesBefore * 0.55 && !c.flippedFaces && !c.badEdges && c.openEdges === 0, 'fewer triangles on the fox: ' + o.fixed.trianglesBefore + ' to ' + c.triangles + ' in ' + (Date.now() - t0) + ' ms, valid, nothing broken' + (vf.err ? ' (' + vf.first + ')' : ''));
  need(!fs.existsSync(path.join(ROOT, 'test/out/a-fox.glb')) || (pr.attributes.JOINTS_0 !== undefined && pr.attributes.WEIGHTS_0 !== undefined && (o.J.animations || []).length > 0), 'fewer triangles on the rigged fox: skin weights and animation kept');
}

// a part of only a speck goes, and the file stays valid
{
  const B = broken(), J2 = B.J;
  J2.meshes.push({ primitives: [{ attributes: { POSITION: J2.meshes[1].primitives[0].attributes.POSITION }, indices: J2.meshes[1].primitives[0].indices }] });
  J2.nodes.push({ mesh: 2, translation: [9, 9, 9], scale: [0.05, 0.05, 0.05] }); J2.scenes[0].nodes.push(2);
  const o2 = repairMesh(J2, B.bin), v2 = await validate(join(o2.J, o2.bin));
  need(v2.err === 0 && o2.J.meshes.length === 2 && o2.J.nodes[2].mesh === undefined, 'a part that is only a speck is taken out, and the file stays valid' + (v2.err ? ' (' + v2.first + ')' : ''));
}

// the samples are sound: nothing to fix beyond merging exact duplicates
for (const f of ['fox.glb', 'cart.glb', 'six-legs.glb', 'bird.glb']) {
  const { J: Js, bin: bs } = parts(new Uint8Array(fs.readFileSync(path.join(ROOT, 'samples', f))));
  const t0 = Date.now(), c = checkMesh(Js, bs);
  need(!c.flippedFaces && !c.holesFillable && !c.brokenPoints && !c.specks && !c.normalsTurned, f + ': checked in ' + (Date.now() - t0) + ' ms, no faults to fix (' + JSON.stringify({ flipped: c.flippedFaces, holes: c.holesFillable, open: c.openEdges, dup: c.duplicatePoints, bad: c.badEdges }) + ')');
}

console.log('\n' + (fails.length ? fails.length + ' FAILED' : 'all passed'));
process.exit(fails.length ? 1 : 0);
