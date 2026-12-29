import { loadPure, checkPageShape, makeChecker, enumProduct, binomBig, close, rng, walkSteps, auditPrompts } from './harness.mjs';

const FILE = 'app/combinatorics/binomial-theorem/page.js';
const { ok, report } = makeChecker('binomial-theorem');
const P = loadPure(FILE, ['binom', 'allPicks', 'bCount', 'pickText', 'firstWithK', 'termValue', 'expansionValue', 'monoText', 'cubeBlocks', 'STEPS', 'predictFor']);
checkPageShape('binomial-theorem', FILE, ok);

for (let n = 0; n <= 12; n++) {
    const picks = P.allPicks(n);
    const ref = enumProduct(Array(n).fill(2));
    ok(picks.length === 2 ** n && JSON.stringify(picks) === JSON.stringify(ref), `allPicks(${n}) is the binary product`);
    for (let k = 0; k <= n; k++) {
        ok(BigInt(P.binom(n, k)) === binomBig(n, k), `binom(${n},${k})`);
        ok(picks.filter(p => P.bCount(p) === k).length === P.binom(n, k), `picks with ${k} b's for n=${n}`);
        const f = P.firstWithK(n, k);
        ok(P.bCount(f) === k && f.length === n, `firstWithK(${n},${k})`);
        // it is the first in binary order with that many b's
        ok(picks.findIndex(p => P.bCount(p) === k) === picks.findIndex(p => P.pickText(p) === P.pickText(f)), `firstWithK(${n},${k}) is first`);
    }
}
// expansion evaluated numerically against (a + b)^n, and against brute-force multiplication of picks
const r = rng(11);
for (let t = 0; t < 3000; t++) {
    const n = r.int(0, 10), a = r.range(-3, 3), b = r.range(-3, 3);
    // scale the tolerance by the size of the terms: (a + b)^n can cancel to almost nothing
    ok(Math.abs(P.expansionValue(n, a, b) - (a + b) ** n) <= 1e-12 * Math.max(1, (Math.abs(a) + Math.abs(b)) ** n), `expansion n=${n} a=${a} b=${b}`);
    if (n <= 8) {
        const brute = P.allPicks(n).reduce((s, p) => s + p.reduce((m, x) => m * (x ? b : a), 1), 0);
        ok(Math.abs(brute - (a + b) ** n) <= 1e-12 * Math.max(1, (Math.abs(a) + Math.abs(b)) ** n), "brute picks sum");
    }
}
// cube blocks: 8, the right sizes, volumes add to (a+b)^3, counts 1,3,3,1 by k, and they tile the cube
for (let t = 0; t < 300; t++) {
    const a = 0.25 + r.next() * 2, b = 0.25 + r.next() * 2;
    const blocks = P.cubeBlocks(a, b);
    ok(blocks.length === 8, 'eight blocks');
    const vol = blocks.reduce((s, bl) => s + bl.size[0] * bl.size[1] * bl.size[2], 0);
    ok(close(vol, (a + b) ** 3, 1e-9), 'block volumes add to the cube');
    const byK = [0, 0, 0, 0];
    blocks.forEach(bl => { byK[bl.k]++; ok(close(bl.size[0] * bl.size[1] * bl.size[2], a ** (3 - bl.k) * b ** bl.k, 1e-9), 'block is a^(3-k) b^k'); });
    ok(JSON.stringify(byK) === '[1,3,3,1]', `blocks by k ${byK}`);
    // random points in the cube land in exactly one block
    for (let q = 0; q < 20; q++) {
        const pt = [r.next() * (a + b), r.next() * (a + b), r.next() * (a + b)];
        const hits = blocks.filter(bl => bl.origin.every((o, i) => pt[i] >= o && pt[i] < o + bl.size[i])).length;
        ok(hits === 1, 'blocks tile the cube');
    }
}
ok(P.monoText(3, 1) === 'a²b' && P.monoText(5, 2) === 'a³b²' && P.monoText(2, 0) === 'a²' && P.monoText(1, 1) === 'b' && P.monoText(0, 0) === '1', 'monomial text');

const steps = P.STEPS;
const records = walkSteps('binomial-theorem', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = Number(p.options[p.correct]);
    if (s.question === 'coef') {
        const truth = enumProduct(Array(s.n).fill(2)).filter(t => t.reduce((x, y) => x + y, 0) === s.k).length;
        ok(answer === truth, `${where}: marks ${answer}, enumeration ${truth}`);
        ok(next.grouped && next.n === s.n && next.highlightK === s.k, `${where}: next step does not group and highlight k`);
    } else {
        ok(answer === (1 + 1) ** s.n && close(P.expansionValue(s.n, 1, 1), answer), `${where}: (1+1)^n`);
    }
    ok(next.explanation.includes(String(answer)), `${where}: next explanation quotes ${answer}`);
});
ok(records.length === 4, `expected 4 prompts, got ${records.length}`);
auditPrompts('binomial-theorem', records, ok);

const res = report();
console.log(`binomial-theorem: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
