import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, integrate, dCentral, rng } from './harness.mjs';

const FILE = 'app/integral-calculus/area-between-curves/page.js';
const { ok, report } = makeChecker('area-between');
const P = loadPure(FILE, ['PRESETS', 'crossings', 'diffIntegral', 'pieces', 'areaBetween', 'STEPS', 'predictFor', 'num']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

// crossings against the analytic roots
const [LP, SC, RS] = P.PRESETS;
const cLP = P.crossings(LP, LP.lim[0], LP.lim[1]);
ok(cLP.length === 2 && close(cLP[0], -1, 1e-10) && close(cLP[1], 2, 1e-10), `line/parabola crossings ${cLP}`);
const cSC = P.crossings(SC, SC.lim[0], SC.lim[1]);
ok(cSC.length === 2 && close(cSC[0], Math.PI / 4, 1e-10) && close(cSC[1], 5 * Math.PI / 4, 1e-10), `sin/cos crossings ${cSC}`);
const cRS = P.crossings(RS, RS.lim[0], RS.lim[1]);
ok(cRS.length === 2 && close(cRS[0], 0, 1e-10) && close(cRS[1], 1, 1e-10), `root/square crossings ${cRS}`);

const R = rng(131);
for (const p of P.PRESETS) {
    for (let i = 0; i < 400; i++) {
        const x = R.range(Math.max(p.lim[0], 0.01), p.lim[1]);
        ok(close(dCentral(p.F, x), p.f(x), 1e-6) && close(dCentral(p.G, x), p.g(x), 1e-6), `${p.id}: antiderivatives at ${x}`);
        const a = R.range(p.lim[0], p.lim[1]), b = R.range(p.lim[0], p.lim[1]);
        if (b - a < 0.05) continue;
        // area = ∫|f − g| by independent quadrature, split at the page's own crossings so Simpson sees smooth pieces
        const cuts = [a, ...P.crossings(p, a, b).filter(c => c > a && c < b), b];
        let q = 0;
        for (let k = 0; k + 1 < cuts.length; k++) q += Math.abs(integrate((t) => p.f(t) - p.g(t), cuts[k], cuts[k + 1], 1e-11));
        ok(close(P.areaBetween(p, a, b), q, 1e-7), `${p.id}: area on [${a}, ${b}]`);
        // a crude fine-grid |f − g| sum agrees too, without any crossings
        let s = 0; const m = 20000, h = (b - a) / m;
        for (let k = 0; k < m; k++) { const t = a + (k + 0.5) * h; s += Math.abs(p.f(t) - p.g(t)) * h; }
        ok(Math.abs(P.areaBetween(p, a, b) - s) < 1e-4, `${p.id}: area vs grid on [${a}, ${b}]`);
        ok(P.areaBetween(p, a, b) >= Math.abs(P.diffIntegral(p, a, b)) - 1e-12, `${p.id}: area below |signed|`);
        for (const pc of P.pieces(p, a, b)) {
            const mid = (pc.x0 + pc.x1) / 2;
            ok(pc.fOnTop === (p.f(mid) >= p.g(mid)), `${p.id}: piece [${pc.x0}, ${pc.x1}] has the wrong curve on top`);
        }
    }
}
ok(close(P.areaBetween(LP, -1, 2), 4.5, 1e-12), 'x + 2 vs x²: 4.5');
ok(close(P.areaBetween(SC, 0, 2 * Math.PI), 4 * Math.SQRT2, 1e-12) && Math.abs(P.diffIntegral(SC, 0, 2 * Math.PI)) < 1e-12, 'sin vs cos: 4√2, signed 0');
ok(close(P.areaBetween(RS, 0, 1), 1 / 3, 1e-12), '√x vs x²: 1/3');

const records = walkSteps('area-between', P.STEPS, P.predictFor, ok, (s, next, pr, where) => {
    const p = P.PRESETS[next.preset];
    const x = next.probe;
    const truth = Math.abs(p.f(x) - p.g(x));   // independent: height never negative
    ok(pr.options[pr.correct] === P.num(truth), `${where}: marks ${pr.options[pr.correct]}, height ${truth}`);
    ok(next.explanation.includes(`= ${P.num(truth)}`), `${where}: next step shows another height`);
    ok(s.probe === x, `${where}: the question is about a strip not on screen`);
});
ok(records.length === 8, `expected 8 prompts, got ${records.length}`);
auditPrompts('area-between', records, ok);

export default report();
