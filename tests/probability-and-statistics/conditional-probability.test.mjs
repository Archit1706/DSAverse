import { loadPure, checkPageShape, makeChecker, enumProduct, rng, close, walkSteps, auditPrompts } from './harness.mjs';

const FILE = 'app/probability-and-statistics/conditional-probability/page.js';
const { ok, report } = makeChecker('conditional-probability');
const P = loadPure(FILE, ['frac', 'DICE', 'EVENTS', 'keysOf', 'counts', 'areaModel', 'STEPS', 'predictFor', 'RAIN']);
checkPageShape('conditional-probability', FILE, ok);

// P(A | B) by counting inside B equals P(A ∩ B) / P(B) computed independently, for every pair of events
const dice = enumProduct([6, 6]).map(([a, b]) => [a + 1, b + 1]);
for (const a of Object.keys(P.EVENTS)) for (const b of Object.keys(P.EVENTS)) {
    const A = P.keysOf(P.EVENTS[a].test), B = P.keysOf(P.EVENTS[b].test);
    const c = P.counts(A, B);
    const inB = dice.filter(([x, y]) => P.EVENTS[b].test({ dice: [x, y] }));
    const inAB = inB.filter(([x, y]) => P.EVENTS[a].test({ dice: [x, y] }));
    ok(c.b === inB.length && c.ab === inAB.length, `counts ${a}|${b}`);
    if (c.b) ok(close(c.ab / c.b, (inAB.length / 36) / (inB.length / 36)), `definition ${a}|${b}`);
}
// the area model: total probability and Bayes, and a grid integration of the picture itself
const r = rng(3);
for (let t = 0; t < 3000; t++) {
    const pB = Math.round(r.range(0.05, 0.95) * 20) / 20, pAgB = Math.round(r.next() * 20) / 20, pAgNB = Math.round(r.next() * 20) / 20;
    const m = P.areaModel(pB, pAgB, pAgNB);
    if (t < 60) {
        let aCells = 0, abCells = 0; const N = 200;
        for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
            const x = (i + 0.5) / N, y = (j + 0.5) / N;
            const inB = x < pB, inA = y < (inB ? pAgB : pAgNB);
            if (inA) aCells++; if (inA && inB) abCells++;
        }
        ok(Math.abs(aCells / N / N - m.pA) < 0.012, `area P(A) ${m.pA} vs grid ${aCells / N / N}`);
        ok(Math.abs(abCells / N / N - m.pAB) < 0.012, 'area P(A∩B)');
    }
    ok(close(m.pA, pAgB * pB + pAgNB * (1 - pB)), 'total probability');
    if (m.pA > 0) ok(close(m.pBgA, (pAgB * pB) / (pAgB * pB + pAgNB * (1 - pB))), 'Bayes');
    if (Math.abs(pAgB - pAgNB) < 1e-12 && m.pA > 0) ok(close(m.pBgA, pB), 'independence');
}

const steps = P.STEPS;
const records = walkSteps('conditional-probability', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    if (s.part === 'dice') {
        const inB = dice.filter(([x, y]) => P.EVENTS[s.B].test({ dice: [x, y] }));
        const truth = s.question === 'remaining' ? inB.length : inB.filter(([x, y]) => P.EVENTS[s.A].test({ dice: [x, y] })).length;
        ok(answer === String(truth), `${where}: ${answer} vs ${truth}`);
    } else {
        const pAB = s.pB * s.pAgB, pA = pAB + (1 - s.pB) * s.pAgNB;
        const truth = s.question === 'joint' ? pAB : pA;
        ok(Math.abs(Number(answer) - truth) < 0.005, `${where}: ${answer} vs ${truth}`);
    }
    ok(next.explanation.includes(answer), `${where}: next explanation quotes ${answer}`);
});
ok(records.length === 4, `expected 4 prompts, got ${records.length}`);
auditPrompts('conditional-probability', records, ok);

const res = report();
console.log(`conditional-probability: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
