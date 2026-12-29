import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, dCentral, d2Central, rng } from './harness.mjs';

const FILE = 'app/differential-calculus/optimization/page.js';
const { ok, report } = makeChecker('optimization');
const P = loadPure(FILE, ['volume', 'dVolume', 'd2Volume', 'bestCut', 'bestVolume', 'STEPS', 'predictFor', 'num', 'cm', 'TOUR_CUTS']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

const R = rng(31);
for (let i = 0; i < 3000; i++) {
    const L = R.range(2, 4), x = R.range(0.001, L / 2 - 0.001);
    // the volume really is the folded box: base (L - 2x)^2 times height x
    const w = L - 2 * x;
    ok(close(P.volume(L, x), w * w * x, 1e-12), `volume L=${L} x=${x}`);
    ok(close(P.dVolume(L, x), dCentral(t => P.volume(L, t), x), 1e-6), `V' L=${L} x=${x}`);
    ok(Math.abs(P.d2Volume(L, x) - d2Central(t => P.volume(L, t), x)) < 1e-3, `V'' L=${L} x=${x}`);
}
// the optimum, against a brute-force grid search
for (let i = 0; i < 200; i++) {
    const L = R.range(2, 4);
    let best = 0, bestX = 0;
    for (let k = 1; k < 20000; k++) { const x = (L / 2) * k / 20000; const v = P.volume(L, x); if (v > best) { best = v; bestX = x; } }
    ok(Math.abs(bestX - P.bestCut(L)) < 1e-3, `best cut L=${L}: ${bestX} vs ${P.bestCut(L)}`);
    ok(close(best, P.bestVolume(L), 1e-6), `best volume L=${L}`);
    ok(Math.abs(P.dVolume(L, P.bestCut(L))) < 1e-12 && P.d2Volume(L, P.bestCut(L)) < 0, `V'=0, V''<0 at the best cut, L=${L}`);
    ok(P.bestVolume(L) * 0.5 <= 2.75, `best volume fits the plot for L=${L}`);
}
ok(P.volume(3, 0.5) === 2, 'the 30 cm sheet holds exactly 2 litres at a 5 cm cut');

/* the tour */
const steps = P.STEPS;
for (const [i, s] of steps.entries()) {
    if (s.kind === 'cut') ok(s.explanation.includes(`V = ${P.num(s.x)} × ${P.num(s.L - 2 * s.x)}² = ${P.num(P.volume(s.L, s.x))} litres`), `step ${i}: volume not quoted`);
    if (s.kind === 'resized') ok(close(s.x, P.bestCut(s.L)), `step ${i}: resized step not at the optimum`);
}
// the cuts climb then fall: half the moves go up
const ups = P.TOUR_CUTS.slice(1).filter((x, i) => P.volume(3, x) > P.volume(3, P.TOUR_CUTS[i])).length;
ok(ups * 2 === P.TOUR_CUTS.length - 1, `expected as many rising moves as falling ones, got ${ups} of ${P.TOUR_CUTS.length - 1}`);

const byType = { cut: [], best: [] };
const records = walkSteps('optimization', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    if (next.kind === 'cut') {
        const more = P.volume(next.L, next.x) > P.volume(next.L, s.x);   // independent: compare the actual boxes
        ok(answer === (more ? 'It holds more' : 'It holds less'), `${where}: marks ${answer}`);
        ok(next.prevX === s.x, `${where}: question is about a different starting cut`);
        byType.cut.push({ p, where });
    } else if (next.kind === 'resized') {
        let best = 0, bestX = 0;
        for (let k = 1; k < 20000; k++) { const x = (next.L / 2) * k / 20000; if (P.volume(next.L, x) > best) { best = P.volume(next.L, x); bestX = x; } }
        ok(answer === `x = ${P.cm(next.x)}` && Math.abs(next.x - bestX) < 1e-3, `${where}: marks ${answer}, grid best ${bestX}`);
        byType.best.push({ p, where });
    } else ok(false, `${where}: unexpected prompt before ${next.kind}`);
});
ok(records.length === P.TOUR_CUTS.length - 1 + 2, `expected ${P.TOUR_CUTS.length + 1} prompts, got ${records.length}`);
auditPrompts('optimization/cut', byType.cut, ok);
auditPrompts('optimization/all', records, ok);

export default report();
