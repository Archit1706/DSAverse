import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, dCentral, rng } from './harness.mjs';

const FILE = 'app/differential-calculus/the-derivative/page.js';
const { ok, report } = makeChecker('the-derivative');
const P = loadPure(FILE, ['FUNCS', 'secantSlope', 'num', 'STEPS', 'predictFor', 'X0']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

/* every analytic derivative against a central finite difference */
const R = rng(7);
for (const fn of P.FUNCS) {
    for (let i = 0; i < 2000; i++) {
        const x = R.range(-3, 3.5);
        ok(close(fn.df(x), dCentral(fn.f, x), 1e-6), `${fn.id}: df(${x}) = ${fn.df(x)} vs ${dCentral(fn.f, x)}`);
    }
    // the secant slope converges to df at rate O(h) from both sides
    for (let i = 0; i < 200; i++) {
        const x = R.range(fn.xMin, fn.xMax);
        const e1 = Math.abs(P.secantSlope(fn, x, 1e-2) - fn.df(x));
        const e2 = Math.abs(P.secantSlope(fn, x, 1e-3) - fn.df(x));
        const e3 = Math.abs(P.secantSlope(fn, x, -1e-3) - fn.df(x));
        ok(e2 < 4e-3 && e3 < 4e-3, `${fn.id}: secant at ${x} not converging (${e2}, ${e3})`);
        if (e1 > 1e-6) ok(e2 / e1 < 0.2, `${fn.id}: secant error at ${x} not shrinking like h (${e1} -> ${e2})`);
    }
    // the visible range keeps f on the plane
    for (let x = fn.xMin; x <= fn.xMax; x += 0.01) ok(fn.f(x) >= -1.5 && fn.f(x) <= 4, `${fn.id}: f(${x}) off the plane`);
}
// x²/2 has secant slope exactly 1 + h/2 at x = 1, the numbers the tour quotes
for (const h of [2, 1, 0.5, 0.25, 0.1, 0.01, -1, -0.1, -0.01]) ok(close(P.secantSlope(P.FUNCS[0], 1, h), 1 + h / 2, 1e-12), `slope at h=${h}`);

/* the tour */
const steps = P.STEPS;
for (const [i, s] of steps.entries()) {
    const fn = P.FUNCS[s.fnIndex];
    if (s.kind === 'secant') ok(s.explanation.includes(`slope is ${P.num(P.secantSlope(fn, s.x0, s.h))}`), `step ${i}: secant slope not quoted`);
    if (s.kind === 'trace') {
        ok(s.explanation.includes(`slope ${P.num(fn.df(s.x0))}`), `step ${i}: trace slope not quoted`);
        const last = s.slopes[s.slopes.length - 1];
        ok(last[0] === s.x0 && close(last[1], dCentral(fn.f, s.x0), 1e-6), `step ${i}: plotted slope dot is wrong`);
    }
}

/* predict prompts vs ground truth and the next step */
const records = walkSteps('the-derivative', steps, P.predictFor, ok, (s, next, p, where) => {
    const fn = P.FUNCS[next.fnIndex];
    const answer = p.options[p.correct];
    if (next.kind === 'secant') {
        const truth = (fn.f(next.x0 + next.h) - fn.f(next.x0)) / next.h;   // independent: rise over run
        ok(answer === P.num(truth), `${where}: marks ${answer}, truth ${P.num(truth)}`);
        ok(next.explanation.includes(`slope is ${answer}`), `${where}: next step shows a different slope`);
    } else if (next.kind === 'trace') {
        const truth = dCentral(fn.f, next.x0);
        ok(Math.abs(Number(answer.replace('−', '-')) - truth) < 1e-3, `${where}: marks ${answer}, numeric slope ${truth}`);
        ok(next.explanation.includes(`slope ${answer}`), `${where}: next step shows a different slope`);
    } else ok(false, `${where}: unexpected prompt before ${next.kind}`);
});
ok(records.length === 9 + 12, `expected 21 prompts, got ${records.length}`);
auditPrompts('the-derivative', records, ok);

export default report();
