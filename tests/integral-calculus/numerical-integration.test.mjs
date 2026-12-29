import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, integrate } from './harness.mjs';

const FILE = 'app/integral-calculus/numerical-integration/page.js';
const { ok, report } = makeChecker('numerical');
const P = loadPure(FILE, ['FUNCS', 'trapezoid', 'midpoint', 'simpson', 'RULES', 'errorOf', 'nearestShrink', 'SHRINK', 'STEPS', 'predictFor']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

for (const fn of P.FUNCS) {
    ok(close(fn.exact, integrate(fn.f, fn.a, fn.b, 1e-13), 1e-11), `${fn.id}: exact value`);
    // independent re-implementations of each rule, written from the textbook formulas
    for (const n of [2, 4, 6, 10, 32, 100]) {
        const h = (fn.b - fn.a) / n, x = (i) => fn.a + i * h;
        let t = 0; for (let i = 0; i < n; i++) t += (fn.f(x(i)) + fn.f(x(i + 1))) / 2 * h;
        let m = 0; for (let i = 0; i < n; i++) m += fn.f(x(i) + h / 2) * h;
        let s = 0; for (let i = 0; i < n; i += 2) s += (h / 3) * (fn.f(x(i)) + 4 * fn.f(x(i + 1)) + fn.f(x(i + 2)));
        ok(close(P.trapezoid(fn, n), t, 1e-12) && close(P.midpoint(fn, n), m, 1e-12) && close(P.simpson(fn, n), s, 1e-12), `${fn.id}: rules at n=${n}`);
    }
    // error orders: trapezoid and midpoint 2, Simpson 4
    // (for 1/(1 + x²) on [0, 1], f‴(0) = f‴(1) = 0 kills Simpson's h⁴ term: it converges at order 6)
    const f3 = (x) => { const h = 1e-3; return (fn.f(x + 2 * h) - 2 * fn.f(x + h) + 2 * fn.f(x - h) - fn.f(x - 2 * h)) / (2 * h ** 3); };
    const simpsonOrder = Math.abs(f3(fn.b) - f3(fn.a)) < 1e-4 ? 6 : 4;
    ok((fn.note !== undefined) === (simpsonOrder === 6), `${fn.id}: the page's note about Simpson's order does not match f‴ at the ends`);
    for (const r of P.RULES) {
        const expected = r.id === 'simp' ? simpsonOrder : r.order;
        const e = [8, 16, 32, 64].map(n => P.errorOf(fn, r.id, n));
        for (let k = 1; k < e.length; k++) {
            const order = Math.log2(e[k - 1] / e[k]);
            ok(Math.abs(order - expected) < 0.1, `${fn.id} ${r.id}: order ${order.toFixed(3)} at n=${8 * 2 ** k}, expected ${expected}`);
        }
    }
    // midpoint error is about half the trapezoid's and opposite in sign
    const T = P.trapezoid(fn, 64) - fn.exact, M = P.midpoint(fn, 64) - fn.exact;
    ok(Math.sign(T) === -Math.sign(M) && Math.abs(T / M + 2) < 0.01, `${fn.id}: T/M error ratio ${T / M}`);
    // Simpson is exact on cubics (a separate check of the rule itself)
    const cubic = { f: (x) => 2 * x ** 3 - x * x + 3, a: fn.a, b: fn.b };
    const F = (x) => x ** 4 / 2 - x ** 3 / 3 + 3 * x;
    ok(close(P.simpson(cubic, 2), F(fn.b) - F(fn.a), 1e-12), `${fn.id}: Simpson not exact on a cubic`);
    for (let y = fn.yReal[0]; y < 0; y += 1) void y;
    for (let x = fn.a; x <= fn.b; x += 0.01) ok(fn.f(x) >= fn.yReal[0] && fn.f(x) <= fn.yReal[1], `${fn.id}: off the plot at ${x}`);
}

const SHRINK_VALUE = { 'About 1/4': 1 / 4, 'About 1/9': 1 / 9, 'About 1/16': 1 / 16, 'About 1/81': 1 / 81 };
const records = walkSteps('numerical', P.STEPS, P.predictFor, ok, (s, next, pr, where) => {
    const fn = P.FUNCS[next.fnIndex];
    const r = P.RULES.find(x => x.id === next.rule);
    const ratio = P.errorOf(fn, r.id, next.n) / P.errorOf(fn, r.id, next.prevN);
    const theory = 1 / (next.n / next.prevN) ** r.order;
    ok(close(SHRINK_VALUE[pr.options[pr.correct]], theory), `${where}: marks ${pr.options[pr.correct]}, theory 1/${1 / theory}`);
    ok(Math.abs(Math.log(ratio / theory)) < 0.3, `${where}: measured ratio ${ratio} far from theory ${theory}`);
    ok(s.n === next.prevN, `${where}: question starts from another n`);
});
ok(records.length === 7, `expected 7 prompts, got ${records.length}`);
auditPrompts('numerical', records, ok);

export default report();
