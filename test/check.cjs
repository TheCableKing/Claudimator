// Browser checks on the public sample models in samples/.
// Run: npm install && npx playwright install chromium && npm test
// THREE_DIR (a folder holding three 0.169.0) and CHROMIUM (a browser binary) can be set to use copies you already have.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const validator = require('gltf-validator');

const ROOT = path.resolve(__dirname, '..');
const THREE_DIR = process.env.THREE_DIR || path.join(ROOT, 'node_modules/three');
const SAMPLES = [
  // file, what the page should say it is, walking legs, wheels; wheelX: every point farther out to the side than this is wheel
  { file: 'fox.glb', kind: /four legs/, legs: 4, wheels: 0 },
  { file: 'six-legs.glb', kind: /six legs/, legs: 6, wheels: 0 },
  { file: 'cart.glb', kind: /four wheels/, legs: 0, wheels: 4, wheelX: 0.405 },
  { file: 'bird.glb', kind: /flies/, legs: 0, wheels: 0, flies: true },
];

const fails = [];
const need = (ok, what) => {
  console.log((ok ? 'ok   ' : 'FAIL ') + what);
  if (!ok) fails.push(what);
};

function serve() {
  const blobs = {};
  const srv = http.createServer((q, r) => {
    const u = decodeURIComponent(q.url.split('?')[0]);
    if (u.startsWith('/_blob/')) {
      const id = u.slice(7);
      if (q.method === 'PUT') {
        const ch = [];
        q.on('data', (c) => ch.push(c));
        q.on('end', () => ((blobs[id] = Buffer.concat(ch)), r.end('ok')));
        return;
      }
      if (q.method === 'DELETE') return delete blobs[id], r.end('ok');
      if (!blobs[id]) return (r.statusCode = 404), r.end();
      r.setHeader('content-type', 'application/json');
      return r.end(blobs[id]);
    }
    fs.readFile(path.join(ROOT, u === '/' ? 'index.html' : u), (e, b) => {
      if (e) return (r.statusCode = 404), r.end();
      r.setHeader('content-type', u.endsWith('.glb') ? 'model/gltf-binary' : 'text/html');
      r.end(b);
    });
  });
  return new Promise((res) => srv.listen(0, () => res({ srv, blobs, url: 'http://localhost:' + srv.address().port + '/' })));
}

// Stand-ins for the storage a Claude artifact gives the page: a database, an asset store that only takes JSON, downloads.
function claudeStandIn() {
  const store = (window.__store = {});
  let n = 0;
  const db = {
    collection: (c) => ({
      doc: (id) => ({
        set: async (v) => void ((store[c] = store[c] || {})[id] = JSON.parse(JSON.stringify(v))),
        delete: async () => void (store[c] && delete store[c][id]),
      }),
      onSnapshot: (cb) => {
        setTimeout(() => cb({ docs: Object.entries(store[c] || {}).map(([id, v]) => ({ id, data: () => v })) }), 5);
        return () => {};
      },
    }),
  };
  const assets = {
    upload: async (f) => {
      if (f.type !== 'application/json') throw Object.assign(new Error('unsupported_type: ' + f.type), { code: 'unsupported_type' });
      const id = 'a' + n++;
      await fetch('/_blob/' + id, { method: 'PUT', body: f });
      (store.__assets = store.__assets || {})[id] = { name: f.name, size: f.size };
      return { id, url: '/_blob/' + id };
    },
    delete: async (id) => {
      await fetch('/_blob/' + id, { method: 'DELETE' });
      if (store.__assets) delete store.__assets[id];
    },
    url: (id) => '/_blob/' + id,
  };
  const downloads = { save: async () => {} };
  window.claude = { use: async (k) => ({ db, assets, downloads })[k] || null };
}

async function open(browser, url, inClaude) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 } });
  const pg = await ctx.newPage();
  pg.errs = [];
  pg.on('pageerror', (e) => pg.errs.push(String(e.stack || e).slice(0, 300)));
  pg.on('console', (m) => m.type() === 'error' && !/404/.test(m.text()) && pg.errs.push(m.text().slice(0, 300)));
  if (inClaude) await pg.addInitScript(claudeStandIn);
  await pg.route('https://cdn.jsdelivr.net/npm/three@0.169.0/**', (r) =>
    r.fulfill({ path: path.join(THREE_DIR, r.request().url().split('three@0.169.0/')[1]), contentType: 'text/javascript' }),
  );
  await pg.goto(url);
  await pg.waitForFunction(() => window.__edReady, null, { timeout: 90000 });
  await pg.evaluate(() => window.__ed.manual(true)); // frames are drawn only when a check steps them
  return pg;
}

async function add(pg, file) {
  await pg.setInputFiles('#glbFile', file);
  await pg.waitForFunction(() => !window.__ed.busy, null, { timeout: 120000 });
  await pg.waitForTimeout(300);
}

const glbJson = (b) => JSON.parse(b.slice(20, 20 + b.readUInt32LE(12)).toString());
async function validate(buf) {
  const rep = await validator.validateBytes(new Uint8Array(buf), { maxIssues: 50 });
  return { err: rep.issues.numErrors, first: (rep.issues.messages.find((m) => m.severity === 0) || {}).message };
}

// rig one bare model with the button, then read back everything the checks need
const rigAndRead = (wheelX) =>
  (async () => {
    const E = window.__ed, q = (s) => document.querySelector(s), d = E.DATA.creatures.at(-1);
    E.setMode('bone');
    const offered = !q('#autoRow').hidden;
    const ok = await E.autoRig();
    const msg = q('#rigMsg').textContent;
    let badSum = 0, onRoot = 0, verts = 0, wheelPts = 0, wheelLoose = 0;
    for (const M of E.ensureSkin())
      for (let v = 0; v < M.nW; v++) {
        let sum = 0, top = 0;
        for (let k = 0; k < 4; k++) {
          sum += M.ww[v * 4 + k];
          if (M.ww[v * 4 + k] > M.ww[v * 4 + top]) top = k;
        }
        verts++;
        if (!(Math.abs(sum - 1) < 1e-3)) badSum++;
        if (M.o.skeleton.bones[M.wi[v * 4 + top]].name === 'root') onRoot++;
        if (wheelX && Math.abs(M.wp[v * 3]) > wheelX) {
          wheelPts++;
          if (!(/^wheel/.test(M.o.skeleton.bones[M.wi[v * 4 + top]].name) && M.ww[v * 4 + top] > 0.999)) wheelLoose++;
        }
      }
    const bones = E.boneNames().length;
    const again = await E.autoRig();
    const cfg = E.C.cfg;
    const wheels = (cfg.wheels || []).map((w) => w.radius);
    const axles = (cfg.wheels || []).map((w) => E.C.bones[w.bone].getWorldPosition(new E.THREE.Vector3()).y);
    E.setMode('anim');
    const bodyY = () => (E.C.bones[(cfg.hover && cfg.hover.bone) || d.body] || E.C.bones[E.boneNames()[0]]).getWorldPosition(new E.THREE.Vector3()).y, restY = bodyY();
    const from = E.C.ent.position.clone();
    if (!q('#walk').hidden) q('#walk').click();
    for (let i = 0; i < 90; i++) E.step(1 / 60, 1);
    const moved = E.C.ent.position.distanceTo(from);
    const lift = bodyY() - restY;
    let nan = 0;
    for (const n of E.boneNames()) if (!E.C.bones[n].matrixWorld.elements.every(Number.isFinite)) nan++;
    if (!q('#walk').hidden) q('#walk').click();
    E.setMode('bone');
    const out = E.buildGlb().bytes;
    let s = '';
    for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
    // an action that holds the feet still, played to its end, then "While walking": it must walk off, not hold the last frame
    let after = null;
    E.setMode('anim');
    if (!q('#walk').hidden && (d.legs || []).length) {
      E.sel('$body');
      q('#newClip').click();
      const nm = q('#clip').value, c = d.clips[nm];
      c.tracks.$gait = [[0, 0], [c.dur, 0]];
      E.clip(nm);
      if (q('#rep').getAttribute('aria-pressed') === 'true') q('#rep').click();
      q('#play').click();
      E.step(1 / 60, Math.ceil(c.dur * 60) + 40);
      const p0 = E.C.ent.position.clone();
      q('#walk').click();
      E.step(1 / 60, 150);
      after = E.C.ent.position.distanceTo(p0) / E.C.size;
      q('#walk').click();
      E.step(1 / 60, 30);
    }
    E.setMode('bone');
    return { offered, ok, msg, verts, badSum, onRoot, bones, again, wheels, axles, lift, wheelPts, wheelLoose, after, legs: (d.legs || []).length, speed: d.speed, moved, nan, b64: btoa(s), size: E.C.size };
  })();

(async () => {
  const H = await serve();
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || undefined,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });

  for (const inClaude of [false, true]) {
    const where = inClaude ? 'in Claude' : 'on its own';
    const pg = await open(browser, H.url, inClaude);
    need(await pg.evaluate((c) => window.__ed.inClaude === c, inClaude), where + ': the page knows where it runs');

    for (const s of SAMPLES) {
      const tag = where + ', ' + s.file + ': ';
      await add(pg, path.join(ROOT, 'samples', s.file));
      const r = await pg.evaluate(rigAndRead, s.wheelX || 0);
      need(r.offered && r.ok, tag + 'a bare model is offered "Rig it for me" and it works');
      need(s.kind.test(r.msg), tag + 'read as ' + ((r.msg.match(/for (.*?) and gave/) || [0, '?'])[1]) + ' (' + (r.bones - 1) + ' bones)');
      need(r.legs === s.legs, tag + s.legs + ' walking legs set up (' + r.legs + ')');
      need(r.wheels.length === s.wheels && r.wheels.every((x) => x > 0), tag + s.wheels + ' wheels, each with a radius (' + r.wheels.length + ')');
      if (s.wheelX) {
        need(r.wheelPts > 0 && r.wheelLoose === 0, tag + 'every point of every wheel turns with its wheel bone (' + r.wheelLoose + ' of ' + r.wheelPts + ' left behind)');
        need(Math.max(...r.axles) - Math.min(...r.axles) < r.size * 0.004, tag + 'the wheel bones sit on the axles, all at one height');
      }
      if (s.flies) need(r.lift > r.size * 0.1, tag + 'it lifts off the floor when it moves (' + r.lift.toFixed(3) + ')');
      need(r.speed > 0 && r.moved > r.size * 0.05 && !r.nan, tag + 'it moves when told to walk (' + r.moved.toFixed(3) + ' in 1.5 s)');
      if (r.after !== null) need(r.after > 0.2, tag + 'walking after an action has ended really walks (' + r.after.toFixed(2) + ' sizes)');
      need(r.verts > 0 && !r.badSum && !r.onRoot, tag + 'every point of the skin follows a real bone and its weights add up to 1');
      need(r.again === false, tag + 'a second press is refused');

      const bytes = Buffer.from(r.b64, 'base64');
      const J = glbJson(bytes), v = await validate(bytes);
      const out = path.join(__dirname, 'out', (inClaude ? 'c-' : 'a-') + s.file);
      fs.writeFileSync(out, bytes);
      need(v.err === 0, tag + 'the saved file is valid glTF' + (v.err ? ' (' + v.first + ')' : ''));
      need(J.skins && J.skins[0].joints.length === r.bones, tag + 'the saved file holds the skeleton (' + r.bones + ' joints)');
      need((J.animations || []).some((a) => /walk|roll|move/i.test(a.name || '')), tag + 'the saved file holds the made movement (' + (J.animations || []).map((a) => a.name).join(', ') + ')');

      // add the saved file back: it must open with its skeleton and not be offered a new one
      await add(pg, out);
      const back = await pg.evaluate(() => {
        const E = window.__ed;
        E.setMode('bone');
        return { bones: E.boneNames().length, offered: !document.querySelector('#autoRow').hidden };
      });
      need(back.bones === r.bones && !back.offered, tag + 'the saved file opens again with the same ' + r.bones + ' bones');
    }

    // a model with faults: checked, repaired, put back, repaired again, then rigged; once rigged, repair is refused
    {
      const tag = where + ', mesh repair: ';
      await add(pg, path.join(__dirname, 'out', 'broken.glb'));
      const m = await pg.evaluate(async () => {
        const E = window.__ed, q = (s) => document.querySelector(s), say = () => q('#meshMsg').textContent;
        const opened = q('#mMesh').getAttribute('aria-selected') === 'true' && !q('#pMesh').hidden;
        const out = { note: say(), opened, offered: !q('#fixRow').hidden && !q('#pMesh').hidden && q('#pBone').hidden && q('#mMesh').getAttribute('aria-selected') === 'true' };
        const r1 = await E.meshCheck();
        out.found = r1 && { flipped: r1.flippedFaces, holes: r1.holesFillable, specks: r1.specks, dup: r1.duplicatePoints, normals: r1.normalsTurned };
        out.lines = r1 ? r1.lines.open.length / 6 : -1;
        const f1 = await E.meshFix();
        out.fixed = f1 && f1.partsWritten;
        out.clean = E.meshRep && E.meshRep.r.flippedFaces + E.meshRep.r.openEdges + E.meshRep.r.specks + E.meshRep.r.duplicatePoints === 0;
        const sum = [...q('#meshTable').tBodies[0].rows].find((tr) => tr.cells[0].textContent === 'To look at');
        out.table = sum && [sum.cells[1].textContent, sum.cells[2].textContent];
        out.back = await E.meshBack();
        const r2 = await E.meshCheck();
        out.faultsBack = r2 && r2.flippedFaces === r1.flippedFaces && r2.holesFillable === r1.holesFillable;
        // fewer triangles too: half, and the result still whole
        q('#meshOpts input[data-k="reduce"]').checked = true; q('#reducePct').value = '0.5';
        const f2 = await E.meshFix();
        out.reduced = f2 && [f2.trianglesBefore, f2.trianglesAfter, E.meshRep.r.openEdges + E.meshRep.r.flippedFaces + E.meshRep.r.zeroAreaTriangles];
        await E.meshBack(); q('#meshOpts input[data-k="reduce"]').checked = false;
        await E.meshFix();
        out.rigged = await E.autoRig();
        await E.meshFix();
        out.refused = /before it has skin/.test(say());
        return out;
      });
      need(m.opened, tag + 'adding a GLB opens the Mesh step');
      need(/broken numbers/.test(m.note), tag + 'a point with broken numbers is taken out when the file is added, and it opens');
      need(m.offered && m.found && m.found.flipped === 5 && m.found.holes === 1 && m.found.specks === 1 && m.found.dup === 1 && m.found.normals === 2, tag + 'the check finds the faults (' + JSON.stringify(m.found) + ')');
      need(m.lines === 4, tag + 'the open edges are drawn (' + m.lines + ')');
      need(m.fixed > 0 && m.clean, tag + 'the repair fixes them, and a check after it finds none');
      need(m.table && +m.table[0] > 0 && m.table[1] === '0', tag + 'the problems table shows them before and none after (' + m.table + ')');
      need(m.reduced && m.reduced[1] <= m.reduced[0] * 0.55 && m.reduced[2] === 0, tag + 'reducing to half leaves a whole surface (' + m.reduced + ')');
      need(m.back && m.faultsBack, tag + '"Put the old mesh back" brings the old mesh back');
      need(m.rigged && m.refused, tag + 'the repaired model rigs, and a repair after rigging is refused');
    }

    // one Undo takes a whole auto-rig back
    await add(pg, path.join(ROOT, 'samples', 'fox.glb'));
    const u = await pg.evaluate(async () => {
      const E = window.__ed;
      E.setMode('bone');
      await E.autoRig();
      const had = E.boneNames().length;
      E.undo();
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 250));
        try {
          if (E.C && !E.busy && E.boneNames().length === 1) break;
        } catch (e) {}
      }
      return { had, now: E.boneNames().length, offered: !document.querySelector('#autoRow').hidden };
    });
    need(u.had > 1 && u.now === 1 && u.offered, where + ': one Undo takes the whole rig back (' + u.had + ' bones to ' + u.now + ')');

    if (inClaude) {
      const st = await pg.evaluate(() => ({ models: Object.keys(window.__store.models || {}).length, assets: Object.values(window.__store.__assets || {}).map((a) => a.name) }));
      need(st.models >= SAMPLES.length, where + ': each added model has a record a Claude session can list (' + st.models + ')');
      need(st.assets.length >= SAMPLES.length && st.assets.every((n) => /\.json$/.test(n)), where + ': each file is kept as a JSON container (' + st.assets.length + ' files)');
      const first = Object.values(H.blobs)[0], C = JSON.parse(first.toString());
      const raw = Buffer.from(C.glb_base64 || '', 'base64');
      need(C.format === 'glb-in-json-1' && raw.slice(0, 4).toString() === 'glTF', where + ': the container unpacks to a GLB');
    }
    need(pg.errs.length === 0, where + ': no errors on the page' + (pg.errs.length ? ' (' + pg.errs[0] + ')' : ''));
    await pg.context().close();
  }

  await browser.close();
  H.srv.close();
  console.log('\n' + (fails.length ? fails.length + ' FAILED' : 'all passed'));
  process.exit(fails.length ? 1 : 0);
})();
