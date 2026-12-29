import { loadPure, makeChecker, close, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from './harness.mjs';

const FILE = 'app/vectors/vector-addition-and-scaling/page.js';

export default function run() {
    const C = makeChecker('addition');
    const P = loadPure(FILE, ['add', 'sub', 'scale', 'resultOf', 'fmt', 'pair', 'STEPS', 'predictFor', 'PROMPT_PRESETS']);
    const r = lcg(202);
    const eq = (u, v) => close(u[0], v[0], 1e-9) && close(u[1], v[1], 1e-9);

    // the vector-space axioms, against the page's own operations
    for (let t = 0; t < 3000; t++) {
        const a = [r.range(-5, 5), r.range(-5, 5)], b = [r.range(-5, 5), r.range(-5, 5)], c = [r.range(-5, 5), r.range(-5, 5)];
        const k = r.range(-3, 3), m = r.range(-3, 3);
        C.ok(eq(P.add(a, b), P.add(b, a)), 'a + b != b + a');
        C.ok(eq(P.add(P.add(a, b), c), P.add(a, P.add(b, c))), 'addition is not associative');
        C.ok(eq(P.sub(a, b), P.add(a, P.scale(-1, b))), 'a − b != a + (−1)b');
        C.ok(eq(P.scale(k, P.add(a, b)), P.add(P.scale(k, a), P.scale(k, b))), 'k(a + b) != ka + kb');
        C.ok(eq(P.scale(k + m, a), P.add(P.scale(k, a), P.scale(m, a))), '(k + m)a != ka + ma');
        C.ok(eq(P.add(b, P.sub(a, b)), a), 'b + (a − b) != a: a − b is not the arrow from b to a');
        // |ka| = |k||a|, and ka is parallel to a (zero 2D cross product)
        const ka = P.scale(k, a);
        C.ok(close(Math.hypot(...ka), Math.abs(k) * Math.hypot(...a), 1e-9), '|ka| != |k||a|');
        C.ok(Math.abs(ka[0] * a[1] - ka[1] * a[0]) < 1e-9, 'ka is not on a\'s line');
        // the parallelogram's diagonals: a + b and a − b bisect each other
        const mid1 = P.scale(0.5, P.add(a, b)), mid2 = P.add(b, P.scale(0.5, P.sub(a, b)));
        C.ok(eq(mid1, mid2), 'the diagonals do not bisect each other');
    }

    const steps = P.STEPS;
    checkSteps(C, 'addition', steps);
    const inPlane = (p) => p.every(x => x >= -5 && x <= 5);
    const prompts = [];
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        const res = P.resultOf(s);
        C.ok(inPlane(s.a) && inPlane(s.b) && inPlane(res) && (s.op !== 'sub' || inPlane(P.scale(-1, s.b))), `step ${i} draws off the plane`);
        if (s.kind === 'result' || (s.kind === 'teach' && s.stage === 'result')) {
            C.ok(s.explanation.includes(P.pair(res)), `step ${i}: explanation does not quote ${P.pair(res)}`);
        }
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(s.kind !== 'intro', `intro ${i} without prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        // ground truth computed here, not with the page's helpers
        const truth = s.op === 'add' ? [s.a[0] + s.b[0], s.a[1] + s.b[1]]
            : s.op === 'sub' ? [s.a[0] - s.b[0], s.a[1] - s.b[1]] : [s.k * s.a[0], s.k * s.a[1]];
        C.ok(p.options[p.correct] === P.pair(truth), `step ${i}: marks ${p.options[p.correct]}, truth ${P.pair(truth)}`);
        const next = steps[i + 1];
        C.ok(next.kind === 'result' && next.op === s.op && eq(P.resultOf(next), truth), `step ${i}: next step shows something else`);
    }
    C.ok(prompts.length === P.PROMPT_PRESETS.length, `prompts ${prompts.length}`);
    reportPrompts(C, 'addition', checkPrompts(C, 'addition', prompts));
    checkSource(C, 'addition', FILE);
    console.log(`vector-addition-and-scaling  ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
