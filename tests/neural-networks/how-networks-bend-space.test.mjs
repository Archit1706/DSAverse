// How Networks Bend Space: the three networks against their training recipes and the engine's
// forward pass; the best-line counts against an exact pairwise search; the widest gaps against
// scikit-learn's hard-margin SVM; the ring's enclosure (winding number) and its true-circle
// errors; the ring study rerun; every tour's text, formulas and prompts; the scene geometry
// (keyframes, contour on the cut, views); the PyTorch snippet run for real.
import { loadPage, counter, clean, balance } from './_slice.mjs';
import { libs, train, MOONS_RECIPE, RING2_RECIPE, RING3_RECIPE, trueCircles, ringStudy, rows } from './bs-study.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = process.argv[2];
const L = await libs(root);
const { mlp } = L;
const m = await loadPage(root, 'app/neural-networks/how-networks-bend-space/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/datasets.js': ['makeDataset'] },
    exports: ['NETS', 'MOONS', 'RING', 'N', 'keyframes', 'scoreOf', 'classOf', 'rightOn', 'col', 'det2', 'bestLine', 'widestGap', 'BEST', 'GAP',
        'TRUE_PER', 'TRUE_CIRCLES', 'RING2_TRUTH', 'RING3_TRUTH', 'RIGHT', 'RING_STUDY', 'fmt', 'vec', 'DEFAULT_SEED', 'TOUR_CANDIDATES',
        'cellsOf', 'CELL_COUNTS', 'COORDS', 'ASK', 'tourPoint', 'tourAsks', 'ACTS', 'generateSteps', 'predictFor', 'GRID_BOX', 'contourSegments',
        'buildScene', 'frameAt', 'pointAt', 'stageName', 'formulaFor'],
});
const src = fs.readFileSync(path.join(root, 'app/neural-networks/how-networks-bend-space/page.js'), 'utf8');
const t = counter('how-networks-bend-space');
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;

// ── 1. the networks retrain to exactly the page's weights ─────────────
const toPage = (net, sizes) => ({
    layers: net.W.slice(0, -1).map((w, l) => ({ W: rows(w, sizes[l + 1], sizes[l]), b: Array.from(net.b[l]) })),
    v: Array.from(net.W[net.W.length - 1]), c: net.b[net.b.length - 1][0],
});
const trained = {};
for (const [key, R] of [['moons', MOONS_RECIPE], ['ring2', RING2_RECIPE], ['ring3', RING3_RECIPE]]) {
    const r = train(L, R);
    trained[key] = r;
    const P = toPage(r.rounded, R.sizes);
    t.ok(JSON.stringify(P.layers) === JSON.stringify(m.NETS[key].layers) && JSON.stringify(P.v) === JSON.stringify(m.NETS[key].v) && P.c === m.NETS[key].c,
        () => `${key} weights differ: ${JSON.stringify(P)}`);
    t.ok(m.NETS[key].decimals === R.decimals, `${key} decimals`);
    // the data sets are the recipe's
    t.ok(JSON.stringify(r.d.X) === JSON.stringify((key === 'moons' ? m.MOONS : m.RING).X), `${key} data`);
}
// moons: 700 is the first multiple of 50 at which the rounded network gets all 160
{
    const d = L.ds.makeDataset('moons', { n: 160, noise: 0.08, seed: 5 });
    const net = mlp.createMLP([2, 2, 2, 1], { activation: 'tanh', output: 'sigmoid', seed: 16 });
    const opt = mlp.createOptimizer(net, { type: 'adam', lr: 0.02 });
    let first = -1;
    for (let s = 1; s <= 2000 && first < 0; s++) {
        opt.step(mlp.lossAndGrads(net, d.X, d.y));
        if (s % 50 === 0) {
            const r = mlp.cloneMLP(net); r.W = r.W.map(w => w.map(v => Math.round(v * 10) / 10)); r.b = r.b.map(w => w.map(v => Math.round(v * 10) / 10));
            if (mlp.accuracy(r, d.X, d.y) === 1) first = s;
        }
    }
    t.ok(first === 700, `moons stop step ${first}`);
}
// one decimal loses training points on the ring2 net (the reason for two decimals)
{
    const r = train(L, { ...RING2_RECIPE, decimals: 1 });
    t.ok(mlp.accuracy(r.rounded, r.d.X, r.d.y) < 1, 'ring2 at one decimal loses points');
}

// ── 2. forward pass against the engine ────────────────────────────────
for (const key of ['moons', 'ring2', 'ring3']) {
    const net = trained[key].rounded, data = key === 'moons' ? m.MOONS : m.RING;
    const f = mlp.forward(net, data.X);
    const Lh = net.W.length - 1;
    data.X.forEach((x, i) => {
        const kf = m.keyframes(m.NETS[key], x);
        // every hidden activation, and the score's sign against the engine's output
        for (let l = 1; l <= Lh; l++) {
            const width = net.sizes[l];
            for (let u = 0; u < width; u++) t.ok(near(kf[3 * l][u], f.A[l][i * width + u], 1e-8), () => `${key} h${l} point ${i}`);
        }
        const out = f.A[Lh + 1][i];
        t.ok((out > 0.5 ? 1 : 0) === m.classOf(m.NETS[key], x), () => `${key} class point ${i}`);
        // keyframe structure: lin = W h, z = lin + b, h = tanh z
        m.NETS[key].layers.forEach((layer, l) => {
            const h = kf[3 * l];
            layer.W.forEach((row, o) => {
                const lin = row.reduce((s, w, j) => s + w * h[j], 0);
                t.ok(near(kf[3 * l + 1][o], lin, 1e-8) && near(kf[3 * l + 2][o], lin + layer.b[o], 1e-8) && near(kf[3 * l + 3][o], Math.tanh(lin + layer.b[o]), 1e-8), `${key} keyframe ${i} ${l} ${o}`);
            });
        });
    });
    t.ok(m.RIGHT[key] === Math.round(mlp.accuracy(net, data.X, data.y) * 160) && m.RIGHT[key] === 160, `${key} right ${m.RIGHT[key]}`);
}
t.ok(m.NETS.ring2.layers.every(l => Math.abs(m.det2(l.W)) > 0.4), 'ring2 every W invertible');
t.ok(near(m.det2(m.NETS.moons.layers[0].W), 4.4 * 1.1 - (-0.5) * (-1.4), 1e-9), 'det W1');

// ── 3. best straight line: exact pairwise search ──────────────────────
function exactBest(P, y) {
    const n = P.length, ones = y.reduce((s, v) => s + v, 0);
    let best = Math.max(ones, n - ones);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const nx = -(P[j][1] - P[i][1]), ny = P[j][0] - P[i][0], c = nx * P[i][0] + ny * P[i][1];
        let right = 0;
        for (let k = 0; k < n; k++) { if (k === i || k === j) continue; right += ((nx * P[k][0] + ny * P[k][1] > c ? 1 : 0) === y[k]) ? 1 : 0; }
        best = Math.max(best, Math.max(right, n - 2 - right) + 2);
    }
    return best;
}
const H1 = m.MOONS.X.map(x => m.keyframes(m.NETS.moons, x)[3]), H2 = m.MOONS.X.map(x => m.keyframes(m.NETS.moons, x)[6]);
for (const [name, P, y] of [['input', m.MOONS.X, m.MOONS.y], ['h1', H1, m.MOONS.y], ['h2', H2, m.MOONS.y], ['ring', m.RING.X, m.RING.y]]) {
    const ex = exactBest(P, y), b = m.BEST[name];
    t.ok(b.right === ex, `best line ${name}: page ${b.right}, exact ${ex}`);
    // the reported line achieves the count
    const got = P.filter((p, i) => ((p[0] * b.n[0] + p[1] * b.n[1] > b.t ? 1 : 0) === y[i])).length;
    t.ok(got === b.right, `best line ${name} achieves ${got}`);
}

// ── 4. widest gaps against a hard-margin SVM ──────────────────────────
{
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-svm-'));
    fs.writeFileSync(path.join(tmp, 'pts.json'), JSON.stringify({ h1: H1, h2: H2, y: m.MOONS.y }));
    fs.writeFileSync(path.join(tmp, 'svm.py'), `import json, sys
import numpy as np
from sklearn.svm import SVC
d = json.load(open(sys.argv[1]))
out = {}
for k in ('h1', 'h2'):
    X = np.array(d[k]); y = np.array(d['y'])
    s = SVC(kernel='linear', C=1e9, tol=1e-10, max_iter=10000000).fit(X, y)
    w = s.coef_[0]
    m = np.min((2 * y - 1) * s.decision_function(X)) / np.linalg.norm(w)
    out[k] = float(m)
print(json.dumps(out))
`);
    const svm = JSON.parse(execFileSync('python', ['-I', path.join(tmp, 'svm.py'), path.join(tmp, 'pts.json')], { encoding: 'utf8' }));
    fs.rmSync(tmp, { recursive: true, force: true });
    // Exact maximum margin by enumeration: in 2D the widest separating strip is fixed by two
    // points (one per class, strip perpendicular to them) or three (two of one class on one
    // edge). Try every such line; keep the widest that separates all points.
    const exactGap = (P, y) => {
        const A = P.filter((_, i) => !y[i]), B = P.filter((_, i) => y[i]);
        const margin = (n, t) => { // n unit normal, class 1 on the + side
            let lo = Infinity;
            for (let i = 0; i < P.length; i++) lo = Math.min(lo, (y[i] ? 1 : -1) * (P[i][0] * n[0] + P[i][1] * n[1] - t));
            return lo;
        };
        let best = -Infinity;
        const tryNormal = (n) => {
            const L = Math.hypot(...n); if (!L) return;
            const u = [n[0] / L, n[1] / L];
            const hi0 = Math.max(...A.map(p => p[0] * u[0] + p[1] * u[1])), lo1 = Math.min(...B.map(p => p[0] * u[0] + p[1] * u[1]));
            if (lo1 > hi0) best = Math.max(best, margin(u, (hi0 + lo1) / 2));
        };
        for (const a of A) for (const b of B) tryNormal([b[0] - a[0], b[1] - a[1]]);
        for (const S of [A, B]) for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) {
            const d = [S[j][0] - S[i][0], S[j][1] - S[i][1]];
            tryNormal([-d[1], d[0]]); tryNormal([d[1], -d[0]]);
        }
        return best;
    };
    for (const [k, P] of [['h1', H1], ['h2', H2]]) {
        const ex = exactGap(P, m.MOONS.y);
        t.ok(Math.abs(m.GAP[k] - ex) <= 1e-12, `gap ${k}: page ${m.GAP[k]}, exact ${ex}`);
        t.ok(Math.abs(m.GAP[k] - svm[k]) <= 1e-3 * svm[k], `gap ${k}: page ${m.GAP[k]}, svm ${svm[k]}`);
        // what the page prints is what both say, at the printed precision
        const d = k === 'h1' ? 4 : 3;
        t.ok(m.fmt(m.GAP[k], d) === m.fmt(svm[k], d) && m.fmt(ex, d) === m.fmt(m.GAP[k], d), `gap ${k} printed ${m.fmt(m.GAP[k], d)} vs svm ${m.fmt(svm[k], d)}`);
    }
    // the ratio the squash step quotes
    t.ok(src.includes('${Math.round(GAP.h2 / GAP.h1)} times wider') && Math.round(m.GAP.h2 / m.GAP.h1) === 23, `gap ratio ${m.GAP.h2 / m.GAP.h1}`);
    const cut = Math.min(...H2.map((h, i) => (m.MOONS.y[i] ? 1 : -1) * (m.NETS.moons.v[0] * h[0] + m.NETS.moons.v[1] * h[1] + m.NETS.moons.c) / Math.hypot(...m.NETS.moons.v)));
    t.ok(near(cut, m.GAP.cut, 1e-9) && cut > 0, 'cut distance');
    console.log(`gaps: h1 ${m.GAP.h1.toFixed(5)} (svm ${svm.h1.toFixed(5)}), h2 ${m.GAP.h2.toFixed(4)} (svm ${svm.h2.toFixed(4)}), cut ${m.GAP.cut.toFixed(4)}`);
}

// ── 5. the ring: true-circle errors and the enclosure ─────────────────
{
    const { X, y } = trueCircles(720);
    const inner = X.filter((_, i) => y[i] === 0), outer = X.filter((_, i) => y[i] === 1);
    for (const key of ['ring2', 'ring3']) {
        const net = trained[key].rounded;
        const wrong = [inner, outer].map((pts, label) => pts.filter(p => (mlp.predict(net, p)[0] > 0.5 ? 1 : 0) !== label).length);
        const page = key === 'ring2' ? m.RING2_TRUTH : m.RING3_TRUTH;
        t.ok(JSON.stringify(wrong) === JSON.stringify(page), `${key} truth ${wrong} vs ${page}`);
    }
    t.ok(m.RING2_TRUTH[1] > 0 && m.RING3_TRUTH[0] + m.RING3_TRUTH[1] === 0, 'ring2 fails the true circles, ring3 does not');
    // The outer circle's image winds once around every inner image point, in every space up to
    // the last pre-activation. (The last tanh pins parts of the loop to exactly ±1 in float64,
    // which is why the text describes that frame by distances instead.)
    const winding = (loop, q) => {
        let w = 0;
        for (let k = 0; k < loop.length; k++) {
            const a = loop[k], b = loop[(k + 1) % loop.length];
            if (a[1] <= q[1]) { if (b[1] > q[1] && (b[0] - a[0]) * (q[1] - a[1]) - (q[0] - a[0]) * (b[1] - a[1]) > 0) w++; }
            else if (b[1] <= q[1] && (b[0] - a[0]) * (q[1] - a[1]) - (q[0] - a[0]) * (b[1] - a[1]) < 0) w--;
        }
        return w;
    };
    for (let f = 0; f <= 8; f++) {
        const loopF = outer.map(p => m.keyframes(m.NETS.ring2, p)[f]);
        const inside = inner.filter(p => Math.abs(winding(loopF, m.keyframes(m.NETS.ring2, p)[f])) === 1).length;
        t.ok(inside === inner.length, `inner images enclosed in frame ${f}: ${inside}/${inner.length}`);
    }
    const img = (p) => m.keyframes(m.NETS.ring2, p)[9];
    const loop = outer.map(img);
    // what the ringplay text says about the last frame
    const PX = 400 / 2.4, dense = Array.from({ length: 72000 }, (_, k) => img([0.85 * Math.cos(k * Math.PI / 36000), 0.85 * Math.sin(k * Math.PI / 36000)]));
    const innImg = inner.filter((_, i) => i % 2 === 0).map(img);
    t.ok(innImg.every(q => q[0] < 0 && q[1] < 0), 'inner circle in the bottom-left corner');
    t.ok(loop.filter(q => Math.max(Math.abs(q[0]), Math.abs(q[1])) > 0.99).length > 0.85 * loop.length, 'loop pressed against the edges');
    const within = innImg.filter(q => dense.some(a => Math.hypot(a[0] - q[0], a[1] - q[1]) * PX < 1)).length;
    t.ok(within > innImg.length / 2, `most of the inner circle within a pixel of the loop: ${within}/${innImg.length}`);
    t.ok(src.includes('presses the inner circle into the bottom-left corner'), 'ringplay text');
    // the cut crosses that loop, as the text says: both sides of the line hold outer points
    const sides = new Set(loop.map(h => m.NETS.ring2.v[0] * h[0] + m.NETS.ring2.v[1] * h[1] + m.NETS.ring2.c > 0));
    t.ok(sides.size === 2, 'cut crosses the outer loop');
    // the page's TRUE_CIRCLES are the same points
    t.ok(m.TRUE_PER === 720 && m.TRUE_CIRCLES[0].every((p, i) => near(p[0], inner[i][0], 1e-8) && near(p[1], inner[i][1], 1e-8)), 'true circles');
}

// ── 6. the ring study ─────────────────────────────────────────────────
{
    const st = ringStudy(L);
    const w2 = ['w2-d1', 'w2-d2', 'w2-d3', 'w2-d4'].flatMap(k => st[k]);
    const med = (a) => { const s = [...a].sort((p, q) => p - q); return (s[9] + s[10]) / 2; };
    const meds = ['w2-d1', 'w2-d2', 'w2-d3', 'w2-d4'].map(k => med(st[k].map(e => e.truth)));
    const S = m.RING_STUDY;
    t.ok(w2.length === S.width2 && w2.filter(e => e.truth === 1).length === S.width2Perfect, 'width-2 perfect count');
    t.ok(Math.max(...w2.map(e => e.truth)).toFixed(4) === S.width2Best.toFixed(4), `width-2 best ${Math.max(...w2.map(e => e.truth))}`);
    t.ok(Math.min(...meds).toFixed(3) === S.width2MedianLo.toFixed(3) && Math.max(...meds).toFixed(3) === S.width2MedianHi.toFixed(3), `medians ${meds}`);
    t.ok(w2.filter(e => e.train === 1).length === S.width2TrainPerfect, 'width-2 train-perfect count');
    t.ok(st['w3-d1'].length === S.width3 && st['w3-d1'].filter(e => e.truth === 1).length === S.width3Perfect, 'width-3 perfect count');
    // the shown ring2 net is the best of the 80
    t.ok(near(1 - (m.RING2_TRUTH[0] + m.RING2_TRUTH[1]) / 1440, S.width2Best, 5e-5), 'shown net is the best width-2 net');
    console.log(`ring study: width 2 best ${S.width2Best}, medians ${meds.map(v => v.toFixed(3)).join('/')}, train-perfect ${S.width2TrainPerfect}; width 3 perfect ${S.width3Perfect}/20`);
}

// ── 7. tours, prompts, formulas ───────────────────────────────────────
const prompts = [];
const SEEDS = 600;
for (let seed = 1; seed <= SEEDS; seed++) {
    const steps = m.generateSteps(seed);
    t.ok(steps.length === 17, `seed ${seed}: ${steps.length} steps`);
    const P = steps[0].p;
    t.ok(m.TOUR_CANDIDATES.some(c => c[0] === P[0] && c[1] === P[1]), 'P is a candidate');
    const f = m.keyframes(m.NETS.moons, P);
    steps.forEach((s, i) => {
        t.ok(clean(s.explanation), () => `seed ${seed} step ${i} text: ${s.explanation}`);
        t.ok(m.ACTS.some(a => a.id === s.act && a.label === s.actName), `act name ${s.actName}`);
        const tex = m.formulaFor(s);
        t.ok(clean(tex) && (tex.match(/\\begin\{/g) ?? []).length === (tex.match(/\\end\{/g) ?? []).length && (tex.match(/\{/g) ?? []).length === (tex.match(/\}/g) ?? []).length, () => `formula ${seed} ${i}: ${tex}`);
        if (s.net === 'moons' && ['stretch', 'shift', 'squash'].includes(s.kind)) t.ok(s.stage === 3 * s.layer + { stretch: 1, shift: 2, squash: 3 }[s.kind], 'stage');
    });
    t.ok(steps[0].explanation.includes(m.vec(P, 1)), 'P quoted');
    t.ok(steps[2].explanation.includes(m.vec(f[1])) && steps[3].explanation.includes(m.vec(f[2])) && steps[4].explanation.includes(m.vec(f[3])), 'layer-1 positions quoted');
    t.ok(steps[9].explanation.includes(m.fmt(m.scoreOf(m.NETS.moons, f[6]))) && steps[9].explanation.includes(m.scoreOf(m.NETS.moons, f[6]) > 0 ? 'called orange' : 'called blue'), 'score quoted');
    for (let i = 0; i + 1 < steps.length; i++) {
        const p = m.predictFor(steps[i], steps[i + 1]);
        const nx = steps[i + 1];
        if (!p) { t.ok(!(nx.ask && nx.net === 'moons'), 'asked step has a prompt'); continue; }
        t.ok(nx.ask, 'prompt only when asked');
        t.ok(clean(p.question) && clean(p.because) && new Set(p.options).size === p.options.length, 'prompt text');
        const l = nx.layer;
        let truth;
        if (nx.kind === 'stretch') {
            const W = m.NETS.moons.layers[l].W, h = f[3 * l], c = nx.coord;
            truth = W[c][0] * h[0] + W[c][1] * h[1] > 0 ? 0 : 1;          // independent sum
            t.ok(m.COORDS[`s${l}`].includes(c), 'allowed coordinate');
            // matches what the next step actually shows
            t.ok((f[nx.stage][c] > 0 ? 0 : 1) === p.correct, 'stretch prompt vs next step');
            t.ok(Math.abs(f[3 * l + 1][c]) >= 0.05, 'clear sign');
            prompts.push({ ...p, seed, kind: 's', layer: l, keeps: (h[c] > 0 ? 0 : 1), coord: c });
        } else {
            const z = f[3 * l + 2], h = f[3 * l + 3];
            const moved = [Math.abs(z[0] - Math.tanh(z[0])), Math.abs(z[1] - Math.tanh(z[1]))];
            truth = moved[0] > moved[1] ? 0 : 1;
            t.ok((Math.abs(z[0] - h[0]) > Math.abs(z[1] - h[1]) ? 0 : 1) === p.correct, 'squash prompt vs next step');
            t.ok(Math.abs(Math.abs(z[0]) - Math.abs(z[1])) >= 0.15, 'clear squash');
            prompts.push({ ...p, seed, kind: 'm', layer: l });
        }
        t.ok(truth === p.correct, () => `seed ${seed} prompt ${i}: ${p.question}`);
    }
}
// the ASK tables are the candidates' own cell counts
for (const k of ['s0', 'm0', 's1', 'm1']) {
    const usable = Object.keys(m.ASK[k]);
    const counts = usable.map(c => m.CELL_COUNTS[k][c]);
    usable.forEach((c, i) => t.ok(near(m.ASK[k][c] * counts[i], Math.min(...counts), 1e-9), `ASK ${k} ${c}`));
}
t.ok(JSON.stringify(m.COORDS.s0) === '[1]' && JSON.stringify(m.COORDS.s1) === '[0,1]', `coords ${JSON.stringify(m.COORDS)}`);

// ── 8. the scene ──────────────────────────────────────────────────────
for (const key of ['moons', 'ring2']) {
    for (const opts of [{}, { squash: false }]) {
        const sc = m.buildScene(key, opts);
        const net = m.NETS[key];
        const last = sc.nFrames - 1;
        t.ok(sc.nFrames === 3 * net.layers.length + 1, 'frame count');
        sc.points.forEach((vi, i) => {
            const kf = m.keyframes(net, (key === 'moons' ? m.MOONS : m.RING).X[i], opts);
            kf.forEach((q, k) => t.ok(near(sc.frames[k][2 * vi], q[0], 1e-12) && near(sc.frames[k][2 * vi + 1], q[1], 1e-12), 'frame = keyframe'));
            // every data point inside its keyframe's view
            sc.views.forEach((v, k) => {
                const x = sc.frames[k][2 * vi], y = sc.frames[k][2 * vi + 1];
                if (k === 0 || k % 3 !== 0 || opts.squash === false) t.ok(Math.abs(x - v.cx) <= v.span / 2 + 1e-9 && Math.abs(y - v.cy) <= v.span / 2 + 1e-9, `${key} point ${i} in view ${k}`);
            });
        });
        // the contour lands on the cut line in the last space
        const [cs, cc] = sc.contour;
        t.ok(cc > 20 && cc % 2 === 0, `${key} contour vertices ${cc}`);
        let worst = 0;
        for (let k = 0; k < cc; k++) {
            const x = sc.frames[last][2 * (cs + k)], y = sc.frames[last][2 * (cs + k) + 1];
            worst = Math.max(worst, Math.abs(net.v[0] * x + net.v[1] * y + net.c) / Math.hypot(...net.v));
        }
        const tol = 1e-6;
        t.ok(worst < tol, `${key} ${opts.squash === false ? 'no squash' : ''} contour off the cut by ${worst}`);
        if (opts.squash === false) {
            // no squash: the input contour is one straight line
            const pts = Array.from({ length: cc }, (_, k) => [sc.frames[0][2 * (cs + k)], sc.frames[0][2 * (cs + k) + 1]]);
            const [a, b] = [pts[0], pts[pts.length - 1]];
            t.ok(pts.every(p => Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) < 1e-6), `${key} straight boundary without squash`);
        }
        // frameAt: integer stages are keyframes, half stages midpoints
        for (let k = 0; k < last; k++) {
            const a = m.frameAt(sc, k).pos, h = m.frameAt(sc, k + 0.5).pos;
            t.ok(a.every((v, i) => near(v, sc.frames[k][i], 1e-12)) && h.every((v, i) => near(v, (sc.frames[k][i] + sc.frames[k + 1][i]) / 2, 1e-9)), 'frameAt');
        }
        t.ok(m.frameAt(sc, last).pos.every((v, i) => near(v, sc.frames[last][i], 1e-12)), 'frameAt end');
        // wrong arcs are exactly the misclassified circle vertices
        if (key === 'ring2' && opts.squash !== false) t.ok(sc.wrong.length === 7 && sc.wrong.every(vi => sc.circles.some(([s0, c0]) => vi >= s0 && vi < s0 + c0)), `wrong ${sc.wrong.length}`);
    }
}
// no squash: the moons network collapses to one affine map getting 116
{
    const net = m.NETS.moons;
    const [A, B] = net.layers;
    const M = A.W.map((_, o) => [0, 1].map(j => B.W[o][0] * A.W[0][j] + B.W[o][1] * A.W[1][j]));
    const c = [0, 1].map(o => B.W[o][0] * A.b[0] + B.W[o][1] * A.b[1] + B.b[o]);
    const right = m.MOONS.X.filter((x, i) => {
        const h = [0, 1].map(o => M[o][0] * x[0] + M[o][1] * x[1] + c[o]);
        return ((net.v[0] * h[0] + net.v[1] * h[1] + net.c > 0) ? 1 : 0) === m.MOONS.y[i];
    }).length;
    t.ok(right === m.rightOn(net, m.MOONS, { squash: false }) && right === 116 && right <= m.BEST.input.right, `no-squash ${right}`);
    t.ok(m.rightOn(net, m.MOONS, { W1: [[4.4, -0.5], [-2.2, 0.25]] }) === 118 && m.det2([[4.4, -0.5], [-2.2, 0.25]]) === 0, 'flatten');
}
t.ok(m.pointAt(m.NETS.moons, [0.3, 0.2], 1.5, {}).every((v, i) => near(v, (m.keyframes(m.NETS.moons, [0.3, 0.2])[1][i] + m.keyframes(m.NETS.moons, [0.3, 0.2])[2][i]) / 2, 1e-12)), 'pointAt');
t.ok(m.stageName(0, 2) === 'input' && m.stageName(3, 2).includes('squash') && m.stageName(6, 2).includes('ready to cut') && m.stageName(4, 2).includes('W₂'), 'stage names');

// ── 9. the PyTorch snippet ────────────────────────────────────────────
{
    const code = src.match(/const codeExample = `([\s\S]*?)`;/)[1];
    const expected = code.split('\n').filter(l => /^print/.test(l)).map(l => l.split('#')[1].split('->')[0]).join(' ').replace(/\s+/g, ' ').trim();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-code-'));
    fs.writeFileSync(path.join(tmp, 'snippet.py'), code);
    const got = execFileSync('python', ['-I', path.join(tmp, 'snippet.py')], { encoding: 'utf8' }).replace(/\s+/g, ' ').trim();
    fs.rmSync(tmp, { recursive: true, force: true });
    t.ok(got === expected, () => `snippet\n${got}\nvs\n${expected}`);
    // its weights are the page's
    t.ok(code.includes('W1 = torch.tensor([[4.4, -0.5], [-1.4, 1.1]]); b1 = torch.tensor([-0.1, 0.1])') && code.includes('W2 = torch.tensor([[1.8, -2.7], [4.1, 5.7]]);  b2 = torch.tensor([3.9, -0.2])') && code.includes('v = torch.tensor([5.8, -7.3]); c = -4.7'), 'snippet weights');
}

// ── report ────────────────────────────────────────────────────────────
const lastBy = new Map();
const S = prompts.filter(p => p.kind === 's'), Mv = prompts.filter(p => p.kind === 'm');
const all = balance(prompts, {
    'same as the last answer': p => { const l = lastBy.get(p.seed); lastBy.set(p.seed, p.correct); return l ?? 0; },
});
const sRep = balance(S, { 'keeps its sign': p => p.keeps, 'layer 1 → positive, layer 2 → negative': p => p.layer });
const mRep = balance(Mv, { 'layer 1 → second, layer 2 → first': p => (p.layer === 0 ? 1 : 0) });
// all prompts mix two label sets, so a fixed label is only meaningful within one kind
t.ok(Math.abs(all.best - all.chance) <= 10 && !/ ([0-3]\d|[6-9]\d)\.\d%/.test(all.text.split('(chance')[1]), `balance ${all.text}`);
for (const r of [sRep, mRep]) t.ok(Math.abs(r.best - r.chance) <= 10 && Math.abs(r.bestLabel - r.chance) <= 10, `balance ${r.text}`);
for (const r of [sRep]) t.ok(!/ (6[1-9]|[7-9]\d)\.\d%/.test(r.text) && !/ ([0-3]\d)\.\d%/.test(r.text), `strategies ${r.text}`);
console.log('all:', all.text);
console.log('sign prompts:', sRep.text);
console.log('squash prompts:', mRep.text);
console.log(`${(prompts.length / SEEDS).toFixed(2)} prompts per tour; best lines ${m.BEST.input.right}/${m.BEST.h1.right}/${m.BEST.h2.right}/${m.BEST.ring.right}; ring2 truth ${m.RING2_TRUTH}`);
t.done();
