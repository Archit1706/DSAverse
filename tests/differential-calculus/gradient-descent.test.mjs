import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close, rng } from './harness.mjs';

const FILE = 'app/differential-calculus/gradient-descent/page.js';
const { ok, report } = makeChecker('gradient-descent');
const P = loadPure(FILE, ['loss', 'grad', 'descend', 'STABLE_LIMIT', 'PRESETS', 'BEHAVIOURS', 'START', 'STEPS', 'predictFor', 'R', 'num']);
ok(namedExports(FILE).length === 0, 'page.js has named exports');

const G = rng(71);
const h = 1e-6;
for (let i = 0; i < 3000; i++) {
    const x = G.range(-3, 3), y = G.range(-3, 3);
    const [gx, gy] = P.grad(x, y);
    ok(close(gx, (P.loss(x + h, y) - P.loss(x - h, y)) / (2 * h), 1e-6) && close(gy, (P.loss(x, y + h) - P.loss(x, y - h)) / (2 * h), 1e-6), `grad at (${x}, ${y})`);
}
// the stability limit is 2 / (largest Hessian eigenvalue), found numerically
{
    const hxx = (P.loss(h * 1e3, 0) - 2 * P.loss(0, 0) + P.loss(-h * 1e3, 0)) / (h * 1e3) ** 2;
    const hyy = (P.loss(0, h * 1e3) - 2 * P.loss(0, 0) + P.loss(0, -h * 1e3)) / (h * 1e3) ** 2;
    ok(close(P.STABLE_LIMIT, 2 / Math.max(hxx, hyy), 1e-6), `stability limit ${P.STABLE_LIMIT} vs 2/λmax ${2 / Math.max(hxx, hyy)}`);
}
// descent decreases the loss at every step for small rates, from anywhere
for (let t = 0; t < 500; t++) {
    const start = [G.range(-3, 3), G.range(-3, 3)];
    const eta = G.range(0.01, 1.25);
    const path = P.descend(start, eta, 30);
    for (let k = 1; k < path.length; k++) ok(P.loss(...path[k]) <= P.loss(...path[k - 1]) + 1e-15, `eta=${eta}: loss rose at step ${k}`);
    // and converges below the limit
    const eta2 = G.range(0.05, P.STABLE_LIMIT - 0.05);
    const long = P.descend(start, eta2, 2000);
    ok(P.loss(...long[long.length - 1]) < 1e-6 * (1 + P.loss(...start)), `eta=${eta2} did not converge`);
    // and diverges above it (unless it starts exactly on the valley floor)
    const eta3 = G.range(P.STABLE_LIMIT + 0.05, 3.5);
    if (Math.abs(start[1]) > 0.05) {
        const run = P.descend(start, eta3, 400);
        const last = run[run.length - 1];
        ok(Math.abs(last[1]) > P.R || Math.abs(last[0]) > P.R, `eta=${eta3} did not diverge from ${start}`);
    }
}
// each step is exactly x <- x - eta * grad
for (let t = 0; t < 500; t++) {
    const start = [G.range(-3, 3), G.range(-3, 3)], eta = G.range(0.05, 2.4);
    const path = P.descend(start, eta, 5);
    for (let k = 1; k < path.length; k++) {
        const [x, y] = path[k - 1];
        ok(close(path[k][0], x * (1 - 0.2 * eta), 1e-12) && close(path[k][1], y * (1 - 0.8 * eta), 1e-12), `step ${k} at eta=${eta}`);
    }
}

/* the presets behave as labelled, judged from their actual paths */
const classify = (eta) => {
    const path = P.descend(P.START, eta, 60);
    const last = path[path.length - 1];
    if (Math.abs(last[0]) > P.R || Math.abs(last[1]) > P.R || P.loss(...last) > P.loss(...P.START)) return 3;
    const flips = path.slice(1).filter((p, i) => Math.sign(p[1]) !== Math.sign(path[i][1])).length;
    if (flips > 5) return 2;
    // slow: after 8 steps still more than 40% of the starting distance from the minimum
    const after8 = Math.hypot(...P.descend(P.START, eta, 8).at(-1));
    return after8 > 0.4 * Math.hypot(...P.START) ? 0 : 1;
};
P.PRESETS.forEach((p, i) => ok(classify(p.eta) === p.behaviour, `preset eta=${p.eta}: behaves as ${classify(p.eta)}, labelled ${p.behaviour}`));
ok(new Set(P.PRESETS.map(p => p.behaviour)).size === 4, 'each behaviour used once');

const records = walkSteps('gd', P.STEPS, P.predictFor, ok, (s, next, p, where) => {
    if (next.kind === 'descent' && s.kind === 'descent') {
        const y = next.path.at(-1)[1];                       // where the next step really lands
        const y0 = s.path.at(-1)[1];
        const hh = 1e-6, dLdy = (P.loss(0, y0 + hh) - P.loss(0, y0 - hh)) / (2 * hh);
        ok(Math.abs(y0 - s.eta * dLdy - y) < 1e-6, `${where}: next step disagrees with a finite-difference step`);
        ok(p.options[p.correct] === `y = ${P.num(y, 2)}`, `${where}: marks ${p.options[p.correct]}, lands at ${y}`);
    } else if (next.kind === 'descent') {
        ok(p.options[p.correct] === P.BEHAVIOURS[classify(s.eta)], `${where}: marks ${p.options[p.correct]}`);
        ok(next.eta === s.eta, `${where}: next step uses another rate`);
    } else if (next.kind === 'limit') {
        ok(p.options[p.correct] === `η < ${P.num(P.STABLE_LIMIT)}`, `${where}: marks ${p.options[p.correct]}`);
    } else ok(false, `${where}: unexpected prompt before ${next.kind}`);
});
ok(records.length === 9, `expected 9 prompts, got ${records.length}`);
auditPrompts('gd/behaviour', records.filter(r => r.step.kind === 'intro'), ok);
auditPrompts('gd/landing', records.filter(r => r.step.kind === 'descent'), ok);
auditPrompts('gd/all', records, ok);
// explanations quote the real losses
for (const [i, s] of P.STEPS.entries()) {
    if (s.kind === 'descent') ok(s.explanation.includes(P.num(P.loss(...s.path[s.path.length - 1]))), `step ${i}: loss not quoted`);
}

export default report();
