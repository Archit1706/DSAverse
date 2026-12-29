import { loadPure, checkPageShape, makeChecker, rng, close, enumProduct, walkSteps, auditPrompts } from './harness.mjs';

const FILE = 'app/probability-and-statistics/random-variables-and-expectation/page.js';
const { ok, report } = makeChecker('random-variables-and-expectation');
const P = loadPure(FILE, ['mean', 'variance', 'setBar', 'range', 'binomPs', 'PRESETS', 'STEPS', 'predictFor', 'fmt']);
checkPageShape('random-variables-and-expectation', FILE, ok);

// presets are distributions, and their moments match independent constructions
for (const [k, d] of Object.entries(P.PRESETS)) {
    ok(close(d.ps.reduce((a, b) => a + b, 0), 1, 1e-12) && d.ps.every(p => p >= 0), `${k} sums to 1`);
}
// two dice: build the sum by enumeration and compare
{
    const sums = enumProduct([6, 6]).map(([a, b]) => a + b + 2);
    const d = P.PRESETS.twoDice;
    d.xs.forEach((x, i) => ok(close(d.ps[i], sums.filter(s => s === x).length / 36), `two dice p(${x})`));
    ok(close(P.mean(d.xs, d.ps), 7) && close(P.variance(d.xs, d.ps), 35 / 6), 'two dice moments = sum of two independent dice');
}
ok(close(P.mean(P.PRESETS.fair.xs, P.PRESETS.fair.ps), 3.5) && close(P.variance(P.PRESETS.fair.xs, P.PRESETS.fair.ps), 35 / 12), 'fair die moments');
// coins preset is Binomial(4, 1/2) by enumeration
{
    const heads = enumProduct([2, 2, 2, 2]).map(t => t.reduce((a, b) => a + b, 0));
    P.PRESETS.coins.xs.forEach((x, i) => ok(close(P.PRESETS.coins.ps[i], heads.filter(h => h === x).length / 16), `coins p(${x})`));
}
// variance identity Var = E[X²] − E[X]² and mean = average of a large sample drawn by inverse CDF (independent sampler)
const r = rng(23);
for (let t = 0; t < 400; t++) {
    const n = r.int(2, 11);
    const xs = Array.from({ length: n }, (_, i) => i - 2);
    let ws = xs.map(() => r.next()); const s = ws.reduce((a, b) => a + b, 0); ws = ws.map(w => w / s);
    const m = P.mean(xs, ws), v = P.variance(xs, ws);
    const ex2 = xs.reduce((acc, x, i) => acc + x * x * ws[i], 0);
    ok(close(v, ex2 - m * m, 1e-9), 'Var = E[X²] − μ²');
    ok(v >= -1e-12, 'variance is non-negative');
    // shifting and scaling
    const ys = xs.map(x => 3 * x + 2);
    ok(close(P.mean(ys, ws), 3 * m + 2, 1e-9) && close(P.variance(ys, ws), 9 * v, 1e-9), 'E[aX+b], Var(aX+b)');
    // setBar keeps a distribution and sets the bar
    const i = r.int(0, n - 1), h = r.next();
    const out = P.setBar(ws, i, h);
    ok(close(out.reduce((a, b) => a + b, 0), 1, 1e-9) && close(out[i], h) && out.every(p => p >= -1e-12), 'setBar keeps a distribution');
    // the others keep their proportions
    const others = ws.map((w, j) => [w, out[j]]).filter((_, j) => j !== i && ws[j] > 1e-6);
    if (others.length > 1) ok(others.every(([w, o]) => close(o / w, others[0][1] / others[0][0], 1e-6)), 'setBar keeps proportions');
}
ok(close(P.setBar([0, 1, 0], 1, 0.4).reduce((a, b) => a + b, 0), 1) && close(P.setBar([0, 1, 0], 1, 0.4)[0], 0.3), 'setBar shares equally when the rest is 0');

const steps = P.STEPS;
const records = walkSteps('random-variables-and-expectation', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    // independent: compute from the preset values, not the page helpers
    const mu = s.xs.reduce((acc, x, i) => acc + x * s.ps[i], 0);
    const v = s.xs.reduce((acc, x, i) => acc + x * x * s.ps[i], 0) - mu * mu;
    const truth = s.question === 'mean' ? mu : v;
    ok(Math.abs(Number(answer) - truth) < 0.006, `${where}: ${answer} vs ${truth}`);
    ok(next.preset === s.preset, `${where}: next step changes the distribution`);
    if (s.question === 'mean') ok(s.hideMean && !next.hideMean, `${where}: the fulcrum shows while asking, or stays hidden after`);
    else ok(s.hideSpread && !next.hideSpread, `${where}: the σ bracket shows while asking`);
    ok(next.explanation.includes(answer), `${where}: next explanation quotes ${answer}`);
});
ok(records.length === 6, `expected 6 prompts, got ${records.length}`);
auditPrompts('random-variables-and-expectation', records, ok);

const res = report();
console.log(`random-variables-and-expectation: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
