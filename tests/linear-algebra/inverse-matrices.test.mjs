import { loadPure, makeChecker, close, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from '../vectors/harness.mjs';

const FILE = 'app/linear-algebra/inverse-matrices/page.js';

export default function run() {
    const C = makeChecker('inverse');
    const P = loadPure(FILE, ['inverse', 'det', 'mul', 'apply', 'nullVec2', 'generateSteps', 'STEPS', 'predictFor', 'num', 'PRESETS']);
    const r = lcg(1606);
    // independent inverse: adjugate over determinant, from cofactors
    const minor = (M, i, j) => M.filter((_, a) => a !== i).map(row => row.filter((_, b) => b !== j));
    const detRec = (M) => (M.length === 1 ? M[0][0] : M[0].reduce((s, x, j) => s + (j % 2 ? -1 : 1) * x * detRec(minor(M, 0, j)), 0));
    const adjInverse = (M) => {
        const d = detRec(M);
        return M.map((_, i) => M.map((__, j) => ((i + j) % 2 ? -1 : 1) * detRec(minor(M, j, i)) / d));
    };
    const eye = (n) => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => (i === j ? 1 : 0)));
    const eqM = (X, Y, eps = 1e-7) => X.every((row, i) => row.every((x, j) => close(x, Y[i][j], eps)));

    for (let t = 0; t < 2000; t++) {
        const n = r.int(2, 3);
        const A = Array.from({ length: n }, () => Array.from({ length: n }, () => r.int(-4, 4)));
        if (t % 5 === 0) A[n - 1] = A[0].map((x, j) => 2 * x - (n === 3 ? A[1][j] : 0));   // force some singular ones
        const d = detRec(A);
        C.ok(close(P.det(A), d, 1e-9), 'det disagrees with cofactor expansion');
        const inv = P.inverse(A);
        C.ok((inv === null) === (Math.abs(d) < 1e-9), `inverse exists ${inv !== null} but det ${d}`);
        if (inv) {
            C.ok(eqM(inv, adjInverse(A)), 'Gauss–Jordan disagrees with the adjugate');
            C.ok(eqM(P.mul(A, inv), eye(n)) && eqM(P.mul(inv, A), eye(n)), 'A·A⁻¹ != I');
            C.ok(close(P.det(inv), 1 / d, 1e-7), 'det(A⁻¹) != 1/det(A)');
        }
        if (n === 2 && Math.abs(d) < 1e-9) {
            const nv = P.nullVec2(A);
            C.ok(Math.hypot(...nv) > 0 && P.apply(A, nv).every(x => Math.abs(x) < 1e-9), 'nullVec2 is not in the null space');
        }
        // the step stream: at every step, right half · A = left half (the row operations so far, applied to A)
        const steps = P.generateSteps([{ name: 'x', A }]);
        for (const s of steps) {
            const L = s.M.map(row => row.slice(0, n)), R = s.M.map(row => row.slice(n));
            C.ok(eqM(P.mul(R, A), L, 1e-7), `right·A != left at ${s.kind}`);
        }
        const fin = steps.find(s => s.kind === 'inverse');
        C.ok(Boolean(fin) === Boolean(inv), 'inverse step present iff invertible');
        if (fin && inv) C.ok(eqM(fin.M.map(row => row.slice(n)), inv), 'the tour ends on a different inverse');
        if (!inv) C.ok(steps.some(s => s.kind === 'singular'), 'a singular matrix is not reported');
    }

    const steps = P.STEPS;
    checkSteps(C, 'inverse', steps);
    const prompts = [];
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        if (s.n === 2) C.ok([...P.apply(s.shown, [1, -1]), s.shown[0][0], s.shown[1][0], s.shown[0][1], s.shown[1][1]].every(x => Math.abs(x) <= 5), `step ${i}: drawn off the plane`);
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(!/-intro$/.test(s.kind) || s.kind === 'inv-intro', `intro ${i} without prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        const next = steps[i + 1];
        if (s.kind === 'elim-intro') {
            const [k, c] = s.active;
            const m = s.M[k][c] / s.M[c][c];
            C.ok(p.options[p.correct] === P.num(m), `step ${i}: marks ${p.options[p.correct]}, multiple ${m}`);
            C.ok(next.kind === 'elim' && Math.abs(next.M[k][c]) < 1e-9, `step ${i}: next step does not clear the entry`);
        } else {
            const [q] = s.active;
            C.ok(p.options[p.correct] === P.num(1 / s.M[q][q]), `step ${i}: marks ${p.options[p.correct]}, pivot ${s.M[q][q]}`);
            C.ok(next.kind === 'scale' && close(next.M[q][q], 1, 1e-12), `step ${i}: next step does not make the pivot 1`);
        }
    }
    reportPrompts(C, 'inverse', checkPrompts(C, 'inverse', prompts));
    checkSource(C, 'inverse', FILE);
    console.log(`inverse-matrices             ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
