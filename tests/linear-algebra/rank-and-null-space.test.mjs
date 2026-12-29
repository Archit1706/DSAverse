import { loadPure, makeChecker, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from '../vectors/harness.mjs';

const FILE = 'app/linear-algebra/rank-and-null-space/page.js';

export default function run() {
    const C = makeChecker('rank');
    const P = loadPure(FILE, ['analyse', 'columnBasis', 'apply', 'cross', 'STEPS', 'predictFor', 'PRESETS', 'triple']);
    const r = lcg(1707);
    const det3 = (A) => A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) - A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) + A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
    // independent rank: the largest non-vanishing minor
    const rank = (A) => {
        if (Math.abs(det3(A)) > 1e-9) return 3;
        for (let i = 0; i < 3; i++) for (let k = i + 1; k < 3; k++) for (let j = 0; j < 3; j++) for (let l = j + 1; l < 3; l++) {
            if (Math.abs(A[i][j] * A[k][l] - A[i][l] * A[k][j]) > 1e-9) return 2;
        }
        return A.some(row => row.some(x => Math.abs(x) > 1e-9)) ? 1 : 0;
    };
    const randomMatrix = () => {
        const kind = r.int(0, 3);
        const v = () => [r.int(-3, 3), r.int(-3, 3), r.int(-3, 3)];
        const cols = [v(), v(), v()];
        if (kind >= 1) { const a = r.int(-2, 2), b = r.int(-2, 2); cols[2] = cols[0].map((x, i) => a * x + b * cols[1][i]); }
        if (kind >= 2) { const a = r.int(-2, 2); cols[1] = cols[0].map(x => a * x); }
        if (kind === 3) { const a = r.int(-2, 2); cols[2] = cols[0].map(x => a * x); }
        const perm = r.shuffle ? cols : [cols[1], cols[0], cols[2]];
        return [0, 1, 2].map(i => perm.map(c => c[i]));
    };

    for (let t = 0; t < 3000; t++) {
        const A = randomMatrix();
        const info = P.analyse(A);
        const rk = rank(A);
        C.ok(info.rank === rk, `rank ${info.rank} vs ${rk} for ${JSON.stringify(A)}`);
        C.ok(info.rank + info.nullBasis.length === 3, 'rank + nullity != 3');
        for (const v of info.nullBasis) C.ok(P.apply(A, v).every(x => Math.abs(x) < 1e-9), 'a null-space basis vector does not map to 0');
        // the null basis is independent: its own rank equals its size
        if (info.nullBasis.length === 2) C.ok(Math.hypot(...P.cross(...info.nullBasis)) > 1e-9, 'the null basis is dependent');
        // a random combination of the null basis also maps to 0
        const coefs = info.nullBasis.map(() => r.range(-2, 2));
        const combo = [0, 1, 2].map(i => info.nullBasis.reduce((s, v, k) => s + coefs[k] * v[i], 0));
        C.ok(P.apply(A, combo).every(x => Math.abs(x) < 1e-9), 'a null-space combination does not map to 0');
        // the column basis has rank-many independent columns, and every output lies in their span
        const B = P.columnBasis(A);
        C.ok(B.length === rk, 'column basis size');
        const out = P.apply(A, [r.range(-2, 2), r.range(-2, 2), r.range(-2, 2)]);
        if (rk === 2) { const n = P.cross(B[0], B[1]); C.ok(Math.abs(n[0] * out[0] + n[1] * out[1] + n[2] * out[2]) < 1e-7 * Math.max(1, Math.hypot(...n)), 'an output leaves the column-space plane'); }
        if (rk === 1) C.ok(Math.hypot(...P.cross(B[0], out)) < 1e-7, 'an output leaves the column-space line');
        C.ok((rk < 3) === (Math.abs(det3(A)) < 1e-9), 'rank < 3 iff det = 0');
    }

    const steps = P.STEPS;
    checkSteps(C, 'rank', steps);
    const prompts = [];
    const rankCounts = {};
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        // drawn columns fit the view
        C.ok(s.A.flat().every(x => Math.abs(x) <= 4.5), `step ${i}: a column is out of view`);
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(!/-intro$/.test(s.kind), `intro ${i} without prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        if (s.kind === 'rank-intro') {
            const truth = String(rank(s.A));
            rankCounts[truth] = (rankCounts[truth] ?? 0) + 1;
            C.ok(p.options[p.correct] === truth, `step ${i}: marks ${p.options[p.correct]}, rank ${truth}`);
            const reveal = steps.slice(i + 1).find(x => x.kind === 'squash' && x.t === 1);
            C.ok(reveal && reveal.A === s.A && reveal.explanation.includes(truth === '3' ? 'Rank 3' : `is the rank`), `step ${i}: the reveal disagrees`);
        } else {
            const v = JSON.parse(`[${p.options[p.correct].replace(/[()]/g, '').replace(/−/g, '-')}]`);
            C.ok(P.apply(s.A, v).every(x => Math.abs(x) < 1e-9), `step ${i}: marked vector is not in the null space`);
            p.options.forEach((o, k) => {
                if (k === p.correct) return;
                const w = JSON.parse(`[${o.replace(/[()]/g, '').replace(/−/g, '-')}]`);
                C.ok(P.apply(s.A, w).some(x => Math.abs(x) > 1e-9), `step ${i}: distractor ${o} is also in the null space`);
            });
            C.ok(steps[i + 1].kind === 'null' && steps[i + 1].explanation.includes(p.options[p.correct]), `step ${i}: the next step shows another vector`);
        }
    }
    C.ok(rankCounts['1'] === 2 && rankCounts['2'] === 2 && rankCounts['3'] === 2, `rank answers ${JSON.stringify(rankCounts)}`);
    reportPrompts(C, 'rank', checkPrompts(C, 'rank', prompts));
    reportPrompts(C, 'rank (rank only)', checkPrompts(C, 'rank only', prompts.filter(x => x.p.options[0] === '1')));
    checkSource(C, 'rank', FILE);
    console.log(`rank-and-null-space          ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
