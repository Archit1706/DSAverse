import { loadPage, rng, randInt, pick, makeChecker, scanStrings, checkPrompt } from './load-page.mjs';

const P = loadPage('app/database-systems/join-algorithms/page.js', ['generateSteps', 'predictFor', 'DEFAULT_R', 'DEFAULT_S', 'randomTables']);
const c = makeChecker('join-algorithms');

const direct = (R, S) => {
    const out = [];
    R.forEach((r, i) => S.forEach((s, j) => { if (r.dept === s.dept) out.push(`${i}-${j}`); }));
    return out.sort();
};

const spread = {};
function check(R, S, where) {
    const want = direct(R, S);
    for (const algo of ['nlj', 'hash', 'merge']) {
        const steps = P.generateSteps(R, S, algo);
        c.runs++;
        scanStrings(steps.map(s => s.explanation), (m) => c.ok(false, `${where}/${algo}: ${m}`));
        const last = steps[steps.length - 1];
        c.eq(last.output.map(([i, j]) => `${i}-${j}`).sort(), want, `${where}/${algo}: output`);
        if (algo === 'nlj') c.eq(last.comparisons, R.length * S.length, `${where}: nlj comparisons`);
        if (algo === 'hash') {
            const bucket = (k) => (k / 10) % 4;
            const expect = R.reduce((n, r) => n + S.filter(s => bucket(s.dept) === bucket(r.dept)).length, 0);
            c.eq(last.comparisons, expect, `${where}: hash comparisons`);
            // every department sits in the bucket of its own key
            last.buckets.forEach((b, k) => b.forEach(j => c.eq(bucket(S[j].dept), k, `${where}: bucket placement`)));
        }
        if (algo === 'merge') {
            // the sorted orders really are sorted permutations
            const sortedR = last.rOrder.map(i => R[i].dept), sortedS = last.sOrder.map(j => S[j].dept);
            c.eq(sortedR, [...sortedR].sort((a, b) => a - b), `${where}: R sorted`);
            c.eq(sortedS, [...sortedS].sort((a, b) => a - b), `${where}: S sorted`);
            c.eq([...last.rOrder].sort((a, b) => a - b), R.map((_, i) => i), `${where}: R permutation`);
        }
        for (let i = 0; i + 1 < steps.length; i++) {
            const s = steps[i], n = steps[i + 1];
            const p = P.predictFor(s, n);
            const owed = ((n.phase === 'build' || n.phase === 'probe') && n.bucket !== null) || (s.phase === 'compare' && s.algo === 'merge');
            c.ok(Boolean(p) === owed, `${where}/${algo} step ${i}: prompt presence`);
            if (!p) continue;
            checkPrompt(c, p, `${where}/${algo} step ${i}`);
            spread[p.correct] = (spread[p.correct] ?? 0) + 1;
            if (n.phase === 'build' || n.phase === 'probe') {
                const key = n.phase === 'build' ? S[n.si].dept : R[n.ri].dept;
                c.eq(p.correct, (key / 10) % 4, `${where} step ${i}: bucket truth`);
                c.eq(p.correct, n.bucket, `${where} step ${i}: bucket vs next`);
            } else {
                const rk = R[s.ri].dept, sk = S[s.si].dept;
                c.eq(p.correct, rk < sk ? 0 : rk > sk ? 1 : 2, `${where} step ${i}: merge truth`);
                c.eq(p.correct, n.phase === 'advance-r' ? 0 : n.phase === 'advance-s' ? 1 : 2, `${where} step ${i}: merge vs next`);
            }
        }
    }
}

check(P.DEFAULT_R, P.DEFAULT_S, 'default');
const r = rng(808);
for (let k = 0; k < 300; k++) { const t = P.randomTables(r); check(t.R, t.S, `random#${k}`); }
// harsher: duplicate keys on both sides, empty-ish sides
for (let k = 0; k < 300; k++) {
    const keys = [10, 20, 30, 40, 50];
    const R = Array.from({ length: randInt(r, 0, 7) }, (_, i) => ({ name: `r${i}`, dept: pick(r, keys) }));
    const S = Array.from({ length: randInt(r, 0, 6) }, (_, j) => ({ dept: pick(r, keys), dname: `s${j}` }));
    check(R, S, `dups#${k}`);
}
console.log('correct-option index spread:', JSON.stringify(spread));
process.exitCode = c.report() ? 1 : 0;
