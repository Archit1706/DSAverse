// Dropout and Weight Decay page suite.  node dropout-and-weight-decay.test.mjs "<repo root>" [--quick]
// Ground truth is an independent float64 MLP (own forward, backward, dropout
// and decayed update), finite differences, and independent recounts.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { loadPage, counter, clean, balance } from './_slice.mjs';

const root = process.argv[2];
const QUICK = process.argv.includes('--quick');
const t = counter('dropout-and-weight-decay');
const rel = 'app/neural-networks/dropout-and-weight-decay/page.js';
const src = fs.readFileSync(path.join(root, rel), 'utf8');
const m = await loadPage(root, rel, {
    libs: {
        'lib/random.js': ['createRng', 'randomSeed'],
        'lib/ml/mlp.js': ['createMLP', 'cloneMLP', 'forward', 'lossAndGrads', 'createOptimizer'],
        'lib/ml/datasets.js': ['makeDataset'],
    },
    exports: ['N_TRAIN', 'N_VAL', 'SIZES', 'LR', 'STEPS', 'LAMBDA', 'P_DROP', 'EVAL_EVERY', 'N_WEIGHTS', 'N_PARAMS', 'FIELD',
        'makeData', 'newNet', 'evaluate', 'sumSq', 'probs', 'trainRun', 'MARGIN', 'WD_MIX', 'SHRINK_OPTIONS', 'decayed', 'shown3', 'shown4',
        'census', 'shrinkShare', 'chooseEntry', 'MASK_AVG', 'maskDemo', 'PASSES', 'noisyPasses', 'leftOn',
        'numD', 'num', 'f2', 'f3', 'pct', 'share', 'sig3', 'sig3Tex', 'tex', 'par', 'wName', 'pt',
        'ACTS', 'DEFAULT_SEED', 'buildTour', 'tourOf', 'generateSteps', 'predictFor', 'REG_STUDY'],
});
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const { createMLP } = await import(pathToFileURL(path.join(root, 'lib/ml/mlp.js')).href);
const { makeDataset } = await import(pathToFileURL(path.join(root, 'lib/ml/datasets.js')).href);
const katex = (await import(pathToFileURL(path.join(root, 'node_modules/katex/dist/katex.mjs')).href)).default;

// ── independent float64 network ───────────────────────────────────────
const SZ = [2, 24, 24, 1];
const copyNet = (net) => ({ W: net.W.map(w => Array.from(w)), b: net.b.map(v => Array.from(v)) });
/** Forward pass. drop: { p, rng } draws masks layer by layer, example-major, as inverted dropout. */
function fwd(net, X, drop = null) {
    const hs = [X.map(r => r.slice())], zs = [null], ms = [null];
    for (let l = 0; l < 3; l++) {
        const nIn = SZ[l], nOut = SZ[l + 1];
        const Z = X.map((_, s) => Array.from({ length: nOut }, (__, o) => {
            let v = net.b[l][o];
            for (let i = 0; i < nIn; i++) v += net.W[l][o * nIn + i] * hs[l][s][i];
            return v;
        }));
        let H, M = null;
        if (l === 2) H = Z.map(r => r.map(z => 1 / (1 + Math.exp(-z))));
        else {
            H = Z.map(r => r.map(Math.tanh));
            if (drop) {
                M = H.map(r => r.map(() => (drop.rng.next() < drop.p ? 0 : 1 / (1 - drop.p))));
                H = H.map((r, s) => r.map((v, o) => v * M[s][o]));
            }
        }
        zs.push(Z); hs.push(H); ms.push(M);
    }
    return { hs, zs, ms };
}
const bce = (z, y) => (y ? Math.log1p(Math.exp(-z)) : Math.log1p(Math.exp(z)));
function lossOf(net, X, y) {
    const { zs } = fwd(net, X);
    return zs[3].reduce((a, r, s) => a + bce(r[0], y[s]), 0) / X.length;
}
function accOf(net, X, y) {
    const { hs } = fwd(net, X);
    return hs[3].filter((r, s) => (r[0] >= 0.5 ? 1 : 0) === y[s]).length / X.length;
}
/** Data-loss gradient (mean BCE), optionally through dropout masks. */
function grads(net, X, y, drop = null) {
    const { hs, zs, ms } = fwd(net, X, drop);
    const N = X.length;
    let delta = hs[3].map((r, s) => [(r[0] - y[s]) / N]);
    const gW = [], gb = [];
    for (let l = 2; l >= 0; l--) {
        const nIn = SZ[l], nOut = SZ[l + 1];
        const w = new Array(nOut * nIn).fill(0), bb = new Array(nOut).fill(0);
        for (let s = 0; s < N; s++) for (let o = 0; o < nOut; o++) {
            bb[o] += delta[s][o];
            for (let i = 0; i < nIn; i++) w[o * nIn + i] += delta[s][o] * hs[l][s][i];
        }
        gW[l] = w; gb[l] = bb;
        if (l > 0) {
            delta = X.map((_, s) => Array.from({ length: nIn }, (__, i) => {
                let v = 0;
                for (let o = 0; o < nOut; o++) v += delta[s][o] * net.W[l][o * nIn + i];
                const th = Math.tanh(zs[l][s][i]);
                const mk = ms[l] ? ms[l][s][i] : 1;
                return v * (1 - th * th) * mk;
            }));
        }
    }
    return { gW, gb };
}
function indepTrain(data, seed, { l2 = 0, p = 0, steps }) {
    const net = copyNet(createMLP(SZ, { activation: 'tanh', output: 'sigmoid', seed: seed * 5 + 3 }));
    const rng = createRng(seed * 7 + 2);
    for (let k = 0; k < steps; k++) {
        const { gW, gb } = grads(net, data.train.X, data.train.y, p ? { p, rng } : null);
        for (let l = 0; l < 3; l++) {
            for (let i = 0; i < net.W[l].length; i++) net.W[l][i] -= 1 * (gW[l][i] + l2 * net.W[l][i]);
            for (let o = 0; o < net.b[l].length; o++) net.b[l][o] -= 1 * gb[l][o];
        }
    }
    return net;
}
const maxDiffNet = (a, b) => Math.max(...a.W.flatMap((w, l) => Array.from(w).map((v, i) => Math.abs(v - b.W[l][i]))), ...a.b.flatMap((v, l) => Array.from(v).map((q, i) => Math.abs(q - b.b[l][i]))));
const unminus = (s) => Number(s.replace(/−/g, '-'));
/** Parse a sig3 string, including "−1.23 × 10⁻⁴". */
function parseSig(s) {
    const mm = s.match(/^(−?[\d.]+) × 10([⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+)$/);
    if (!mm) return unminus(s);
    const e = Number([...mm[2]].map(c => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c) === 0 ? '-' : String('⁻⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c) - 1)).join(''));
    return unminus(mm[1]) * 10 ** e;
}

// ── 1. constants and data ─────────────────────────────────────────────
t.ok(m.N_WEIGHTS === 2 * 24 + 24 * 24 + 24 && m.N_PARAMS === m.N_WEIGHTS + 24 + 24 + 1 && m.N_PARAMS === 697 && m.N_WEIGHTS === 648, 'parameter counts');
t.ok(Math.round(697 / 30) === 23, 'parameters per point');
for (let seed = 1; seed <= 40; seed++) {
    const d = m.makeData(seed);
    const tr = makeDataset('moons', { n: 30, noise: 0.25, seed: seed * 3 + 1 });
    t.ok(JSON.stringify(d.train) === JSON.stringify(tr) && d.val.X.length === 400 && d.train.y.filter(v => v === 1).length === 15, `data ${seed}`);
    const net = m.newNet(seed);
    const ind = copyNet(net);
    const ev = m.evaluate(net, d.val);
    t.ok(Math.abs(ev.loss - lossOf(ind, d.val.X, d.val.y)) < 1e-12 && Math.abs(ev.acc - accOf(ind, d.val.X, d.val.y)) < 1e-12 && ev.right === Math.round(ev.acc * 400), `evaluate ${seed}`);
    const ss = net.W.flat().length ? net.W.reduce((a, w) => a + Array.from(w).reduce((q, v) => q + v * v, 0), 0) : 0;
    t.ok(Math.abs(m.sumSq(net) - ss) < 1e-12, 'sumSq');
}

// ── 2. training against the independent network ──────────────────────
// η = 1 training amplifies rounding differences over hundreds of steps, so
// each step is checked in lockstep: the independent update is applied to the
// engine's own snapshot, with an rng that has drawn the same masks so far.
let worstStep = 0, worstDrift = 0;
for (const seed of [19, 2, 7]) {
    const data = m.makeData(seed);
    for (const cfg of [{}, { l2: 0.01 }, { p: 0.5 }, { l2: 0.1 }, { p: 0.9 }]) {
        const steps = seed === 19 && !QUICK ? 1000 : 150;
        const keep = Array.from({ length: steps + 1 }, (_, k) => k);
        const run = m.trainRun(data, seed, { ...cfg, steps, keep });
        const rng = createRng(seed * 7 + 2);
        let worst = 0;
        for (let k = 0; k < steps; k++) {
            const net = copyNet(run.snaps[k]);
            const { gW, gb } = grads(net, data.train.X, data.train.y, cfg.p ? { p: cfg.p, rng } : null);
            for (let l = 0; l < 3; l++) {
                for (let i = 0; i < net.W[l].length; i++) net.W[l][i] -= gW[l][i] + (cfg.l2 ?? 0) * net.W[l][i];
                for (let o = 0; o < net.b[l].length; o++) net.b[l][o] -= gb[l][o];
            }
            worst = Math.max(worst, maxDiffNet(run.snaps[k + 1], net));
        }
        worstStep = Math.max(worstStep, worst);
        t.ok(worst < 1e-10, () => `training ${seed} ${JSON.stringify(cfg)}: one step differs by ${worst}`);
        if (!cfg.p) worstDrift = Math.max(worstDrift, maxDiffNet(run.net, indepTrain(data, seed, { ...cfg, steps: Math.min(steps, 150) })) * (steps <= 150 ? 1 : 0));
        t.ok(maxDiffNet(run.snaps[0], copyNet(m.newNet(seed))) === 0, 'every run starts from newNet(seed)');
        // the curve: every 20 steps plus the end, measured with nothing dropped, on the run's own weights
        t.ok(run.curve.length === Math.floor(steps / 20) + 1 + (steps % 20 ? 1 : 0) && run.curve.every((c, k) => c.step === Math.min(k * 20, steps)), 'curve sampling');
        for (const c of run.curve) {
            const n = copyNet(run.snaps[c.step]);
            t.ok(Math.abs(c.train - lossOf(n, data.train.X, data.train.y)) < 1e-9 && Math.abs(c.val - lossOf(n, data.val.X, data.val.y)) < 1e-9
                && Math.abs(c.valAcc - accOf(n, data.val.X, data.val.y)) < 1e-12 && c.right === Math.round(accOf(n, data.train.X, data.train.y) * 30)
                && Math.abs(c.norm - Math.sqrt(n.W.flat().reduce((a, v) => a + v * v, 0))) < 1e-9, () => `curve ${seed} ${JSON.stringify(cfg)} step ${c.step}`);
        }
    }
}
console.log(`training: worst single-step difference ${worstStep.toExponential(1)}; free-running 150-step drift on the 150-step runs without dropout ${worstDrift.toExponential(1)} (seed 19 alone reaches 6e-2 in 150 steps at η = 1, hence the lockstep check)`);
// lossAndGrads' l2 gradient by finite differences of L_data + (λ/2)Σw²
{
    const seed = 19, data = m.makeData(seed);
    const net = copyNet(m.trainRun(data, seed, { steps: 60 }).net);
    const L = (n) => lossOf(n, data.train.X, data.train.y) + 0.005 * n.W.flat().reduce((a, v) => a + v * v, 0);
    const { gW } = grads(net, data.train.X, data.train.y);
    const rng = createRng(5);
    for (let k = 0; k < 120; k++) {
        const l = rng.int(0, 2), i = rng.int(0, net.W[l].length - 1);
        const h = 1e-6, a = copyNet(net), b = copyNet(net);
        a.W[l][i] += h; b.W[l][i] -= h;
        const fd = (L(a) - L(b)) / (2 * h);
        t.ok(Math.abs(fd - (gW[l][i] + 0.01 * net.W[l][i])) < 1e-7, () => `finite difference ${l},${i}: ${fd} vs ${gW[l][i] + 0.01 * net.W[l][i]}`);
    }
}
// determinism
{
    const d = m.makeData(3);
    const a = m.trainRun(d, 3, { p: 0.5, steps: 80 }), b = m.trainRun(d, 3, { p: 0.5, steps: 80 });
    t.ok(maxDiffNet(a.net, b.net) === 0, 'same seed, same run');
}

// ── 3. the decayed step and the census ────────────────────────────────
t.ok(m.decayed(1.5, 0.02) === 0.99 * 1.5 - 0.02 && Math.abs(m.decayed(1.5, 0.02) - 1.465) < 1e-12, 'decayed step');
const prompts = [];
const kinds = { S: 0, D: 0, A: 0 };
const N_PROMPT_SEEDS = QUICK ? 600 : 3000;
for (let seed = 1; seed <= N_PROMPT_SEEDS; seed++) {
    const data = m.makeData(seed);
    const net = m.newNet(seed);
    const cs = m.census(net, data);
    t.ok(cs.length === 648, 'census covers every weight');
    const ind = copyNet(net);
    const { gW } = grads(ind, data.train.X, data.train.y);
    if (seed <= 40) {
        let shrinks = 0;
        for (const e of cs) {
            const g = gW[e.l][e.o * SZ[e.l] + e.i];
            const w = ind.W[e.l][e.o * SZ[e.l] + e.i];
            const nw = (1 - 0.01) * w - g;
            if (Math.abs(nw) < Math.abs(w)) shrinks++;
            t.ok(Math.abs(e.g - g) < 1e-12 && e.w === w && Math.abs(e.nw - nw) < 1e-12 && e.shrink === Math.abs(nw) < Math.abs(w), 'census entry');
            if (e.kind) {
                const same = Math.sign(g) === Math.sign(w), decayWins = 0.01 * Math.abs(w) > Math.abs(g);
                const want = same ? (decayWins ? null : 'S') : decayWins ? 'D' : 'A';
                t.ok(e.kind === want && Math.abs(w) >= 0.05 && Math.abs(Math.abs(nw) - Math.abs(w)) >= 0.25 * 0.01 * Math.abs(w) && Math.sign(nw) === Math.sign(w), 'census kind and filters');
                t.ok(e.shrink === (e.kind !== 'A'), 'S and D shrink, A grows');
            }
        }
        t.ok(Math.abs(m.shrinkShare(cs) - shrinks / 648) < 1e-12, 'shrink share');
    }
    const q = m.chooseEntry(cs, m.WD_MIX, createRng(seed * 31 + 7));
    t.ok(q !== null, `seed ${seed}: an entry to ask about`);
    if (!q) continue;
    kinds[q.kind]++;
    // exactly what generateSteps builds
    const ask = { ...q, shownW: m.shown4(q.w), shownG: m.shown3(q.g), shownNew: m.decayed(m.shown4(q.w), m.shown3(q.g)) };
    const step = { ask }, next = { kind: 'stepResult' };
    const pr = m.predictFor(step, next);
    t.ok(pr && pr.options === m.SHRINK_OPTIONS && new Set(pr.options).size === 2 && clean(pr.question) && clean(pr.because), 'prompt shape');
    // truth: the weight-decay run's real first step, independently
    const idx = q.o * SZ[q.l] + q.i;
    const w0 = ind.W[q.l][idx];
    const w1 = (1 - 0.01) * w0 - gW[q.l][idx];
    const truth = Math.abs(w1) < Math.abs(w0) ? 0 : 1;
    t.ok(pr.correct === truth, () => `seed ${seed}: prompt says ${pr.correct}, truth ${truth}`);
    // answerable from the numbers shown in the question
    const wS = unminus(pr.question.match(/is w = (−?[\d.]+),/)[1]);
    const gS = parseSig(pr.question.match(/∂L_data\/∂w = (.+?)\. With/)[1]);
    t.ok(Math.abs(wS - q.w) <= 5e-5 && Math.abs(gS - q.g) <= Math.abs(q.g) * 5e-3, () => `shown numbers ${wS} ${gS} vs ${q.w} ${q.g}`);
    t.ok((Math.abs(0.99 * wS - gS) < Math.abs(wS) ? 0 : 1) === truth, 'the shown numbers decide it');
    const bc = pr.because.match(/= (−?\d+(?:\.\d+)?), so \|w\| goes from (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?)\.$/);
    t.ok(bc && Math.abs(unminus(bc[1]) - (0.99 * wS - gS)) <= 6e-5 && (Number(bc[3]) < Number(bc[2])) === (truth === 0), () => `because ${pr.because}`);
    prompts.push({ ...pr, q });
    if (seed <= 12) {
        // the real stream: the engine's own first decayed step
        const run = m.trainRun(data, seed, { l2: 0.01, steps: 1, keep: [1] });
        t.ok(Math.abs(run.snaps[1].W[q.l][idx] - w1) < 1e-12, 'first step of the real run');
    }
}
const rep = balance(prompts, {
    'signs (same sign → shrinks)': (p) => (Math.sign(p.q.w) === Math.sign(p.q.g) ? 0 : 1),
    'sizes (|g| < 0.01|w| → shrinks)': (p) => (Math.abs(p.q.g) < 0.01 * Math.abs(p.q.w) ? 0 : 1),
    'w > 0 → shrinks': (p) => (p.q.w > 0 ? 0 : 1),
    '|w| > 0.2 → shrinks': (p) => (Math.abs(p.q.w) > 0.2 ? 0 : 1),
    '|g| > 0.01 → grows': (p) => (Math.abs(p.q.g) > 0.01 ? 1 : 0),
    'output layer → shrinks': (p) => (p.q.l === 2 ? 0 : 1),
});
t.ok(rep.best <= rep.chance + 10 && rep.bestLabel <= rep.chance + 10, () => `prompt balance ${rep.text}`);
t.ok(Math.abs(kinds.S / prompts.length - 0.25) < 0.04 && Math.abs(kinds.D / prompts.length - 0.25) < 0.04, () => `mix ${JSON.stringify(kinds)}`);

// ── 4. dropout: one mask, the expectation, passes left on ─────────────
for (const seed of [19, 1, 6]) {
    const data = m.makeData(seed);
    const net = m.trainRun(data, seed, { p: 0.5, steps: 200 }).net;
    const md = m.maskDemo(net, data.train.X[0], seed);
    const ind = copyNet(net);
    const h = fwd(ind, [data.train.X[0]]).hs[1][0];
    const rng = createRng(seed * 11 + 5);
    const mask = h.map(() => (rng.next() < 0.5 ? 0 : 1));
    t.ok(h.every((v, k) => Math.abs(v - md.h[k]) < 1e-12) && JSON.stringify(mask) === JSON.stringify(md.mask)
        && md.out.every((v, k) => Math.abs(v - mask[k] * h[k] * 2) < 1e-12), 'mask demo');
    const sum = h.map(() => 0);
    for (let r = 0; r < 10000; r++) h.forEach((v, k) => { if (rng.next() >= 0.5) sum[k] += v * 2; });
    const avg = sum.map(v => v / 10000);
    t.ok(avg.every((v, k) => Math.abs(v - md.avg[k]) < 1e-12) && Math.abs(md.maxDev - Math.max(...avg.map((a, k) => Math.abs(a - h[k])))) < 1e-12, 'mask average');
    // the expectation really is h: within 5 standard errors (sd of 2·h·Bernoulli is |h|)
    t.ok(avg.every((a, k) => Math.abs(a - h[k]) <= 5 * Math.abs(h[k]) / 100 + 1e-12), 'average of masks → h');
    // passes left on, recounted with the same masks
    const passes = m.noisyPasses(net, data, 0.5, createRng(seed * 13 + 9));
    const r2 = createRng(seed * 13 + 9);
    const pEval = fwd(ind, data.val.X).hs[3].map(r => r[0]);
    passes.forEach((ps) => {
        const q = fwd(ind, data.val.X, { p: 0.5, rng: r2 }).hs[3].map(r => r[0]);
        t.ok(q.every((v, s) => Math.abs(v - ps.probs[s]) < 1e-12), 'pass probabilities');
        t.ok(ps.flips === q.filter((v, s) => (v >= 0.5) !== (pEval[s] >= 0.5)).length && Math.abs(ps.acc - q.filter((v, s) => (v >= 0.5 ? 1 : 0) === data.val.y[s]).length / 400) < 1e-12, 'flips and accuracy');
    });
    t.ok(m.noisyPasses(net, data, 0, createRng(1)).every(ps => ps.flips === 0), 'p = 0: no flips');
    const lo = m.leftOn(net, data, seed);
    const conf = pEval.map(p => Math.abs(Math.max(p, 1 - p) - 0.8));
    t.ok(conf[lo.idx] === Math.min(...conf) && Math.abs(lo.pEval - pEval[lo.idx]) < 1e-12, 'ringed point: closest to 0.8 sure');
}

// ── 5. the tour ───────────────────────────────────────────────────────
const tourSeeds = QUICK ? [m.DEFAULT_SEED, 1, 5] : [m.DEFAULT_SEED, ...Array.from({ length: 24 }, (_, i) => i + 1)];
let katexOk = 0;
const c100acc = [];
for (const seed of tourSeeds) {
    const it = m.buildTour(seed);
    const ys = [];
    let r = it.next();
    while (!r.done) { ys.push(r.value); r = it.next(); }
    t.ok(JSON.stringify(ys) === '[1,2,3]', 'three yields, one per run');
    const T = r.value;
    const steps = m.generateSteps(T);
    t.ok(steps.length === 15 && steps.every((s, k) => k === 0 || s.act >= steps[k - 1].act) && new Set(steps.map(s => s.act)).size === 5, `seed ${seed}: 15 steps over 5 acts`);
    const pr = steps.map((s, k) => m.predictFor(s, steps[k + 1])).filter(Boolean);
    t.ok(pr.length === 1, 'one prompt per tour');
    for (const s of steps) {
        t.ok(clean(s.explanation) && !/[\x00-\x08\x0b-\x1f]/.test(s.tex) && !/\\[a-zA-Z]/.test(s.explanation), () => `text ${seed} ${s.kind}`);
        t.ok(!/ -?\d+\.\d{7,}/.test(s.explanation), () => `long decimals ${seed} ${s.kind}: ${s.explanation}`);
        try { katex.renderToString(s.tex, { throwOnError: true, displayMode: true }); katexOk++; t.ok(true, ''); } catch (e) { t.ok(false, `KaTeX ${seed} ${s.kind}: ${e.message}`); }
    }
    const { plain, wd, drop, data } = T;
    // runs are the runs trainRun makes
    t.ok(maxDiffNet(plain.net, m.trainRun(data, seed).net) === 0 || QUICK, 'plain run reproducible');
    const c0 = plain.curve[0], c100 = plain.curve.find(c => c.step === 100), cE = plain.end;
    c100acc.push(c100.valAcc);
    const by = Object.fromEntries(steps.map(s => [s.kind + (s.run ? ':' + s.run : ''), s]));
    t.ok(by['data:plain'].explanation.includes(`has 697 parameters: 23 for every training point`) && by['data:plain'].explanation.includes(`training loss ${m.f3(c0.train)}`), 'act 1 numbers');
    // the penalty arithmetic
    const ss = plain.net.W.reduce((a, w) => a + Array.from(w).reduce((q, v) => q + v * v, 0), 0);
    t.ok(by['penalty:plain'].tex.includes(`${m.f3(cE.train)} + 0.005 \\times ${m.f2(ss)} = ${m.f3(cE.train + 0.005 * ss)}`), 'penalty arithmetic');
    // the decay step and its census, recounted
    const stepS = steps.find(s => s.kind === 'step'), resS = steps.find(s => s.kind === 'stepResult');
    const ind0 = copyNet(plain.snaps[0]), indE = copyNet(plain.net);
    const share = (net) => {
        const { gW } = grads(net, data.train.X, data.train.y);
        let k = 0;
        net.W.forEach((w, l) => w.forEach((v, i) => { if (Math.abs(0.99 * v - gW[l][i]) < Math.abs(v)) k++; }));
        return k / 648;
    };
    const sh0 = share(ind0), shE = share(indE);
    t.ok(resS.explanation.includes(`this first step shrinks ${m.share(sh0)} of them`) && resS.explanation.includes(`would shrink ${m.share(shE)}`), () => `shares ${sh0} ${shE}: ${resS.explanation}`);
    t.ok(resS.explanation.startsWith(`|w| ${pr[0].correct === 0 ? 'shrinks' : 'grows'}`), 'result agrees with the prompt');
    t.ok(stepS.net === plain.snaps[0] && stepS.ask.w === ind0.W[stepS.ask.l][stepS.ask.o * SZ[stepS.ask.l] + stepS.ask.i], 'asked of the starting weights');
    // weight decay and dropout end numbers
    for (const [run, key] of [[wd, 'trained:wd'], [drop, 'trained:drop']]) {
        t.ok(by[key].explanation.includes(m.f3(run.end.train)) && by[key].explanation.includes(m.f3(run.end.val)) && by[key].tex.includes(m.f2(run.end.norm)), `${key} numbers`);
    }
    // mask
    const M = T.mask;
    t.ok(by['mask:drop'].explanation.includes(`${M.mask.filter(Boolean).length} of the 24 units survive`) && by['expect:drop'].explanation.includes(`to within ${m.f3(M.maxDev)}`), 'mask numbers');
    // left on
    const LO = T.leftOn;
    t.ok(by['leftOn:drop'].explanation.includes(LO.passes.map(p => m.num(p.p)).join(', ')) && LO.passes.every(p => p.flips > 0), 'left-on numbers, every pass flips something');
    // worst point
    const z = fwd(indE, data.val.X).zs[3].map(r => r[0]);
    const losses = z.map((v, s) => bce(v, data.val.y[s]));
    const wi = losses.indexOf(Math.max(...losses));
    t.ok(T.worst.idx === wi && Math.abs(T.worst.loss - losses[wi]) < 1e-9 && T.worst.pRight > 0 && by['confident:plain'].explanation.includes(`${m.f2(losses[wi])} from that one point`), 'worst validation point');
    // verdict text follows the numbers
    const usual = [wd, drop].every(r => r.end.train > cE.train && r.end.val < cE.val);
    t.ok(by['compare'].explanation.includes('Both regularised networks') === usual, 'compare verdict');
}
console.log(`tours ${tourSeeds.length}, KaTeX renders ${katexOk}; accuracy at step 100: min ${m.pct(Math.min(...c100acc))}, median ${m.pct([...c100acc].sort()[Math.floor(c100acc.length / 2)])}`);

// ── 6. the default seed ───────────────────────────────────────────────
{
    const T = m.tourOf(m.DEFAULT_SEED);
    const S = m.REG_STUDY;
    const { plain, wd, drop } = T;
    t.ok(plain.end.right === 30, 'default: plain memorises all 30');
    t.ok([wd, drop].every(r => r.end.train > plain.end.train && r.end.val < plain.end.val && r.end.norm < plain.end.norm), 'default: the usual way round');
    const near = (v, med, f) => v / med < f && med / v < f;
    t.ok(near(plain.end.val, S.plain.val, 1.25) && near(wd.end.val, S.wd.val, 1.25) && near(drop.end.val, S.drop.val, 1.25) && near(wd.end.train, S.wd.train, 1.5) && near(drop.end.train, S.drop.train, 1.5),
        () => `default near the medians: ${[plain, wd, drop].map(r => `${r.end.train.toFixed(3)}/${r.end.val.toFixed(3)}`).join(' ')}`);
    const inField = ([x, y]) => x >= m.FIELD[0] && x <= m.FIELD[1] && y >= m.FIELD[0] && y <= m.FIELD[1];
    t.ok(T.data.train.X.every(inField) && inField(T.worst.x) && inField(T.leftOn.x), 'default: every drawn point inside the field');
}

// ── 7. the study ──────────────────────────────────────────────────────
{
    const S = m.REG_STUDY;
    const med = (a) => { const b = [...a].sort((x, y) => x - y); const n = b.length; return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2; };
    const r3 = (v) => Math.round(v * 1000) / 1000;
    if (QUICK) console.log('study skipped (--quick)');
    else {
        const cfgs = { plain: {}, wd: { l2: 0.01 }, drop: { p: 0.5 }, wdX: { l2: S.tooMuch.lambda }, dropX: { p: S.tooMuch.p } };
        const res = Object.fromEntries(Object.keys(cfgs).map(k => [k, { train: [], val: [], valAcc: [] }]));
        let wdWins = 0, dropWins = 0;
        const shS = [], shE = [];
        for (let seed = 1; seed <= S.n; seed++) {
            const data = m.makeData(seed);
            const ends = {};
            for (const [k, c] of Object.entries(cfgs)) {
                const run = m.trainRun(data, seed, { ...c, keep: k === 'plain' ? [0, 1000] : [] });
                ends[k] = run.end;
                for (const f of ['train', 'val', 'valAcc']) res[k][f].push(run.end[f]);
                if (k === 'plain') { shS.push(m.shrinkShare(m.census(run.snaps[0], data))); shE.push(m.shrinkShare(m.census(run.snaps[1000], data))); }
            }
            if (ends.wd.val < ends.plain.val) wdWins++;
            if (ends.drop.val < ends.plain.val) dropWins++;
        }
        for (const k of ['plain', 'wd', 'drop']) {
            t.ok(S[k].train === r3(med(res[k].train)) && S[k].val === r3(med(res[k].val)) && S[k].valAcc === r3(med(res[k].valAcc)),
                () => `study ${k}: page ${JSON.stringify(S[k])}, rerun ${r3(med(res[k].train))} ${r3(med(res[k].val))} ${r3(med(res[k].valAcc))}`);
        }
        const ln2Runs = res.wdX.val.filter((v, k) => Math.abs(v - Math.LN2) < 1e-9 && Math.abs(res.wdX.train[k] - Math.LN2) < 1e-9).length;
        t.ok(ln2Runs > S.n / 2, () => `the median λ = ${S.tooMuch.lambda} run answers 50/50 everywhere: ${ln2Runs} of ${S.n}`);
        console.log(`λ = ${S.tooMuch.lambda}: ${ln2Runs} of ${S.n} runs end at exactly ln 2`);
        t.ok(S.tooMuch.wd.valAcc === r3(med(res.wdX.valAcc)) && S.tooMuch.drop.valAcc === r3(med(res.dropX.valAcc)), 'study too much accuracy');
        t.ok(S.tooMuch.wd.train === r3(med(res.wdX.train)) && S.tooMuch.wd.val === r3(med(res.wdX.val)) && S.tooMuch.drop.train === r3(med(res.dropX.train)) && S.tooMuch.drop.val === r3(med(res.dropX.val)),
            () => `study too much: page ${JSON.stringify(S.tooMuch)}, rerun ${r3(med(res.wdX.train))} ${r3(med(res.wdX.val))} ${r3(med(res.dropX.train))} ${r3(med(res.dropX.val))}`);
        t.ok(S.wdWins === wdWins && S.dropWins === dropWins, () => `wins ${wdWins} ${dropWins}`);
        t.ok(S.shrink.start === r3(med(shS)) && S.shrink.end === r3(med(shE)), () => `shrink ${r3(med(shS))} ${r3(med(shE))}`);
        console.log(`study rerun: plain ${r3(med(res.plain.train))}/${r3(med(res.plain.val))}, wd ${r3(med(res.wd.train))}/${r3(med(res.wd.val))}, drop ${r3(med(res.drop.train))}/${r3(med(res.drop.val))}, wins ${wdWins}/${dropWins}`);
    }
    // claims the page makes from the study
    t.ok(S.wd.train > S.plain.train && S.drop.train > S.plain.train && S.wd.val < S.plain.val && S.drop.val < S.plain.val, 'misconception: fits worse, generalises better');
    t.ok(S.tooMuch.wd.train > S.wd.train && S.tooMuch.drop.train > S.drop.train && S.tooMuch.wd.val > S.wd.val && S.tooMuch.drop.val > S.drop.val, 'too much hurts both losses');
    t.ok(S.tooMuch.wd.val < S.plain.val && S.tooMuch.drop.val < S.plain.val && S.tooMuch.wd.valAcc < S.plain.valAcc && S.tooMuch.drop.valAcc < S.plain.valAcc && S.tooMuch.wd.valAcc === 0.5 && S.tooMuch.drop.valAcc === 0.5, 'too much: still below plain loss, accuracy a coin flip');
    t.ok(Math.abs(S.tooMuch.wd.train - Math.LN2) < 5e-4 && src.includes("const BREAK_LAMBDA = 0.3;") && S.tooMuch.lambda === 0.3, 'λ = 0.3 is ln 2, and the break uses it');
    t.ok(S.shrink.start === 0.571 && S.shrink.end === 0.995 && m.share(0.995) === '99.5%' && m.share(0.571) === '57%' && m.share(1) === '100%' && m.share(647 / 648) === '99.8%', 'shares');
}

// ── 8. formatters ─────────────────────────────────────────────────────
t.ok(m.sig3(-0.000123) === '−1.23 × 10⁻⁴' && m.sig3(0.0153) === '0.0153' && m.sig3(0) === '0' && m.sig3(-0.00999) === '−0.00999', () => `sig3 ${m.sig3(-0.000123)}`);
t.ok(m.sig3Tex(-0.000123) === '-1.23 \\times 10^{-4}' && m.sig3Tex(0.0153) === '0.0153' && m.sig3Tex(0.000999999) === '1.00 \\times 10^{-3}' || m.sig3Tex(0.000999999) === '0.001', () => `sig3Tex ${m.sig3Tex(0.000999999)}`);
for (let k = 0; k < 2000; k++) {
    const v = (Math.random() - 0.5) * 10 ** (-1 - 6 * Math.random());
    t.ok(Math.abs(parseSig(m.sig3(v)) - v) <= Math.abs(v) * 5e-3, () => `sig3 round trip ${v} ${m.sig3(v)}`);
}
t.ok(m.num(-0.13500) === '−0.135' && m.f3(-0.0001) === '0.000' && m.f2(-0.001) === '0.00' && m.par('−1') === '(−1)' && m.tex('a − −1') === 'a + 1', 'num, f2, f3, par, tex');
t.ok(m.wName({ l: 1, o: 2, i: 6 }) === 'W₂[3, 7]', 'weight names');

// ── 9. quiz ───────────────────────────────────────────────────────────
{
    const quiz = src.slice(src.indexOf('const quizQuestions'), src.indexOf('const codeExample'));
    t.ok(!/\\[a-zA-Z{]/.test(quiz.replace(/\\'/g, '')) && (quiz.match(/question:/g) || []).length === 3 && new Function(quiz.replace('const quizQuestions =', 'return'))().map(q => q.options[q.correct]).join('|') === "It passes through unchanged|It is multiplied by 1 − ηλ = 0.999|a higher training loss and a lower validation loss", 'quiz shape, no LaTeX');
    const opts = [...quiz.matchAll(/options: \[([\s\S]*?)\],/g)].map(mm => [...mm[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(x => x[1]));
    t.ok(opts.length === 3 && opts.every(o => o.length === 4 && new Set(o).size === 4), 'quiz options unique');
    t.ok(Math.abs((1 - 0.1 * 0.01) - 0.999) < 1e-15 && quiz.includes('1 − ηλ = 0.999'), 'quiz decay factor');
    const S = m.REG_STUDY;
    const q3 = quiz.slice(quiz.lastIndexOf('explanation'));
    t.ok(q3.includes(`training loss up from ${m.f3(S.plain.train)} to ${m.f3(S.wd.train)} with weight decay and ${m.f3(S.drop.train)} with dropout, validation loss down from ${m.f3(S.plain.val)} to ${m.f3(S.wd.val)} and ${m.f3(S.drop.val)}`), 'quiz 3 quotes the study');
}

// ── 10. the PyTorch snippet ───────────────────────────────────────────
{
    const code = src.match(/const codeExample = `([\s\S]*?)`;/)[1];
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-code-'));
    fs.writeFileSync(path.join(tmp, 'snippet.py'), code);
    const out = execFileSync('python', ['-I', path.join(tmp, 'snippet.py')], { encoding: 'utf8' }).trim().split(/\r?\n/).map(s => s.trim());
    fs.rmSync(tmp, { recursive: true, force: true });
    const comments = code.split('\n').filter(l => /^print/.test(l)).map(l => l.split('#')[1]);
    const vec = (s) => JSON.parse(s.replace(/^tensor\(/, '').replace(/\)$/, '').replace(/-0\.0000/g, '0'));
    const listIn = (c) => JSON.parse(c.match(/\[[^\]]*\]/)[0]);
    t.ok(out.length === 3, () => `snippet printed ${out.length} lines`);
    t.ok(JSON.stringify(vec(out[0]).map(v => Math.round(v * 100) / 100)) === JSON.stringify(listIn(comments[0])) && vec(out[0]).filter(v => v !== 0).length === 3 && /three kept and doubled/.test(comments[0]), () => `snippet dropout train ${out[0]} vs ${comments[0]}`);
    t.ok(JSON.stringify(vec(out[1])) === JSON.stringify(listIn(comments[1])), () => `snippet eval ${out[1]}`);
    t.ok(out[2] === '1.465' && comments[2].trim().startsWith('1.465') && Math.abs(m.decayed(1.5, 0.02) - 1.465) < 1e-12, () => `snippet decay ${out[2]}`);
    const h = JSON.parse(code.match(/h = torch\.tensor\((\[[^\]]*\])\)/)[1]);
    t.ok(vec(out[0]).every((v, k) => v === 0 || Math.abs(v - 2 * h[k]) < 1e-6), 'snippet survivors are doubled');
}

// ── 11. layout, card, conventions ─────────────────────────────────────
{
    const layout = fs.readFileSync(path.join(root, 'app/neural-networks/dropout-and-weight-decay/layout.js'), 'utf8');
    t.ok(layout.includes("canonical: '/neural-networks/dropout-and-weight-decay'") && layout.includes('route="/neural-networks/dropout-and-weight-decay"'), 'layout canonical and RelatedPages');
    t.ok(layout.includes('697-parameter') && layout.includes('30 noisy points') && layout.includes('0.99w'), 'layout description numbers');
    const index = fs.readFileSync(path.join(root, 'app/neural-networks/page.js'), 'utf8');
    const card = index.slice(index.indexOf("slug: 'dropout-and-weight-decay'"), index.indexOf("slug: 'neural-network-playground'"));
    t.ok(/available: true/.test(card) && !/\\[a-zA-Z]/.test(card), 'index card available, no LaTeX');
    t.ok(!/^export (?!default)/m.test(src) && (src.match(/^export default/gm) || []).length === 1, 'page exports only its default component');
    t.ok(!/\bsetInterval\b/.test(src) && src.includes('min="200" max="2000"') && src.includes('value={speed}'), 'controls convention');
    t.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src), 'no emoji');
    t.ok(src.includes('accent="orange"') && src.includes('kind="live"') && src.includes('<ShapeTag') && src.includes('<InCode'), 'accent, source chip, shape tags, InCode');
}

console.log('prompts:', rep.text, '| kinds', JSON.stringify(kinds));
t.done();
