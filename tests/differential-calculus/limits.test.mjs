import { loadPure, makeChecker, auditPrompts, walkSteps, namedExports, close } from './harness.mjs';

const FILE = 'app/differential-calculus/limits/page.js';
const { ok, report } = makeChecker('limits');
const P = loadPure(FILE, ['A', 'CASES', 'num', 'evalAt', 'bandCheck', 'BANDS', 'STEPS', 'predictFor', 'HS']);

ok(namedExports(FILE).length === 0, `page.js has named exports: ${namedExports(FILE)}`);

/* one-sided limits, against an independent numeric approach */
for (const c of P.CASES) {
    const approach = (sign) => {
        const vals = [1e-3, 1e-5, 1e-7].map(h => c.f(1 + sign * h));
        if (vals.every(v => v > 1e5 * 0 + 1e4 * (vals.indexOf(v) + 1))) return Infinity;
        return vals[vals.length - 1];
    };
    for (const [sign, claimed] of [[-1, c.left], [1, c.right]]) {
        if (claimed === Infinity) {
            ok(c.f(1 + sign * 1e-4) > 1e7 && c.f(1 + sign * 1e-6) > c.f(1 + sign * 1e-4), `${c.id}: side ${sign} should grow without bound`);
        } else {
            ok(Math.abs(c.f(1 + sign * 1e-7) - claimed) < 1e-5, `${c.id}: side ${sign} limit ${claimed}, numeric ${c.f(1 + sign * 1e-7)}`);
        }
    }
    void approach;
}
// the hole really is a hole, the jump's value belongs to the right piece
ok(P.evalAt(P.CASES[0], 1) === null, 'hole: f(1) should be undefined');
ok(P.CASES[1].f(1) === -0.5 && P.CASES[1].valueAtA === -0.5, 'jump: f(1) = -0.5');
ok(P.evalAt(P.CASES[2], 1) === null, 'asymptote: f(1) should be undefined');

/* epsilon-delta: bandCheck against an analytic answer for the hole
   (|f(x) - 2| = |x - 1|, so a delta works iff delta <= eps) */
for (let i = 0; i < 400; i++) {
    const eps = 0.05 + (i % 20) * 0.07, delta = 0.02 + Math.floor(i / 20) * 0.075;
    const { ok: holds } = P.bandCheck(P.CASES[0], 2, eps, delta, 1500);
    if (Math.abs(delta - eps) > 2e-3) ok(holds === (delta <= eps), `hole band eps=${eps} delta=${delta} said ${holds}`);
}
// the jump: no L and delta work once eps < 1 (half the gap of 2)
for (const L of [-0.5, 0, 0.5, 1, 1.5]) for (const delta of [0.5, 0.1, 0.01, 0.001]) {
    ok(!P.bandCheck(P.CASES[1], L, 0.9, delta, 1500).ok, `jump: L=${L} delta=${delta} should fail at eps 0.9`);
}
// ... but a wide enough eps around the midpoint does
ok(P.bandCheck(P.CASES[1], 0.5, 1.2, 0.3).ok, 'jump: eps 1.2 around 0.5 with delta 0.3 should hold');
// the asymptote defeats every band
for (const L of [0, 2, 100]) ok(!P.bandCheck(P.CASES[2], L, 1, 0.01).ok, `asymptote: L=${L} should fail`);

/* the tour: every probe's value matches f, every band result matches bandCheck */
const steps = P.STEPS;
let probes = 0;
for (const [i, s] of steps.entries()) {
    if (s.probe !== null) {
        probes++;
        const c = P.CASES[s.caseIndex];
        ok(s.explanation.includes(P.num(c.f(s.probe))), `step ${i}: explanation does not quote f(${s.probe})`);
        ok(s.side === 'left' ? s.probe < 1 : s.probe > 1, `step ${i}: probe on the wrong side`);
    }
    if (s.kind === 'bandResult') {
        const truth = P.bandCheck(P.CASES[s.caseIndex], s.L, s.eps, s.delta).ok;
        ok(s.ok === truth, `step ${i}: band result ${s.ok} vs ${truth}`);
    }
}
ok(probes === P.CASES.length * P.HS.length * 2, `expected ${P.CASES.length * 6} probe steps, got ${probes}`);

/* predict prompts: ground truth and the next real step */
const byType = { side: [], verdict: [], band: [] };
const records = walkSteps('limits', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    const c = P.CASES[s.caseIndex];
    if (next.kind === 'left' || next.kind === 'right') {
        const truth = next.kind === 'left' ? c.left : c.right;
        // independent: evaluate f very close to 1 on that side
        const y = c.f(1 + (next.kind === 'left' ? -1e-7 : 1e-7));
        const expected = truth === Infinity ? '+∞' : P.num(truth);
        ok(answer === expected, `${where}: marks ${answer}, truth ${expected}`);
        ok(truth === Infinity ? y > 1e10 : Math.abs(y - truth) < 1e-5, `${where}: numeric check of ${expected} failed (${y})`);
        // the walk that follows really does head there
        const walk = []; for (let j = steps.indexOf(next); steps[j] && steps[j].kind === next.kind && steps[j].caseIndex === s.caseIndex; j++) walk.push(steps[j]);
        const last = walk[walk.length - 1];
        ok(walk.length === 3 && last.explanation.includes(`heading to ${expected}`), `${where}: the walk does not end at ${expected}`);
        byType.side.push({ p, where });
    } else if (next.kind === 'verdict') {
        const exists = c.left === c.right && Number.isFinite(c.left);
        ok(exists ? answer === `The limit is ${P.num(c.left)}` : answer.startsWith('No limit'), `${where}: verdict ${answer}`);
        if (!exists) ok(c.left !== c.right ? /disagree/.test(answer) : /without bound/.test(answer), `${where}: wrong reason ${answer}`);
        byType.verdict.push({ p, where });
    } else if (next.kind === 'bandResult') {
        const truth = P.bandCheck(c, s.L, s.eps, s.delta).ok;
        ok(answer.startsWith(truth ? 'Yes' : 'No'), `${where}: band answer ${answer}, truth ${truth}`);
        ok(next.ok === truth, `${where}: next step disagrees`);
        byType.band.push({ p, where });
    } else ok(false, `${where}: unexpected prompt before ${next.kind}`);
});
ok(records.length === 15, `expected 15 prompts, got ${records.length}`);
const audits = Object.entries(byType).map(([k, r]) => auditPrompts(`limits/${k}`, r, ok));
auditPrompts('limits/all', records, ok);
void close; void audits;

export default report();
