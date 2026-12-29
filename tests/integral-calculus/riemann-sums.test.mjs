import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, integrate, rng } from './harness.mjs';

const FILE = 'app/integral-calculus/riemann-sums/page.js';
const { ok, report } = makeChecker('riemann-sums');
const P = loadPure(FILE, ['FUNCS', 'riemann', 'exactArea', 'samplePoint', 'nearestShrink', 'SHRINK', 'STEPS', 'predictFor', 'num']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

const R = rng(81);
for (const fn of P.FUNCS) {
    // F is an antiderivative: F' = f, and F(b) − F(a) matches adaptive Simpson
    for (let i = 0; i < 500; i++) {
        const x = R.range(0, 4.2), h = 1e-5;
        ok(close((fn.F(x + h) - fn.F(x - h)) / (2 * h), fn.f(x), 1e-6), `${fn.id}: F' != f at ${x}`);
        const a = R.range(0, 2), b = R.range(2.1, 4.2);
        ok(close(P.exactArea(fn, a, b), integrate(fn.f, a, b), 1e-9), `${fn.id}: exact area on [${a}, ${b}]`);
    }
    // every rule converges to the integral at its expected order
    const exact = P.exactArea(fn, fn.a, fn.b);
    for (const rule of ['left', 'right', 'mid']) {
        const errs = [16, 32, 64, 128, 256].map(n => Math.abs(P.riemann(fn, fn.a, fn.b, n, rule) - exact));
        const order = rule === 'mid' ? 2 : 1;
        for (let k = 1; k < errs.length; k++) {
            const r = errs[k - 1] / errs[k];
            ok(Math.abs(Math.log2(r) - order) < 0.15, `${fn.id} ${rule}: error ratio ${r.toFixed(3)} at n=${16 * 2 ** k}, expected order ${order}`);
        }
        ok(errs[4] < (rule === 'mid' ? 1e-4 : 0.05), `${fn.id} ${rule}: not converging (${errs[4]})`);
    }
    // the rectangles really are left, right and midpoint
    const dx = (fn.b - fn.a) / 5;
    ok(P.samplePoint('left', fn.a, dx, 2) === fn.a + 2 * dx && P.samplePoint('right', fn.a, dx, 2) === fn.a + 3 * dx && close(P.samplePoint('mid', fn.a, dx, 2), fn.a + 2.5 * dx), `${fn.id}: sample points`);
}
// the left sum underestimates a rising curve and overestimates a falling one, for every n
for (let n = 1; n <= 60; n++) {
    const [up, , down] = P.FUNCS;
    ok(P.riemann(up, 0, 3, n, 'left') < P.exactArea(up, 0, 3) && P.riemann(up, 0, 3, n, 'right') > P.exactArea(up, 0, 3), `x²/2: n=${n} sides`);
    ok(P.riemann(down, 0, 4, n, 'left') > P.exactArea(down, 0, 4) && P.riemann(down, 0, 4, n, 'right') < P.exactArea(down, 0, 4), `decay: n=${n} sides`);
}
// the shrink labels map ratios to the nearest fraction
ok(P.nearestShrink(0.52) === 0 && P.nearestShrink(0.34) === 1 && P.nearestShrink(0.26) === 2 && P.nearestShrink(0.11) === 3, 'nearestShrink');

/* prompts vs independent ground truth and the next step */
const fn0 = P.FUNCS[0];
const byType = { value: [], shrink: [] };
const records = walkSteps('riemann', P.STEPS, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    const dx = (next.b - next.a) / next.n;
    // independent sum, written out directly
    let direct = 0;
    for (let i = 0; i < next.n; i++) {
        const x = next.a + dx * ({ left: i, right: i + 1, mid: i + 0.5 })[next.rule];
        direct += (x * x / 2) * dx;
    }
    if (next.k === 0) {
        ok(answer === P.num(direct), `${where}: marks ${answer}, direct sum ${direct}`);
        ok(next.explanation.includes(`Sum = ${answer}`), `${where}: next step shows another sum`);
        byType.value.push({ p, where });
    } else {
        const exact = 4.5;
        let prevSum = 0; const pdx = (next.b - next.a) / s.n;
        for (let i = 0; i < s.n; i++) { const x = next.a + pdx * ({ left: i, right: i + 1, mid: i + 0.5 })[next.rule]; prevSum += (x * x / 2) * pdx; }
        const ratio = Math.abs(direct - exact) / Math.abs(prevSum - exact);
        const order = next.rule === 'mid' ? 2 : 1;
        const expected = 1 / (next.n / s.n) ** order;
        ok(Math.abs(Math.log(ratio / expected)) < 0.25, `${where}: ratio ${ratio} far from ${expected}`);
        const labelValue = { 'About 1/2': 1 / 2, 'About 1/3': 1 / 3, 'About 1/4': 1 / 4, 'About 1/9': 1 / 9 }[answer];
        ok(close(labelValue, expected), `${where}: marks ${answer}, expected 1/${1 / expected}`);
        byType.shrink.push({ p, where });
    }
    void fn0;
});
ok(records.length === 9, `expected 9 prompts, got ${records.length}`);
auditPrompts('riemann/value', byType.value, ok);
auditPrompts('riemann/shrink', byType.shrink, ok);
auditPrompts('riemann/all', records, ok);

export default report();
