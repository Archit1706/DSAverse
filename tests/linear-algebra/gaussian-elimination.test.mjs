import { loadPure, makeChecker, close, closeVec, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from '../vectors/harness.mjs';

const FILE = 'app/linear-algebra/gaussian-elimination/page.js';

export default function run() {
    const C = makeChecker('gauss');
    const P = loadPure(FILE, ['rref', 'solveSystem', 'generateSteps', 'STEPS', 'predictFor', 'num', 'SYSTEMS', 'countLabel']);
    const r = lcg(1505);
    const det3 = (A) => A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) - A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) + A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
    // independent rank: largest non-vanishing minor
    const rank = (rows) => {
        const m = rows.length, n = rows[0].length;
        const minors = (k) => {
            const pick = (len, k) => k === 0 ? [[]] : len < k ? [] : [...pick(len - 1, k - 1).map(s => [...s, len - 1]), ...pick(len - 1, k)];
            const det = (S) => S.length === 1 ? S[0][0] : S.length === 2 ? S[0][0] * S[1][1] - S[0][1] * S[1][0] : det3(S);
            for (const ri of pick(m, k)) for (const ci of pick(n, k)) if (Math.abs(det(ri.map(i => ci.map(j => rows[i][j])))) > 1e-7) return true;
            return false;
        };
        for (let k = Math.min(m, n, 3); k > 0; k--) if (minors(k)) return k;
        return 0;
    };
    const cramer = (A, b) => {
        const d = det3(A);
        return [0, 1, 2].map(j => det3(A.map((row, i) => row.map((x, k) => (k === j ? b[i] : x)))) / d);
    };
    const residual = (M, x) => M.map(row => row[0] * x[0] + row[1] * x[1] + row[2] * x[2] - row[3]);
    const homog = (M, d) => M.map(row => row[0] * d[0] + row[1] * d[1] + row[2] * d[2]);
    const classify = (M) => {
        const A = M.map(row => row.slice(0, 3));
        const rA = rank(A), rAb = rank(M);
        return rA < rAb ? 'none' : rA === 3 ? 'point' : rA === 2 ? 'line' : rA === 1 ? 'plane' : 'all';
    };
    const randomSystem = () => {
        const kind = r.int(0, 3);
        const row = () => [r.int(-4, 4), r.int(-4, 4), r.int(-4, 4)];
        const A = [row(), row(), row()];
        if (kind >= 1) { const a = r.int(-2, 2), b = r.int(-2, 2); A[2] = A[0].map((x, j) => a * x + b * A[1][j]); }
        if (kind === 3) { const a = r.int(-2, 2) || 1; A[1] = A[0].map(x => a * x); }
        const x = [r.int(-3, 3), r.int(-3, 3), r.int(-3, 3)];
        const b = A.map(rw => rw[0] * x[0] + rw[1] * x[1] + rw[2] * x[2]);
        if (kind === 2) b[2] += r.int(1, 3);            // break consistency
        return { M: A.map((rw, i) => [...rw, b[i]]), shuffle: r.int(0, 5) };
    };

    for (let t = 0; t < 1500; t++) {
        const { M, shuffle } = randomSystem();
        const order = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]][shuffle];
        const sys = order.map(i => M[i]);
        const sol = P.solveSystem(sys);
        const truth = classify(sys);
        C.ok(sol.kind === truth, `kind ${sol.kind} vs ${truth} for ${JSON.stringify(sys)}`);
        if (sol.kind !== 'none') {
            C.ok(residual(sys, sol.point).every(x => Math.abs(x) < 1e-7), 'the particular solution does not solve Ax = b');
            for (const d of sol.dirs) C.ok(homog(sys, d).every(x => Math.abs(x) < 1e-7), 'a free direction is not in the null space');
        }
        const A = sys.map(row => row.slice(0, 3));
        if (Math.abs(det3(A)) > 1e-9) C.ok(closeVec(sol.point, cramer(A, sys.map(row => row[3])), 1e-7), 'elimination disagrees with Cramer');
        // the step stream: every row operation keeps the solution set, and ends in RREF
        const steps = P.generateSteps([{ name: 'x', rotate: 0, M: sys }]);
        for (const s of steps) {
            if (sol.kind !== 'none') {
                C.ok(residual(s.M, sol.point).every(x => Math.abs(x) < 1e-6), `a row operation lost the solution at ${s.kind}`);
                for (const d of sol.dirs) C.ok(homog(s.M, d).every(x => Math.abs(x) < 1e-6), 'a row operation lost a free direction');
            }
            C.ok(classify(s.M) === truth, `a row operation changed the solution set at ${s.kind}`);
        }
        const last = steps[steps.length - 1];
        if (sol.kind !== 'none') C.ok(last.M.every((row, i) => row.every((x, j) => close(x, P.rref(sys).R[i][j], 1e-7))), 'final matrix is not the RREF');
    }

    const steps = P.STEPS;
    checkSteps(C, 'gauss', steps);
    const prompts = [];
    const counts = {};
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        if (s.sol.kind === 'point') C.ok(s.sol.point.every(x => Math.abs(x) <= 4.5), `step ${i}: solution point out of view`);
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(!/-intro$/.test(s.kind) || s.kind === 'sys-intro', `intro ${i} without prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        const next = steps[i + 1];
        if (s.kind === 'elim-intro') {
            const [k, rr] = s.active, [, c] = s.pivot;
            const m = s.M[k][c] / s.M[rr][c];
            C.ok(p.options[p.correct] === P.num(m), `step ${i}: marks ${p.options[p.correct]}, multiple ${m}`);
            C.ok(next.kind === 'elim' && Math.abs(next.M[k][c]) < 1e-9, `step ${i}: the next step does not clear the entry`);
            C.ok(next.M[k].every((x, j) => close(x, s.M[k][j] - m * s.M[rr][j], 1e-9)), `step ${i}: next row is not R − m·pivot row`);
        } else {
            const truth = { point: 'Exactly one', none: 'None' }[classify(s.M)] ?? 'Infinitely many';
            counts[truth] = (counts[truth] ?? 0) + 1;
            C.ok(p.options[p.correct] === truth, `step ${i}: marks ${p.options[p.correct]}, truth ${truth}`);
            C.ok(next.kind === 'count' && next.explanation.startsWith(truth === 'Exactly one' ? 'Exactly one' : truth === 'None' ? 'None' : 'Infinitely many'), `step ${i}: next step disagrees`);
        }
    }
    C.ok(Object.keys(counts).length === 3 && Object.values(counts).every(v => v === 1), `count answers ${JSON.stringify(counts)}`);
    // the presets' answers
    C.ok(closeVec(P.solveSystem(P.SYSTEMS[0].M).point, [2, 3, -1]) && P.solveSystem(P.SYSTEMS[1].M).kind === 'none' && P.solveSystem(P.SYSTEMS[2].M).kind === 'line', 'preset solutions');
    reportPrompts(C, 'gauss', checkPrompts(C, 'gauss', prompts));
    checkSource(C, 'gauss', FILE);
    console.log(`gaussian-elimination         ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
