import { loadPure, checkPageShape, makeChecker, enumProduct, walkSteps, auditPrompts } from './harness.mjs';

const FILE = 'app/combinatorics/pigeonhole-principle/page.js';
const { ok, report } = makeChecker('pigeonhole-principle');
const P = loadPure(FILE, ['ceilDiv', 'evenCounts', 'fullest', 'edgeKey', 'degreesOf', 'collisions', 'randomEdges', 'STEPS', 'predictFor', 'GUIDED_EDGES']);
checkPageShape('pigeonhole-principle', FILE, ok);

// the bound is exactly the minimum over every placement of the fullest hole (brute force over all placements)
for (let m = 1; m <= 5; m++) for (let n = 0; n <= 9; n++) {
    if (m ** n > 300000) continue;
    const placements = enumProduct(Array(n).fill(m));          // pigeon i -> hole placements[i]
    let best = Infinity;
    for (const pl of placements) {
        const c = new Array(m).fill(0);
        pl.forEach(h => c[h]++);
        best = Math.min(best, Math.max(0, ...c));
    }
    if (n === 0) best = 0;
    ok(P.ceilDiv(n, m) === best, `ceil(${n}/${m}) = ${P.ceilDiv(n, m)} vs brute min-max ${best}`);
    const even = P.evenCounts(n, m);
    ok(even.length === m && even.reduce((a, b) => a + b, 0) === n, `evenCounts(${n},${m}) sums`);
    ok(P.fullest(even) === best, `evenCounts achieves the bound for ${n},${m}`);
}
// handshakes: every graph on p ≤ 6 people has two people with equal degree; degrees match an independent count
for (let p = 2; p <= 6; p++) {
    const pairs = [];
    for (let i = 0; i < p; i++) for (let j = i + 1; j < p; j++) pairs.push([i, j]);
    for (let mask = 0; mask < 1 << pairs.length; mask++) {
        const edges = pairs.filter((_, b) => mask & (1 << b)).map(([i, j]) => P.edgeKey(i, j));
        const d = P.degreesOf(p, edges);
        const indep = Array.from({ length: p }, (_, v) => pairs.filter(([i, j], b) => (mask & (1 << b)) && (i === v || j === v)).length);
        if (mask % 97 === 0) ok(JSON.stringify(d) === JSON.stringify(indep), `degrees p=${p} mask=${mask}`);
        ok(new Set(d).size < p, `p=${p} mask=${mask}: all degrees differ ${d}`);
        ok(P.collisions(d).length > 0, `collisions() finds none for ${d}`);
        ok(!(d.includes(0) && d.includes(p - 1)), `0 and ${p - 1} together in ${d}`);
    }
}
// seeded random handshakes are reproducible and valid
for (let seed = 1; seed < 200; seed++) {
    const a = P.randomEdges(6, seed), b = P.randomEdges(6, seed);
    ok(JSON.stringify(a) === JSON.stringify(b), 'randomEdges is not reproducible');
    ok(a.every(e => { const [i, j] = e.split('-').map(Number); return i < j && j < 6; }), 'bad edge');
}
ok(JSON.stringify(P.degreesOf(6, P.GUIDED_EDGES)) === '[4,3,3,3,4,1]', 'guided degrees are the ones the tour quotes');

const steps = P.STEPS;
const records = walkSteps('pigeonhole-principle', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    if (s.question === 'fullest') {
        ok(Number(answer) === Math.ceil(s.next / s.m), `${where}: fullest`);
        ok(next.counts.reduce((a, b) => a + b, 0) === s.next && P.fullest(next.counts) === Number(answer), `${where}: next step shows pigeon ${s.next} and fullest ${answer}`);
    } else if (s.question === 'socks') {
        // brute force: the smallest k such that every colouring of k socks repeats a colour
        let k = 1;
        while (!enumProduct(Array(k).fill(s.m)).every(t => new Set(t).size < t.length)) k++;
        ok(Number(answer) === k, `${where}: socks ${answer} vs ${k}`);
    } else if (s.question === 'counts') {
        ok(Number(answer) === s.p, `${where}: counts`);
    } else if (s.question === 'ends') {
        ok(answer.startsWith('No'), `${where}: ends`);
    } else {
        // holes: the largest number of distinct degrees any graph on p vertices can have
        const pairs = [];
        for (let i = 0; i < s.p; i++) for (let j = i + 1; j < s.p; j++) pairs.push([i, j]);
        let most = 0;
        for (let mask = 0; mask < 1 << pairs.length; mask++) {
            const d = P.degreesOf(s.p, pairs.filter((_, b) => mask & (1 << b)).map(([i, j]) => P.edgeKey(i, j)));
            most = Math.max(most, new Set(d).size);
        }
        ok(Number(answer) === most, `${where}: holes ${answer} vs max distinct degrees ${most}`);
    }
});
ok(records.length === 6, `expected 6 prompts, got ${records.length}`);
auditPrompts('pigeonhole-principle', records, ok);

const res = report();
console.log(`pigeonhole-principle: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
