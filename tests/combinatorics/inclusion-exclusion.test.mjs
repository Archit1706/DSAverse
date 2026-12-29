import { loadPure, checkPageShape, makeChecker, rng, walkSteps, auditPrompts } from './harness.mjs';

const FILE = 'app/combinatorics/inclusion-exclusion/page.js';
const { ok, report } = makeChecker('inclusion-exclusion');
const P = loadPure(FILE, ['popcount', 'signOf', 'termsFor', 'regionsFor', 'universe', 'sizeOf', 'regionSize', 'tallyOf', 'runningTotal', 'unionSize', 'divMember', 'SCENARIOS', 'masksOf', 'STEPS', 'predictFor']);
checkPageShape('inclusion-exclusion', FILE, ok);

// inclusion-exclusion with all terms equals direct set counting, for random divisor triples and random sets
const r = rng(5);
for (let t = 0; t < 600; t++) {
    const k = r.int(2, 3);
    const N = r.int(1, 150);
    const divs = Array.from({ length: k }, () => r.int(2, 12));
    const masks = P.universe(N).map(P.divMember(divs));
    // direct: build the sets as JS Sets and take the union
    const sets = divs.map(d => new Set(P.universe(N).filter(x => x % d === 0)));
    const union = new Set(sets.flatMap(s => [...s]));
    ok(P.runningTotal(masks, P.termsFor(k)) === union.size, `IE ${divs} N=${N}: ${P.runningTotal(masks, P.termsFor(k))} vs ${union.size}`);
    ok(P.unionSize(masks) === union.size, 'unionSize');
    // every intersection size against direct counting
    for (const term of P.termsFor(k)) {
        const idx = [0, 1, 2].filter(i => term & (1 << i));
        const inter = P.universe(N).filter(x => idx.every(i => sets[i].has(x))).length;
        ok(P.sizeOf(masks, term) === inter, `|∩${term}|`);
    }
    // regions partition the universe
    const regionTotal = [0, ...P.regionsFor(k)].reduce((s, rr) => s + P.regionSize(masks, rr), 0);
    ok(regionTotal === N, 'regions partition the universe');
    // tallies: with every term applied each region is counted once; for any subset of terms the running total = Σ tally·|region|
    for (const rr of P.regionsFor(k)) ok(P.tallyOf(rr, P.termsFor(k)) === 1, `region ${rr} tally`);
    const subset = P.termsFor(k).filter(() => r.next() < 0.5);
    const viaRegions = P.regionsFor(k).reduce((s, rr) => s + P.tallyOf(rr, subset) * P.regionSize(masks, rr), 0);
    ok(viaRegions === P.runningTotal(masks, subset), 'running total = Σ tally × region size');
    // arbitrary random sets, not just divisibility
    const rand = P.universe(N).map(() => r.int(0, (1 << k) - 1));
    const sets2 = [0, 1, 2].slice(0, k).map(i => new Set(P.universe(N).filter((x, j) => rand[j] & (1 << i))));
    const u2 = new Set(sets2.flatMap(s => [...s]));
    ok(P.runningTotal(rand, P.termsFor(k)) === u2.size, 'IE on random sets');
}
// the class scenario has the sizes the tour states
{
    const m = P.masksOf(P.SCENARIOS.class40);
    ok(P.sizeOf(m, 1) === 25 && P.sizeOf(m, 2) === 18 && P.sizeOf(m, 3) === 9 && P.regionSize(m, 0) === 6, 'class40 sizes');
}

const steps = P.STEPS;
const records = walkSteps('inclusion-exclusion', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = Number(p.options[p.correct]);
    const sc = P.SCENARIOS[s.scen];
    const masks = P.masksOf(sc);
    if (s.question === 'tally') {
        // independent: count the applied terms (after the next one) that contain the centre, with signs
        const after = [...s.applied, s.nextTerm];
        const indep = after.reduce((acc, t) => acc + (((7 & t) === t) ? (P.popcount(t) % 2 ? 1 : -1) : 0), 0);
        ok(answer === indep, `${where}: tally ${answer} vs ${indep}`);
        ok(JSON.stringify(next.applied) === JSON.stringify(after), `${where}: next step applies the term`);
    } else if (s.question === 'next-total') {
        ok(answer === P.runningTotal(masks, [...s.applied, s.nextTerm]), `${where}: total`);
        ok(JSON.stringify(next.applied) === JSON.stringify([...s.applied, s.nextTerm]), `${where}: next step`);
    } else if (s.question === 'neither') {
        ok(answer === P.universe(sc.N).filter(x => sc.member(x) === 0).length, `${where}: neither`);
        ok(next.highlight === 0, `${where}: next step highlights the outside`);
    } else {
        ok(answer === P.universe(sc.N).filter(x => x % 2 === 0 || x % 3 === 0 || x % 5 === 0).length, `${where}: union`);
        ok(P.runningTotal(masks, next.applied) === answer, `${where}: next step total`);
    }
    ok(next.explanation.includes(String(answer)), `${where}: next explanation quotes ${answer}`);
});
ok(records.length === 6, `expected 6 prompts, got ${records.length}`);
// every running total the tour quotes is the real one
for (const [i, s] of steps.entries()) {
    const masks = P.masksOf(P.SCENARIOS[s.scen]);
    if (s.applied.length > 1 && /Running total (\d+)/.test(s.explanation)) {
        const quoted = Number(/Running total (\d+)/.exec(s.explanation)[1]);
        ok(quoted === P.runningTotal(masks, s.applied), `step ${i}: quotes running total ${quoted}, real ${P.runningTotal(masks, s.applied)}`);
    }
}
auditPrompts('inclusion-exclusion', records, ok);

const res = report();
console.log(`inclusion-exclusion: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
