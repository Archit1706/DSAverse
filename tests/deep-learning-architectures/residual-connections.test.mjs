// residual-connections/page.js: the engine against an independent reference
// (nested arrays, central finite differences for every gradient, a separate
// Adam), the tour's trained networks and every number its text quotes, the
// depth sweep re-run from scratch, and the gradient-walk prompts over every
// point of the spiral.
import fs from 'node:fs';
import path from 'node:path';
import { slicePage, iconsIn, href, checker, tally, root } from '../lib/harness.mjs';
const PAGE = 'app/deep-learning-architectures/residual-connections/page.js';
const M = await slicePage(PAGE, {
    imports: [
        `import { makeDataset } from ${href('lib/ml/datasets.js')};`,
        `import { rankedChoices, slotOf } from ${href('lib/ml/predictChoices.js')};`,
        `import { createRng } from ${href('lib/random.js')};`,
    ],
    icons: iconsIn(PAGE),
    exports: ['WIDTH', 'TRAIN', 'X', 'Y', 'POINTS', 'TOUR_SEED', 'createNet', 'cloneNet', 'zeroGradsOf', 'paramCount', 'forwardInto', 'lossAndGrads',
        'createAdam', 'initRun', 'trainStep', 'fullLoss', 'spreadByLayer', 'pointBackward', 'createTourJob', 'SWEEP', 'HALF_SKIP', 'PRESETS', 'ACTS',
        'num', 'n3', 'fLoss', 'ratioText', 'sig2', 'mergeLayer', 'askable', 'walkOf', 'generateSteps', 'predictFor', 'formulaFor', 'thousandths'],
});
const { makeDataset } = await import(JSON.parse(href('lib/ml/datasets.js')));
const { createRng } = await import(JSON.parse(href('lib/random.js')));
const T = checker('residual-connections');
const { ok, close, clean } = T;
const W = 8;

// ── the data ─────────────────────────────────────────────
{
    const d = makeDataset('spiral', { n: 200, noise: 0.1, seed: 7 });
    ok(JSON.stringify(d.X) === JSON.stringify(M.X) && JSON.stringify(d.y) === JSON.stringify(M.Y), 'page data is the seeded spiral');
    ok(M.Y.filter(v => v === 1).length === 100, 'balanced classes');
    ok(M.POINTS.every((p, i) => p.x === M.X[i][0] && p.y === M.X[i][1] && p.label === M.Y[i]), 'points for the field');
}

// ── an independent reference network ─────────────────────
// weights as nested arrays: W0[o][i], Ws[l][o][i], Wo[i]
const toRef = (net) => ({
    depth: net.depth, skip: net.skip,
    W0: Array.from({ length: W }, (_, o) => [net.W0[o * 2], net.W0[o * 2 + 1]]), b0: Array.from(net.b0),
    Ws: Array.from({ length: net.depth }, (_, l) => Array.from({ length: W }, (_, o) => Array.from({ length: W }, (_, i) => net.Ws[l * 64 + o * 8 + i]))),
    bs: Array.from({ length: net.depth }, (_, l) => Array.from({ length: W }, (_, o) => net.bs[l * 8 + o])),
    Wo: Array.from(net.Wo), bo: net.bo[0],
});
/** Forward with an optional perturbation added to h_at (for ∂ℓ/∂h by finite differences). */
function refForward(R, x, poke = null) {
    let h = R.W0.map((w, o) => Math.tanh(w[0] * x[0] + w[1] * x[1] + R.b0[o]));
    if (poke && poke.at === 0) h = h.map((v, u) => v + (u === poke.u ? poke.e : 0));
    const hs = [h];
    for (let l = 0; l < R.depth; l++) {
        const f = R.Ws[l].map((row, o) => Math.tanh(row.reduce((a, w, i) => a + w * h[i], 0) + R.bs[l][o]));
        h = h.map((v, u) => R.skip * v + f[u]);
        if (poke && poke.at === l + 1) h = h.map((v, u) => v + (u === poke.u ? poke.e : 0));
        hs.push(h);
    }
    return { z: R.Wo.reduce((a, w, i) => a + w * h[i], 0) + R.bo, hs };
}
const bce = (z, y) => { const p = 1 / (1 + Math.exp(-z)); return -(y * Math.log(p) + (1 - y) * Math.log(1 - p)); };
const refLoss = (R, idx) => idx.reduce((a, n) => a + bce(refForward(R, M.X[n]).z, M.Y[n]), 0) / idx.length;

// forward and loss
for (const [depth, skip, seed] of [[1, 0, 2], [4, 0, 1], [6, 1, 3], [5, 0.5, 4], [20, 1, 1], [20, 0, 1]]) {
    const net = M.createNet({ depth, skip, seed });
    const R = toRef(net);
    const hs = new Float64Array((depth + 1) * W), fs = new Float64Array(depth * W);
    for (const n of [0, 17, 99, 150, 199]) {
        const z = M.forwardInto(net, M.X[n], hs, fs), r = refForward(R, M.X[n]);
        ok(close(z, r.z, 1e-12), `forward z depth ${depth} skip ${skip} point ${n}`);
        ok(r.hs.every((h, l) => h.every((v, u) => close(v, hs[l * W + u], 1e-12))), 'every hidden state');
    }
    const idx = Array.from({ length: 200 }, (_, i) => i);
    ok(close(M.fullLoss(net).loss, refLoss(R, idx), 1e-12), `full loss depth ${depth} skip ${skip}`);
}
ok(M.paramCount(M.createNet({ depth: 20, skip: 1, seed: 1 })) === 1473, 'parameter count 1473 at 20 blocks');
ok(M.paramCount(M.createNet({ depth: 4, skip: 0, seed: 1 })) === 24 + 4 * 72 + 9, 'parameter count at 4 blocks');
{
    // same weights with and without skips
    const a = M.createNet({ depth: 20, skip: 0, seed: 1 }), b = M.createNet({ depth: 20, skip: 1, seed: 1 });
    ok(['W0', 'b0', 'Ws', 'bs', 'Wo', 'bo'].every(k => a[k].every((v, i) => v === b[k][i])), 'skip does not change the starting weights');
}

// gradients against central differences, every parameter, three architectures
let worst = 0;
for (const [depth, skip, seed] of [[3, 0, 5], [3, 1, 6], [4, 0.5, 7]]) {
    const net = M.createNet({ depth, skip, seed });
    const rng = createRng(seed);
    for (const k of ['b0', 'bs', 'bo']) for (let i = 0; i < net[k].length; i++) net[k][i] = rng.normal(0, 0.3);
    const idx = [3, 40, 41, 77, 120, 160, 199];
    const g = M.zeroGradsOf(net);
    const r = M.lossAndGrads(net, idx, g);
    ok(close(r.loss, refLoss(toRef(net), idx), 1e-12), 'batch loss');
    for (const k of ['W0', 'b0', 'Ws', 'bs', 'Wo', 'bo']) for (let i = 0; i < net[k].length; i++) {
        const old = net[k][i], e = 1e-6;
        net[k][i] = old + e; const lp = refLoss(toRef(net), idx);
        net[k][i] = old - e; const lm = refLoss(toRef(net), idx);
        net[k][i] = old;
        const fd = (lp - lm) / (2 * e);
        worst = Math.max(worst, Math.abs(fd - g[k][i]));
        ok(Math.abs(fd - g[k][i]) < 1e-8, `${k}[${i}] depth ${depth} skip ${skip}: ${g[k][i]} vs ${fd}`);
    }
    // hNorm: mean over points of ‖∂ℓₙ/∂hₗ‖, the point's own loss, by finite differences on h
    for (let l = 0; l <= depth; l++) {
        let mean = 0;
        for (const n of idx) {
            let sq = 0;
            for (let u = 0; u < W; u++) {
                const e = 1e-6, R = toRef(net);
                const zp = refForward(R, M.X[n], { at: l, u, e }).z, zm = refForward(R, M.X[n], { at: l, u, e: -e }).z;
                const d = (bce(zp, M.Y[n]) - bce(zm, M.Y[n])) / (2 * e);
                sq += d * d;
            }
            mean += Math.sqrt(sq) / idx.length;
        }
        ok(close(r.hNorm[l], mean, 1e-6), `hNorm[${l}] depth ${depth} skip ${skip}: ${r.hNorm[l]} vs ${mean}`);
    }
}
console.log(`gradients: worst absolute mismatch ${worst.toExponential(2)}`);

// one point's backward pass, unit by unit
for (const [skip, n] of [[1, 45], [0, 2], [1, 10], [0.5, 33]]) {
    const net = M.createNet({ depth: 6, skip, seed: 9 });
    const pb = M.pointBackward(net, n);
    const R = toRef(net);
    for (let l = 0; l <= 6; l++) for (let u = 0; u < W; u++) {
        const e = 1e-6;
        const d = (bce(refForward(R, M.X[n], { at: l, u, e }).z, M.Y[n]) - bce(refForward(R, M.X[n], { at: l, u, e: -e }).z, M.Y[n])) / (2 * e);
        ok(Math.abs(d - pb.grads[l][u]) < 1e-8, `point ${n} ∂ℓ/∂h${l}[${u}]`);
    }
    for (let l = 0; l < 6; l++) {
        // share = Wᵀ(s ⊙ dh), s the tanh slope of block l+1, recomputed from the reference forward
        const hsR = refForward(R, M.X[n]).hs;
        const f = R.Ws[l].map((row, o) => Math.tanh(row.reduce((a, w, i) => a + w * hsR[l][i], 0) + R.bs[l][o]));
        const share = Array.from({ length: W }, (_, i) => R.Ws[l].reduce((a, row, o) => a + row[i] * (1 - f[o] ** 2) * pb.grads[l + 1][o], 0));
        ok(share.every((v, i) => close(v, pb.shares[l][i], 1e-12)), 'branch share');
        ok(pb.grads[l].every((v, i) => close(v, skip * pb.grads[l + 1][i] + pb.shares[l][i], 1e-12)), 'grad = skip·above + share');
    }
    ok(close(pb.dz, pb.p - M.Y[n], 1e-15) && close(pb.p, 1 / (1 + Math.exp(-refForward(R, M.X[n]).z)), 1e-12), 'dz = p − y');
}

// Adam against a separate implementation
{
    const net = M.createNet({ depth: 2, skip: 1, seed: 3 });
    const ref = M.cloneNet(net);
    const opt = M.createAdam(net, 0.01);
    const keys = ['W0', 'b0', 'Ws', 'bs', 'Wo', 'bo'];
    const mm = Object.fromEntries(keys.map(k => [k, new Array(ref[k].length).fill(0)])), vv = Object.fromEntries(keys.map(k => [k, new Array(ref[k].length).fill(0)]));
    for (let t = 1; t <= 5; t++) {
        const g = M.zeroGradsOf(net);
        M.lossAndGrads(net, [1, 2, 3, 50, 150], g);
        const g2 = M.zeroGradsOf(ref);
        M.lossAndGrads(ref, [1, 2, 3, 50, 150], g2);
        opt.step(g);
        for (const k of keys) for (let i = 0; i < ref[k].length; i++) {
            mm[k][i] = 0.9 * mm[k][i] + 0.1 * g2[k][i];
            vv[k][i] = 0.999 * vv[k][i] + 0.001 * g2[k][i] ** 2;
            ref[k][i] -= 0.01 * (mm[k][i] / (1 - 0.9 ** t)) / (Math.sqrt(vv[k][i] / (1 - 0.999 ** t)) + 1e-8);
        }
    }
    ok(keys.every(k => ref[k].every((v, i) => close(v, net[k][i], 1e-12))), 'Adam matches a separate implementation');
}

// spread against a two-pass reference
for (const [depth, skip] of [[3, 0], [5, 1]]) {
    const net = M.createNet({ depth, skip, seed: 2 });
    const R = toRef(net);
    const all = M.X.map(x => refForward(R, x).hs);
    const want = Array.from({ length: depth + 1 }, (_, l) => {
        let tot = 0;
        for (let u = 0; u < W; u++) {
            const v = all.map(h => h[l][u]), m = v.reduce((a, b) => a + b) / v.length;
            tot += Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
        }
        return tot / W;
    });
    ok(M.spreadByLayer(net).every((v, l) => close(v, want[l], 1e-10)), `spread depth ${depth} skip ${skip}`);
}

// ── formatting helpers ───────────────────────────────────
ok(M.num(-0.0004, 3) === '0.000' && M.num(-0.0006, 3) === '−0.001' && M.num(1.5) === '1.50', 'num');
ok(M.ratioText(0.249) === '0.25' && M.ratioText(1.7e-5) === '1.7 × 10⁻⁵' && M.ratioText(9.99e-6) === '1.0 × 10⁻⁵' && M.ratioText(13.6) === '14' && M.ratioText(0.5 ** 20) === '9.5 × 10⁻⁷', 'ratioText');
ok(M.sig2(14650) === '15,000' && M.sig2(1234) === '1,200' && M.sig2(42.4) === '42', 'sig2');
ok(M.mergeLayer([0.3, 0.1, 0.0004, 0.0001]) === 2 && M.mergeLayer([0.3, 0.0001, 0.2, 0.0001]) === 3 && M.mergeLayer([0.3, 0.2]) === null, 'mergeLayer');

// ── the tour's networks ──────────────────────────────────
const t0 = Date.now();
const job = M.createTourJob();
let slices = 0;
while (!job.advance(5)) slices++;
ok(close(job.progress(), 1, 1e-15), 'job finishes');
const info = job.result();
console.log(`tour training: ${Date.now() - t0} ms in ${slices + 1} slices`);
{
    // the same runs, trained straight through
    const straight = (depth, skip) => {
        const run = M.initRun({ depth, skip, seed: M.TOUR_SEED });
        const snaps = {};
        for (let s = 0; s < M.TRAIN.steps; s++) { if (s === 0 || s === 100) snaps[s] = M.cloneNet(run.net); M.trainStep(run); }
        return { net: run.net, snaps };
    };
    const p4 = straight(4, 0), p20 = straight(20, 0), s20 = straight(20, 1);
    const same = (a, b) => ['W0', 'b0', 'Ws', 'bs', 'Wo', 'bo'].every(k => a[k].every((v, i) => v === b[k][i]));
    ok(same(info.nets.p4, p4.net) && same(info.nets.p20, p20.net) && same(info.nets.s20, s20.net), 'sliced training equals straight training');
    ok(same(info.nets.p0, p20.snaps[0]) && same(info.nets.p100, p20.snaps[100]) && same(info.nets.s0, s20.snaps[0]), 'snapshots at steps 0 and 100');
    ok(same(info.nets.p0, M.createNet({ depth: 20, skip: 0, seed: 1 })) && info.nets.s0.skip === 1 && info.nets.p0.skip === 0, 'step-0 snapshots are the fresh nets');
    const idx = Array.from({ length: 200 }, (_, i) => i);
    for (const k of ['p4', 'p20', 's20']) ok(close(info.loss[k], refLoss(toRef(info.nets[k]), idx), 1e-12), `final loss ${k}`);
    ok(info.history.p4.length === 200 && info.history.p20.at(-1).step === 800, 'histories every 4 steps');
}
const { loss, spread, grad } = info;
console.log(`final losses: 4 plain ${loss.p4.toFixed(5)}, 20 plain ${loss.p20.toFixed(5)}, 20 skip ${loss.s20.toFixed(5)}`);
ok(loss.p4 < 0.01, '4 blocks fit');
ok(Math.abs(loss.p20 - Math.LN2) < 0.01, '20 plain blocks sit at ln 2');
ok(loss.s20 < 0.001 && loss.s20 < loss.p4, '20 blocks with skips fit, better than 4');
ok(info.zSd < 0.01 && Math.abs(info.pMean - 0.5) < 0.02, `plain-20 output is constant: sd ${info.zSd}, mean p ${info.pMean}`);
const D = 20;
const r0 = grad.p0[0] / grad.p0[D], r100 = grad.p100[0] / grad.p100[D];
console.log(`plain gradient ratio h0/h20: start ${r0.toExponential(2)}, step 100 ${r100.toExponential(2)}; merge layer ${M.mergeLayer(spread.p100)}`);
ok(r0 > 0.1 && r0 < 1, 'at the start the bottom gets a fraction, not nothing');
ok(r100 < 1e-3, 'after 100 steps the gradient has vanished');
ok(M.mergeLayer(spread.p100) != null && M.mergeLayer(spread.p100) <= 15, 'points merged by h15');
ok(spread.p0[D] < spread.p0[1] && spread.s0[D] > spread.s0[1] * 3, 'plain squeezes, skip spreads');
ok(grad.s20[0] > grad.s20[D], 'after training the skip net bottom still gets more than the top');
// the misconception card and Act 2 quote these
ok(M.fLoss(loss.p20) === '0.6931' || M.fLoss(loss.p20) === '0.6932', 'quoted plain-20 loss');

// ── the depth sweep and the weakened skips, re-run ───────
{
    const t1 = Date.now();
    const train = (depth, skip, seed) => {
        const run = M.initRun({ depth, skip, seed });
        for (let s = 0; s < M.TRAIN.steps; s++) M.trainStep(run);
        return M.fullLoss(run.net).loss;
    };
    for (const row of M.SWEEP) for (const [kind, skip] of [['plain', 0], ['skip', 1]]) {
        row[kind].forEach((v, k) => {
            const got = train(row.depth, skip, k + 1);
            ok(M.fLoss(got) === M.fLoss(v), `sweep depth ${row.depth} ${kind} seed ${k + 1}: ${got} vs ${v}`);
        });
    }
    M.HALF_SKIP.forEach((v, k) => ok(M.fLoss(train(20, 0.5, k + 1)) === M.fLoss(v), `half skip seed ${k + 1}`));
    const tour = M.SWEEP.find(r => r.depth === 20);
    ok(M.fLoss(tour.plain[0]) === M.fLoss(loss.p20) && M.fLoss(tour.skip[0]) === M.fLoss(loss.s20), 'sweep seed 1 is the tour');
    ok(M.fLoss(M.SWEEP.find(r => r.depth === 4).plain[0]) === M.fLoss(loss.p4), 'sweep depth 4 seed 1 is the tour');
    console.log(`sweep re-run: ${Date.now() - t1} ms`);
}

// ── steps, text and prompts ──────────────────────────────
const tl = tally(4);
const strat = { largest: 0, smallest: 0, closestA: 0, closestB: 0, closestZero: 0, closestAminusB: 0, notOnScreen: 0, closestAB2: 0 };
let prompts = 0;
const pick = (opts, f) => { let best = 0; for (let i = 1; i < opts.length; i++) if (f(opts[i]) < f(opts[best])) best = i; return best; };
const val = (s) => Number(s.replace('−', '-'));
function checkSteps(steps, p, shipped) {
    ok(steps.length === 16, `16 steps (${steps.length})`);
    ok(M.ACTS.every(a => steps.some(s => s.act === a.id)) && steps.every((s, i) => i === 0 || s.act >= steps[i - 1].act), 'acts in order, none empty');
    for (const s of steps) {
        ok(clean(s.explanation) && s.explanation.length > 60, () => `explanation ${s.kind}: ${s.explanation}`);
        ok(!/\\[a-z]/.test(s.explanation), 'no LaTeX in explanations');
        if (s.kind !== 'sweep') ok(typeof M.formulaFor(s) === 'string', `formula for ${s.kind}`);
    }
    let asked = 0;
    for (let i = 0; i < steps.length; i++) {
        const pr = M.predictFor(steps[i], steps[i + 1]);
        if (!pr) continue;
        asked++; prompts++;
        const st = steps[i], nx = steps[i + 1], k = st.k, a = st.arriving[k], b = st.share[k];
        ok(nx.kind === 'walk' && nx.l === st.l - 1, 'prompt looks one block down');
        ok(clean(pr.question) && clean(pr.because), () => `prompt text: ${pr.question} / ${pr.because}`);
        ok(new Set(pr.options).size === 4 && pr.options.length === 4, 'four distinct options');
        ok(pr.options.every((o, j) => j === 0 || val(o) > val(pr.options[j - 1])), 'ascending options');
        // ground truth: the next stop's value, and the sum of the two numbers on screen
        ok(pr.options[pr.correct] === M.n3(nx.arriving[k]), `answer is the next stop: ${pr.options[pr.correct]} vs ${M.n3(nx.arriving[k])}`);
        ok(Math.round(val(M.n3(a)) * 1000) + Math.round(val(M.n3(b)) * 1000) === Math.round(val(pr.options[pr.correct]) * 1000), 'answer adds up from the screen');
        ok(close(nx.arriving[k], a + b, 1e-12), 'skip net: next = above + share');
        ok(pr.because.includes(pr.options[pr.correct]) && pr.question.includes(M.n3(a)) && pr.question.includes(M.n3(b)), 'because and question quote the numbers');
        ok(Math.abs(b) >= 0.02, 'branch share worth asking about');
        const vals = pr.options.map(val);
        const onScreen = [M.n3(a), M.n3(b)];
        const notOnScreen = pr.options.findIndex(o => !onScreen.includes(o));
        const picks = {
            largest: 3, smallest: 0,
            closestA: pick(vals, v => Math.abs(v - a)), closestB: pick(vals, v => Math.abs(v - b)), closestZero: pick(vals, v => Math.abs(v)),
            closestAminusB: pick(vals, v => Math.abs(v - (a - b))), notOnScreen, closestAB2: pick(vals, v => Math.abs(v - (a + b) / 2)),
        };
        tl.add(pr.correct, picks);
        if (shipped) shippedButtons.push(pr.correct);
    }
    return asked;
}
const shippedButtons = [];
for (let p = 0; p < 4; p++) {
    const steps = M.generateSteps(info, p);
    ok(checkSteps(steps, p, true) === 4, `preset ${p}: 4 prompts`);
    ok(M.Y[M.PRESETS[p].index] === (p % 2 === 0 ? 1 : 0), 'preset colours match their labels');
    ok(M.PRESETS[p].label.startsWith(p % 2 === 0 ? 'Orange' : 'Blue'), 'label');
}
{
    const c = [0, 0, 0, 0];
    shippedButtons.forEach(b => c[b]++);
    console.log(`shipped presets: buttons ${c.join('/')}`);
    ok(c.every(v => v === 4), 'shipped presets spread evenly');
}
// every point of the spiral in every preset slot
const original = M.PRESETS.map(p => p.index);
let walks = 0;
for (let n = 0; n < 200; n++) for (let p = 0; p < 4; p++) {
    M.PRESETS[p].index = n;
    checkSteps(M.generateSteps(info, p), p, false);
    walks++;
}
M.PRESETS.forEach((pr, p) => { pr.index = original[p]; });
const rep = tl.report(`walk prompts over ${walks} walks`);
ok(rep.best <= 35, 'best fixed button within ten points of chance');
for (const [k, v] of Object.entries(rep.strategies)) ok(v <= 35, `strategy ${k} ${v.toFixed(1)}%`);

// text claims on the shipped steps
{
    const steps = M.generateSteps(info, 0);
    const byKind = (k) => steps.filter(s => s.kind === k);
    ok(byKind('trained20')[0].explanation.includes(M.fLoss(loss.p20)), 'Act 2 quotes the loss');
    ok(byKind('grad')[1].explanation.includes(M.ratioText(r100)), 'Act 4 quotes the ratio');
    const sweep = byKind('sweep')[0].explanation;
    ok(sweep.includes('only one of three seeds at 8') && sweep.includes('from 12 blocks up') && sweep.includes('0.0014'), `sweep text: ${sweep}`);
    const half = M.HALF_SKIP.every(v => v > 0.5);
    ok(half, 'weakened skips fail at 20 blocks');
    const walk = M.walkOf(info, 0);
    const rSkip = walk.skip.norms[0] / walk.skip.norms[D], rPlain = walk.plain.norms[0] / walk.plain.norms[D];
    console.log(`walk point ${walk.n}: skip ratio ${rSkip.toFixed(2)}, plain ratio ${rPlain.toFixed(3)}`);
    ok(rSkip > 1 && rPlain < 1, 'walk summary: skip grows, plain shrinks');
}

// the In-code snippet's printed count, and no LaTeX in the quiz
{
    const src = fs.readFileSync(path.join(root, PAGE), 'utf8');
    ok(src.includes('print(sum(p.numel() for p in net.parameters()))   # 1473'), 'snippet count');
    const quiz = src.slice(src.indexOf('const quizQuestions'), src.indexOf('const codeExample'));
    ok(!/\\[a-zA-Z]/.test(quiz), 'no LaTeX in the quiz');
    ok((quiz.match(/correct: \d/g) ?? []).length === 3, 'three quiz questions');
    ok(!/[\u{1F300}-\u{1FAFF}]/u.test(src), 'no emojis');
}
T.done(`${prompts} prompts`);
