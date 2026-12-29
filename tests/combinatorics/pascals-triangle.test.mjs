import { loadPure, checkPageShape, makeChecker, enumSubsets, binomBig, walkSteps, auditPrompts } from './harness.mjs';

const FILE = 'app/combinatorics/pascals-triangle/page.js';
const { ok, report } = makeChecker('pascals-triangle');
const P = loadPure(FILE, ['buildTriangle', 'TRI', 'C', 'rowSum', 'hockeyCells', 'hockeySum', 'STEPS', 'predictFor', 'MAX_ROWS', 'exploreMarks', 'sup']);
checkPageShape('pascals-triangle', FILE, ok);

// every entry built by addition equals C(n, k) computed independently
for (let n = 0; n < P.TRI.length; n++) {
    ok(P.TRI[n].length === n + 1, `row ${n} length`);
    for (let k = 0; k <= n; k++) {
        ok(BigInt(P.C(n, k)) === binomBig(n, k), `C(${n},${k}) = ${P.C(n, k)} vs ${binomBig(n, k)}`);
        if (n <= 10) ok(P.C(n, k) === enumSubsets(n, k).length, `C(${n},${k}) vs subset enumeration`);
        ok(P.C(n, k) === P.C(n, n - k), `symmetry ${n},${k}`);
    }
    ok(P.rowSum(n) === 2 ** n, `row ${n} sums to ${P.rowSum(n)}`);
    // alternating sum is 0 for n > 0
    if (n > 0) ok(P.TRI[n].reduce((s, v, k) => s + (k % 2 ? -v : v), 0) === 0, `alternating sum row ${n}`);
}
// hockey stick, against the closed form C(n + 1, k + 1)
for (let n = 0; n < P.MAX_ROWS; n++) for (let k = 0; k <= n; k++) {
    const cells = P.hockeyCells(n, k);
    ok(cells.length === n - k + 1 && cells.every(([a, b], i) => a === k + i && b === k), `hockey cells ${n},${k}`);
    ok(BigInt(P.hockeySum(n, k)) === binomBig(n + 1, k + 1), `hockey ${n},${k}`);
    const m = P.exploreMarks(n, k, 'rowsum');
    ok(m.highlight.length === n + 1, 'rowsum marks the whole row');
}
// Lucas: odd entries are those with k's bits inside n's (the claim in the 'odd' explanation)
for (let n = 0; n < P.TRI.length; n++) for (let k = 0; k <= n; k++) ok((P.C(n, k) % 2 === 1) === ((k & ~n) === 0), `parity ${n},${k}`);
ok(P.C(5, -1) === 0 && P.C(5, 6) === 0, 'out of range is 0');

const steps = P.STEPS;
const records = walkSteps('pascals-triangle', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = Number(p.options[p.correct]);
    const [n, k] = s.target;
    let truth;
    if (s.question === 'cell') truth = Number(binomBig(n, k));
    else if (s.question === 'locate') truth = enumSubsets(n, k).length;
    else if (s.question === 'hockey') truth = Number(binomBig(n + 1, k + 1));
    else truth = 2 ** n;
    ok(answer === truth, `${where}: marks ${answer}, truth ${truth}`);
    // the next step shows the answer
    if (s.question === 'cell') ok(next.rows > n && next.highlight.some(([a, b]) => a === n && b === k), `${where}: next step does not reveal the cell`);
    if (s.question === 'locate') ok(next.highlight.some(([a, b]) => a === n && b === k), `${where}: next step does not highlight C(${n},${k})`);
    if (s.question === 'hockey') ok(next.sumCell && P.C(...next.sumCell) === answer, `${where}: next step blade`);
    if (s.question === 'rowsum') ok(next.highlight.length === n + 1 && next.highlight.every(([a]) => a === n), `${where}: next step row`);
    ok(next.explanation.includes(String(answer)), `${where}: next explanation does not quote ${answer}`);
    // the picture at the question step must not already show the answer in the questioned cell
    if (s.question === 'cell') ok(s.partial && s.partial.n === n && s.partial.upto === k && s.rows <= n, `${where}: the gap is already filled`);
});
ok(records.length === 6, `expected 6 prompts, got ${records.length}`);
auditPrompts('pascals-triangle', records, ok);

const res = report();
console.log(`pascals-triangle: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
