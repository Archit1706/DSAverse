import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, dCentral, rng } from './harness.mjs';

const FILE = 'app/differential-calculus/derivative-rules/page.js';
const { ok, report } = makeChecker('derivative-rules');
const P = loadPure(FILE, ['power', 'powerSlope', 'u', 'v', 'du', 'dv', 'productSlope', 'productPieces', 'g', 'dg',
    'fOuter', 'dfOuter', 'chainSlope', 'chainImages', 'num', 'STEPS', 'predictFor', 'POWER_TOUR', 'powText']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

const R = rng(11);
/* power rule against a central difference */
for (const n of [1, 2, 3, 4, 5, 0.5, -1, -2, 1.5]) {
    for (let i = 0; i < 300; i++) {
        const x = R.range(0.2, 2.2);
        ok(close(P.powerSlope(n, x), dCentral(t => t ** n, x), 1e-6), `power n=${n} x=${x}`);
    }
}
/* product rule: the analytic (uv)' against differentiating the product numerically */
for (let i = 0; i < 1000; i++) {
    const x = R.range(0.2, 3);
    ok(close(P.productSlope(x), dCentral(t => t * (1 + t * t / 4), x), 1e-6), `product slope at ${x}`);
    ok(close(P.dv(x), dCentral(P.v, x), 1e-6) && close(P.du(x), dCentral(P.u, x), 1e-6), `u', v' at ${x}`);
    // the pieces tile the grown rectangle exactly
    const dx = R.range(0.001, 0.6);
    const p = P.productPieces(x, dx);
    ok(close(p.vdu + p.udv + p.corner, p.total, 1e-12), `pieces do not tile at x=${x} dx=${dx}`);
    // corner / dx -> 0 linearly, strips / dx -> v u' and u v'
    const q = P.productPieces(x, 1e-4);
    ok(Math.abs(q.corner / 1e-4) < 1e-3 * (1 + x), `corner per dx not vanishing at ${x}`);
    ok(Math.abs((q.vdu + q.udv) / 1e-4 - P.productSlope(x)) < 1e-3, `strips per dx not converging at ${x}`);
}
/* chain rule against differentiating the composition numerically */
for (let i = 0; i < 1000; i++) {
    const x = R.range(0.1, 1.8);
    ok(close(P.chainSlope(x), dCentral(t => Math.sin(t * t), x), 1e-6), `chain slope at ${x}`);
    const c = P.chainImages(x, 1e-5);
    ok(Math.abs(c.stretchG - 2 * x) < 1e-3 && Math.abs(c.stretchF - Math.cos(x * x)) < 1e-3, `stretch factors at ${x}`);
    ok(close(c.stretchF * c.stretchG, c.dy / 1e-5, 1e-9), `stretches do not multiply at ${x}`);
}

/* the tour */
const steps = P.STEPS;
for (const [i, s] of steps.entries()) {
    if (s.kind === 'power') ok(s.explanation.includes(`= ${P.num(P.powerSlope(s.n, s.x0))}.`), `step ${i}: power slope not quoted`);
    if (s.kind === 'productResult') ok(s.explanation.includes(`= ${P.num(P.productSlope(s.x0))}.`), `step ${i}: product slope not quoted`);
    if (s.kind === 'chainResult') ok(s.explanation.includes(`= ${P.num(P.chainSlope(s.x0))}`), `step ${i}: chain slope not quoted`);
}
// the opening's labelled slope is never the first question's answer
ok(!(P.POWER_TOUR[0].n === 2 && P.POWER_TOUR[0].x0 === 1), 'first power question repeats the opening');

/* predict prompts vs independent ground truth and the next step */
const records = walkSteps('derivative-rules', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = Number(p.options[p.correct].replace('−', '-'));
    let truth;
    if (next.kind === 'power') truth = dCentral(t => t ** next.n, next.x0);
    else if (next.kind === 'productResult') truth = dCentral(t => t * (1 + t * t / 4), next.x0);
    else if (next.kind === 'chainResult') truth = dCentral(t => Math.sin(t * t), next.x0);
    else { ok(false, `${where}: unexpected prompt before ${next.kind}`); return; }
    ok(Math.abs(answer - truth) < 1e-3, `${where}: marks ${answer}, numeric truth ${truth}`);
    ok(next.explanation.includes(p.options[p.correct]), `${where}: next step does not show ${p.options[p.correct]}`);
});
ok(records.length === P.POWER_TOUR.length + 2 + 3, `expected ${P.POWER_TOUR.length + 5} prompts, got ${records.length}`);
auditPrompts('derivative-rules', records, ok);

export default report();
