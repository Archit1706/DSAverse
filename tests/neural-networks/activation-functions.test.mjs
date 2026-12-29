// Activation Functions — property suite.
// Ground truth: each function and slope written out again here, slopes
// against central finite differences, GELU's tanh form against the exact
// erf form, the training engine's own activation table, hinge curves read
// back by finite differences, trained nets against the least-squares line
// and an independent kink count, the depth study rerun from scratch, and the
// PyTorch snippet run for real.
import { loadPage, counter, clean, balance } from './_slice.mjs';
import { depthStudy } from './af-study.mjs';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = process.argv[2];
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const mlp = await import(pathToFileURL(path.join(root, 'lib/ml/mlp.js')).href);
const m = await loadPage(root, 'app/neural-networks/activation-functions/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/mlp.js': ['createMLP', 'lossAndGrads', 'createOptimizer', 'forward'], 'lib/ml/datasets.js': ['makeDataset'], 'lib/ml/useTrainer.js': ['useTrainer'] },
    exports: ['FUNCS', 'FN', 'fnTex', 'W1', 'B1', 'W2', 'B2', 'LIN_A', 'LIN_B', 'twoLayer', 'hingeTour', 'hingeCurve', 'MAGS', 'N_HINGES',
        'curveData', 'trainNet', 'netAt', 'unitAt', 'lsLine', 'collapse', 'kinksOf', 'DEPTH_STUDY', 'H_TOUR', 'TOUR_STEPS', 'DEFAULT_SEED',
        'generateSteps', 'predictFor', 'formulaFor', 'labData', 'meanSlope', 'GALLERY_Z', 'fi', 'half', 'gradRms', 'LAB_MAX_LAYERS', 'LR', 'sci'],
});
const src = fs.readFileSync(path.join(root, 'app/neural-networks/activation-functions/page.js'), 'utf8');
const t = counter('activation-functions');
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
const fx = (v, d = 3) => { const r = Number(v.toFixed(d)); return (Object.is(r, -0) ? 0 : r).toFixed(d).replace('-', '−'); };

// ── 1. the functions ───────────────────────────────────
// erf to ~1e-15 by its Taylor series (|z| ≤ 3) and continued fraction beyond.
function erf(x) {
    if (Math.abs(x) > 3) { const s = Math.sign(x), z = Math.abs(x); let cf = 0; for (let k = 60; k >= 1; k--) cf = (k / 2) / (z + cf); return s * (1 - Math.exp(-z * z) / Math.sqrt(Math.PI) / (z + cf)); }
    let sum = 0, term = x, k = 0;
    while (Math.abs(term) > 1e-17 * Math.abs(sum) || k < 5) { sum += term / (2 * k + 1); k++; term *= -x * x / k; }
    return (2 / Math.sqrt(Math.PI)) * sum;
}
const ref = {
    step: (z) => (z >= 0 ? 1 : 0),
    sigmoid: (z) => 1 / (1 + Math.exp(-z)),
    tanh: (z) => (Math.exp(z) - Math.exp(-z)) / (Math.exp(z) + Math.exp(-z)),
    relu: (z) => Math.max(0, z),
    leakyRelu: (z) => Math.max(0.01 * z, z),
    gelu: (z) => 0.5 * z * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (z + 0.044715 * z ** 3))),
};
t.ok(m.FUNCS.map(fn => fn.key).join() === 'step,sigmoid,tanh,relu,leakyRelu,gelu', 'six functions in order');
for (let i = 0; i <= 4000; i++) {
    const z = -8 + i * 0.004;
    for (const fn of m.FUNCS) {
        t.ok(near(fn.f(z), ref[fn.key](z), 1e-12), `${fn.key}(${z})`);
        const kink = (fn.key === 'step' || fn.key.includes('elu') && fn.key !== 'gelu') && Math.abs(z) < 2e-3;
        if (!kink && fn.key !== 'step') {
            const h = 1e-5, fd = (fn.f(z + h) - fn.f(z - h)) / (2 * h);
            t.ok(near(fn.d(z), fd, 1e-6), () => `${fn.key}'(${z}) ${fn.d(z)} vs ${fd}`);
        }
        if (fn.key === 'step') t.ok(fn.d(z) === 0, 'step slope 0');
        t.ok(Number.isFinite(fn.f(z)) && Number.isFinite(fn.d(z)), 'finite');
    }
    if (Math.abs(z) < 6) t.ok(near(m.FN.gelu.f(z), 0.5 * z * (1 + erf(z / Math.SQRT2)), 1e-3), `GELU tanh form vs erf at ${z}`);
    t.ok(near(m.FN.tanh.f(z), 2 * m.FN.sigmoid.f(2 * z) - 1, 1e-12), 'tanh(z) = 2σ(2z) − 1');
    for (const k of ['relu', 'leakyRelu', 'tanh', 'sigmoid']) {
        t.ok(near(m.FN[k].f(z), mlp.ACTIVATIONS[k].f(z), 1e-15), `${k} matches the training engine`);
        const a = mlp.ACTIVATIONS[k].f(z);
        if (Math.abs(z) > 1e-9) t.ok(near(m.FN[k].d(z), mlp.ACTIVATIONS[k].d(z, a), 1e-12), `${k}' matches the training engine`);
    }
}
t.ok(m.FN.relu.d(0) === mlp.ACTIVATIONS.relu.d(0, 0) && m.FN.relu.d(0) === 0, 'ReLU′(0) = 0, as the engine and the text say');
// The "at a glance" claims.
let sigMax = 0, tanhMax = 0, geluMax = -Infinity, geluArg = 0, geluMin = Infinity;
for (let i = 0; i <= 200000; i++) {
    const z = -10 + i * 1e-4;
    sigMax = Math.max(sigMax, m.FN.sigmoid.d(z)); tanhMax = Math.max(tanhMax, m.FN.tanh.d(z));
    if (m.FN.gelu.d(z) > geluMax) { geluMax = m.FN.gelu.d(z); geluArg = z; }
    geluMin = Math.min(geluMin, m.FN.gelu.f(z));
}
t.ok(near(sigMax, 0.25, 1e-9) && near(tanhMax, 1, 1e-9), 'sigmoid and tanh steepest slopes 0.25 and 1');
t.ok(fx(geluMax, 2) === '1.13' && Math.abs(geluArg - 1.5) < 0.1, `GELU steepest 1.13 near z = 1.5 (${geluMax} at ${geluArg})`);
t.ok(fx(geluMin, 2) === '−0.17', `GELU minimum −0.17 (${geluMin})`);
t.ok(m.FN.gelu.range === '[−0.17, ∞)' && m.FN.gelu.maxSlope === '1.13 near z = 1.5', 'GELU table row');
t.ok(near(m.FN.leakyRelu.d(-1), 0.01) && m.FN.leakyRelu.maxSlope.includes('0.01'), 'Leaky slope 0.01');

// fnTex substitutes live values.
for (const z of [-4, -1.5, -0.3, 0, 0.7, 1.5, 4]) for (const fn of m.FUNCS) {
    const tex = m.fnTex(fn.key, z);
    t.ok(clean(tex) && tex.includes(m.fi(fn.f(z)).replace('−', '-')), () => `fnTex ${fn.key} ${z}: ${tex}`);
}

// ── 2. act 1 ───────────────────────────────────────────
const lin = (z) => z;
for (let x = -2; x <= 2; x += 0.01) {
    t.ok(near(m.twoLayer(x, lin), m.LIN_A * x + m.LIN_B, 1e-12), 'two linear layers = one line');
    const y = m.twoLayer(x, m.FN.relu.f);
    const expect = x < -0.25 ? -x : x < 1 ? x + 0.5 : 2 * x - 0.5;
    t.ok(near(y, expect, 1e-12), `ReLU two-layer at ${x}`);
}
t.ok(m.LIN_A === 1 && m.LIN_B === 0.5, 'act 1: y = x + 0.5');

// ── 3. hinges ──────────────────────────────────────────
const rng = createRng(31337);
const SEEDS = [...new Set([m.DEFAULT_SEED, ...Array.from({ length: 40 }, (_, i) => i + 1), ...Array.from({ length: 460 }, () => rng.int(1, 2 ** 31 - 1))])];
const slopeAt = (g, x) => (g(x + 1e-4) - g(x - 1e-4)) / 2e-4;
for (const seed of SEEDS) {
    const tour = m.hingeTour(seed);
    t.ok(tour.hinges.length === m.N_HINGES && m.MAGS.includes(Math.abs(tour.r0)), 'hinge tour shape');
    t.ok(near(tour.c * 2, Math.round(tour.c * 2)), 'c is a multiple of 0.5');
    tour.hinges.forEach((h, j) => {
        t.ok(near(h.k * 10, Math.round(h.k * 10), 1e-9) && (j === 0 || h.k > tour.hinges[j - 1].k), 'kinks one decimal, increasing');
        t.ok(h.s !== 0 && near(h.after, h.before + h.s) && m.MAGS.includes(Math.abs(h.after)), 'hinge arithmetic');
        t.ok(h.before === (j === 0 ? tour.r0 : tour.hinges[j - 1].after), 'hinges chain');
        const g = m.hingeCurve(tour, j + 1);
        t.ok(near(slopeAt(g, h.k + 0.05), h.after, 1e-6) && near(slopeAt(g, h.k - 0.05), h.before, 1e-6), 'curve slope either side of the kink');
    });
    for (let j = 0; j <= m.N_HINGES; j++) {
        const g = m.hingeCurve(tour, j);
        for (let x = -2; x <= 2; x += 0.05) { const y = g(x); t.ok(y >= tour.yRange[0] && y <= tour.yRange[1], `seed ${seed}: curve ${j} inside the y range`); }
    }
    t.ok(tour.yRange[1] - tour.yRange[0] <= 15, `seed ${seed}: y range ${tour.yRange}`);
}

// ── 4. the tour ────────────────────────────────────────
const prompts = [];
const tourSeeds = SEEDS.slice(0, 120);
for (const seed of tourSeeds) {
    const steps = m.generateSteps(seed);
    t.ok(steps.length === 3 + 6 + 3 + (m.N_HINGES + 1) + 5, `seed ${seed}: 22 steps`);
    t.ok(steps.every((s, i) => i === 0 || s.act >= steps[i - 1].act), 'acts in order');
    for (const [i, s] of steps.entries()) {
        t.ok(clean(s.explanation) && s.explanation.length > 40, () => `explanation ${seed}/${i}`);
        const fm = m.formulaFor(s);
        t.ok(clean(fm) && !fm.includes('$') , () => `formula ${seed}/${i}: ${fm}`);
    }
    // gallery text
    steps.filter(s => s.scene === 'gallery').forEach(s => {
        const fn = m.FN[s.fn];
        for (const z of m.GALLERY_Z) t.ok(s.explanation.includes(`${fn.name}(${fx(z, 1)}) = ${m.fi(fn.f(z))} with slope ${m.fi(fn.d(z))}`), () => `gallery ${fn.key}: ${s.explanation}`);
    });
    // hinges and prompts
    const tour = m.hingeTour(seed);
    const hs = steps.filter(s => s.scene === 'hinges');
    t.ok(hs.length === m.N_HINGES + 1, 'hinge steps');
    hs.forEach((s, j) => {
        if (j > 0) {
            const prev = tour.hinges[j - 1];
            t.ok(s.explanation.includes(`became ${m.half(prev.before)} ${prev.s < 0 ? '−' : '+'} ${m.half(Math.abs(prev.s))} = ${m.half(prev.after)}`), () => `hinge text ${seed}/${j}`);
        }
        const next = steps[steps.indexOf(s) + 1];
        const p = m.predictFor(s, next);
        if (j < m.N_HINGES) {
            const h = tour.hinges[j];
            t.ok(p && s.explanation.endsWith(`a kink at x = ${fx(h.k, 1)} that adds ${m.half(h.s)} to the slope of everything right of it.`), 'hinge announced');
            const truthSlope = slopeAt(m.hingeCurve(tour, j + 1), h.k + 0.3);
            t.ok(p.correct === (truthSlope > 0 ? 0 : 1), 'predict: matches the curve itself');
            t.ok(next.j === j + 1 && near(slopeAt(m.hingeCurve(next.tour, next.j), h.k + 0.3), truthSlope, 1e-9), 'predict: matches the next step');
            t.ok(p.options.length === 2 && new Set(p.options).size === 2 && [p.question, p.because, ...p.options].every(clean), 'predict: clean, distinct');
            t.ok(p.question.includes(`adding ${m.half(h.s)}`) && p.because.includes(`was ${m.half(h.before)}`), 'predict: quotes the numbers');
            prompts.push({ ...p, s: h.s, before: h.before, after: h.after, seed, j });
        } else t.ok(!p, 'no prompt after the last hinge');
    });
    // trained fits
    const fitSteps = steps.filter(s => s.scene === 'fit');
    t.ok(fitSteps.length === 5, 'five fit steps');
    const { fits, ls, data } = fitSteps[0];
    const indepLs = (() => { const n = data.X.length; let sx = 0, sy = 0, sxx = 0, sxy = 0; data.X.forEach((x, i) => { sx += x[0]; sy += data.Y[i]; sxx += x[0] * x[0]; sxy += x[0] * data.Y[i]; }); const a = (n * sxy - sx * sy) / (n * sxx - sx * sx); return { a, b: (sy - a * sx) / n }; })();
    t.ok(near(ls.a, indepLs.a, 1e-12) && near(ls.b, indepLs.b, 1e-12), 'least squares');
    const byAct = Object.fromEntries(fits.map(x => [x.activation, x]));
    const col = m.collapse(byAct.linear.net);
    t.ok(Math.abs(col.a - ls.a) < 5e-3 && Math.abs(col.b - ls.b) < 5e-3 && byAct.linear.mse - ls.mse < 1e-4 && byAct.linear.mse >= ls.mse - 1e-12, `seed ${seed}: linear net reaches the least-squares line`);
    t.ok(fitSteps[0].explanation.includes(`the best any straight line can do is ${fx(ls.mse, 4)}`) && !fitSteps[0].explanation.includes('exactly'), 'linear text is honest');
    for (const x of [-0.8, 0.1, 0.77]) t.ok(near(m.netAt(byAct.linear.net)(x), col.a * x + col.b, 1e-12), 'linear net is affine');
    for (const fit of fits) t.ok(near(fit.mse, mlp.lossAndGrads(fit.net, data.X, data.Y).dataLoss, 1e-15), 'mse');
    t.ok(['sigmoid', 'tanh', 'relu'].every(a => byAct[a].mse < byAct.linear.mse), `seed ${seed}: every bend beats the line`);
    // ReLU pieces: independent kink count and a slope change at each kink.
    const net = byAct.relu.net;
    const ks = [];
    for (let i = 0; i < m.H_TOUR; i++) { const k = -net.b[0][i] / net.W[0][i]; if (k > -0.9 && k < 0.9) ks.push(k); }
    t.ok(ks.length === m.kinksOf(net, -0.9, 0.9).length, 'kink count');
    const reluText = fitSteps[3].explanation;
    t.ok(reluText.includes(`${ks.length} of the ${m.H_TOUR} units have their corner inside the data, and the fit is ${ks.length + 1} straight pieces`), () => `relu text: ${reluText}`);
    for (const k of ks) t.ok(Math.abs(slopeAt(m.netAt(net), k + 1e-3) - slopeAt(m.netAt(net), k - 1e-3)) > 1e-6, 'a real corner at each kink');
    t.ok(fitSteps[0].explanation.includes(`Error ${fx(byAct.linear.mse, 4)}`), 'linear text');
    // unitAt sums to the net.
    for (const a of ['sigmoid', 'tanh', 'relu']) for (const x of [-0.7, 0, 0.5]) {
        const n2 = byAct[a].net;
        const sum = Array.from({ length: m.H_TOUR }, (_, i) => m.unitAt(n2, i)(x)).reduce((s, v) => s + v, 0) + n2.b[1][0];
        t.ok(near(sum, m.netAt(n2)(x), 1e-12), 'units sum to the output');
    }
}

// ── 5. the lab ─────────────────────────────────────────
// "Stack 5 sigmoid layers": the first layer's gradient against the last hidden layer's, at the
// lab's own initialisation, and against ReLU and tanh stacks of the same shape.
const ratios = { sigmoid: [], tanh: [], relu: [] };
let stillFalls = 0, stackRuns = 0;
for (const seed of SEEDS.slice(0, 40)) {
    for (const kind of ['wave', 'step', 'vee']) {
        const { X, Y } = m.labData(kind, seed);
        t.ok(X.length === 40 && Y.length === 40 && X.every(x => x.length === 1 && Math.abs(x[0]) <= 0.9) && Y.every(Number.isFinite), 'lab data');
    }
    const { X, Y } = m.labData('wave', seed);
    for (const act of ['sigmoid', 'tanh', 'relu']) {
        const net = mlp.createMLP([1, ...Array(m.LAB_MAX_LAYERS).fill(8), 1], { activation: act, output: 'linear', seed });
        const { Z } = mlp.forward(net, X);
        let sum = 0, n = 0;
        for (let l = 1; l <= m.LAB_MAX_LAYERS; l++) for (const z of Z[l]) { sum += m.FN[act].d(z); n++; }
        t.ok(near(m.meanSlope(net, X), sum / n, 1e-12), 'meanSlope');
        const g = mlp.lossAndGrads(net, X, Y);
        const rms = (w) => Math.sqrt([...w].reduce((a, v) => a + v * v, 0) / w.length);
        t.ok(near(m.gradRms(g.gradW[0]), rms(g.gradW[0]), 1e-15), 'gradRms');
        // The engine's first-layer gradient against a finite difference on one weight.
        const h = 1e-6, w0 = net.W[0][3];
        net.W[0][3] = w0 + h; const lp = mlp.lossAndGrads(net, X, Y).dataLoss;
        net.W[0][3] = w0 - h; const lm = mlp.lossAndGrads(net, X, Y).dataLoss;
        net.W[0][3] = w0;
        t.ok(Math.abs((lp - lm) / (2 * h) - g.gradW[0][3]) <= 1e-6 * Math.max(1, Math.abs(g.gradW[0][3])) + 1e-9, () => `finite difference ${act} ${seed}`);
        const ratio = m.gradRms(g.gradW[m.LAB_MAX_LAYERS - 1]) / m.gradRms(g.gradW[0]);
        ratios[act].push(ratio);
        if (act === 'sigmoid') {
            t.ok(Z.slice(1, -1).every(zl => [...zl].every(z => m.FN.sigmoid.d(z) <= 0.25)), 'slope at most 0.25');
            const text = `${m.sci(m.gradRms(g.gradW[0]))}, ${(ratio).toFixed(0)}× smaller`;
            t.ok(clean(text) && /^\d\.\d × 10⁻[⁰¹²³⁴⁵⁶⁷⁸⁹]+, \d+× smaller$/.test(text), () => `stack text ${text}`);
            // "The loss still falls": the lab's own optimiser for 300 steps.
            const before = g.dataLoss;
            const opt = mlp.createOptimizer(net, { type: 'adam', lr: m.LR });
            for (let i = 0; i < 300; i++) opt.step(mlp.lossAndGrads(net, X, Y));
            stackRuns++; if (mlp.lossAndGrads(net, X, Y).dataLoss < 0.5 * before) stillFalls++;
        }
    }
}
const medOf = (a) => { const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };
t.ok(ratios.sigmoid.every(r => r > 10) && medOf(ratios.sigmoid) > 100, `sigmoid stack ratio median ${medOf(ratios.sigmoid)}`);
t.ok(medOf(ratios.relu) < 5 && medOf(ratios.tanh) < 5, `relu ${medOf(ratios.relu)}, tanh ${medOf(ratios.tanh)}`);
t.ok(stillFalls === stackRuns, `loss halves within 300 Adam steps on ${stillFalls}/${stackRuns}`);

// ── 6. the depth study ─────────────────────────────────
const study = await depthStudy(root, m.DEPTH_STUDY.sets);
t.ok(study.maxGap < m.DEPTH_STUDY.maxGap, `study: largest gap to least squares ${study.maxGap}`);
t.ok(study.offLine < 1e-12, 'study: the trained linear nets are lines');
t.ok(study.linMean.toFixed(4) === String(m.DEPTH_STUDY.linMean) && study.reluMean.toFixed(4) === String(m.DEPTH_STUDY.reluMean), `study: means ${study.linMean} ${study.reluMean}`);
t.ok(study.reluBetter === m.DEPTH_STUDY.reluBetter && study.ratioMedian.toFixed(1) === String(m.DEPTH_STUDY.ratioMedian), `study: better ${study.reluBetter}, ratio ${study.ratioMedian}`);

// ── 7. quiz and code ───────────────────────────────────
t.ok(near(m.FN.sigmoid.d(0), 0.25) && 0.25 ** 10 < 1.5e-6 && 0.25 ** 10 > 0.5e-6, 'quiz 2 numbers');
const code = src.match(/const codeExample = `([\s\S]*?)`;/)[1];
const blocks = code.split('\n');
const program = blocks.filter(l => !l.startsWith('# ') || l.startsWith('# Three')).join('\n');
const expected = blocks.filter(l => l.startsWith('# ') && !l.startsWith('# Three')).map(l => l.slice(2).replace(/\s+/g, ' ').trim());
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'af-code-'));
fs.writeFileSync(path.join(tmp, 'snippet.py'), program);
const got = execFileSync('python', [path.join(tmp, 'snippet.py')], { encoding: 'utf8' }).trim().split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim());
t.ok(got.length === expected.length && got.every((l, i) => l === expected[i]), () => `snippet output\n${got.join('\n')}\nvs\n${expected.join('\n')}`);
fs.rmSync(tmp, { recursive: true, force: true });

// ── report ─────────────────────────────────────────────
const last = new Map();
const bal = balance(prompts, {
    'always rises': () => 0,
    'sign of the new slope change': p => (p.s > 0 ? 0 : 1),
    'keep the current direction': p => (p.before > 0 ? 0 : 1),
    'same as last answer': p => { const l = last.get(p.seed); last.set(p.seed, p.correct); return l ?? 0; },
});
const last2 = new Map();
const bal2 = balance(prompts, { 'opposite of last answer': p => { const l = last2.get(p.seed); last2.set(p.seed, p.correct); return l === undefined ? 0 : 1 - l; }, 'big change (|s| ≥ 1.5) → its sign': p => (Math.abs(p.s) >= 1.5 ? (p.s > 0 ? 0 : 1) : (p.before > 0 ? 0 : 1)) });
console.log(bal.text);
console.log(bal2.text.split('; ').slice(1).join('; '));
console.log(`depth study: gap ≤ ${study.maxGap.toExponential(1)}, none ${study.linMean.toFixed(4)} vs ReLU ${study.reluMean.toFixed(4)}, ReLU better ${study.reluBetter}/${study.sets}, median ratio ${study.ratioMedian.toFixed(1)}`);
console.log(`5-layer stacks, last-hidden ÷ first-layer gradient (median of 40): sigmoid ${medOf(ratios.sigmoid).toFixed(0)}× (min ${Math.min(...ratios.sigmoid).toFixed(0)}×), tanh ${medOf(ratios.tanh).toFixed(2)}×, ReLU ${medOf(ratios.relu).toFixed(2)}×; sigmoid stack loss halves in 300 Adam steps on ${stillFalls}/${stackRuns}`);
t.done();
