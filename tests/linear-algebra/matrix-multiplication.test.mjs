import { loadPure, makeChecker, close, closeVec, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from '../vectors/harness.mjs';

const FILE = 'app/linear-algebra/matrix-multiplication/page.js';

export default function run() {
    const C = makeChecker('matmul');
    const P = loadPure(FILE, ['mul', 'apply', 'num', 'pair', 'STEPS', 'predictFor', 'V', 'SHEAR', 'ROTATE']);
    const r = lcg(1303);
    const rand = (n, m) => Array.from({ length: n }, () => Array.from({ length: m }, () => r.quarter(-3, 3)));
    // independent product: the column picture, column j of AB = A (column j of B)
    const mulByColumns = (A, B) => {
        const cols = B[0].map((_, j) => A.map(row => row.reduce((s, x, k) => s + x * B[k][j], 0)));
        return A.map((_, i) => cols.map(c => c[i]));
    };
    const eqM = (X, Y, eps = 1e-9) => X.every((row, i) => row.every((x, j) => close(x, Y[i][j], eps)));
    for (let t = 0; t < 2500; t++) {
        const n = r.int(1, 4), m = r.int(1, 4), k = r.int(1, 4), q = r.int(1, 3);
        const A = rand(n, m), B = rand(m, k), Cm = rand(k, q), v = Array.from({ length: k }, () => r.range(-3, 3));
        const AB = P.mul(A, B);
        C.ok(AB.length === n && AB[0].length === k, 'shape of AB');
        C.ok(eqM(AB, mulByColumns(A, B)), 'row-by-column disagrees with the column picture');
        C.ok(closeVec(P.apply(AB, v), P.apply(A, P.apply(B, v)), 1e-9), '(AB)v != A(Bv)');
        C.ok(eqM(P.mul(AB, Cm), P.mul(A, P.mul(B, Cm)), 1e-9), 'not associative');
        // transpose rule (AB)ᵀ = BᵀAᵀ
        const T = (M) => M[0].map((_, j) => M.map(row => row[j]));
        C.ok(eqM(T(AB), P.mul(T(B), T(A))), '(AB)ᵀ != BᵀAᵀ');
        // det(AB) = det(A) det(B) for 2×2
        const A2 = rand(2, 2), B2 = rand(2, 2), d = (M) => M[0][0] * M[1][1] - M[0][1] * M[1][0];
        C.ok(close(d(P.mul(A2, B2)), d(A2) * d(B2), 1e-9), 'det(AB) != det(A)det(B)');
    }
    // the tour's pair really does not commute
    C.ok(!eqM(P.mul(P.SHEAR, P.ROTATE), P.mul(P.ROTATE, P.SHEAR)), 'the tour pair commutes');

    const steps = P.STEPS;
    checkSteps(C, 'matmul', steps);
    const prompts = [];
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        // every vector drawn fits the plane
        const pts = [P.V];
        if (s.show.includes('mid')) pts.push(P.apply(s.order === 'AB' ? s.B : s.A, P.V));
        if (s.show.includes('final')) pts.push(P.apply(s.order === 'AB' ? P.mul(s.A, s.B) : P.mul(s.B, s.A), P.V));
        C.ok(pts.flat().every(x => Math.abs(x) <= 5), `step ${i}: a vector drawn off the plane`);
        if (s.kind === 'entry') {
            const [a, b] = s.entry;
            C.ok(s.explanation.includes(`= ${P.num(mulByColumns(s.A, s.B)[a][b])}.`), `step ${i}: entry explanation`);
        }
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(!/-intro$/.test(s.kind), `intro ${i} without prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        const next = steps[i + 1];
        if (s.kind === 'entry-intro') {
            const [a, b] = s.entry;
            const truth = P.num(mulByColumns(s.A, s.B)[a][b]);
            C.ok(p.options[p.correct] === truth, `step ${i}: marks ${p.options[p.correct]}, truth ${truth}`);
            C.ok(next.kind === 'entry' && JSON.stringify(next.entry) === JSON.stringify(s.entry) && next.filled.includes(`${a}${b}`) && !s.filled.includes(`${a}${b}`), `step ${i}: next step does not fill this entry`);
        } else {
            const prod = s.order === 'AB' ? mulByColumns(s.A, s.B) : mulByColumns(s.B, s.A);
            const truth = P.pair(P.apply(prod, P.V));
            C.ok(p.options[p.correct] === truth, `step ${i}: marks ${p.options[p.correct]}, truth ${truth}`);
            const landed = steps.slice(i + 1).find(x => x.show.includes('final'));
            C.ok(landed.order === s.order && eqM(landed.M, prod) && landed.explanation.includes(truth), `step ${i}: the landing step disagrees`);
            // while composing, the product stays hidden in BA until it lands
            if (s.order === 'BA') C.ok(s.filled.length === 0, `step ${i}: BA shown before it is computed`);
        }
    }
    C.ok(prompts.length === 10, `prompts ${prompts.length}`);
    reportPrompts(C, 'matmul', checkPrompts(C, 'matmul', prompts));
    checkSource(C, 'matmul', FILE);
    console.log(`matrix-multiplication        ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
