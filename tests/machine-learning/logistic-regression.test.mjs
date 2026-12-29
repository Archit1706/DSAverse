// Logistic Regression page suite. Ground truth: the engine's own MLP
// (lib/ml/mlp.js, a [2, 1] sigmoid network is logistic regression) for the
// loss and gradients, finite differences, and an independent GD loop.
import { loadPage, counter, clean, balance } from './_slice.mjs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const root = process.argv[2];
const m = await loadPage(root, 'app/machine-learning/logistic-regression/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/datasets.js': ['makeDataset'] },
    exports: ['makeData', 'makeKind', 'generateSteps', 'predictFor', 'formulaFor', 'linearLimit', 'train', 'gdStep', 'gradOf', 'lossOf',
        'accuracyOf', 'norm', 'badGuess', 'sigmoid', 'ACTS', 'N_POINTS', 'RATE', 'SNAPSHOTS', 'BUCKET_LABELS', 'EDGE_MARGIN', 'STUDY'],
});
const mlp = await import(pathToFileURL(path.join(root, 'lib/ml/mlp.js')).href);
const { makeDataset } = await import(pathToFileURL(path.join(root, 'lib/ml/datasets.js')).href);
const t = counter('logistic-regression');
const close = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const sig = (z) => 1 / (1 + Math.exp(-z));
const ownBucket = (p) => (p < 0.25 ? 0 : p < 0.5 ? 1 : p < 0.75 ? 2 : 3);
const zOf = (md, p) => md.w[0] * p.x + md.w[1] * p.y + md.b;
function ownLoss(md, P) {
    return P.reduce((s, p) => { const q = Math.min(1 - 1e-15, Math.max(1e-15, sig(zOf(md, p)))); return s - (p.label ? Math.log(q) : Math.log(1 - q)); }, 0) / P.length;
}
function engine(md, P) {
    const net = mlp.createMLP([2, 1], { output: 'sigmoid', seed: 1 });
    net.W[0][0] = md.w[0]; net.W[0][1] = md.w[1]; net.b[0][0] = md.b;
    const r = mlp.lossAndGrads(net, P.map(p => [p.x, p.y]), P.map(p => p.label));
    return { loss: r.loss, w: [r.gradW[0][0], r.gradW[0][1]], b: r.gradB[0][0], acc: mlp.accuracy(net, P.map(p => [p.x, p.y]), P.map(p => p.label)) };
}
function ownTrain(md, P, steps, rate) {
    let w1 = md.w[0], w2 = md.w[1], b = md.b;
    for (let k = 0; k < steps; k++) {
        let g1 = 0, g2 = 0, gb = 0;
        for (const p of P) { const e = sig(w1 * p.x + w2 * p.y + b) - p.label; g1 += e * p.x; g2 += e * p.y; gb += e; }
        w1 -= rate * g1 / P.length; w2 -= rate * g2 / P.length; b -= rate * gb / P.length;
    }
    return { w: [w1, w2], b };
}
const ownAcc = (md, P) => P.filter(p => (zOf(md, p) >= 0 ? 1 : 0) === p.label).length / P.length;

const prompts = [];
for (let seed = 1; seed <= 300; seed++) {
    const P = m.makeData(seed);
    const raw = makeDataset('linear', { n: m.N_POINTS, noise: 0.22, seed });
    t.ok(P.length === m.N_POINTS && P.every((p, i) => p.x === raw.X[i][0] && p.y === raw.X[i][1] && p.label === raw.y[i]), 'data from the engine');

    // loss and gradient against the engine and finite differences
    const rng = (k) => Math.sin(seed * 12.9898 + k * 78.233) * 3;
    for (let k = 0; k < 3; k++) {
        const md = { w: [rng(k), rng(k + 10)], b: rng(k + 20) / 3 };
        const e = engine(md, P), g = m.gradOf(md, P);
        t.ok(close(m.lossOf(md, P), e.loss, 1e-10) && close(m.lossOf(md, P), ownLoss(md, P), 1e-9), `seed ${seed}: loss`);
        t.ok(close(g.w[0], e.w[0], 1e-10) && close(g.w[1], e.w[1], 1e-10) && close(g.b, e.b, 1e-10), `seed ${seed}: gradient vs engine`);
        const h = 1e-6;
        const fd = (dw1, dw2, db) => (m.lossOf({ w: [md.w[0] + dw1, md.w[1] + dw2], b: md.b + db }, P) - m.lossOf({ w: [md.w[0] - dw1, md.w[1] - dw2], b: md.b - db }, P)) / (2 * h);
        t.ok(close(g.w[0], fd(h, 0, 0), 1e-6) && close(g.w[1], fd(0, h, 0), 1e-6) && close(g.b, fd(0, 0, h), 1e-6), 'gradient vs finite differences');
        t.ok(close(m.accuracyOf(md, P), e.acc, 1e-12) || P.some(p => Math.abs(zOf(md, p)) < 1e-12), 'accuracy vs engine');
        const l2 = 0.07, g2 = m.gradOf(md, P, l2);
        t.ok(close(g2.w[0], g.w[0] + l2 * md.w[0], 1e-12) && close(g2.b, g.b, 1e-12), 'L2 gradient');
        t.ok(close(m.lossOf(md, P, l2), m.lossOf(md, P) + 0.5 * l2 * (md.w[0] ** 2 + md.w[1] ** 2), 1e-12), 'L2 loss');
    }

    // the bad first guess really is bad: turned 100–140° from the trained direction
    const target = ownTrain({ w: [0, 0], b: 0 }, P, 400, m.RATE);
    const m0 = m.badGuess(P, seed);
    const ang = Math.abs(Math.atan2(target.w[0] * m0.w[1] - target.w[1] * m0.w[0], target.w[0] * m0.w[0] + target.w[1] * m0.w[1])) * 180 / Math.PI;
    t.ok(ang > 95 && ang < 145, `seed ${seed}: first guess turned ${ang.toFixed(1)}°`);

    const steps = m.generateSteps(P, seed);
    let lastAct = 0;
    const acts = new Set(), buckets = new Set();
    let prevSnap = Infinity;
    steps.forEach((s, i) => {
        t.ok(s.act >= lastAct, 'acts in order');
        lastAct = s.act;
        acts.add(s.act);
        t.ok(s.actName === m.ACTS[s.act - 1].label, 'act name');
        t.ok(clean(s.explanation), () => `seed ${seed} step ${i}: ${s.explanation}`);
        const tex = m.formulaFor(s);
        t.ok(clean(tex) && !/\+ -|- -/.test(tex), () => `seed ${seed} step ${i}: tex ${tex}`);
        t.ok(Number.isFinite(s.model.w[0]) && Number.isFinite(s.model.w[1]) && Number.isFinite(s.model.b), 'model finite');
        if (s.bucketQuestion) {
            const z = zOf(s.model, s.pts[s.bucketQuestion.index]);
            t.ok(close(z, s.bucketQuestion.z, 1e-12), 'bucket z');
            t.ok(s.bucket === ownBucket(sig(z)), 'bucket truth');
            t.ok([-Math.log(3), 0, Math.log(3)].every(e => Math.abs(z - e) > m.EDGE_MARGIN), 'z away from the edges');
            t.ok(!buckets.has(s.bucket), 'each range at most once');
            buckets.add(s.bucket);
        }
        if (s.panel === 'loss' && s.highlight !== undefined) {
            const per = s.pts.map(p => { const q = sig(zOf(s.model, p)); return -Math.log(p.label ? q : 1 - q); });
            t.ok(s.highlight === per.indexOf(Math.max(...per)), 'costliest point');
        }
        if (s.prev) {
            const g = m.gradOf(s.prev, P);
            t.ok(close(s.model.w[0], s.prev.w[0] - m.RATE * g.w[0], 1e-12) && close(s.model.b, s.prev.b - m.RATE * g.b, 1e-12), 'one step arithmetic');
            t.ok(ownLoss(s.model, P) < ownLoss(s.prev, P), 'one step lowers the loss');
        }
        if (s.stepCount) {
            const own = ownTrain(m0, P, s.stepCount, m.RATE);
            t.ok(close(own.w[0], s.model.w[0], 1e-9) && close(own.w[1], s.model.w[1], 1e-9) && close(own.b, s.model.b, 1e-9), `seed ${seed}: snapshot ${s.stepCount}`);
            const L = ownLoss(s.model, P);
            t.ok(L <= prevSnap + 1e-12, 'loss falls between snapshots');
            prevSnap = L;
            t.ok(s.explanation.includes(`${Math.round(ownAcc(s.model, P) * 100)}%`), 'accuracy in the text');
            t.ok(s.curve.length === s.stepCount + 1 && s.curve.every((c, k) => k === 0 || c.y <= s.curve[k - 1].y + 1e-12), 'curve monotone');
        }
        if (s.act === 6 && s.highlight !== undefined) {
            const q = sig(zOf(s.model, s.pts[s.highlight]));
            t.ok(close(Math.log(q / (1 - q)), zOf(s.model, s.pts[s.highlight]), 1e-8), 'log-odds equals the score');
        }
        if (s.act === 7 && s.pts !== P) {
            const own = ownTrain({ w: [0, 0], b: 0 }, s.pts, 400, m.RATE);
            t.ok(close(own.w[0], s.model.w[0], 1e-9) && close(ownAcc(own, s.pts), m.accuracyOf(s.model, s.pts), 1e-12), 'rings model');
            t.ok(ownAcc(own, s.pts) < 0.8, `seed ${seed}: a line cannot do well on rings (${ownAcc(own, s.pts)})`);
        }
    });
    t.ok(acts.size === m.ACTS.length, 'every act');

    for (let i = 0; i < steps.length - 1; i++) {
        const p = m.predictFor(steps[i], steps[i + 1]);
        const next = steps[i + 1];
        t.ok(!!p === !!next.bucketQuestion, 'prompt only before a bucket reveal');
        if (!p) continue;
        const z = next.bucketQuestion.z;
        t.ok(p.correct === ownBucket(sig(z)), 'prompt correct');
        t.ok(p.options.length === 4 && new Set(p.options).size === 4, 'options');
        t.ok(clean(p.question) && clean(p.because) && p.question.includes(Math.abs(z).toFixed(3)), 'prompt strings');
        prompts.push({ ...p, z });
    }
}

// misconception card, recomputed
const lim = m.linearLimit();
{
    const rings = makeDataset('circles', { n: m.STUDY.n, noise: 0.08, seed: m.STUDY.seed });
    const flat = makeDataset('linear', { n: m.STUDY.n, noise: 0.22, seed: m.STUDY.seed });
    const toP = (d) => d.X.map(([x, y], i) => ({ x, y, label: d.y[i] }));
    const R = toP(rings), F = toP(flat);
    t.ok(close(lim.rings, ownAcc(ownTrain({ w: [0, 0], b: 0 }, R, m.STUDY.steps, m.RATE), R), 1e-12), 'study rings accuracy');
    t.ok(close(lim.linear, ownAcc(ownTrain({ w: [0, 0], b: 0 }, F, m.STUDY.steps, m.RATE), F), 1e-12), 'study linear accuracy');
    const ones = R.filter(p => p.label === 1).length / R.length;
    t.ok(close(lim.majority, Math.max(ones, 1 - ones), 1e-12), 'majority baseline');
}
// break it: separable data has no finite minimum
{
    const S = m.makeKind(9, 'separable', 40);
    const a = ownTrain({ w: [0, 0], b: 0 }, S, 1000, m.RATE), b = ownTrain({ w: [0, 0], b: 0 }, S, 5000, m.RATE);
    t.ok(ownAcc(a, S) === 1 && Math.hypot(...b.w) > Math.hypot(...a.w) + 1 && ownLoss(b, S) < ownLoss(a, S), 'separable: weights keep growing');
    t.ok(Math.hypot(...ownTrain({ w: [0, 0], b: 0 }, S, 300, m.RATE).w) > 8, 'separable: ‖w‖ passes 8 within a few hundred steps');
    var sepText = `separable ‖w‖ ${Math.hypot(...a.w).toFixed(1)} at 1000 steps, ${Math.hypot(...b.w).toFixed(1)} at 5000`;
}

const bal = balance(prompts, {
    'sign only, inner range': p => (p.z > 0 ? 2 : 1),
    'sign only, outer range': p => (p.z > 0 ? 3 : 0),
    'the rule (|z| vs 1.1)': p => (p.z < -Math.log(3) ? 0 : p.z < 0 ? 1 : p.z < Math.log(3) ? 2 : 3),
});
t.done(`${bal.text}; study rings ${lim.rings} vs majority ${lim.majority}, linear ${lim.linear}; ${sepText}`);
