import { loadPure, checkPageShape, makeChecker, enumProduct, binomBig, walkSteps, auditPrompts } from './harness.mjs';

const FILE = 'app/combinatorics/stars-and-bars/page.js';
const { ok, report } = makeChecker('stars-and-bars');
const P = loadPure(FILE, ['binom', 'barsOf', 'countsOf', 'rowText', 'countText', 'barSets', 'rankBars', 'countDistributions', 'STEPS', 'predictFor']);
checkPageShape('stars-and-bars', FILE, ok);

/** Every distribution of n identical items into k bins with each bin ≥ min, by brute force over all count vectors. */
const brute = (n, k, min) => enumProduct(Array(k).fill(n + 1)).filter(c => c.reduce((a, b) => a + b, 0) === n && c.every(x => x >= min));

for (let n = 0; n <= 8; n++) for (let k = 1; k <= 5; k++) {
    const all = brute(n, k, 0);
    ok(P.countDistributions(n, k, false) === all.length, `C(n+k-1,k-1) n=${n} k=${k}: ${P.countDistributions(n, k, false)} vs ${all.length}`);
    ok(BigInt(P.countDistributions(n, k, false)) === binomBig(n + k - 1, k - 1), 'closed form');
    if (n >= k) ok(P.countDistributions(n, k, true) === brute(n, k, 1).length, `at least one n=${n} k=${k}`);
    // the bijection: every distribution -> bars -> back, and bar sets cover every distribution exactly once
    const m = n + k - 1;
    const sets = P.barSets(m, k - 1);
    ok(sets.length === all.length, `bar sets ${sets.length} vs distributions ${all.length}`);
    const decoded = new Set(sets.map(b => P.countsOf(b, n).join(',')));
    ok(decoded.size === all.length && all.every(c => decoded.has(c.join(','))), `bijection n=${n} k=${k}`);
    for (const c of all) {
        const bars = P.barsOf(c);
        ok(JSON.stringify(P.countsOf(bars, n)) === JSON.stringify(c), `round trip ${c}`);
        ok(P.rowText(c).length === m && P.rowText(c).split('|').length === k, `row text ${P.rowText(c)}`);
    }
    sets.forEach((b, r) => ok(P.rankBars(b, m) === r, `rank of ${b} in m=${m}: ${P.rankBars(b, m)} vs ${r}`));
}

const steps = P.STEPS;
const records = walkSteps('stars-and-bars', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    if (s.question === 'encode') {
        ok(answer === P.rowText(s.target), `${where}: encode`);
        ok(JSON.stringify(next.counts) === JSON.stringify(s.target), `${where}: next step shows the target`);
        // an independent encoder
        ok(answer === s.target.map(c => '*'.repeat(c)).join('|'), `${where}: independent encode`);
    } else if (s.question === 'decode') {
        const row = P.rowText(s.counts);
        const dec = row.split('|').map(x => x.length);
        ok(answer === `(${dec.join(', ')})`, `${where}: decode ${row} -> ${answer}`);
        ok(s.hideCounts, `${where}: the bins show the answer while the question is open`);
    } else {
        const min = s.question === 'countAtLeastOne' ? 1 : 0;
        const truth = brute(s.n, s.k, min).length;
        ok(Number(answer) === truth, `${where}: count ${answer} vs brute ${truth}`);
        ok(next.explanation.includes(String(truth)), `${where}: next explanation quotes ${truth}`);
        ok(!s.atLeastOne, `${where}: the picture gives the trick away`);
    }
    // options are all valid encodings of n items into k bins
    if (s.question === 'encode') ok(p.options.every(o => o.length === s.n + s.k - 1 && o.split('|').length === s.k), `${where}: option shapes`);
});
ok(records.length === 6, `expected 6 prompts, got ${records.length}`);
for (const [i, s] of steps.entries()) {
    ok(s.counts.length === s.k && s.counts.reduce((a, b) => a + b, 0) === s.n, `step ${i}: counts ${s.counts} do not share ${s.n} among ${s.k}`);
    if (s.atLeastOne) ok(s.counts.every(c => c >= 1), `step ${i}: at least one`);
}
auditPrompts('stars-and-bars', records, ok);

const res = report();
console.log(`stars-and-bars: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
