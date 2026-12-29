import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, integrate, dCentral, rng } from './harness.mjs';

const FILE = 'app/integral-calculus/integration-by-substitution/page.js';
const { ok, report } = makeChecker('substitution');
const P = loadPure(FILE, ['PRESETS', 'simpson', 'strips', 'interval', 'STEPS', 'predictFor', 'num']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

const R = rng(111);
for (const p of P.PRESETS) {
    for (let i = 0; i < 500; i++) {
        const x = R.range(0.05, p.bRange[1]);
        // the integrand really is f(u(x))·u'(x), with u' checked numerically
        ok(close(p.du(x), dCentral(p.u, x), 1e-6), `${p.id}: u' at ${x}`);
        ok(close(p.g(x), p.f(p.u(x)) * p.du(x), 1e-12), `${p.id}: g != f(u)u' at ${x}`);
        const uu = R.range(p.u(0) + 0.01, p.u(p.bRange[1]));
        ok(close(dCentral(p.Fu, uu), p.f(uu), 1e-6), `${p.id}: Fu' != f at ${uu}`);
        // substitution gives the same value as direct numerical integration
        const b = R.range(p.bRange[0], p.bRange[1]);
        ok(close(integrate(p.g, 0, b), p.Fu(p.u(b)) - p.Fu(p.u(0)), 1e-8), `${p.id}: ∫g vs Fu at b=${b}`);
        ok(close(P.simpson(p.g, 0, b), integrate(p.g, 0, b), 1e-6), `${p.id}: page Simpson at b=${b}`);
    }
    // every strip keeps its area, and the strips tile both intervals
    for (const N of [1, 3, 7, 16]) {
        const b = p.b0, ss = P.strips(p, b, N);
        ok(close(ss.reduce((s, x) => s + x.areaX, 0), integrate(p.g, 0, b), 1e-7), `${p.id}: x strips do not add up (N=${N})`);
        for (const s of ss) {
            ok(close(s.areaX, integrate(p.f, Math.min(s.u0, s.u1), Math.max(s.u0, s.u1)) * Math.sign(s.u1 - s.u0), 1e-7), `${p.id}: strip ${s.k} area changed`);
            ok(close(s.areaX, s.areaU, 1e-7), `${p.id}: strip ${s.k} areaX != areaU`);
        }
        ok(close(ss[0].u0, p.u(0)) && close(ss[N - 1].u1, p.u(b)), `${p.id}: u strips do not span [u(0), u(b)]`);
    }
    // plot ranges hold the curves
    for (let x = 0; x <= p.bRange[1]; x += 0.005) ok(p.g(x) >= p.gReal[0] && p.g(x) <= p.gReal[1], `${p.id}: g off plot at ${x}`);
    for (let u = p.u(0); u <= p.u(p.bRange[1]); u += 0.005) ok(p.f(u) >= p.fReal[0] && p.f(u) <= p.fReal[1], `${p.id}: f off plot at ${u}`);
    ok(p.fDomain[0] <= p.u(0) && p.fDomain[1] >= p.u(p.bRange[1]) - 0.3, `${p.id}: f domain misses part of the u interval`);
}

const records = walkSteps('substitution', P.STEPS, P.predictFor, ok, (s, next, pr, where) => {
    const p = P.PRESETS[next.preset];
    const x0 = (next.b * next.focus) / next.N, x1 = (next.b * (next.focus + 1)) / next.N;   // independent
    ok(pr.options[pr.correct] === P.interval(p.u(x0), p.u(x1)), `${where}: marks ${pr.options[pr.correct]}`);
    ok(next.explanation.includes(`u from ${P.num(p.u(x0))} to ${P.num(p.u(x1))}`), `${where}: next step shows another interval`);
    ok(s.shown === next.focus && next.shown === next.focus + 1, `${where}: the image is already on screen`);
});
ok(records.length === 8, `expected 8 prompts, got ${records.length}`);
auditPrompts('substitution', records, ok);

export default report();
