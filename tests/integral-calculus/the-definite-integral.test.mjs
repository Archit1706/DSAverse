import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, integrate, rng } from './harness.mjs';

const FILE = 'app/integral-calculus/the-definite-integral/page.js';
const { ok, report } = makeChecker('the-definite-integral');
const P = loadPure(FILE, ['FUNCS', 'integral', 'parts', 'midpointSum', 'signOf', 'INTERVALS', 'STEPS', 'predictFor', 'num']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

const R = rng(91);
for (const fn of P.FUNCS) {
    for (const r of fn.roots) ok(Math.abs(fn.f(r)) < 1e-12, `${fn.id}: listed root ${r} is not a root`);
    for (let i = 0; i < 800; i++) {
        const a = R.range(fn.lim[0], fn.lim[1]), b = R.range(fn.lim[0], fn.lim[1]), c = R.range(fn.lim[0], fn.lim[1]);
        const exact = P.integral(fn, a, b);
        // against adaptive Simpson, with reversed limits handled by sign
        const simpson = a <= b ? integrate(fn.f, a, b) : -integrate(fn.f, b, a);
        ok(close(exact, simpson, 1e-8), `${fn.id}: ∫ ${a}..${b}`);
        ok(close(P.integral(fn, b, a), -exact, 1e-12), `${fn.id}: reversal`);
        ok(close(P.integral(fn, a, c) + P.integral(fn, c, b), exact, 1e-9), `${fn.id}: additivity`);
        // positive and negative parts, independently: integrate max(f, 0) and min(f, 0) on a fine grid
        const p = P.parts(fn, a, b);
        ok(close(p.pos + p.neg, exact, 1e-9), `${fn.id}: parts do not sum`);
        const lo = Math.min(a, b), hi = Math.max(a, b);
        let pos = 0, neg = 0; const m = 4000, h = (hi - lo) / m;
        for (let k = 0; k < m; k++) { const y = fn.f(lo + (k + 0.5) * h) * h; if (y > 0) pos += y; else neg += y; }
        const sgn = a <= b ? 1 : -1;
        ok(Math.abs(p.pos - sgn * pos) < 1e-4 && Math.abs(p.neg - sgn * neg) < 1e-4, `${fn.id}: parts on ${a}..${b}`);
        ok(close(p.geometric, pos - neg, 1e-4), `${fn.id}: geometric area`);
    }
    // midpoint sums converge to the integral at order 2, also with reversed limits
    // (over a full period of sin the midpoint sum is exactly 0 by symmetry, so use a lopsided interval)
    const bb = fn.a + 0.8 * (fn.b - fn.a);
    const e = [8, 16, 32, 64].map(n => Math.abs(P.midpointSum(fn, fn.a, bb, n) - P.integral(fn, fn.a, bb)));
    for (let k = 1; k < e.length; k++) ok(Math.abs(Math.log2(e[k - 1] / e[k]) - 2) < 0.2, `${fn.id}: midpoint order ${Math.log2(e[k - 1] / e[k])}`);
    ok(close(P.midpointSum(fn, fn.b, fn.a, 64), -P.midpointSum(fn, fn.a, fn.b, 64), 1e-12), `${fn.id}: reversed sum`);
}
ok(close(P.integral(P.FUNCS[0], 0, 4), 1, 1e-12) && close(P.integral(P.FUNCS[1], 0, 2 * Math.PI), 0, 1e-12), 'headline values');
// the tour's intervals cover each sign twice
const signs = P.INTERVALS.map(([a, b]) => P.signOf(P.integral(P.FUNCS[0], a, b)));
ok(['Positive', 'Negative', 'Zero'].every(s => signs.filter(x => x === s).length === 2), `interval signs ${signs}`);

const records = walkSteps('definite', P.STEPS, P.predictFor, ok, (s, next, p, where) => {
    const fn = P.FUNCS[next.fnIndex];
    const v = integrate(fn.f, next.a, next.b);          // independent
    const truth = Math.abs(v) < 1e-7 ? 'Zero' : v > 0 ? 'Positive' : 'Negative';
    ok(p.options[p.correct] === truth, `${where}: marks ${p.options[p.correct]}, Simpson ${v}`);
    ok(next.explanation.includes(truth.toLowerCase()), `${where}: next step says otherwise`);
    ok(s.colour === false, `${where}: colours give the answer away`);
});
ok(records.length === P.INTERVALS.length, `expected ${P.INTERVALS.length} prompts, got ${records.length}`);
auditPrompts('definite', records, ok);

export default report();
