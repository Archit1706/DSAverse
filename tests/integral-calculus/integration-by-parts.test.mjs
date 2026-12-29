import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, integrate, dCentral, rng } from './harness.mjs';

const FILE = 'app/integral-calculus/integration-by-parts/page.js';
const { ok, report } = makeChecker('parts');
const P = loadPure(FILE, ['PRESETS', 'boundary', 'curvePoints', 'STEPS', 'predictFor', 'num']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

const R = rng(121);
// the integrand each preset stands for: u(x)·v'(x)
const integrand = { xcos: (x) => x * Math.cos(x), ln: Math.log, xex: (x) => x * Math.exp(x) };
for (const p of P.PRESETS) {
    for (let i = 0; i < 600; i++) {
        const b = R.range(p.bRange[0], p.bRange[1]);
        // ∫ u dv equals the original integral, by direct quadrature
        ok(close(p.udv(b), integrate(integrand[p.id], p.a, b), 1e-8), `${p.id}: ∫u dv at b=${b}`);
        // ∫ v du = ∫ v(x) u'(x) dx, with u' numerical
        ok(close(p.vdu(b), integrate((x) => p.v(x) * dCentral(p.u, x, 1e-6), p.a, b), 1e-6), `${p.id}: ∫v du at b=${b}`);
        // parts: the two regions fill the rectangle
        ok(close(p.udv(b) + p.vdu(b), P.boundary(p, b), 1e-12), `${p.id}: regions do not fill uv at b=${b}`);
        // the shoelace area of the region left of the drawn curve matches ∫ u dv
        const pts = P.curvePoints(p, b, 600);
        const poly = [[0, p.v(p.a)], ...pts, [0, p.v(b)]];
        let s = 0;
        for (let k = 0; k < poly.length; k++) { const [x1, y1] = poly[k], [x2, y2] = poly[(k + 1) % poly.length]; s += x1 * y2 - x2 * y1; }
        ok(Math.abs(Math.abs(s) / 2 - p.udv(b)) < 1e-4, `${p.id}: drawn orange region ${Math.abs(s) / 2} vs ${p.udv(b)}`);
        ok(close(p.tOfU(p.u(b)), b, 1e-12), `${p.id}: tOfU inverts u`);
    }
    // the plot holds the curve
    for (let t = p.a; t <= p.bRange[1]; t += 0.01) ok(p.u(t) <= p.uPlot[1] && p.v(t) <= p.vReal[1] && p.v(t) >= p.vReal[0], `${p.id}: curve off plot at ${t}`);
}
ok(close(P.PRESETS[1].udv(Math.E), 1, 1e-12), '∫₁ᵉ ln x dx = 1');
ok(close(P.PRESETS[0].udv(Math.PI / 2), Math.PI / 2 - 1, 1e-12), '∫₀^{π/2} x cos x dx = π/2 − 1');

const records = walkSteps('parts', P.STEPS, P.predictFor, ok, (s, next, pr, where) => {
    const p = P.PRESETS[next.preset];
    const truth = integrate(integrand[p.id], p.a, next.b);   // independent
    ok(Math.abs(Number(pr.options[pr.correct].replace('−', '-')) - truth) < 1e-3, `${where}: marks ${pr.options[pr.correct]}, quadrature ${truth}`);
    ok(next.explanation.includes(`= ${pr.options[pr.correct]}:`), `${where}: next step shows another value`);
    ok(s.reveal === false, `${where}: the orange value is already on screen`);
});
ok(records.length === 7, `expected 7 prompts, got ${records.length}`);
auditPrompts('parts', records, ok);

export default report();
