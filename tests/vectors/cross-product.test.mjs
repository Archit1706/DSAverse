import { loadPure, makeChecker, close, closeVec, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from './harness.mjs';

const FILE = 'app/vectors/cross-product/page.js';

export default function run() {
    const C = makeChecker('cross');
    const P = loadPure(FILE, ['cross', 'dot', 'norm', 'angleDeg', 'num', 'triple', 'directionOf', 'STEPS', 'predictFor',
        'DIRECTION_PRESETS', 'LENGTH_PRESETS', 'COMPONENT_PRESETS']);
    const r = lcg(404);
    // an independent cross product: the cofactor expansion of det [[i, j, k], a, b]
    const det3 = (M) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
    const crossByCofactors = (a, b) => [0, 1, 2].map(k => det3([[0, 1, 2].map(j => (j === k ? 1 : 0)), a, b]));

    for (let t = 0; t < 4000; t++) {
        const v = () => [r.range(-3, 3), r.range(-3, 3), r.range(-3, 3)];
        const a = v(), b = v(), c = v();
        const x = P.cross(a, b);
        C.ok(closeVec(x, crossByCofactors(a, b), 1e-9), 'cross disagrees with the cofactor expansion');
        C.ok(Math.abs(P.dot(x, a)) < 1e-9 && Math.abs(P.dot(x, b)) < 1e-9, 'a × b is not perpendicular to a and b');
        // |a × b| = |a||b| sin θ, with θ from the dot product
        const na = Math.hypot(...a), nb = Math.hypot(...b);
        const cos = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (na * nb);
        C.ok(close(Math.hypot(...x), na * nb * Math.sqrt(Math.max(0, 1 - cos * cos)), 1e-7), '|a × b| != |a||b| sin θ');
        // Lagrange's identity |a × b|² + (a·b)² = |a|²|b|²
        C.ok(close(P.dot(x, x) + P.dot(a, b) ** 2, P.dot(a, a) * P.dot(b, b), 1e-9), 'Lagrange identity fails');
        C.ok(closeVec(P.cross(b, a), x.map(y => -y), 1e-12), 'b × a != −(a × b)');
        // right-handedness: det [a b a×b] = |a × b|² ≥ 0
        C.ok(close(det3([a, b, x]), P.dot(x, x), 1e-9), 'a, b, a × b is not right-handed');
        // triple product is the determinant
        C.ok(close(P.dot(a, P.cross(b, c)), det3([a, b, c]), 1e-9), 'a · (b × c) != det');
        C.ok(close(P.angleDeg(a, b), Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI, 1e-7), 'angle');
    }
    C.ok(closeVec(P.cross([1, 0, 0], [0, 1, 0]), [0, 0, 1]), 'î × ĵ != k̂');

    const steps = P.STEPS;
    checkSteps(C, 'cross', steps);
    const prompts = [];
    const dirCounts = {};
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        const shown = s.swap ? P.cross(s.b, s.a) : P.cross(s.a, s.b);
        // everything drawn stays inside the scene's ±4.5 view
        C.ok([...s.a, ...s.b, ...shown].every(x => Math.abs(x) <= 4.5), `step ${i}: something is drawn outside the view`);
        if (s.kind === 'sweep') {
            C.ok(close(Math.hypot(...shown), 4 * Math.sin(s.phi * Math.PI / 180), 1e-9), `sweep ${s.phi}: length`);
            if (s.phi !== 90 && s.phi !== 180) C.ok(s.explanation.includes(P.num(Math.hypot(...shown))), `sweep ${s.phi}: explanation`);
        }
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(!/-intro$/.test(s.kind), `intro ${i} without prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        const truth = crossByCofactors(s.a, s.b);
        const next = steps[i + 1];
        C.ok(next.a === s.a && next.b === s.b && next.show.includes('result') && !next.swap, `step ${i}: next step does not reveal a × b`);
        C.ok(next.explanation.includes(P.triple(truth)), `step ${i}: next explanation does not quote ${P.triple(truth)}`);
        if (s.kind === 'dir-intro') {
            C.ok(s.a[2] === 0 && s.b[2] === 0, `step ${i}: direction preset is not flat`);
            const label = Math.abs(truth[2]) < 1e-9 ? 'Zero — a and b are parallel' : truth[2] > 0 ? 'Up (+z)' : 'Down (−z)';
            dirCounts[label] = (dirCounts[label] ?? 0) + 1;
            C.ok(p.options[p.correct] === label, `step ${i}: marks ${p.options[p.correct]}, z = ${truth[2]}`);
        } else if (s.kind === 'len-intro') {
            C.ok(p.options[p.correct] === P.num(Math.hypot(...truth)), `step ${i}: marks ${p.options[p.correct]}`);
        } else {
            C.ok(p.options[p.correct] === P.triple(truth), `step ${i}: marks ${p.options[p.correct]}`);
        }
    }
    C.ok(Object.keys(dirCounts).length === 3 && new Set(Object.values(dirCounts)).size === 1, `direction answers unbalanced ${JSON.stringify(dirCounts)}`);
    C.ok(prompts.length === 12, `prompts ${prompts.length}`);
    reportPrompts(C, 'cross', checkPrompts(C, 'cross', prompts));
    reportPrompts(C, 'cross (direction only)', checkPrompts(C, 'cross dir', prompts.filter(x => x.p.options.includes('Up (+z)'))));
    checkSource(C, 'cross', FILE);
    console.log(`cross-product                ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
