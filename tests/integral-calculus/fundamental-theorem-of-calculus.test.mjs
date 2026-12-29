import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, integrate, dCentral, rng } from './harness.mjs';

const FILE = 'app/integral-calculus/fundamental-theorem-of-calculus/page.js';
const { ok, report } = makeChecker('ftc');
const P = loadPure(FILE, ['PRESETS', 'accumulated', 'slopeOfA', 'STEPS', 'predictFor', 'XS', 'SLOPE_AT', 'num']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

const R = rng(101);
for (const p of P.PRESETS) {
    for (let i = 0; i < 1000; i++) {
        const a = R.range(p.aRange[0], p.aRange[1]), x = R.range(0, p.xRange[1] - 0.4);
        // A(x) is the integral, by independent quadrature
        const quad = x >= a ? integrate(p.f, a, x) : -integrate(p.f, x, a);
        ok(close(P.accumulated(p, a, x), quad, 1e-8), `${p.id}: A(${x}) from a=${a}`);
        // the theorem: the numerical derivative of A is f — and does not depend on a
        ok(Math.abs(P.slopeOfA(p, a, x) - p.f(x)) < 1e-6, `${p.id}: A'(${x}) = ${P.slopeOfA(p, a, x)} vs f = ${p.f(x)}`);
        ok(close(dCentral(p.f, x), p.df(x), 1e-6), `${p.id}: f' at ${x}`);
        // the plots hold their curves
        ok(p.f(x) >= p.fReal[0] && p.f(x) <= p.fReal[1], `${p.id}: f off its plot at ${x}`);
        ok(P.accumulated(p, a, x) >= p.AReal[0] && P.accumulated(p, a, x) <= p.AReal[1], `${p.id}: A off its plot at x=${x}, a=${a}`);
    }
    ok(P.accumulated(p, 1.3, 1.3) === 0, `${p.id}: A(a) = 0`);
}
// a cumulative trapezoid, as in the page's Python, agrees with A everywhere on the tour
{
    const p = P.PRESETS[0];
    const n = 4500, h = 4.5 / n;
    let A = 0;
    for (let k = 1; k <= n; k++) {
        A += (p.f((k - 1) * h) + p.f(k * h)) / 2 * h;
        if (k % 500 === 0) ok(Math.abs(A - P.accumulated(p, 0, k * h)) < 1e-5, `trapezoid running total at ${k * h}`);
    }
}

const byType = { move: [], tangent: [] };
const records = walkSteps('ftc', P.STEPS, P.predictFor, ok, (s, next, pr, where) => {
    const p = P.PRESETS[next.presetIndex];
    if (next.kind === 'move') {
        const strip = integrate(p.f, next.prev, next.x);          // independent: the strip about to be swept
        ok(pr.options[pr.correct] === (strip > 0 ? 'A will rise' : 'A will fall'), `${where}: marks ${pr.options[pr.correct]}, strip ${strip}`);
        ok(s.x === next.prev, `${where}: question starts somewhere else`);
        byType.move.push({ p: pr, where });
    } else if (next.kind === 'tangent') {
        const slope = dCentral(t => integrate(p.f, next.a, t), next.x, 1e-4);
        ok(Math.abs(Number(pr.options[pr.correct].replace('−', '-')) - slope) < 1e-3, `${where}: marks ${pr.options[pr.correct]}, slope ${slope}`);
        ok(next.explanation.includes(`slope ${pr.options[pr.correct]}`), `${where}: next step shows another slope`);
        byType.tangent.push({ p: pr, where });
    } else ok(false, `${where}: unexpected prompt before ${next.kind}`);
});
ok(records.length === P.XS.length - 1 + P.SLOPE_AT.length, `expected ${P.XS.length - 1 + P.SLOPE_AT.length} prompts, got ${records.length}`);
auditPrompts('ftc/move', byType.move, ok);
auditPrompts('ftc/tangent', byType.tangent, ok);
auditPrompts('ftc/all', records, ok);

export default report();
