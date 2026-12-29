import { loadPure, checkPageShape, makeChecker, enumPermutations, enumProduct, walkSteps, auditPrompts } from './harness.mjs';

const FILE = 'app/combinatorics/permutations/page.js';
const { ok, report } = makeChecker('permutations');
const P = loadPure(FILE, ['factorial', 'nPr', 'countArrangements', 'choicesAt', 'rankOf', 'unrank', 'STEPS', 'predictFor', 'sup']);
checkPageShape('permutations', FILE, ok);

// nPr and nᵏ against brute-force enumeration; rank/unrank are inverse and follow dictionary order
for (let n = 1; n <= 7; n++) {
    for (let k = 0; k <= n; k++) {
        const perms = enumPermutations(n, k);
        ok(P.nPr(n, k) === perms.length, `P(${n},${k}) = ${P.nPr(n, k)} vs ${perms.length}`);
        ok(P.nPr(n, k) === P.factorial(n) / P.factorial(n - k), `P(${n},${k}) vs n!/(n-k)!`);
        perms.forEach((a, r) => {
            ok(P.rankOf(a, n, false) === r, `rank of ${a} (n=${n}) = ${P.rankOf(a, n, false)} vs ${r}`);
            ok(JSON.stringify(P.unrank(r, n, k, false)) === JSON.stringify(a), `unrank ${r} (n=${n},k=${k})`);
        });
    }
    for (let k = 0; k <= 4; k++) {
        const all = enumProduct(Array(k).fill(n));
        ok(P.countArrangements(n, k, true) === all.length, `${n}^${k} vs enumeration`);
        all.forEach((a, r) => {
            ok(P.rankOf(a, n, true) === r, `rep rank ${a}`);
            ok(JSON.stringify(P.unrank(r, n, k, true)) === JSON.stringify(a), `rep unrank ${r}`);
        });
    }
}
// slot choices multiply to the count
for (let n = 1; n <= 10; n++) for (let k = 0; k <= n; k++) for (const rep of [false, true]) {
    const prod = Array.from({ length: k }, (_, j) => P.choicesAt(n, j, rep)).reduce((a, b) => a * b, 1);
    ok(prod === P.countArrangements(n, k, rep), `choices product n=${n} k=${k} rep=${rep}`);
}
ok(P.sup(10) === '¹⁰' && P.sup(3) === '³', 'superscript helper');

// the tour
const steps = P.STEPS;
const records = walkSteps('permutations', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = Number(p.options[p.correct]);
    if (s.question === 'slot') {
        // independent: count the items not yet used (or all, with repetition)
        const free = s.rep ? s.n : s.n - new Set(s.filled).size;
        ok(answer === free, `${where}: marks ${answer} choices, ${free} items are free`);
        // the next step places a tile from the free pool
        const placed = next.filled[s.focus];
        ok(next.filled.length === s.focus + 1 && placed !== undefined && (s.rep || !s.filled.includes(placed)), `${where}: next step does not fill the asked slot from the pool`);
    } else {
        const truth = s.rep ? enumProduct(Array(s.k).fill(s.n)).length : enumPermutations(s.n, s.k).length;
        ok(answer === truth, `${where}: marks ${answer}, enumeration gives ${truth}`);
        // the answer is what the completed arrangement's product shows
        const done = steps.slice(steps.indexOf(s) + 1).find(x => x.filled.length === x.k && x.n === s.n && x.k === s.k);
        const shown = Array.from({ length: done.k }, (_, j) => P.choicesAt(done.n, j, done.rep)).reduce((a, b) => a * b, 1);
        ok(shown === answer, `${where}: the completed step shows ${shown}`);
    }
});
ok(records.length === 6, `expected 6 prompts, got ${records.length}`);
for (const [i, s] of steps.entries()) {
    ok(s.filled.length <= s.k && s.filled.every(t => t >= 0 && t < s.n), `step ${i}: bad filled ${s.filled}`);
    if (!s.rep) ok(new Set(s.filled).size === s.filled.length, `step ${i}: repeated tile without repetition`);
    if (s.filled.length === s.k && s.k > 0 && s.kind === 'place') {
        ok(s.explanation.includes(String(P.countArrangements(s.n, s.k, s.rep))), `step ${i}: explanation does not quote the count`);
    }
}
auditPrompts('permutations', records, ok);

const res = report();
console.log(`permutations: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
