import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, integrate } from './harness.mjs';

const FILE = 'app/integral-calculus/volumes-of-revolution/page.js';
const { ok, report } = makeChecker('volumes');
const P = loadPure(FILE, ['SHAPES', 'slices', 'sliceSum', 'STEPS', 'predictFor', 'num']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

const [CONE, SPHERE, PARA, WASHER] = P.SHAPES;
// exact volumes against the classical closed forms
ok(close(CONE.exact, Math.PI * 1.5 ** 2 * 3 / 3, 1e-12), 'cone = πr²h/3');
ok(close(SPHERE.exact, (4 / 3) * Math.PI * 1.5 ** 3, 1e-12), 'sphere = 4πr³/3');
ok(close(PARA.exact, Math.PI * 2.5 ** 2 / 2, 1e-12), 'paraboloid = πh²/2');
// ... and against independent quadrature of the cross-section area
for (const s of P.SHAPES) {
    const q = integrate((x) => Math.PI * (s.R(x) ** 2 - s.r(x) ** 2), s.a, s.b, 1e-12);
    ok(close(s.exact, q, 1e-7), `${s.id}: exact ${s.exact} vs quadrature ${q}`);
    // a shell-method cross-check (independent formula) for the solids without a hole: V = 2π ∫ y · (width at height y) dy
    // is awkward in general, so instead check a Monte Carlo-free Pappus check on the cone: centroid of triangle at x̄ = 2,
    // used below; for every shape, the slice sums converge at second order (midpoint radii)
    const errs = [8, 16, 32, 64, 128].map(n => Math.abs(P.sliceSum(s, n) - s.exact));
    for (let k = 1; k < errs.length; k++) {
        // the paraboloid's cross-section πx is linear, so midpoint slices are exact
        if (errs[k - 1] < 1e-12 * s.exact) { ok(errs[k] < 1e-12 * s.exact, `${s.id}: exact sum stopped being exact`); continue; }
        const order = Math.log2(errs[k - 1] / errs[k]);
        // the sphere's end caps have infinite slope, which costs half an order
        ok(order > (s.id === 'sphere' ? 1.3 : 1.85), `${s.id}: convergence order ${order.toFixed(2)} at n=${8 * 2 ** k}`);
    }
    ok(errs[4] / s.exact < 1e-3, `${s.id}: 128 slices still ${errs[4]} off`);
    // each slice's volume is π(R² − r²)Δx at its midpoint, and the slices tile [a, b]
    const sl = P.slices(s, 10);
    ok(close(sl[0].x0, s.a) && close(sl[9].x1, s.b), `${s.id}: slices do not span [a, b]`);
    for (const q of sl) ok(close(q.vol, Math.PI * (s.R(q.m) ** 2 - s.r(q.m) ** 2) * q.dx, 1e-12) && q.vol >= 0, `${s.id}: slice ${q.i}`);
    // inner radius never exceeds outer
    for (let x = s.a; x <= s.b; x += 0.01) ok(s.r(x) <= s.R(x) + 1e-12, `${s.id}: r > R at ${x}`);
}
// Pappus: volume = (area of region) × (distance travelled by its centroid). Cone: triangle area 2.25, centroid height 0.5.
ok(close(CONE.exact, 2.25 * 2 * Math.PI * 0.5, 1e-12), 'Pappus check on the cone');
// sphere: half-disk area πr²/2, centroid height 4r/(3π)
ok(close(SPHERE.exact, (Math.PI * 1.5 ** 2 / 2) * 2 * Math.PI * (4 * 1.5 / (3 * Math.PI)), 1e-12), 'Pappus check on the sphere');

const records = walkSteps('volumes', P.STEPS, P.predictFor, ok, (s, next, pr, where) => {
    const sh = P.SHAPES[next.shape];
    const answer = Number(pr.options[pr.correct].replace('−', '-'));
    if (next.kind === 'diskShow') {
        const dx = (sh.b - sh.a) / next.n, m = sh.a + (next.focus + 0.5) * dx;
        const truth = Math.PI * (sh.R(m) ** 2 - sh.r(m) ** 2) * dx;     // independent
        ok(Math.abs(answer - truth) < 1e-3, `${where}: marks ${answer}, slice ${truth}`);
        ok(next.explanation.includes(`= ${pr.options[pr.correct]}.`), `${where}: next step shows another volume`);
    } else if (next.kind === 'exactShow') {
        const truth = integrate((x) => Math.PI * (sh.R(x) ** 2 - sh.r(x) ** 2), sh.a, sh.b, 1e-12);
        ok(Math.abs(answer - truth) < 1e-3, `${where}: marks ${answer}, quadrature ${truth}`);
        ok(next.explanation.includes(`Exactly ${pr.options[pr.correct]}`), `${where}: next step shows another value`);
    } else ok(false, `${where}: unexpected prompt before ${next.kind}`);
});
ok(records.length === 8, `expected 8 prompts, got ${records.length}`);
auditPrompts('volumes', records, ok);

export default report();
