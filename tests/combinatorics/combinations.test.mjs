import { loadPure, checkPageShape, makeChecker, enumPermutations, enumSubsets, binomBig, walkSteps, auditPrompts } from './harness.mjs';

const FILE = 'app/combinatorics/combinations/page.js';
const { ok, report } = makeChecker('combinations');
const P = loadPure(FILE, ['factorial', 'nPr', 'nCr', 'orderedPicks', 'subsets', 'layoutPicks', 'STEPS', 'predictFor']);
checkPageShape('combinations', FILE, ok);

for (let n = 0; n <= 8; n++) {
    for (let k = 0; k <= n; k++) {
        const perms = enumPermutations(n, k), subs = enumSubsets(n, k);
        ok(P.nCr(n, k) === subs.length, `C(${n},${k}) = ${P.nCr(n, k)} vs ${subs.length} subsets`);
        ok(BigInt(P.nCr(n, k)) === binomBig(n, k), `C(${n},${k}) vs multiplicative formula`);
        ok(P.nCr(n, k) === P.nCr(n, n - k), `symmetry C(${n},${k})`);
        ok(P.nCr(n, k) * P.factorial(k) === perms.length, `C·k! = P for ${n},${k}`);
        if (n <= 6 && k <= 4) {
            ok(JSON.stringify(P.orderedPicks(n, k)) === JSON.stringify(perms), `orderedPicks(${n},${k}) order`);
            // subsets in dictionary order, compared as sorted lists
            const mine = P.subsets(n, k).map(s => s.join(','));
            const ref = subs.map(s => s.join(',')).sort();
            ok(JSON.stringify([...mine].sort()) === JSON.stringify(ref), `subsets(${n},${k}) members`);
            ok(JSON.stringify(mine) === JSON.stringify([...mine].sort((a, b) => (a < b ? -1 : 1))), `subsets(${n},${k}) dictionary order`);
            // layout: every set gets exactly k! picks, orders 0..k!-1, and each pick's set is its sorted letters
            const { sets, picks } = P.layoutPicks(n, k);
            const per = new Map();
            for (const pk of picks) {
                const s = sets[pk.set];
                ok(JSON.stringify([...pk.p].sort((a, b) => a - b)) === JSON.stringify(s), `pick ${pk.p} filed under ${s}`);
                per.set(pk.set, [...(per.get(pk.set) ?? []), pk.order]);
            }
            ok(per.size === sets.length, `every set has picks (${n},${k})`);
            for (const orders of per.values()) {
                ok(orders.length === P.factorial(k) && orders.every((o, i) => o === i), `orders ${orders} for (${n},${k})`);
            }
        }
    }
}

const steps = P.STEPS;
const records = walkSteps('combinations', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = Number(p.options[p.correct]);
    if (s.question === 'orderings') {
        const count = enumPermutations(s.n, s.k).filter(pk => JSON.stringify([...pk].sort((a, b) => a - b)) === JSON.stringify([...s.spot].sort((a, b) => a - b))).length;
        ok(answer === count, `${where}: marks ${answer}, ${count} picks use the set`);
        ok(next.phase === 'spot' && JSON.stringify(next.spot) === JSON.stringify(s.spot), `${where}: next step does not spot the set`);
    } else {
        const truth = enumSubsets(s.n, s.k).length;
        ok(answer === truth, `${where}: marks ${answer}, enumeration gives ${truth}`);
        const shown = steps.slice(steps.indexOf(s) + 1).find(x => x.n === s.n && x.k === s.k && ['grouped', 'collapsed'].includes(x.phase));
        ok(shown && P.layoutPicks(shown.n, shown.k).sets.length === answer, `${where}: the grouped step shows a different count`);
    }
});
ok(records.length === 6, `expected 6 prompts, got ${records.length}`);
for (const [i, s] of steps.entries()) {
    if (s.phase === 'collapsed') ok(s.explanation.includes(String(P.nCr(s.n, s.k))), `step ${i}: collapsed explanation does not quote C`);
}
auditPrompts('combinations', records, ok);

const res = report();
console.log(`combinations: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
