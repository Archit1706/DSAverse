// Recurrent Neural Networks: training determinism and accuracy, the step
// arithmetic against an independent recurrence, the hidden-state cloud, the
// gradient reaching each step against finite differences, the saturation
// claim, and the predict prompts (value against ground truth and the next
// step, strategy rates).
import { root, href, slicePage, iconsIn, checker, tally } from '../lib/harness.mjs';

const page = 'app/deep-learning-architectures/recurrent-neural-networks/page.js';
const P = await slicePage(page, {
    imports: [
        `import { createRecurrent, runSequence, backward, zeroGrads, batchLossAndGrads, clipGrads, createAdam, paramCount } from ${href('lib/ml/recurrent.js')};`,
        `import { rankedChoices, slotOf } from ${href('lib/ml/predictChoices.js')};`,
        `import { createRng } from ${href('lib/random.js')};`,
    ],
    icons: iconsIn(page),
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'PRESETS', 'ACTS', 'TRAIN', 'trainAll', 'trainCounter', 'evaluateCounter', 'hiddenCloud', 'gradientReach', 'countsOf'],
});
const T = checker('recurrent-neural-networks');
const { ok, close, clean } = T;

// An independent recurrence, straight from the formula.
function rnnRun(p, bits, h0 = [0, 0]) {
    let h = h0.slice();
    const out = [];
    for (const x of bits) {
        const pre = [0, 1].map(k => p.W[k * 2] * h[0] + p.W[k * 2 + 1] * h[1] + p.U[k] * x + p.b[k]);
        h = pre.map(Math.tanh);
        out.push({ pre, h: h.slice(), y: p.V[0] * h[0] + p.V[1] * h[1] + p.c[0] });
    }
    return out;
}

const t0 = performance.now();
const model = P.trainAll();
console.log(`trainAll: ${(performance.now() - t0).toFixed(0)} ms`);
const again = P.trainAll();
ok(Object.keys(model.net.p).every(k => model.net.p[k].every((v, i) => v === again.net.p[k][i])), 'training is deterministic');
ok(model.net.p.W.length === 4 && Object.values(model.net.p).reduce((a, v) => a + v.length, 0) === 11, '11 parameters');
ok(model.cutNet.p.W.every(v => v === 0), 'the cut network keeps W = 0');

// accuracy, recomputed with the independent recurrence
function acc(p, len, n = 400, seed = 7) {
    let s = 0, tot = 0, last = 0;
    let state = seed >>> 0;
    const rand = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    for (let e = 0; e < n; e++) {
        const bits = Array.from({ length: len }, () => (rand() < 0.5 ? 1 : 0));
        const run = rnnRun(p, bits);
        let c = 0;
        run.forEach((r, t) => { c += bits[t]; tot++; if (Math.round(r.y) === c) s++; });
        if (Math.round(run[len - 1].y) === c) last++;
    }
    return { step: s / tot, last: last / n };
}
const a8 = acc(model.net.p, 8), a12 = acc(model.net.p, 12), a20 = acc(model.net.p, 20), cut8 = acc(model.cutNet.p, 8);
console.log(`independent accuracy: len 8 step ${a8.step.toFixed(3)} final ${a8.last.toFixed(3)}; len 12 final ${a12.last.toFixed(3)}; len 20 final ${a20.last.toFixed(3)}; cut step ${cut8.step.toFixed(3)}`);
console.log(`page accuracy:        len 8 step ${model.acc[8].step.toFixed(3)} final ${model.acc[8].last.toFixed(3)}; len 12 final ${model.acc[12].last.toFixed(3)}; len 20 final ${model.acc[20].last.toFixed(3)}; cut step ${model.cutAcc.step.toFixed(3)}`);
ok(Math.abs(a8.step - model.acc[8].step) < 0.02 && a8.step > 0.97, 'counts at length 8');
ok(Math.abs(a12.last - model.acc[12].last) < 0.08, 'length 12 agrees');
ok(Math.abs(a20.last - model.acc[20].last) < 0.05 && a20.last < 0.2, 'length 20 fails');
ok(Math.abs(cut8.step - model.cutAcc.step) < 0.03 && cut8.step < 0.4, 'cut network fails');
const lossOf = (h) => h[h.length - 1].loss;
console.log(`final losses: loop ${lossOf(model.history).toFixed(3)}, cut ${lossOf(model.cutHistory).toFixed(3)}`);
ok(lossOf(model.cutHistory) > 10 * lossOf(model.history), 'cut loss stalls well above the loop');

// the cloud: every final state matches the independent recurrence; clusters by count
{
    const c = model.cloud;
    ok(c.pts.length === 256, '256 strings');
    for (const pt of c.pts) {
        const r = rnnRun(model.net.p, pt.bits);
        ok(close(r[7].h[0], pt.h[0], 1e-12) && close(r[7].h[1], pt.h[1], 1e-12), 'cloud point');
        ok(pt.count === pt.bits.reduce((a, b) => a + b, 0), 'count');
    }
    // nearest-centre classification of every point recovers its count
    const right = c.pts.filter(pt => {
        const d = c.centres.map(m => Math.hypot(m[0] - pt.h[0], m[1] - pt.h[1]));
        return d.indexOf(Math.min(...d)) === pt.count;
    }).length;
    console.log(`cloud: within-count ${c.within.toFixed(3)}, neighbouring centres ${c.gap.toFixed(3)}, nearest centre right for ${right}/256`);
    ok(c.within < c.gap / 2, 'same-count strings sit closer than neighbouring counts');
}

// gradient reach against finite differences of the last output
for (const pr of P.PRESETS) {
    const reach = P.gradientReach(model.net, pr.bits);
    const base = rnnRun(model.net.p, pr.bits);
    for (let t = 0; t < 8; t++) {
        const g = [0, 1].map(j => {
            const eps = 1e-6;
            const hp = base[t].h.slice(); hp[j] += eps;
            const hm = base[t].h.slice(); hm[j] -= eps;
            const rest = pr.bits.slice(t + 1);
            const yp = rest.length ? rnnRun(model.net.p, rest, hp)[rest.length - 1].y : model.net.p.V[0] * hp[0] + model.net.p.V[1] * hp[1] + model.net.p.c[0];
            const ym = rest.length ? rnnRun(model.net.p, rest, hm)[rest.length - 1].y : model.net.p.V[0] * hm[0] + model.net.p.V[1] * hm[1] + model.net.p.c[0];
            return (yp - ym) / (2 * eps);
        });
        ok(close(Math.hypot(...g), reach[t], 1e-5), () => `reach ${t}: ${Math.hypot(...g)} vs ${reach[t]}`);
    }
    console.log(`reach ${pr.label}: ${reach.map(v => v.toFixed(2)).join(' ')}`);
}

// saturation: 20 ones pin both units near ±1
{
    const run = rnnRun(model.net.p, Array(20).fill(1));
    console.log(`20 ones: h = (${run[19].h.map(v => v.toFixed(3)).join(', ')}), y = ${run.map(r => r.y.toFixed(1)).join(' ')}`);
    ok(Math.max(...run[19].h.map(Math.abs)) > 0.95, 'one unit pressed against a tanh limit');
    ok(Math.hypot(run[19].h[0] - run[18].h[0], run[19].h[1] - run[18].h[1]) < 0.01, 'state has reached a fixed point');
    ok(Math.abs(run[19].y - run[14].y) < 0.3, 'output has flattened');
}

// drift: the browser can train to slightly different weights (Math.tanh and ** may differ
// in the last bit between V8 versions). Nudge the learning rate by 1e-12 and check that every
// qualitative claim the page words around still holds.
for (const nudge of [1e-12, -1e-12, 3e-12]) {
    const lr0 = P.TRAIN.lr;
    P.TRAIN.lr = lr0 * (1 + nudge);
    const m = P.trainAll();
    P.TRAIN.lr = lr0;
    const run = rnnRun(m.net.p, Array(20).fill(1));
    const moved = Math.abs(m.net.p.U[0] - model.net.p.U[0]);
    console.log(`drift ${nudge}: U[0] moved ${moved.toExponential(1)}; len 8 step ${m.acc[8].step.toFixed(3)}, len 20 final ${m.acc[20].last.toFixed(3)}, cut ${m.cutAcc.step.toFixed(3)}, cloud ${m.cloud.within.toFixed(3)} vs ${m.cloud.gap.toFixed(3)}, 20 ones -> ${run[19].y.toFixed(2)} at h (${run[19].h.map(v => v.toFixed(2)).join(', ')})`);
    ok(m.acc[8].step > 0.95 && m.acc[20].last < 0.2 && m.cutAcc.step < 0.4, 'drift: accuracy claims');
    ok(m.cloud.within < m.cloud.gap / 2, 'drift: cloud claim');
    ok(Math.abs(run[19].y - run[14].y) < 0.3, 'drift: flattens');
    const steps = P.generateSteps(m, 0);
    ok(steps.every(st => clean(st.explanation)), 'drift: explanations clean');
}

// tours and prompts
const shipped = P.PRESETS.length;
const rng = (() => { let s = 12345; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); })();
for (let k = 0; k < 300; k++) {
    const bits = Array.from({ length: 8 }, () => (rng() < 0.5 ? 1 : 0));
    P.PRESETS.push({ label: bits.join(' '), bits });
}
const allT = tally(), shipT = tally();
for (let pi = 0; pi < P.PRESETS.length; pi++) {
    const steps = P.generateSteps(model, pi);
    const bits = P.PRESETS[pi].bits;
    const truth = rnnRun(model.net.p, bits);
    ok(steps.every((s, n) => n === 0 || s.act >= steps[n - 1].act) && new Set(steps.map(s => s.act)).size === P.ACTS.length, 'acts in order');
    let prevAnswer = null;
    for (let n = 0; n < steps.length; n++) {
        const s = steps[n];
        if (pi < shipped || n % 5 === 0) {
            ok(clean(s.explanation), () => `explanation ${pi} ${s.kind}: ${s.explanation}`);
            const tex = P.formulaFor(s);
            ok(clean(tex) && tex.length > 3, `tex ${s.kind}`);
        }
        if (s.kind === 'read') {
            ok(close(s.h[0], truth[s.t].h[0], 1e-12) && close(s.y, truth[s.t].y, 1e-12), 'read step matches recurrence');
            ok([0, 1].every(j => close(s.pre[j], truth[s.t].pre[j], 1e-12)), 'pre matches');
        }
        if (n + 1 >= steps.length) continue;
        const nx = steps[n + 1];
        const pr = P.predictFor(s, nx);
        if (nx.kind !== 'read' || nx.bits[nx.t] !== 1) { ok(pr === null, 'no prompt'); continue; }
        ok(pr && pr.options.length === 4 && new Set(pr.options).size === 4, () => `options ${pr?.options}`);
        ok([pr.question, pr.because, ...pr.options].every(clean), 'clean prompt');
        const want = truth[nx.t].pre[nx.k];
        ok(pr.options[pr.correct] === (Math.round(want * 100) / 100 + 0).toFixed(2), () => `answer ${pr.options[pr.correct]} vs ${want}`);
        ok(close(Math.tanh(want), nx.h[nx.k], 1e-12), 'answer matches the next step');
        ok(nx.explanation.includes((Math.round(want * 100) / 100 + 0).toFixed(2)), 'revealed step shows the value');
        const nums = pr.options.map(Number);
        ok(nums.every((x, k) => k === 0 || x > nums[k - 1]), 'ascending');
        const nearest = (target) => { const d = nums.map(x => Math.abs(x - target)); return d.indexOf(Math.min(...d)); };
        const hk = s.kind === 'read' ? s.h[nx.k] : 0;
        const picks = {
            nearestPrevious: prevAnswer === null ? -1 : nearest(prevAnswer),
            smallest: 0, largest: 3,
            closestToMean: nearest(nums.reduce((a, b) => a + b, 0) / 4),
            closestToZero: nearest(0),
            closestToCurrentH: nearest(hk),
            secondNearestH: nums.map((y, i) => [Math.abs(y - hk), i]).sort((p, q) => p[0] - q[0])[1][1],
            closestToShownPre: s.kind === 'read' ? nearest(s.pre[nx.k]) : -1,
            closestToBias: nearest(model.net.p.b[nx.k]),
            signOfBit: nx.bits[nx.t] ? 3 : 0,
        };
        allT.add(pr.correct, picks);
        if (pi < shipped) shipT.add(pr.correct, picks);
        prevAnswer = want;
    }
}
const a = allT.report('all prompts, 304 strings');
const sh = shipT.report('prompts, shipped strings');
ok(a.best < 35, 'buttons within about ten points (all)');
ok(sh.best < 38, 'buttons within about ten points (shipped)');
for (const [k, v] of Object.entries(a.strategies)) ok(v < 36, `strategy ${k} ${v.toFixed(1)}%`);
for (const [k, v] of Object.entries(sh.strategies)) ok(v < 38, `shipped strategy ${k} ${v.toFixed(1)}%`);
T.done(`${P.PRESETS.length} tours`);
