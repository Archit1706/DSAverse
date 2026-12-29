// Neural Network Playground page suite.  node neural-network-playground.test.mjs "<repo root>" [--quick]
// Ground truth: an independent float64 MLP of any shape (own forward, backward,
// SGD / momentum / Adam), checked against the engine in lockstep; independent
// geometry for the edge lines; independent recounts of every quoted number.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { loadPage, counter, clean, balance } from './_slice.mjs';

const root = process.argv[2];
const QUICK = process.argv.includes('--quick');
const t = counter('neural-network-playground');
const rel = 'app/neural-networks/neural-network-playground/page.js';
const src = fs.readFileSync(path.join(root, rel), 'utf8');
const m = await loadPage(root, rel, {
    libs: {
        'lib/random.js': ['createRng', 'randomSeed'],
        'lib/ml/mlp.js': ['createMLP', 'cloneMLP', 'forward', 'lossAndGrads', 'createOptimizer'],
        'lib/ml/datasets.js': ['makeDataset'],
        'components/ml/colors.js': ['AI_COLORS'],
    },
    exports: ['FIELD', 'N_POINTS', 'DATASETS', 'gridOf', 'GRID', 'GRID_POINTS', 'PIC_GRID', 'PIC_POINTS', 'SAME_W',
        'makeData', 'buildNet', 'paramCount', 'probsOf', 'evaluate', 'unitSpread', 'unitTerms', 'tileValues', 'edgeSegment',
        'f2', 'f3', 'pct', 'pctTex', 'r2', 'sig3', 'tex', 'tidy', 'par', 'pt', 'lin', 'linTex', 'sumTex',
        'TOUR', 'TOUR_SIZES', 'TOUR_STEPS', 'SNAPS', 'TOUR_PARAMS', 'EVAL_EVERY', 'DEFAULT_SEED', 'trainRun', 'at', 'layer1', 'meanSharpness',
        'ASK_MARGIN', 'SIGN_OPTIONS', 'layer1Candidates', 'chooseAsks', 'ACTS', 'buildTour', 'tourOf', 'generateSteps', 'predictFor', 'SAME_STUDY'],
});
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const { createMLP, createOptimizer, lossAndGrads, forward: engineForward } = await import(pathToFileURL(path.join(root, 'lib/ml/mlp.js')).href);
const { makeDataset } = await import(pathToFileURL(path.join(root, 'lib/ml/datasets.js')).href);
const katex = (await import(pathToFileURL(path.join(root, 'node_modules/katex/dist/katex.mjs')).href)).default;

// ── independent float64 network, any shape ────────────────────────────
const ACT = {
    tanh: [Math.tanh, (z) => 1 - Math.tanh(z) ** 2],
    relu: [(z) => (z > 0 ? z : 0), (z) => (z > 0 ? 1 : 0)],
    sigmoid: [(z) => 1 / (1 + Math.exp(-z)), (z) => { const s = 1 / (1 + Math.exp(-z)); return s * (1 - s); }],
    linear: [(z) => z, () => 1],
};
const sigm = (z) => 1 / (1 + Math.exp(-z));
const copyNet = (net) => ({ sizes: [...net.sizes], act: net.activation, W: net.W.map(w => Array.from(w)), b: net.b.map(v => Array.from(v)) });
function fwd(net, X) {
    const L = net.sizes.length - 1, f = ACT[net.act][0];
    const hs = [X.map(r => r.slice())], zs = [null];
    for (let l = 0; l < L; l++) {
        const nIn = net.sizes[l], nOut = net.sizes[l + 1];
        const Z = X.map((_, s) => Array.from({ length: nOut }, (__, o) => {
            let v = net.b[l][o];
            for (let i = 0; i < nIn; i++) v += net.W[l][o * nIn + i] * hs[l][s][i];
            return v;
        }));
        zs.push(Z);
        hs.push(Z.map(r => r.map(l === L - 1 ? sigm : f)));
    }
    return { hs, zs };
}
const bce = (z, y) => (y ? Math.log1p(Math.exp(-z)) : Math.log1p(Math.exp(z)));
function grads(net, X, y, l2 = 0) {
    const { hs, zs } = fwd(net, X);
    const L = net.sizes.length - 1, N = X.length, d = ACT[net.act][1];
    let delta = hs[L].map((r, s) => [(r[0] - y[s]) / N]);
    const gW = [], gb = [];
    for (let l = L - 1; l >= 0; l--) {
        const nIn = net.sizes[l], nOut = net.sizes[l + 1];
        const w = new Array(nOut * nIn).fill(0), bb = new Array(nOut).fill(0);
        for (let s = 0; s < N; s++) for (let o = 0; o < nOut; o++) {
            bb[o] += delta[s][o];
            for (let i = 0; i < nIn; i++) w[o * nIn + i] += delta[s][o] * hs[l][s][i];
        }
        for (let i = 0; i < w.length; i++) w[i] += l2 * net.W[l][i];
        gW[l] = w; gb[l] = bb;
        if (l > 0) {
            delta = X.map((_, s) => Array.from({ length: nIn }, (__, i) => {
                let v = 0;
                for (let o = 0; o < nOut; o++) v += delta[s][o] * net.W[l][o * nIn + i];
                return v * d(zs[l][s][i]);
            }));
        }
    }
    return { gW, gb };
}
/** One optimiser step on a copy, from the formulas: SGD, PyTorch-style momentum (μ = 0.9), Adam (0.9, 0.999, 1e-8). */
function indepOpt(type, lr) {
    let t = 0, M = null, V = null;
    return (net, g) => {
        t++;
        if (!M) { M = g.gW.map(w => w.map(() => 0)).concat(g.gb.map(v => v.map(() => 0))); V = M.map(a => a.map(() => 0)); }
        const params = [...net.W, ...net.b], gs = [...g.gW, ...g.gb];
        params.forEach((p, k) => p.forEach((_, i) => {
            const gi = gs[k][i];
            if (type === 'sgd') p[i] -= lr * gi;
            else if (type === 'momentum') { M[k][i] = 0.9 * M[k][i] + gi; p[i] -= lr * M[k][i]; }
            else {
                M[k][i] = 0.9 * M[k][i] + 0.1 * gi;
                V[k][i] = 0.999 * V[k][i] + 0.001 * gi * gi;
                p[i] -= lr * (M[k][i] / (1 - 0.9 ** t)) / (Math.sqrt(V[k][i] / (1 - 0.999 ** t)) + 1e-8);
            }
        }));
    };
}
const maxDiff = (a, b) => Math.max(...a.W.flatMap((w, l) => Array.from(w).map((v, i) => Math.abs(v - b.W[l][i]))), ...a.b.flatMap((v, l) => Array.from(v).map((q, i) => Math.abs(q - b.b[l][i]))));
const lossOf = (net, X, y) => fwd(net, X).zs.at(-1).reduce((a, r, s) => a + bce(r[0], y[s]), 0) / X.length;
const rightOf = (net, X, y) => fwd(net, X).hs.at(-1).filter((r, s) => (r[0] >= 0.5 ? 1 : 0) === y[s]).length;
const unminus = (s) => Number(String(s).replace(/−/g, '-'));
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
const med = (a) => { const b = [...a].sort((x, y) => x - y); const k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };

// ── 1. constants, data, grids ─────────────────────────────────────────
t.ok(m.TOUR_PARAMS === 105 && m.paramCount([2, 8, 8, 1]) === 2 * 8 + 8 + 8 * 8 + 8 + 8 + 1, 'tour parameter count');
for (let k = 0; k < 300; k++) {
    const rng = createRng(k + 1);
    const sizes = [2, ...Array.from({ length: rng.int(0, 4) }, () => rng.int(1, 8)), 1];
    const net = createMLP(sizes, { seed: k });
    t.ok(m.paramCount(sizes) === net.W.reduce((a, w) => a + w.length, 0) + net.b.reduce((a, v) => a + v.length, 0), `paramCount ${sizes}`);
}
for (const [kind] of m.DATASETS) {
    for (let seed = 1; seed <= 12; seed++) {
        for (const noise of [0, 0.1, 0.2]) {
            const d = m.makeData(kind, noise, seed);
            const tr = makeDataset(kind, { n: 200, noise, seed: seed * 3 + 1 }), va = makeDataset(kind, { n: 200, noise, seed: seed * 3 + 2 });
            t.ok(JSON.stringify(d.train) === JSON.stringify(tr) && JSON.stringify(d.val) === JSON.stringify(va), `data ${kind} ${seed}`);
        }
    }
}
{
    for (const noise of [0, 0.1, 0.2]) {
        let inside = 0, total = 0;
        for (const [kind] of m.DATASETS) for (let seed = 1; seed <= 12; seed++) { const d = m.makeData(kind, noise, seed); for (const [x, y] of d.train.X) { total++; if (Math.abs(x) <= 1.2 && Math.abs(y) <= 1.2) inside++; } }
        console.log(`points inside the drawn field at noise ${noise}: ${inside}/${total}`);
        if (noise === 0) t.ok(inside === total, 'noise-free data inside the field');
    }
}
for (let seed = 1; seed <= 100; seed++) t.ok(m.makeData('spiral', 0.1, seed).train.y.filter(v => v === 1).length === 100, 'spiral is 100/100');
for (const [n, P] of [[m.GRID, m.GRID_POINTS], [m.PIC_GRID, m.PIC_POINTS]]) {
    t.ok(P.length === n * n, 'grid size');
    const step = 2.4 / n;
    P.forEach(([x, y], k) => t.ok(near(x, -1.2 + ((k % n) + 0.5) * step, 1e-12) && near(y, 1.2 - (Math.floor(k / n) + 0.5) * step, 1e-12), `grid point ${k}`));
}

// ── 2. building, evaluating, the tour's training ─────────────────────
for (let seed = 1; seed <= 30; seed++) {
    const sizes = [2, 8, 8, 1];
    const r = m.buildNet(sizes, 'tanh', seed), ref = createMLP(sizes, { activation: 'tanh', output: 'sigmoid', seed: seed * 5 + 3 });
    t.ok(maxDiff(r, ref) === 0, 'random start is lib/ml\'s own');
    const s = m.buildNet(sizes, 'tanh', seed, 'same'), z = m.buildNet(sizes, 'tanh', seed, 'zero');
    t.ok(s.W.every(w => w.every(v => v === 0.5)) && z.W.every(w => w.every(v => v === 0)) && [...s.b, ...z.b].every(b => b.every(v => v === 0)), 'same and zero starts');
    const d = m.makeData('spiral', 0.1, seed);
    const ev = m.evaluate(r, d.val), ind = copyNet(r);
    t.ok(near(ev.loss, lossOf(ind, d.val.X, d.val.y), 1e-12) && ev.right === rightOf(ind, d.val.X, d.val.y) && near(ev.acc, ev.right / 200, 1e-15), `evaluate ${seed}`);
}
// lockstep: every step of the tour's three runs, the engine's update against an independent Adam step from the same weights
const lockSeeds = QUICK ? [7] : [7, 1, 2, 3];
let worstStep = 0;
for (const seed of lockSeeds) {
    const d = m.makeData('spiral', 0.1, seed);
    for (const init of ['random', 'same', 'zero']) {
        const net = m.buildNet(m.TOUR_SIZES, 'tanh', seed, init);
        const opt = createOptimizer(net, { type: 'adam', lr: 0.03 });
        const ind = indepOpt('adam', 0.03);
        for (let k = 0; k < m.TOUR_STEPS; k++) {
            const before = copyNet(net);
            const g = grads(before, d.train.X, d.train.y);
            ind(before, g);
            opt.step(lossAndGrads(net, d.train.X, d.train.y));
            const diff = maxDiff(net, before);
            worstStep = Math.max(worstStep, diff);
            t.ok(diff < 1e-9, () => `lockstep ${seed} ${init} step ${k}: ${diff}`);
        }
        const run = m.trainRun(d, m.buildNet(m.TOUR_SIZES, 'tanh', seed, init), m.SNAPS);
        t.ok(maxDiff(run.net, net) === 0, `trainRun ${seed} ${init} is that run`);
        t.ok(run.curve.length === m.TOUR_STEPS / m.EVAL_EVERY + 1 && run.curve.every((c, i) => c.step === i * m.EVAL_EVERY) && run.end === run.curve.at(-1), 'curve shape');
        for (const k of m.SNAPS) {
            const c = m.at(run, k), sn = copyNet(run.snaps[k]);
            t.ok(near(c.train, lossOf(sn, d.train.X, d.train.y), 1e-10) && c.right === rightOf(sn, d.train.X, d.train.y) && near(c.valAcc, rightOf(sn, d.val.X, d.val.y) / 200, 1e-15) && near(c.val, lossOf(sn, d.val.X, d.val.y), 1e-10), `curve at ${k}`);
        }
        if (init === 'same') t.ok(m.unitSpread(run.net) === 0, `same start stays copies ${seed}`);
        if (init === 'zero') t.ok([...run.net.W, ...run.net.b].every(w => w.every(v => v === 0)) && run.end.right === 100 && near(run.end.train, Math.LN2, 1e-13), `zero start frozen ${seed}`);
    }
}
// Explore's other settings: a few lockstep steps for every activation and optimiser, with and without weight decay
let worstLab = 0;
for (const act of ['tanh', 'relu', 'sigmoid', 'linear']) {
    for (const [type, lr] of [['sgd', 0.3], ['momentum', 0.1], ['adam', 0.03], ['adam', 3]]) {
        for (const [l2, hidden] of [[0, [8, 8]], [0.01, [3, 5, 2]], [0.001, []]]) {
            const sizes = [2, ...hidden, 1];
            const d = m.makeData('moons', 0.1, 5);
            const net = m.buildNet(sizes, act, 5);
            const opt = createOptimizer(net, { type, lr });
            const ind = indepOpt(type, lr);
            for (let k = 0; k < 20; k++) {
                const before = copyNet(net);
                ind(before, grads(before, d.train.X, d.train.y, l2));
                opt.step(lossAndGrads(net, d.train.X, d.train.y, { l2 }));
                const diff = maxDiff(net, before);
                worstLab = Math.max(worstLab, diff);
                t.ok(diff < 1e-8 * Math.max(1, lr), () => `lab lockstep ${act} ${type} ${lr} ${l2} ${sizes} step ${k}: ${diff}`);
            }
        }
    }
}
console.log(`training: worst single-step difference ${worstStep.toExponential(1)} on the tour runs, ${worstLab.toExponential(1)} on the Explore settings`);
// tourOf is deterministic
{
    const a = m.tourOf(11), b = m.tourOf(11);
    t.ok(maxDiff(a.main.net, b.main.net) === 0 && JSON.stringify(m.generateSteps(a).map(s => s.explanation)) === JSON.stringify(m.generateSteps(b).map(s => s.explanation)), 'tour deterministic');
}

// ── 3. units: terms, spread, pictures, edge lines ─────────────────────
for (let k = 0; k < 200; k++) {
    const rng = createRng(500 + k);
    const act = rng.pick(['tanh', 'relu', 'sigmoid', 'linear']);
    const sizes = [2, ...Array.from({ length: rng.int(1, 4) }, () => rng.int(1, 8)), 1];
    const net = m.buildNet(sizes, act, k + 1);
    const ind = copyNet(net);
    const x = [rng.next() * 2.4 - 1.2, rng.next() * 2.4 - 1.2];
    const { hs, zs } = fwd(ind, [x]);
    for (let l = 1; l < sizes.length; l++) {
        for (let u = 0; u < sizes[l]; u++) {
            const r = m.unitTerms(net, x, l, u);
            const sum = r.terms.reduce((a, q) => a + q.t, 0) + r.b;
            t.ok(r.terms.length === sizes[l - 1] && r.terms.every((q, i) => q.i === i && near(q.a, hs[l - 1][0][i], 1e-12) && q.w === net.W[l - 1][u * sizes[l - 1] + i] && near(q.t, q.w * q.a, 1e-15)), 'unitTerms rows');
            t.ok(near(r.z, zs[l][0][u], 1e-10) && near(sum, r.z, 1e-10) && near(r.a, hs[l][0][u], 1e-12), `unitTerms ${act} ${l} ${u}`);
        }
    }
    // spread: recomputed by comparing every pair of units
    let sp = 0;
    for (let l = 0; l < sizes.length - 2; l++) for (let o = 0; o < sizes[l + 1]; o++) for (let o2 = 0; o2 < sizes[l + 1]; o2++) {
        sp = Math.max(sp, Math.abs(net.b[l][o] - net.b[l][o2]) / 2);
        for (let i = 0; i < sizes[l]; i++) sp = Math.max(sp, Math.abs(net.W[l][o * sizes[l] + i] - net.W[l][o2 * sizes[l] + i]) / 2);
    }
    const s = m.unitSpread(net);
    t.ok(s >= sp - 1e-15 && s <= 2 * sp + 1e-15 && (s === 0) === (sp === 0), `unitSpread bounds ${s} ${sp}`);
    // pictures
    const A = engineForward(net, m.GRID_POINTS).A;
    const g = fwd(ind, m.GRID_POINTS).hs;
    const L = sizes.length - 1;
    for (let l = 0; l <= L; l++) {
        const u = rng.int(0, sizes[l] - 1);
        const tv = m.tileValues(net, A, l, u);
        const raw = g[l].map(r => r[u]);
        const max = Math.max(...raw.map(Math.abs));
        const want = raw.map(v => (l === 0 ? v / 1.2 : l === L ? 1 - 2 * v : act === 'tanh' ? v : act === 'sigmoid' ? 2 * v - 1 : max > 0 ? v / max : 0));
        t.ok(tv.length === 576 && want.every((v, i) => near(tv[i], v, 1e-9)) && Array.from(tv).every(v => v >= -1 - 1e-12 && v <= 1 + 1e-12), `tileValues ${act} layer ${l}`);
    }
}
{
    const z = m.buildNet([2, 8, 8, 1], 'tanh', 3, 'zero'), s = m.buildNet([2, 8, 8, 1], 'tanh', 3, 'same');
    t.ok(m.unitSpread(z) === 0 && m.unitSpread(s) === 0 && m.unitSpread(m.buildNet([2, 8, 8, 1], 'tanh', 3)) > 0.1, 'spread of the three starts');
}
for (let k = 0; k < 3000; k++) {
    const rng = createRng(9000 + k);
    const a = rng.normal(0, 3), b = rng.normal(0, 3), c = rng.normal(0, 2);
    const seg = m.edgeSegment(a, b, c);
    // independent: sample the boundary of the square and look for sign changes of a·x + b·y + c
    let changes = 0;
    const N = 4000;
    const perim = (u) => { const q = u * 4, f = q % 1; return q < 1 ? [-1.2 + 2.4 * f, -1.2] : q < 2 ? [1.2, -1.2 + 2.4 * f] : q < 3 ? [1.2 - 2.4 * f, 1.2] : [-1.2, 1.2 - 2.4 * f]; };
    for (let i = 0; i < N; i++) { const [x1, y1] = perim(i / N), [x2, y2] = perim((i + 1) / N); if (Math.sign(a * x1 + b * y1 + c) !== Math.sign(a * x2 + b * y2 + c)) changes++; }
    if (changes >= 2) {
        t.ok(seg !== null && seg.every(([x, y]) => near(a * x + b * y + c, 0, 1e-9) && Math.abs(x) <= 1.2 + 1e-12 && Math.abs(y) <= 1.2 + 1e-12 && (near(Math.abs(x), 1.2, 1e-9) || near(Math.abs(y), 1.2, 1e-9))) && Math.hypot(seg[0][0] - seg[1][0], seg[0][1] - seg[1][1]) > 0, () => `edgeSegment ${a} ${b} ${c}`);
    } else if (changes === 0) t.ok(seg === null, () => `edgeSegment misses the square ${a} ${b} ${c}: ${JSON.stringify(seg)}`);
}

// ── 4. the prompt ─────────────────────────────────────────────────────
const PROMPT_SEEDS = QUICK ? 200 : 2000;
const prompts = [];
let fallbacks = 0, candMin = Infinity;
for (let seed = 1; seed <= PROMPT_SEEDS; seed++) {
    const d = m.makeData('spiral', 0.1, seed);
    const net = m.trainRun(d, m.buildNet(m.TOUR_SIZES, 'tanh', seed)).net;
    const cands = m.layer1Candidates(net, d.train);
    // independent candidate list
    let n = 0;
    for (let k = 0; k < 8; k++) {
        const a = net.W[0][2 * k], b = net.W[0][2 * k + 1], c = net.b[0][k];
        d.train.X.forEach(([x, y]) => {
            const z = a * x + b * y + c, r = (v) => Math.round(v * 100) / 100, zs = r(a) * r(x) + r(b) * r(y) + r(c);
            if (Math.abs(z) >= 0.15 && Math.abs(zs) >= 0.15 && Math.sign(z) === Math.sign(zs)) n++;
        });
    }
    t.ok(cands.length === n, `candidate count ${seed}`);
    const asks = m.chooseAsks(cands, createRng(seed * 31 + 7));
    // replay the draws to count fallbacks
    {
        const rng = createRng(seed * 31 + 7), used = [];
        for (let q = 0; q < asks.length; q++) {
            const pos = rng.next() < 0.5, lab = rng.next() < 0.5 ? 1 : 0;
            const free = cands.filter(c => !used.includes(c.k));
            const exact = free.filter(c => c.positive === pos && c.label === lab);
            candMin = Math.min(candMin, exact.length);
            if (exact.length === 0) fallbacks++;
            t.ok(asks[q].positive === pos, 'the sign drawn is the sign asked');
            rng.next();
            used.push(asks[q].k);
        }
    }
    t.ok(asks.length === 2 && asks[0].k !== asks[1].k, `two asks on different units ${seed}`);
    for (const q of asks) {
        const steps = [{ kind: 'ask', ask: q }, { kind: 'reveal', ask: q }];
        const p = m.predictFor(steps[0], steps[1]);
        // independent truth from the exact weights, and from the numbers printed in the question
        const a = net.W[0][2 * q.k], b = net.W[0][2 * q.k + 1], c = net.b[0][q.k];
        const [x, y] = d.train.X[q.s];
        const z = a * x + b * y + c;
        const nums = p.question.match(/a = (−?[\d.]+), b = (−?[\d.]+), c = (−?[\d.]+).*\(x, y\) = \((−?[\d.]+), (−?[\d.]+)\)/).slice(1).map(unminus);
        const zShown = nums[0] * nums[3] + nums[1] * nums[4] + nums[2];
        t.ok(p.correct === (z > 0 ? 0 : 1) && p.correct === (zShown > 0 ? 0 : 1) && Math.abs(zShown) >= 0.15 - 1e-12, () => `prompt truth ${seed}: z ${z}, shown ${zShown}`);
        t.ok(near(q.z, z, 1e-12) && near(q.h, Math.tanh(z), 1e-15) && q.label === d.train.y[q.s], 'ask fields');
        t.ok(p.options.length === 2 && new Set(p.options).size === 2 && clean(p.question) && clean(p.because) && p.because.includes(`≈ ${m.f2(z)}`) && p.because.includes(z > 0 ? 'above 0' : 'below 0'), () => `prompt text ${p.because}`);
        t.ok(m.predictFor(steps[1], steps[0]) === null && m.predictFor(steps[0], null) === null, 'prompt only on ask → reveal');
        prompts.push({ ...p, q, x, y, a, b, c, zShown });
    }
}
const strategies = {
    'class 1 → negative': (p) => (p.q.label === 1 ? 1 : 0),
    'class 1 → positive': (p) => (p.q.label === 1 ? 0 : 1),
    'sign of c': (p) => (p.c > 0 ? 0 : 1),
    'sign of a·x + b·y (no c)': (p) => (p.a * p.x + p.b * p.y > 0 ? 0 : 1),
    'sign of the largest term': (p) => { const ts = [p.a * p.x, p.b * p.y, p.c]; const big = ts.reduce((u, v) => (Math.abs(v) > Math.abs(u) ? v : u)); return big > 0 ? 0 : 1; },
    'x > 0 → positive': (p) => (p.x > 0 ? 0 : 1),
    'a > 0 → positive': (p) => (p.a > 0 ? 0 : 1),
};
const rep = balance(prompts, strategies);
t.ok(Math.abs(rep.best - rep.chance) <= 10 && Math.abs(rep.bestLabel - rep.chance) <= 10, `prompt balance: ${rep.text}`);
console.log(`prompts: ${rep.text}; fallbacks ${fallbacks}, smallest exact pool ${candMin}`);

// ── 5. tours ──────────────────────────────────────────────────────────
const tourSeeds = QUICK ? [7, 1, 2] : [7, ...Array.from({ length: 24 }, (_, i) => 100 + i * 37)];
let katexOk = 0;
for (const seed of tourSeeds) {
    const T = m.tourOf(seed);
    const steps = m.generateSteps(T);
    const { data, main, zero, same } = T;
    t.ok(steps.length === 16 && steps.map(s => s.act).join('') === '1122223333344555' && steps.every((s, i) => i === 0 || s.act >= steps[i - 1].act), () => `tour shape ${seed}: ${steps.map(s => s.act).join('')}`);
    t.ok(steps.map(s => s.kind).join(',') === 'net,net,net,net,net,net,edges,ask,reveal,ask,reveal,mix,out,net,net,study', 'tour kinds');
    for (const s of steps) {
        t.ok(clean(s.explanation) && !/\\[a-zA-Z]/.test(s.explanation) && clean(s.tex) && s.actName === m.ACTS[s.act - 1].label, () => `step text ${seed} ${s.kind}: ${s.explanation.slice(0, 80)}`);
        try { katex.renderToString(s.tex, { throwOnError: true, displayMode: true, strict: 'error' }); katexOk++; t.ok(true, ''); } catch (e) { t.ok(false, `KaTeX ${seed} ${s.kind}: ${e.message}`); }
        t.ok(!/(^|[^\\])%/.test(s.tex), () => `unescaped % in TeX ${seed} ${s.kind}`);
    }
    // the snapshot steps quote their own numbers
    steps.filter(s => s.act === 2).forEach((s, i) => {
        const k = m.SNAPS[i + 1], c = m.at(main, k);
        t.ok(s.upTo === k && s.net === main.snaps[k] && s.explanation.includes(`Loss ${m.f3(c.train)}, ${c.right} of 200 right`) && s.explanation.includes(`from ${m.f2(T.sharp[0])} to ${m.f2(T.sharp[k])}`), `snap text ${seed} ${k}`);
        const sharp = copyNet(main.snaps[k]);
        const mean = [0, 1, 2, 3, 4, 5, 6, 7].reduce((a, u) => a + Math.hypot(sharp.W[0][2 * u], sharp.W[0][2 * u + 1]), 0) / 8;
        t.ok(near(T.sharp[k], mean, 1e-12), 'sharpness');
        if (k === 100) t.ok(s.explanation.includes(`: ${200 - c.right} of them.`), 'step-100 wrong count');
        if (k === 300) t.ok(s.explanation.includes(`Validation: ${m.pct(c.valAcc)}`) && s.explanation.includes(c.right >= 190 ? 'enough to follow both arms' : 'Most of the way round'), 'step-300 verdict');
    });
    // step 1 and 2
    const p0 = fwd(copyNet(main.snaps[0]), data.train.X).hs.at(-1).map(r => r[0]);
    t.ok(steps[0].explanation.includes(`between ${m.f2(Math.min(...p0))} and ${m.f2(Math.max(...p0))}`) && steps[0].explanation.includes('100 blue (class 0) and 100 orange'), 'step 1 numbers');
    t.ok(steps[1].ring === T.probe.idx && steps[1].explanation.includes(`ŷ = ${m.f3(fwd(copyNet(main.snaps[0]), [T.probe.x]).hs.at(-1)[0][0])}`), 'step 2 output at the probe');
    // asks and reveals
    for (const s of steps.filter(q => q.kind === 'reveal')) {
        const q = s.ask;
        t.ok(s.explanation.includes(`${m.f3(Math.abs(q.z) / q.norm)} from the line`) && s.explanation.includes(`h = ${m.f2(q.h)}`) && s.explanation.includes(q.positive ? 'side the arrow points to' : 'side away from the arrow'), 'reveal text');
        const [px, py] = q.x, a = q.a, b = q.b;
        const foot = [px - (q.z * a) / (a * a + b * b), py - (q.z * b) / (a * a + b * b)];
        t.ok(near(a * foot[0] + b * foot[1] + q.c, 0, 1e-12) && near(Math.hypot(px - foot[0], py - foot[1]), Math.abs(q.z) / q.norm, 1e-12), 'distance to the line, by its foot');
    }
    // probe, the mixing unit, the output
    const pr = fwd(copyNet(main.net), data.train.X).hs.at(-1).map((r, s) => (data.train.y[s] ? r[0] : 1 - r[0]));
    const best = Math.min(...pr.map(v => Math.abs(v - 0.85)));
    t.ok(near(Math.abs(pr[T.probe.idx] - 0.85), best, 1e-15) && near(T.probe.own, pr[T.probe.idx], 1e-12), 'probe is closest to 85% sure');
    const wOut = Array.from(main.net.W[2]);
    t.ok(Math.abs(wOut[T.mix.u]) === Math.max(...wOut.map(Math.abs)) && T.mix.l === 2 && T.out.l === 3 && T.out.u === 0, 'mixing unit has the largest output weight');
    t.ok(near(T.out.a, fwd(copyNet(main.net), [T.probe.x]).hs.at(-1)[0][0], 1e-12) && steps[12].explanation.includes(`ŷ = σ(z) = ${m.f3(T.out.a)}`) && steps[12].explanation.includes(`true class ${m.pct(T.probe.own)}`), 'output step');
    for (const [s, r] of [[steps[11], T.mix], [steps[12], T.out]]) {
        const terms = r.terms.map(q => m.f2(q.t).replace('−', '-'));
        t.ok(terms.every(v => s.tex.includes(v.replace(/^-/, '- ')) || s.tex.includes(v)) && s.tex.includes(`\\approx ${m.f2(r.z).replace('−', '-')}`), () => `sum TeX ${seed}: ${s.tex}`);
        const shownSum = r.terms.reduce((a, q) => a + Number(m.f2(q.t).replace('−', '-')), 0) + Number(m.f2(r.b).replace('−', '-'));
        t.ok(Math.abs(shownSum - r.z) <= 0.005 * (r.terms.length + 1) + 1e-9, 'rounded terms add up to about z');
    }
    t.ok(steps[11].explanation.includes(Math.abs(T.mix.a) > 0.99 ? 'saturated' : `h = tanh(z) = ${m.f3(T.mix.a)}.`), 'saturation note');
    // same start
    t.ok(T.zeroGrad === 0 && steps[13].explanation.includes('exactly 0') && steps[13].explanation.includes(`loss ${m.f3(zero.end.train)} (ln 2), ${zero.end.right} of 200 right`) && zero.end.right === 100, 'zero-start step');
    {
        const g = grads(copyNet(m.buildNet(m.TOUR_SIZES, 'tanh', seed, 'zero')), data.train.X, data.train.y);
        t.ok([...g.gW, ...g.gb].every(a => a.every(v => v === 0)), 'independent zero-start gradient is exactly 0');
        const gs = grads(copyNet(m.buildNet(m.TOUR_SIZES, 'tanh', seed, 'same')), data.train.X, data.train.y);
        t.ok([0, 1].every(l => gs.gW[l].every((v, i) => v === gs.gW[l][i % m.TOUR_SIZES[l]])), 'independent same-start gradient rows are equal');
    }
    t.ok(T.spread.same === 0 && steps[14].explanation.includes('exactly 0') && steps[14].explanation.includes(`${same.end.right} of 200 points are right (${m.pct(same.end.acc)}), against ${main.end.right}`), 'same-start step');
    // the same-start boundary is one straight line: along the field, ŷ is monotone in a·x + b·y + c of the one first-layer edge
    {
        const sn = copyNet(same.net);
        const a = sn.W[0][0], b = sn.W[0][1], c = sn.b[0][0];
        const pts = m.PIC_POINTS.map(([x, y]) => ({ z: a * x + b * y + c, p: fwd(sn, [[x, y]]).hs.at(-1)[0][0] })).sort((u, v) => u.z - v.z);
        const inc = pts.every((q, i) => i === 0 || q.p >= pts[i - 1].p - 1e-12), dec = pts.every((q, i) => i === 0 || q.p <= pts[i - 1].p + 1e-12);
        t.ok(inc || dec, `same-start output is monotone in one edge ${seed}`);
    }
}
console.log(`tours ${tourSeeds.length}, KaTeX renders ${katexOk}`);

// ── 6. the default seed ───────────────────────────────────────────────
{
    const T = m.tourOf(m.DEFAULT_SEED);
    const steps = m.generateSteps(T);
    const S = m.SAME_STUDY;
    t.ok(m.DEFAULT_SEED === 7 && T.main.end.right >= 190 && Math.abs(T.same.end.acc - S.same.acc) <= 0.05 && T.asks.length === 2 && T.asks[0].positive !== T.asks[1].positive && T.asks[0].label !== T.asks[1].label, 'default seed: near the medians, one positive and one negative ask');
    t.ok(m.at(T.main, 25).right < m.at(T.main, 50).right && m.at(T.main, 50).right < m.at(T.main, 100).right, 'default seed improves at every snapshot');
    t.ok(steps.filter(s => m.predictFor(s, steps[steps.indexOf(s) + 1])).length === 2, 'two prompts on the default tour');
}

// ── 7. the study ──────────────────────────────────────────────────────
if (!QUICK) {
    const R = { random: [], same: [], zero: [] };
    let copies = 0, frozen = 0, sameBelow = 0;
    for (let seed = 1; seed <= 100; seed++) {
        const T = m.tourOf(seed);
        R.random.push(T.main.end); R.same.push(T.same.end); R.zero.push(T.zero.end);
        if (m.unitSpread(T.same.net) === 0) copies++;
        if ([...T.zero.net.W, ...T.zero.net.b].every(w => w.every(v => v === 0))) frozen++;
        if (T.same.end.acc < T.main.end.acc) sameBelow++;
    }
    const S = m.SAME_STUDY;
    t.ok(S.n === 100 && med(R.random.map(r => r.acc)) === S.random.acc && med(R.random.map(r => r.valAcc)) === S.random.valAcc, () => `study random ${med(R.random.map(r => r.acc))} ${med(R.random.map(r => r.valAcc))}`);
    t.ok(med(R.same.map(r => r.acc)) === S.same.acc && med(R.same.map(r => r.valAcc)) === S.same.valAcc && copies === S.same.copies, () => `study same ${med(R.same.map(r => r.acc))} ${med(R.same.map(r => r.valAcc))} ${copies}`);
    t.ok(med(R.zero.map(r => r.acc)) === S.zero.acc && med(R.zero.map(r => r.valAcc)) === S.zero.valAcc && frozen === S.zero.frozen, 'study zero');
    console.log(`study: random ${m.pct(S.random.acc)} / ${m.pct(S.random.valAcc)}, same ${m.pct(S.same.acc)} / ${m.pct(S.same.valAcc)} (copies ${copies}/100, below random in ${sameBelow}/100), zero ${m.pct(S.zero.acc)} (frozen ${frozen}/100)`);
}

// ── 8. formatters ─────────────────────────────────────────────────────
t.ok(m.f2(-0.001) === '0.00' && m.f3(-0.0004) === '0.000' && m.pct(0.575) === '57%' && m.pctTex(0.99) === '99\\%' && m.sig3(-0.000123) === '−1.23 × 10⁻⁴' && m.sig3(0) === '0', 'f2, f3, pct, sig3');
t.ok(m.tidy('1 + −2 − −3') === '1 − 2 + 3' && m.tex('a + −1') === 'a - 1' && m.par('−1') === '(−1)' && m.lin(1, -2, -0.5) === '1.00·x − 2.00·y − 0.50' && m.linTex(1, -2, 0.5) === '1.00\\,x - 2.00\\,y + 0.50', () => `tidy, lin ${m.lin(1, -2, -0.5)}`);
{
    const r = { terms: [1.234, -0.5, 2, -3, 0.25].map((v, i) => ({ i, t: v })), b: -0.1, z: -0.116, a: Math.tanh(-0.116) };
    const s = m.sumTex(r, '\\tanh', 'h');
    t.ok(s.includes('z = 1.23 - 0.50 + 2.00 - 3.00') && s.includes('\\quad + 0.25 - 0.10 \\approx -0.12') && s.includes(`h = \\tanh(z) = ${m.f3(r.a).replace('−', '-')}`), () => `sumTex ${s}`);
    katex.renderToString(s, { throwOnError: true, displayMode: true });
}

// ── 9. quiz ───────────────────────────────────────────────────────────
{
    const quiz = src.slice(src.indexOf('const quizQuestions'), src.indexOf('const codeExample'));
    t.ok(!/\\[a-zA-Z{]/.test(quiz.replace(/\\'/g, '')) && (quiz.match(/question:/g) || []).length === 3 && new Function(quiz.replace('const quizQuestions =', 'return'))().map(q => q.options[q.correct]).join('|') === "A soft step across one straight line|Eight copies of one edge: same start, same gradient, same step|105", 'quiz shape, no LaTeX');
    const opts = [...quiz.matchAll(/options: \[([\s\S]*?)\],/g)].map(mm => [...mm[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(x => x[1]));
    t.ok(opts.length === 3 && opts.every(o => o.length === 4 && new Set(o).size === 4), 'quiz options unique');
    t.ok([...opts[2]].sort().join() === '105,81,88,96' && 2 * 8 + 8 * 8 + 8 === 88 && 24 + 72 === 96 && quiz.includes('2·8 + 8 = 24, 8·8 + 8 = 72 and 8·1 + 1 = 9, so 105'), 'quiz 3 arithmetic and distractors');
    const S = m.SAME_STUDY;
    t.ok(!quiz.includes('${') && quiz.includes(`over ${S.n} seeds, every layer is still one unit copied in all ${S.same.copies} runs, and the median training accuracy is ${m.pct(S.same.acc)} against ${m.pct(S.random.acc)} from a random start`), 'quiz 2 quotes the study, as plain text the generator can read');
}

// ── 10. the PyTorch snippet ───────────────────────────────────────────
{
    const code = src.match(/const codeExample = `([\s\S]*?)`;/)[1];
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-code-'));
    fs.writeFileSync(path.join(tmp, 'snippet.py'), code);
    const out = execFileSync('python', ['-I', path.join(tmp, 'snippet.py')], { encoding: 'utf8' }).trim().split(/\r?\n/).map(s => s.trim());
    fs.rmSync(tmp, { recursive: true, force: true });
    const comments = code.split('\n').filter(l => /^print/.test(l)).map(l => l.split('#')[1].trim());
    t.ok(out.length === 3, () => `snippet printed ${out.length} lines`);
    t.ok(out[0] === '105' && comments[0] === '105', () => `snippet params ${out[0]}`);
    t.ok(Number(out[1]) === 2 ** -23 && comments[1].startsWith('1.19e-07') && Number(out[1]).toExponential(2) === '1.19e-7', () => `snippet spread ${out[1]}`);
    t.ok(out[2] === '0.645' && comments[2].startsWith('0.645'), () => `snippet accuracy ${out[2]}`);
}

// ── 11. layout, card, conventions ─────────────────────────────────────
{
    const layout = fs.readFileSync(path.join(root, 'app/neural-networks/neural-network-playground/layout.js'), 'utf8');
    t.ok(layout.includes("canonical: '/neural-networks/neural-network-playground'") && layout.includes('route="/neural-networks/neural-network-playground"'), 'layout canonical and RelatedPages');
    t.ok(layout.includes('four hidden layers') && layout.includes('every weight at 0.5') && layout.includes('eight units train as one'), 'layout description matches the page');
    const index = fs.readFileSync(path.join(root, 'app/neural-networks/page.js'), 'utf8');
    const card = index.slice(index.indexOf("slug: 'neural-network-playground'"), index.indexOf('];', index.indexOf("slug: 'neural-network-playground'")));
    t.ok(/available: true/.test(card) && !/\\[a-zA-Z]/.test(card), 'index card available, no LaTeX');
    t.ok(!/^export (?!default)/m.test(src) && (src.match(/^export default/gm) || []).length === 1, 'page exports only its default component');
    t.ok(!/\bsetInterval\b/.test(src) && src.includes('min="200" max="2000"') && src.includes('value={speed}'), 'controls convention');
    t.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src), 'no emoji');
    t.ok(src.includes('accent="orange"') && src.includes('kind="live"') && src.includes('<ShapeTag') && src.includes('<InCode'), 'accent, source chip, shape tags, InCode');
    t.ok(!src.includes('GuidedPlayer') && !src.includes('TourKit') && !src.includes('FeatureMap'), 'no other session\'s components');
}

t.done();
