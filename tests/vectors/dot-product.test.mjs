import { loadPure, makeChecker, close, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from './harness.mjs';

const FILE = 'app/vectors/dot-product/page.js';

export default function run() {
    const C = makeChecker('dot');
    const P = loadPure(FILE, ['dot', 'norm', 'angleDeg', 'shadowPoint', 'num', 'signOf', 'STEPS', 'predictFor', 'SIGN_PRESETS', 'VALUE_PRESETS']);
    const r = lcg(303);

    for (let t = 0; t < 4000; t++) {
        const a = [r.range(-5, 5), r.range(-5, 5)], b = [r.range(-5, 5), r.range(-5, 5)];
        // independent geometric value: |a||b| cos(θ) with θ from atan2, not from acos(a·b)
        const theta = Math.atan2(b[1], b[0]) - Math.atan2(a[1], a[0]);
        const geo = Math.hypot(...a) * Math.hypot(...b) * Math.cos(theta);
        C.ok(close(P.dot(a, b), geo, 1e-9), 'a·b by components != |a||b|cos θ');
        // the page's angle agrees with the atan2 angle folded into [0°, 180°]
        let fold = Math.abs(theta) * 180 / Math.PI % 360;
        if (fold > 180) fold = 360 - fold;
        C.ok(Math.abs(P.angleDeg(a, b) - fold) < 1e-6, `angle ${P.angleDeg(a, b)} vs ${fold}`);
        // law of cosines: |a − b|² = |a|² + |b|² − 2 a·b
        const amb = [a[0] - b[0], a[1] - b[1]];
        C.ok(close(amb[0] ** 2 + amb[1] ** 2, P.dot(a, a) + P.dot(b, b) - 2 * P.dot(a, b), 1e-9), 'law of cosines fails');
        // shadow: the foot lies on a's line, and b − foot is perpendicular to a; shadow length × |a| = a·b
        const f = P.shadowPoint(a, b);
        C.ok(Math.abs(f[0] * a[1] - f[1] * a[0]) < 1e-9, 'shadow foot is not on a\'s line');
        C.ok(Math.abs(P.dot([b[0] - f[0], b[1] - f[1]], a)) < 1e-9, 'b − shadow is not perpendicular to a');
        const signedShadow = Math.sign(P.dot(f, a)) * Math.hypot(...f);
        C.ok(close(signedShadow * P.norm(a), P.dot(a, b), 1e-9), 'shadow × |a| != a · b');
        C.ok(P.dot(a, b) <= P.norm(a) * P.norm(b) + 1e-9, 'Cauchy–Schwarz fails');
    }

    const steps = P.STEPS;
    checkSteps(C, 'dot', steps);
    const prompts = [];
    const signCounts = { Positive: 0, Zero: 0, Negative: 0 };
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        C.ok([...s.a, ...s.b].every(x => x >= -5 && x <= 5), `step ${i} off the plane`);
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(!/-intro$/.test(s.kind), `intro ${i} without prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        const truth = s.a[0] * s.b[0] + s.a[1] * s.b[1];
        const next = steps[i + 1];
        C.ok(next.a === s.a && next.b === s.b && next.show.includes('value'), `step ${i}: next step does not reveal this pair`);
        if (s.kind === 'sign-intro') {
            const label = truth > 1e-9 ? 'Positive' : truth < -1e-9 ? 'Negative' : 'Zero';
            signCounts[label]++;
            C.ok(p.options[p.correct] === label, `step ${i}: marks ${p.options[p.correct]}, a·b = ${truth}`);
            C.ok(next.explanation.includes(`= ${P.num(truth)}: ${label.toLowerCase()}`), `step ${i}: next explanation disagrees`);
        } else {
            C.ok(p.options[p.correct] === P.num(truth), `step ${i}: marks ${p.options[p.correct]}, a·b = ${truth}`);
            C.ok(next.explanation.includes(`= ${P.num(truth)}.`), `step ${i}: next explanation disagrees`);
        }
    }
    C.ok(signCounts.Positive === signCounts.Zero && signCounts.Zero === signCounts.Negative, `signs unbalanced ${JSON.stringify(signCounts)}`);
    C.ok(prompts.length === P.SIGN_PRESETS.length + P.VALUE_PRESETS.length, `prompts ${prompts.length}`);
    reportPrompts(C, 'dot', checkPrompts(C, 'dot', prompts));
    reportPrompts(C, 'dot (sign only)', checkPrompts(C, 'dot sign', prompts.filter(x => x.p.options.includes('Zero'))));
    checkSource(C, 'dot', FILE);
    console.log(`dot-product                  ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
