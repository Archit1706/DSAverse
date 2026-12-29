// Forward Pass — property suite.
// Ground truth: the network retrained from its recipe and rounded; every sum
// redone in exact integer arithmetic (weights and inputs are one-decimal
// numbers); the training engine's own forward pass on the same weights;
// clipping and line geometry checked against the defining inequalities and a
// grid count; the far-circle study rerun; the PyTorch snippet run for real.
import { loadPage, counter, clean, balance } from './_slice.mjs';
import { trainRecipe, farShare, study } from './fp-study.mjs';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = process.argv[2];
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const mlp = await import(pathToFileURL(path.join(root, 'lib/ml/mlp.js')).href);
const m = await loadPage(root, 'app/neural-networks/forward-pass/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/datasets.js': ['makeDataset'] },
    exports: ['NET', 'N_PARAMS', 'XOR', 'FRESH', 'trace', 'softmax', 'naiveSoftmax', 'correctOn', 'TRAIN_RIGHT', 'FRESH_RIGHT', 'fmt', 'fmtP', 'vec', 'pvec',
        'unitTerms', 'unitProducts', 'tourPoints', 'N_POINTS', 'FLOAT64_EXP_MAX', 'FLOAT32_EXP_MAX', 'GRID', 'generateSteps', 'predictFor',
        'PLANE', 'halfPlane', 'unitLine', 'collapsed', 'formulaFor', 'FAR', 'DEFAULT_SEED'],
});
const src = fs.readFileSync(path.join(root, 'app/neural-networks/forward-pass/page.js'), 'utf8');
const t = counter('forward-pass');
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
const I = (v, scale) => Math.round(v * scale);

// ── 1. the network ─────────────────────────────────────
const P = await trainRecipe(root);
const r1 = (v) => Math.round(v * 10) / 10;
t.ok(JSON.stringify({ W1: P.W1.map(r => r.map(r1)), b1: P.b1.map(r1), W2: P.W2.map(r => r.map(r1)), b2: P.b2.map(r1) }) === JSON.stringify(m.NET), 'the recipe retrains to exactly these weights');
t.ok(m.N_PARAMS === 17 && [m.NET.W1.flat(), m.NET.b1, m.NET.W2.flat(), m.NET.b2].flat().length === 17, '17 parameters');
t.ok([m.NET.W1.flat(), m.NET.b1, m.NET.W2.flat(), m.NET.b2].flat().every(v => Number.isInteger(I(v, 10)) && near(v * 10, I(v, 10), 1e-12)), 'one-decimal weights');

// Independent forward pass in exact integers: z1 in hundredths, z2 in thousandths.
function exact(x) {
    const X = x.map(v => I(v, 10));
    const z1 = m.NET.W1.map((w, k) => I(w[0], 10) * X[0] + I(w[1], 10) * X[1] + I(m.NET.b1[k], 100));   // ×100
    const h = z1.map(z => Math.max(0, z));
    const z2 = m.NET.W2.map((w, o) => I(w[0], 10) * h[0] + I(w[1], 10) * h[1] + I(w[2], 10) * h[2] + I(m.NET.b2[o], 1000));   // ×1000
    const zz = z2.map(v => v / 1000), mx = Math.max(...zz), lse = mx + Math.log(zz.reduce((a, v) => a + Math.exp(v - mx), 0));
    return { z1: z1.map(v => v / 100), h: h.map(v => v / 100), z2: zz, p: zz.map(v => Math.exp(v - lse)), cls: z2[1] > z2[0] ? 1 : 0, z1i: z1 };
}
// The engine's forward pass on the same weights.
const eng = mlp.createMLP([2, 3, 2], { activation: 'relu', output: 'softmax', seed: 1 });
eng.W[0] = Float64Array.from(m.NET.W1.flat()); eng.b[0] = Float64Array.from(m.NET.b1);
eng.W[1] = Float64Array.from(m.NET.W2.flat()); eng.b[1] = Float64Array.from(m.NET.b2);
for (let i = -12; i <= 12; i++) for (let j = -12; j <= 12; j++) {
    const x = [i / 10, j / 10], a = m.trace(x), e = exact(x), g = mlp.predict(eng, x);
    t.ok(a.z1.every((v, k) => near(v, e.z1[k], 1e-12)) && a.h.every((v, k) => near(v, e.h[k], 1e-12)) && a.z2.every((v, k) => near(v, e.z2[k], 1e-12)), `trace exact at ${x}`);
    t.ok(a.p.every((v, k) => near(v, e.p[k], 1e-12) && near(v, g[k], 1e-12)) && near(a.p[0] + a.p[1], 1, 1e-15) && a.cls === e.cls, `p at ${x}`);
}
const engRight = (d) => Math.round(mlp.accuracy(eng, d.X, d.y) * d.X.length);
t.ok(m.TRAIN_RIGHT === engRight(m.XOR) && m.TRAIN_RIGHT === 116 && m.FRESH_RIGHT === engRight(m.FRESH), `accuracy ${m.TRAIN_RIGHT}/120, ${m.FRESH_RIGHT}/1000`);
t.ok(m.XOR.X.length === 120 && m.FRESH.X.length === 1000, 'data sizes');

// ── 2. numbers as text ─────────────────────────────────
for (let i = 0; i <= 20000; i++) {
    const v = i / 20000;
    const s = m.fmtP(v);
    if (v > 0 && v < 1) t.ok(s !== '0' && s !== '1' && !/^1(\.0+)?$/.test(s) && !/^0(\.0+)?$/.test(s), `fmtP(${v}) = ${s}`);
    if (v >= 0.0005 && v <= 0.9995) t.ok(near(Number(s), v, 0.0005 + 1e-12), `fmtP close at ${v}`);
}
t.ok(m.fmtP(0.99997) === '> 0.9999' && m.fmtP(0.99987) === '0.9999' && m.fmtP(2e-5) === '< 0.0001', 'fmtP edges');
t.ok(m.fmt(-0.30000000000000004, 2) === '−0.3' && m.fmt(1.0, 3) === '1' && m.fmt(-0.0001, 2) === '0' && m.fmt(2.425, 3) === '2.425', 'fmt');

// ── 3. tours ───────────────────────────────────────────
const rng = createRng(4242);
const SEEDS = [...new Set([m.DEFAULT_SEED, ...Array.from({ length: 30 }, (_, i) => i + 1), ...Array.from({ length: 370 }, () => rng.int(1, 2 ** 31 - 1))])];
const prompts = [];
const asked = [0, 0];
for (const seed of SEEDS) {
    const pts = m.tourPoints(seed);
    t.ok(pts.length === m.N_POINTS && new Set(pts.map(String)).size === m.N_POINTS, 'four distinct points');
    for (const x of pts) {
        t.ok(x.every(v => Math.abs(v) <= 1 && v !== 0 && near(v * 10, Math.round(v * 10), 1e-12)), `point ${x} on the grid`);
        t.ok(exact(x).z1i.every(z => Math.abs(z) >= 5), `point ${x}: no sum within 0.05 of 0`);
    }
    const steps = m.generateSteps(seed);
    t.ok(steps.length === 2 + 5 + 3 + 4 * (m.N_POINTS - 1) + 2 + 1, `seed ${seed}: 25 steps`);
    t.ok(steps.every((s, i) => i === 0 || s.act >= steps[i - 1].act), 'acts in order');
    for (const [i, s] of steps.entries()) {
        t.ok(clean(s.explanation) && s.explanation.length > 40, () => `explanation ${seed}/${i}`);
        const f = m.formulaFor(s);
        t.ok(clean(f) && f.length > 10, () => `formula ${seed}/${i}`);
        if (s.t) {
            const e = exact(s.t.x);
            t.ok(s.t.z1.every((v, k) => near(v, e.z1[k], 1e-12)) && s.t.z2.every((v, k) => near(v, e.z2[k], 1e-12)), 'step trace exact');
            t.ok(near(s.t.x[0], pts[s.pi][0]) && near(s.t.x[1], pts[s.pi][1]), 'step point');
        }
        if (s.scene === 'unit') {
            const k = s.unit, x = s.t.x, e = exact(x), z = e.z1[k];
            const a = I(m.NET.W1[k][0], 10) * I(x[0], 10) / 100, b = I(m.NET.W1[k][1], 10) * I(x[1], 10) / 100;
            const want = `z${'₁₂₃'[k]} = (${m.fmt(m.NET.W1[k][0], 1)})(${m.fmt(x[0], 1)}) + (${m.fmt(m.NET.W1[k][1], 1)})(${m.fmt(x[1], 1)}) ${m.NET.b1[k] < 0 ? '−' : '+'} ${m.fmt(Math.abs(m.NET.b1[k]), 1)} = ${m.fmt(a, 2)} ${b < 0 ? '−' : '+'} ${m.fmt(Math.abs(b), 2)} ${m.NET.b1[k] < 0 ? '−' : '+'} ${m.fmt(Math.abs(m.NET.b1[k]), 1)} = ${m.fmt(z, 2)}.`;
            t.ok(s.explanation.includes(want), () => `unit text ${seed}/${i}: ${s.explanation} | want ${want}`);
            t.ok(s.explanation.includes(z > 0 ? `passes it on: h${'₁₂₃'[k]} = ${m.fmt(z, 2)}` : `outputs h${'₁₂₃'[k]} = 0`), 'unit verdict');
            t.ok(f.includes(String.raw`\max(0, ${m.fmt(z, 2).replace('−', '-')}) = ${m.fmt(Math.max(0, z), 2)}`), 'unit formula');
        }
        if (s.scene === 'summary' || s.scene === 'softmax') {
            const e = exact(s.t.x);
            t.ok(s.explanation.includes(`p = ${m.pvec(e.p)}`), () => `p text ${s.explanation}`);
            t.ok(s.explanation.includes(m.fmtP(e.p[e.cls])) && s.explanation.includes(['blue', 'orange'][e.cls]), 'class text');
        }
        if (s.scene === 'batch') {
            t.ok(s.traces.length === m.N_POINTS && s.traces.every((tr, r) => near(tr.x[0], pts[r][0]) && near(tr.x[1], pts[r][1])), 'batch rows are the tour points');
            t.ok(s.traces.every(tr => near(tr.p[0] + tr.p[1], 1, 1e-15)), 'batch rows sum to 1');
        }
        // prompts
        const next = steps[i + 1];
        const p = m.predictFor(s, next);
        if (next && next.scene === 'unit') asked[next.ask ? 1 : 0]++;
        if (next && next.scene === 'unit' && next.ask) {
            const z = exact(next.t.x).z1[next.unit];
            t.ok(p && p.correct === (z > 0 ? 0 : 1), 'predict: matches the integer sum');
            t.ok((next.t.h[next.unit] > 0) === (p.correct === 0), 'predict: matches the next step');
            t.ok(p.options.length === 2 && new Set(p.options).size === 2 && [p.question, p.because, ...p.options].every(clean), 'predict: clean');
            t.ok(p.question.includes(m.unitTerms(next.unit, next.t.x)) && p.because.startsWith(m.unitProducts(next.unit, next.t.x)), 'predict: quotes the sum');
            prompts.push({ ...p, seed, unit: next.unit, pi: next.pi, x: next.t.x, bias: m.NET.b1[next.unit] });
        } else t.ok(p === null, 'no prompt elsewhere');
    }
    // the all-off sentence appears exactly when point 1 has every unit off
    const t0 = exact(pts[0]);
    t.ok(steps.find(s => s.scene === 'scores').explanation.includes('Every hidden unit is off') === t0.h.every(v => v === 0), 'all-off sentence');
}

// ── 4. geometry ────────────────────────────────────────
for (let k = 0; k < 3; k++) {
    const [w0, w1] = m.NET.W1[k], b = m.NET.b1[k];
    const poly = m.halfPlane(m.NET.W1[k], b);
    t.ok(poly.length >= 3 && poly.every(q => w0 * q[0] + w1 * q[1] + b >= -1e-9 && Math.abs(q[0]) <= m.PLANE + 1e-12 && Math.abs(q[1]) <= m.PLANE + 1e-12), `unit ${k + 1} polygon inside`);
    let area = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; area += a[0] * c[1] - c[0] * a[1]; } area = Math.abs(area) / 2;
    let hits = 0; const G = 600; for (let i = 0; i < G; i++) for (let j = 0; j < G; j++) { const x = -m.PLANE + (i + 0.5) * 2 * m.PLANE / G, y = -m.PLANE + (j + 0.5) * 2 * m.PLANE / G; if (w0 * x + w1 * y + b >= 0) hits++; }
    t.ok(Math.abs(area - (hits / G / G) * 4 * m.PLANE ** 2) < 0.01, `unit ${k + 1} area ${area} vs grid ${(hits / G / G) * 4 * m.PLANE ** 2}`);
    const seg = m.unitLine(k);
    t.ok(seg && seg.every(q => Math.abs(w0 * q[0] + w1 * q[1] + b) < 1e-9 && Math.abs(Math.max(Math.abs(q[0]), Math.abs(q[1])) - m.PLANE) < 1e-9) && Math.hypot(seg[0][0] - seg[1][0], seg[0][1] - seg[1][1]) > 0.1, `unit ${k + 1} line ends on the border`);
}
// No ReLU collapses to one linear map.
const { M, c } = m.collapsed();
for (let o = 0; o < 2; o++) for (let j = 0; j < 2; j++) t.ok(near(M[o][j], m.NET.W2[o].reduce((a, w, k) => a + w * m.NET.W1[k][j], 0), 1e-9), 'W₂W₁');
for (let o = 0; o < 2; o++) t.ok(near(c[o], m.NET.W2[o].reduce((a, w, k) => a + w * m.NET.b1[k], 0) + m.NET.b2[o], 1e-9), 'W₂b₁ + b₂');
for (let i = -12; i <= 12; i += 3) for (let j = -12; j <= 12; j += 3) {
    const x = [i / 10, j / 10], z = m.trace(x, { relu: false }).z2;
    t.ok([0, 1].every(o => near(z[o], M[o][0] * x[0] + M[o][1] * x[1] + c[o], 1e-9)), 'no-ReLU trace is the collapsed map');
}
const noReluRight = m.correctOn(m.XOR, { relu: false });
t.ok(noReluRight < m.TRAIN_RIGHT - 20, `without ReLU: ${noReluRight}/120`);

// ── 5. softmax facts ───────────────────────────────────
t.ok(m.FLOAT64_EXP_MAX.toFixed(2) === '709.78' && Number.isFinite(Math.exp(709.78)) && Math.exp(709.79) === Infinity, 'float64 exp limit');
t.ok(m.FLOAT32_EXP_MAX.toFixed(2) === '88.72' && Number.isFinite(Math.fround(Math.exp(88.72))) && Math.fround(Math.exp(88.73)) === Infinity, 'float32 exp limit');
for (let i = -40; i <= 40; i++) {
    const z = [i / 10, -i / 10], a = m.softmax(z), b = m.naiveSoftmax(z);
    t.ok(a.every((v, k) => near(v, b[k], 1e-15)), 'stable = naive for small scores');
    const big = z.map(v => v / 0.001);
    const nb = m.naiveSoftmax(big), sb = m.softmax(big);
    if (Math.abs(i) >= 8) t.ok(nb.some(Number.isNaN) && sb.every(Number.isFinite), `temperature 0.001 overflows at ${z}`);
}
t.ok(near(m.softmax([102, 101])[0], m.softmax([2, 1])[0], 1e-15), 'adding 100 changes nothing (quiz 3)');
t.ok(near(0.5 * 2 + -1 * 1.5 + 0.2, -0.3, 1e-12), 'quiz 2');

// ── 6. the misconception ───────────────────────────────
const fs1 = farShare(m.NET);
t.ok(fs1.share.toFixed(3) === String(m.FAR.page) && fs1.meanTop.toFixed(3) === String(m.FAR.pageMeanTop), `far circle: ${fs1.share}, mean top ${fs1.meanTop}`);
const maxR = Math.max(...m.XOR.X.map(x => Math.hypot(...x)));
t.ok(maxR < 1.2 && src.includes(`no training point is farther than ${maxR.toFixed(2)}`), `data radius ${maxR}`);
const st = await study(root, m.FAR.tried);
t.ok(st.kept === m.FAR.nets && st.median.toFixed(2) === String(m.FAR.netsMedian), `study: ${st.kept} kept, median ${st.median}`);

// ── 7. the PyTorch snippet ─────────────────────────────
const code = src.match(/const codeExample = `([\s\S]*?)`;/)[1].replace(/\\\\/g, '\\');
const lines = code.split('\n');
const isOut = (l) => /^# (tensor|torch)/.test(l);
const expected = lines.filter(isOut).map(l => l.slice(2).replace(/\s+/g, ' ').trim());
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-code-'));
fs.writeFileSync(path.join(tmp, 'snippet.py'), lines.filter(l => !isOut(l)).join('\n'));
const got = execFileSync('python', [path.join(tmp, 'snippet.py')], { encoding: 'utf8' }).trim().split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim());
t.ok(got.length === expected.length && got.every((l, i) => l === expected[i]), () => `snippet\n${got.join('\n')}\nvs\n${expected.join('\n')}`);
fs.rmSync(tmp, { recursive: true, force: true });
// The snippet's point and batch are the default tour.
const def = m.tourPoints(m.DEFAULT_SEED);
t.ok(code.includes(`x = torch.tensor([${def[0].join(', ')}])`) && code.includes(`X = torch.tensor([${def.map(p => `[${p.join(', ')}]`).join(', ')}])`), 'snippet uses the default tour');

// ── report ─────────────────────────────────────────────
const lastBy = new Map(), lastUnit = new Map(), lastOpp = new Map();
const report = balance(prompts, {
    'unit 1 passes, others zero': p => (p.unit === 0 ? 0 : 1),
    'sign of the bias': p => (p.bias > 0 ? 0 : 1),
    'x₂ > 0 → passes': p => (p.x[1] > 0 ? 0 : 1),
    'x₁ > 0 → passes': p => (p.x[0] > 0 ? 0 : 1),
    'same as the last answer': p => { const l = lastBy.get(p.seed); lastBy.set(p.seed, p.correct); return l ?? 0; },
    'opposite of the last answer': p => { const l = lastOpp.get(p.seed); lastOpp.set(p.seed, p.correct); return l === undefined ? 0 : 1 - l; },
    'same as this unit on the last point': p => { const key = `${p.seed}:${p.unit}`; const l = lastUnit.get(key); lastUnit.set(key, p.correct); return l ?? 0; },
});
console.log(report.text);
const perUnit = [0, 1, 2].map(k => { const ps = prompts.filter(p => p.unit === k); return `unit ${k + 1} passes ${(100 * ps.filter(p => p.correct === 0).length / ps.length).toFixed(1)}%`; });
console.log(perUnit.join(', ') + `; ${(100 * asked[1] / (asked[0] + asked[1])).toFixed(1)}% of unit steps ask (${(prompts.length / SEEDS.length).toFixed(1)} per tour)`);
console.log(`far circle r = 5: page ${(fs1.share * 100).toFixed(1)}% ≥ 0.99 (mean top ${fs1.meanTop.toFixed(3)}); ${st.kept}/${m.FAR.tried} retrainings reach 90%, median ${(st.median * 100).toFixed(1)}% (range ${(st.shares[0] * 100).toFixed(1)}–${(st.shares.at(-1) * 100).toFixed(1)}%); no ReLU ${noReluRight}/120`);
t.done();
