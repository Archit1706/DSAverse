import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, rng } from './harness.mjs';

const FILE = 'app/differential-calculus/partial-derivatives-and-gradients/page.js';
const { ok, report } = makeChecker('partials');
const P = loadPure(FILE, ['SURFACES', 'gradient', 'contourSegments', 'DIRECTIONS', 'directionIndex', 'TOUR_POINTS', 'STEPS', 'predictFor', 'num']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

const R = rng(61);
const h = 1e-5;
for (const s of P.SURFACES) {
    for (let i = 0; i < 2000; i++) {
        const x = R.range(-s.R, s.R), y = R.range(-s.R, s.R);
        const fxNum = (s.f(x + h, y) - s.f(x - h, y)) / (2 * h);
        const fyNum = (s.f(x, y + h) - s.f(x, y - h)) / (2 * h);
        const [gx, gy] = P.gradient(s, x, y);
        ok(close(gx, fxNum, 1e-6) && close(gy, fyNum, 1e-6), `${s.id}: partials at (${x}, ${y})`);
        // the gradient is the steepest direction: no unit direction beats it
        const best = Math.hypot(gx, gy);
        for (let k = 0; k < 8; k++) {
            const a = (k * Math.PI) / 4 + 0.1;
            const dd = (s.f(x + h * Math.cos(a), y + h * Math.sin(a)) - s.f(x - h * Math.cos(a), y - h * Math.sin(a))) / (2 * h);
            ok(dd <= best + 1e-6, `${s.id}: direction ${a} climbs faster than |∇f|`);
        }
    }
    // marching squares: every endpoint lies on its level, and each segment is
    // perpendicular to the gradient at its midpoint
    // Near a saddle the level curve bends sharply inside one cell, so the
    // chord drifts off perpendicular; there the check uses a finer grid.
    for (const [n, minGrad] of [[48, 0.35], [192, 0.1]]) for (const c of s.levels) {
        const segs = P.contourSegments(s.f, s.R, c, n);
        ok(segs.length > 0, `${s.id}: no contour at level ${c}`);
        for (const [a, b] of segs) {
            ok(Math.abs(s.f(...a) - c) < 0.02 && Math.abs(s.f(...b) - c) < 0.02, `${s.id}: contour point off level ${c}`);
            const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            const g = P.gradient(s, ...m), d = [b[0] - a[0], b[1] - a[1]];
            const gl = Math.hypot(...g), dl = Math.hypot(...d);
            if (gl > minGrad && dl > 1e-6) ok(Math.abs(g[0] * d[0] + g[1] * d[1]) / (gl * dl) < 0.15, `${s.id}: contour segment not perpendicular to ∇f at level ${c}`);
        }
    }
}
// compass directions
for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    ok(P.directionIndex([Math.cos(a), Math.sin(a)]) === k, `directionIndex ${k}`);
    ok(P.directionIndex([Math.cos(a + 0.3), Math.sin(a + 0.3)]) === k, `directionIndex ${k} + 0.3 rad`);
}
// the tour's points are unambiguous: within 15° of their compass direction
const S = P.SURFACES[0];
const tourDirs = P.TOUR_POINTS.map(p => {
    const g = P.gradient(S, ...p);
    const a = Math.atan2(g[1], g[0]), k = P.directionIndex(g);
    let off = Math.abs(a - (k * Math.PI) / 4); off = Math.min(off, 2 * Math.PI - off);
    ok(off < (15 * Math.PI) / 180, `tour point ${p}: gradient ${(a * 180 / Math.PI).toFixed(1)}° is ambiguous`);
    ok(Math.hypot(...g) > 0.3, `tour point ${p}: gradient too short to read`);
    return k;
});
ok(new Set(tourDirs).size === tourDirs.length, `tour directions repeat: ${tourDirs}`);
// the flat step really is flat, and a peak
const flat = P.STEPS.find(s => s.kind === 'flat');
ok(Math.hypot(...P.gradient(S, ...flat.p)) < 1e-9 && Math.abs(S.f(...flat.p) - 2) < 1e-12, 'flat step is not the hilltop');

const records = walkSteps('partials', P.STEPS, P.predictFor, ok, (s, next, p, where) => {
    // independent ground truth: compass direction of the finite-difference gradient
    const [x, y] = next.p;
    const g = [(S.f(x + h, y) - S.f(x - h, y)) / (2 * h), (S.f(x, y + h) - S.f(x, y - h)) / (2 * h)];
    const k = Math.round(Math.atan2(g[1], g[0]) / (Math.PI / 4));
    ok(p.options[p.correct] === P.DIRECTIONS[((k % 8) + 8) % 8], `${where}: marks ${p.options[p.correct]}`);
    ok(next.explanation.includes(P.DIRECTIONS[((k % 8) + 8) % 8].slice(2)), `${where}: next step names another direction`);
    ok(!s.grad, `${where}: the gradient is already on screen`);
    ok(s.p[0] === next.p[0] && s.p[1] === next.p[1], `${where}: the question is about a point not yet shown`);
});
ok(records.length === P.TOUR_POINTS.length, `expected ${P.TOUR_POINTS.length} prompts, got ${records.length}`);
auditPrompts('partials', records, ok);

export default report();
