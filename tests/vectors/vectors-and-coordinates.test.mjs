import { loadPure, makeChecker, close, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from './harness.mjs';

const FILE = 'app/vectors/vectors-and-coordinates/page.js';

export default function run() {
    const C = makeChecker('coordinates');
    const P = loadPure(FILE, ['add', 'sub', 'length', 'fmt', 'pair', 'STEPS', 'predictFor', 'LENGTH_PRESETS', 'TAIL_TIP_PRESETS']);
    const r = lcg(101);

    // length against an independent definition: the distance formula via the law of cosines
    // on the triangle (0, v, (x, 0)), and scaling / triangle inequality.
    for (let t = 0; t < 3000; t++) {
        const v = [r.range(-6, 6), r.range(-6, 6)], w = [r.range(-6, 6), r.range(-6, 6)], k = r.range(-3, 3);
        const L = P.length(v);
        C.ok(close(L * L, v[0] ** 2 + v[1] ** 2, 1e-9), 'length² is not x² + y²');
        C.ok(close(P.length([k * v[0], k * v[1]]), Math.abs(k) * L, 1e-9), '|kv| != |k||v|');
        C.ok(P.length(P.add(v, w)) <= L + P.length(w) + 1e-9, 'triangle inequality fails');
        C.ok(close(P.length(v), Math.hypot(v[0], v[1]), 1e-12), 'length disagrees with Math.hypot');
        // tip − tail is translation-invariant: moving both by d changes nothing
        const T = [r.range(-4, 4), r.range(-4, 4)], d = [r.range(-2, 2), r.range(-2, 2)];
        const H = P.add(T, v);
        const again = P.sub(P.add(H, d), P.add(T, d));
        C.ok(close(again[0], v[0]) && close(again[1], v[1]), 'tip − tail changes under translation');
    }

    const steps = P.STEPS;
    checkSteps(C, 'coordinates', steps);
    const prompts = [];
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        C.ok(s.comp.every(Number.isFinite) && s.tail.every(Number.isFinite), `step ${i} non-finite`);
        const tip = P.add(s.tail, s.comp);
        C.ok(tip.every(x => x >= -5 && x <= 5) && s.tail.every(x => x >= -5 && x <= 5), `step ${i} draws off the plane`);
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(!/-intro$/.test(s.kind), `intro step ${i} has no prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        const next = steps[i + 1];
        if (s.kind === 'length-intro') {
            const truth = Math.hypot(...s.comp);
            C.ok(p.options[p.correct] === P.fmt(truth), `step ${i}: marks ${p.options[p.correct]}, |v| = ${truth}`);
            // the next real step reveals the same length, for the same vector
            C.ok(next.kind === 'length' && next.magnitude && next.comp === s.comp, `step ${i}: next step does not reveal this length`);
            C.ok(next.explanation.includes(P.fmt(truth)), `step ${i}: next explanation does not quote ${P.fmt(truth)}`);
        } else {
            const truth = P.pair([s.comp[0], s.comp[1]]);
            const tipPt = P.add(s.tail, s.comp);
            C.ok(p.options[p.correct] === truth, `step ${i}: marks ${p.options[p.correct]}, tip − tail = ${truth}`);
            C.ok(p.question.includes(P.pair(tipPt)) && p.question.includes(P.pair(s.tail)), `step ${i}: question does not name T and H`);
            C.ok(next.kind === 'tailtip' && next.explanation.includes(`= ${truth}`), `step ${i}: next step disagrees`);
        }
    }
    C.ok(prompts.length === P.LENGTH_PRESETS.length + P.TAIL_TIP_PRESETS.length, `expected ${P.LENGTH_PRESETS.length + P.TAIL_TIP_PRESETS.length} prompts, got ${prompts.length}`);
    reportPrompts(C, 'coordinates', checkPrompts(C, 'coordinates', prompts));
    checkSource(C, 'coordinates', FILE);
    console.log(`vectors-and-coordinates      ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
