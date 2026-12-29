import { loadPure, makeChecker, closeVec, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from '../vectors/harness.mjs';

const FILE = 'app/linear-algebra/change-of-basis/page.js';

export default function run() {
    const C = makeChecker('basis');
    const P = loadPure(FILE, ['toBasis', 'fromBasis', 'inv', 'apply', 'columns', 'pair', 'STEPS', 'predictFor', 'TO_B', 'FROM_B']);
    const r = lcg(1909);
    // independent conversion: solve c₁b₁ + c₂b₂ = v by Cramer's rule on the columns
    const cramer = (B, v) => {
        const [b1, b2] = [[B[0][0], B[1][0]], [B[0][1], B[1][1]]];
        const d = b1[0] * b2[1] - b1[1] * b2[0];
        return [(v[0] * b2[1] - v[1] * b2[0]) / d, (b1[0] * v[1] - b1[1] * v[0]) / d];
    };
    for (let t = 0; t < 4000; t++) {
        const B = [[r.quarter(-3, 3), r.quarter(-3, 3)], [r.quarter(-3, 3), r.quarter(-3, 3)]];
        const v = [r.range(-4, 4), r.range(-4, 4)];
        const d = B[0][0] * B[1][1] - B[0][1] * B[1][0];
        const c = P.toBasis(B, v);
        if (Math.abs(d) < 1e-9) { C.ok(c === null, 'a dependent pair was accepted as a basis'); continue; }
        C.ok(closeVec(c, cramer(B, v), 1e-9), 'B⁻¹v disagrees with Cramer');
        C.ok(closeVec(P.fromBasis(B, c), v, 1e-9), 'B(B⁻¹v) != v: the round trip fails');
        C.ok(closeVec(P.toBasis(B, P.fromBasis(B, v)), v, 1e-9), 'B⁻¹(Bc) != c: the other round trip fails');
        // two bases: converting through standard coordinates composes the changes
        const B2 = [[r.quarter(-2, 2) || 1, r.quarter(-2, 2)], [r.quarter(-2, 2), r.quarter(-2, 2) || 1]];
        if (Math.abs(B2[0][0] * B2[1][1] - B2[0][1] * B2[1][0]) > 1e-9) {
            const viaStd = P.toBasis(B2, P.fromBasis(B, c));
            C.ok(closeVec(viaStd, P.toBasis(B2, v), 1e-9), 'basis-to-basis conversion is inconsistent');
        }
    }
    const steps = P.STEPS;
    checkSteps(C, 'basis', steps);
    const prompts = [];
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        const c = P.toBasis(s.B, s.v);
        C.ok(s.v.every(x => Math.abs(x) <= 5), `step ${i}: v off the plane`);
        if (s.show.includes('walk')) {
            const [b1] = P.columns(s.B);
            C.ok([c[0] * b1[0], c[0] * b1[1]].every(x => Math.abs(x) <= 5), `step ${i}: the walk leaves the plane`);
        }
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(!/-intro$/.test(s.kind), `intro ${i} without prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        const next = steps[i + 1];
        const truth = s.kind === 'to-intro' ? P.pair(cramer(s.B, s.v)) : P.pair([s.B[0][0] * s.c[0] + s.B[0][1] * s.c[1], s.B[1][0] * s.c[0] + s.B[1][1] * s.c[1]]);
        C.ok(p.options[p.correct] === truth, `step ${i}: marks ${p.options[p.correct]}, truth ${truth}`);
        C.ok(next.kind === s.kind.replace('-intro', '') && next.explanation.includes(truth), `step ${i}: next step disagrees`);
    }
    C.ok(prompts.length === 8, `prompts ${prompts.length}`);
    reportPrompts(C, 'basis', checkPrompts(C, 'basis', prompts));
    checkSource(C, 'basis', FILE);
    console.log(`change-of-basis              ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
