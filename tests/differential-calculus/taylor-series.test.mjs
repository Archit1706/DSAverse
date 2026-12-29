import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, rng } from './harness.mjs';

const FILE = 'app/differential-calculus/taylor-series/page.js';
const { ok, report } = makeChecker('taylor-series');
const P = loadPure(FILE, ['FUNCS', 'partialSum', 'nextTermIndex', 'factorial', 'termOf', 'texSeries', 'STEPS', 'predictFor', 'num']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

const [SIN, EXP, LN] = P.FUNCS;
const R = rng(51);

/* coefficients against an independent derivation: f⁽ⁿ⁾(0)/n! from the
   known derivative cycles (sin: 0, 1, 0, −1; exp: 1; ln(1+x): (−1)^(n−1)(n−1)!) */
for (let n = 0; n <= 25; n++) {
    const sinDeriv0 = [0, 1, 0, -1][n % 4];
    ok(close(SIN.coef(n), sinDeriv0 / P.factorial(n), 1e-15), `sin coef ${n}`);
    ok(close(EXP.coef(n), 1 / P.factorial(n), 1e-15), `exp coef ${n}`);
    const lnDeriv0 = n === 0 ? 0 : (n % 2 ? 1 : -1) * P.factorial(n - 1);
    ok(close(LN.coef(n), lnDeriv0 / P.factorial(n), 1e-15), `ln coef ${n}`);
}
/* partial sums vs the function inside the radius, with the Lagrange bound */
for (let i = 0; i < 2000; i++) {
    const x = R.range(-6, 6), N = R.int(0, 22);
    const rs = Math.abs(Math.sin(x) - P.partialSum(SIN, N, x));
    ok(rs <= Math.abs(x) ** (N + 1) / P.factorial(N + 1) + 1e-12, `sin: |R_${N}(${x})| = ${rs} exceeds the Lagrange bound`);
    const xe = R.range(-4, 3);
    const re = Math.abs(Math.exp(xe) - P.partialSum(EXP, N, xe));
    ok(re <= Math.exp(Math.max(0, xe)) * Math.abs(xe) ** (N + 1) / P.factorial(N + 1) + 1e-12, `exp: |R_${N}(${xe})| = ${re} exceeds the Lagrange bound`);
}
for (let i = 0; i < 1000; i++) {
    const x = R.range(-0.9, 0.9);
    const e10 = Math.abs(Math.log1p(x) - P.partialSum(LN, 10, x));
    const e30 = Math.abs(Math.log1p(x) - P.partialSum(LN, 30, x));
    ok(e30 <= e10 + 1e-15, `ln: error at ${x} grew from N=10 to 30`);
    ok(e30 < Math.abs(x) ** 31 / (31 * (1 - Math.abs(x))) + 1e-14, `ln: error at ${x} above the geometric bound`);
}
// at x = 1 the alternating series converges (slowly) to ln 2; past 1 it diverges
ok(Math.abs(P.partialSum(LN, 2000, 1) - Math.LN2) < 1e-3, 'ln: x = 1 should converge to ln 2');
for (const x of [1.2, 1.5, 2]) {
    const e = [10, 20, 40].map(N => Math.abs(Math.log1p(x) - P.partialSum(LN, N, x)));
    ok(e[0] < e[1] && e[1] < e[2], `ln: error at x=${x} should grow with N (${e})`);
}
for (let N = 0; N < 20; N++) {
    for (const fn of P.FUNCS) {
        const n = P.nextTermIndex(fn, N);
        ok(n > N && fn.coef(n) !== 0 && [...Array(n - N - 1)].every((_, k) => fn.coef(N + 1 + k) === 0), `${fn.id}: next term after ${N}`);
    }
}
ok(!/undefined|NaN/.test(P.FUNCS.map(fn => P.texSeries(fn, 15)).join()), 'texSeries text');

/* the tour and prompts */
const steps = P.STEPS;
for (const [i, s] of steps.entries()) {
    const fn = P.FUNCS[s.fnIndex];
    if (['start', 'term', 'jump'].includes(s.kind)) {
        const err = Math.abs(fn.f(s.probe) - P.partialSum(fn, s.N, s.probe));
        ok(s.explanation.includes(`error of ${P.num(err, 6)}`), `step ${i}: error not quoted`);
    }
}
const records = walkSteps('taylor', steps, P.predictFor, ok, (s, next, p, where) => {
    const fn = P.FUNCS[next.fnIndex];
    ok(next.kind === 'term', `${where}: prompt before a ${next.kind} step`);
    ok(P.nextTermIndex(fn, s.N) === next.N, `${where}: the next step skips terms`);
    // independent: the term really is coef·xⁿ — evaluate the label at x = 0.7 and compare
    const label = p.options[p.correct];
    const m = label.match(/^([+−]) (x?)([⁰¹²³⁴⁵⁶⁷⁸⁹]*|1)(?:\/(\d+))?$/);
    ok(m, `${where}: unparseable label ${label}`);
    if (m) {
        const sign = m[1] === '−' ? -1 : 1;
        const pow = m[2] ? (m[3] ? Number(m[3].split('').map(ch => '⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(ch)).join('')) : 1) : 0;
        const denom = m[4] ? Number(m[4]) : 1;
        ok(pow === next.N, `${where}: label power ${pow} vs ${next.N}`);
        const x = 0.7;
        const delta = P.partialSum(fn, next.N, x) - P.partialSum(fn, s.N, x);
        ok(close(sign * x ** pow / denom, delta, 1e-12), `${where}: label ${label} is not P_${next.N} − P_${s.N}`);
    }
    ok(!p.options.some((o, k) => k !== p.correct && o === label), `${where}: answer duplicated`);
});
ok(records.length === P.FUNCS.reduce((t, fn) => t + fn.tour.filter((N, k) => k > 0 && N === P.nextTermIndex(fn, fn.tour[k - 1])).length, 0), `prompt count ${records.length}`);
auditPrompts('taylor', records, ok);

export default report();
