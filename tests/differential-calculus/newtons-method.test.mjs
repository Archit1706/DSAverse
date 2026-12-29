import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, dCentral, rng } from './harness.mjs';

const FILE = 'app/differential-calculus/newtons-method/page.js';
const { ok, report } = makeChecker('newtons-method');
const P = loadPure(FILE, ['CASES', 'newtonStep', 'iterates', 'correctDigits', 'num', 'STEPS', 'predictFor']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

const R = rng(41);
for (const c of P.CASES) {
    for (let i = 0; i < 1000; i++) {
        const x = R.range(c.xRange[0], c.xRange[1]);
        ok(close(c.df(x), dCentral(c.f, x), 1e-6), `${c.id}: f'(${x})`);
    }
    ok(Math.abs(c.f(c.root)) < 1e-12, `${c.id}: listed root is not a root (${c.f(c.root)})`);
    // the plot's y-range holds the curve wherever the iterates go up to it
    ok(c.f(c.x0) >= c.yReal[0] && c.f(c.x0) <= c.yReal[1], `${c.id}: starting point off the plot`);
}

/* every iterate satisfies x_{n+1} = x_n - f(x_n)/f'(x_n), the tangent through
   (x_n, f(x_n)) really meets the axis there */
for (const c of P.CASES) {
    for (let t = 0; t < 300; t++) {
        const x0 = R.range(c.xRange[0], c.xRange[1]);
        const xs = P.iterates(c, x0, 8);
        for (let n = 0; n + 1 < xs.length; n++) {
            const x = xs[n], y = c.f(x), m = dCentral(c.f, x);
            const hit = x - y / m;                        // independent: intersect the tangent with y = 0
            ok(Math.abs(hit - xs[n + 1]) < 1e-5 * (1 + Math.abs(hit)) || Math.abs(m) < 1e-3, `${c.id}: iterate ${n + 1} from ${x0}`);
        }
    }
}

/* quadratic convergence near a simple root: e_{n+1} / e_n^2 -> |f''/(2f')| */
{
    const c = P.CASES[0];
    const xs = P.iterates(c, 3, 6);
    const C = 1 / (2 * Math.SQRT2);                       // f'' = 2, f' = 2√2 at the root
    for (let n = 1; n + 1 < xs.length; n++) {
        const e = Math.abs(xs[n] - c.root), e1 = Math.abs(xs[n + 1] - c.root);
        if (e < 0.1 && e1 > 1e-14) ok(Math.abs(e1 / (e * e) - C) < 0.05, `sqrt2: e_{n+1}/e_n^2 = ${e1 / (e * e)} at n=${n}`);
    }
    const digits = xs.map(x => P.correctDigits(x, c.root));
    ok(digits[4] >= 2 * digits[3] - 1, `sqrt2: digits ${digits} not doubling`);
    ok(Math.abs(xs[6] - Math.SQRT2) < 1e-15 && Math.abs(xs[5] - Math.SQRT2) < 1e-13, 'sqrt2: not converged after 5-6 steps');
    for (let t = 0; t < 200; t++) {
        const r = R.range(0.5, 50), cs = { f: (x) => x * x - r, df: (x) => 2 * x };
        const ys = P.iterates(cs, r, 40);
        ok(Math.abs(ys[ys.length - 1] - Math.sqrt(r)) < 1e-12 * Math.sqrt(r), `sqrt(${r}) not found`);
    }
}
/* the cycle really cycles and the runaway really runs away */
{
    const xs = P.iterates(P.CASES[1], 0, 6);
    ok(xs.every((x, i) => x === (i % 2 ? 1 : 0)), `cycle: ${xs}`);
    const a = P.iterates(P.CASES[3], 1.5, 5).map(Math.abs);
    ok(a.every((x, i) => i === 0 || x > a[i - 1]), `arctan: |x| not growing ${a}`);
    const conv = P.iterates(P.CASES[3], 1, 8);
    ok(Math.abs(conv[conv.length - 1]) < 1e-12, 'arctan from 1 should converge');
    const good = P.iterates(P.CASES[2], P.CASES[2].x0, 5);
    ok(Math.abs(good[good.length - 1] - P.CASES[2].root) < 1e-12, 'cubic from -2 should converge');
}

/* predict prompts vs ground truth and the next step */
const steps = P.STEPS;
const records = walkSteps('newton', steps, P.predictFor, ok, (s, next, p, where) => {
    const c = P.CASES[next.caseIndex];
    const x = next.xs[next.n];
    const hit = x - c.f(x) / dCentral(c.f, x);
    ok(Math.abs(Number(p.options[p.correct].replace('−', '-')) - hit) < 1e-3, `${where}: marks ${p.options[p.correct]}, tangent hits ${hit}`);
    ok(close(next.xs[next.n + 1], hit, 1e-6), `${where}: next step lands elsewhere`);
    ok(s.kind === 'evaluate' && s.xs.length === next.n + 1, `${where}: current step already shows the answer`);
    ok(next.explanation.includes(`= ${p.options[p.correct]}.`), `${where}: next step text does not show the answer`);
});
ok(records.length === P.CASES.reduce((s, c) => s + c.ask, 0), `expected ${P.CASES.reduce((s, c) => s + c.ask, 0)} prompts, got ${records.length}`);
auditPrompts('newton', records, ok);

export default report();
