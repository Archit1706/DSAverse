import { loadPure, makeChecker, close, closeVec, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from './harness.mjs';

const FILE = 'app/vectors/norms-and-unit-vectors/page.js';

export default function run() {
    const C = makeChecker('norms');
    const P = loadPure(FILE, ['pNorm', 'normalize', 'ballPoints', 'num', 'pair', 'STEPS', 'predictFor', 'VALUE_PRESETS', 'UNIT_PRESETS']);
    const r = lcg(606);
    // independent norms
    const L1 = (v) => Math.abs(v[0]) + Math.abs(v[1]);
    const L2 = (v) => Math.hypot(v[0], v[1]);
    const LI = (v) => (Math.abs(v[0]) > Math.abs(v[1]) ? Math.abs(v[0]) : Math.abs(v[1]));
    const Lp = (v, p) => Math.pow(Math.pow(Math.abs(v[0]), p) + Math.pow(Math.abs(v[1]), p), 1 / p);

    for (let t = 0; t < 3000; t++) {
        const v = [r.range(-3, 3), r.range(-3, 3)], w = [r.range(-3, 3), r.range(-3, 3)], k = r.range(-3, 3), p = r.range(1, 8);
        C.ok(close(P.pNorm(v, 1), L1(v)) && close(P.pNorm(v, 2), L2(v)) && close(P.pNorm(v, Infinity), LI(v)), 'L1/L2/L∞ disagree');
        C.ok(close(P.pNorm(v, p), Lp(v, p), 1e-9), `Lp disagrees at p = ${p}`);
        for (const q of [1, 2, Infinity, p]) {
            // the norm axioms
            C.ok(close(P.pNorm(v.map(x => k * x), q), Math.abs(k) * P.pNorm(v, q), 1e-9), 'homogeneity fails');
            C.ok(P.pNorm([v[0] + w[0], v[1] + w[1]], q) <= P.pNorm(v, q) + P.pNorm(w, q) + 1e-9, 'triangle inequality fails');
            // a unit vector has length 1 in its own norm and keeps the direction
            const u = P.normalize(v, q);
            C.ok(close(P.pNorm(u, q), 1, 1e-9), 'normalised vector is not length 1');
            C.ok(Math.abs(u[0] * v[1] - u[1] * v[0]) < 1e-9 && u[0] * v[0] + u[1] * v[1] > 0, 'normalising changed the direction');
        }
        C.ok(LI(v) <= L2(v) + 1e-12 && L2(v) <= L1(v) + 1e-12, 'nesting ‖v‖∞ ≤ ‖v‖₂ ≤ ‖v‖₁ fails');
        // Lp decreases in p and tends to L∞
        C.ok(P.pNorm(v, p) <= P.pNorm(v, 1) + 1e-9 && P.pNorm(v, p) >= P.pNorm(v, Infinity) - 1e-9, 'Lp outside [L∞, L1]');
    }
    // every point on a unit shape has norm 1
    for (const q of [1, 1.5, 2, 3, 6, Infinity]) {
        for (const pt of P.ballPoints(q)) C.ok(close(P.pNorm(pt, q), 1, 1e-9), `unit shape point off the curve at p = ${q}`);
        C.ok(P.ballPoints(q, 2.5).every(pt => close(P.pNorm(pt, q), 2.5, 1e-9)), `level set through r = 2.5 at p = ${q}`);
    }
    // the diamond has its corners on the axes
    C.ok(P.ballPoints(1).some(pt => closeVec(pt, [1, 0], 1e-12)) && P.ballPoints(1).some(pt => closeVec(pt, [0, 1], 1e-12)), 'diamond corners missing');

    const steps = P.STEPS;
    checkSteps(C, 'norms', steps);
    const prompts = [];
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        C.ok(s.v.every(x => Math.abs(x) <= 3), `step ${i}: v off the plane`);
        // the dashed level sets must fit in the ±3 plane where they are drawn
        for (const q of s.levels) C.ok(P.pNorm(s.v, q) <= 3.3 || q === 1, `step ${i}: level set for ${q} far off the plane`);
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(!/-intro$/.test(s.kind), `intro ${i} without prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        const norm = s.p === 1 ? L1(s.v) : s.p === 2 ? L2(s.v) : LI(s.v);
        const next = steps[i + 1];
        if (s.kind === 'value-intro') {
            C.ok(p.options[p.correct] === P.num(norm), `step ${i}: marks ${p.options[p.correct]}, norm ${norm}`);
            C.ok(next.kind === 'value' && next.v === s.v && next.explanation.includes(`= ${P.num(norm)}.`), `step ${i}: next step disagrees`);
        } else {
            const truth = P.pair([s.v[0] / norm, s.v[1] / norm]);
            C.ok(p.options[p.correct] === truth, `step ${i}: marks ${p.options[p.correct]}, truth ${truth}`);
            C.ok(next.kind === 'unit' && next.unit === s.p && next.explanation.includes(truth), `step ${i}: next step disagrees`);
        }
    }
    C.ok(prompts.length === P.VALUE_PRESETS.length + P.UNIT_PRESETS.length, `prompts ${prompts.length}`);
    reportPrompts(C, 'norms', checkPrompts(C, 'norms', prompts));
    checkSource(C, 'norms', FILE);
    console.log(`norms-and-unit-vectors       ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
