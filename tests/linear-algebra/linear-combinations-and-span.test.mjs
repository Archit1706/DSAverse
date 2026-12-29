import { loadPure, makeChecker, close, closeVec, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from '../vectors/harness.mjs';

const FILE = 'app/linear-algebra/linear-combinations-and-span/page.js';

export default function run() {
    const C = makeChecker('span');
    const P = loadPure(FILE, ['combo', 'det2', 'cross', 'solveCombo', 'spanKind2', 'spanKind3', 'tuple', 'num', 'STEPS', 'predictFor', 'TARGET_PRESETS', 'SPAN_PRESETS']);
    const r = lcg(1101);
    // independent solve: Gaussian elimination with partial pivoting on [a b | t]
    const solve2 = (a, b, t) => {
        const M = [[a[0], b[0], t[0]], [a[1], b[1], t[1]]];
        if (Math.abs(M[1][0]) > Math.abs(M[0][0])) [M[0], M[1]] = [M[1], M[0]];
        if (Math.abs(M[0][0]) < 1e-12) return null;
        const f = M[1][0] / M[0][0];
        M[1] = M[1].map((x, j) => x - f * M[0][j]);
        if (Math.abs(M[1][1]) < 1e-12) return null;
        const y = M[1][2] / M[1][1];
        return [(M[0][2] - M[0][1] * y) / M[0][0], y];
    };
    // rank by elimination, for the span kind
    const rank = (cols) => {
        const M = cols[0].map((_, i) => cols.map(c => c[i]));
        let rk = 0;
        for (let col = 0; col < cols.length && rk < M.length; col++) {
            let piv = rk;
            for (let i = rk; i < M.length; i++) if (Math.abs(M[i][col]) > Math.abs(M[piv][col])) piv = i;
            if (Math.abs(M[piv][col]) < 1e-9) continue;
            [M[rk], M[piv]] = [M[piv], M[rk]];
            for (let i = 0; i < M.length; i++) if (i !== rk) { const f = M[i][col] / M[rk][col]; M[i] = M[i].map((x, j) => x - f * M[rk][j]); }
            rk++;
        }
        return rk;
    };
    const kindOf = (rk) => ['point', 'line', 'plane'][rk];

    for (let t = 0; t < 3000; t++) {
        const a = [r.quarter(-4, 4), r.quarter(-4, 4)], b = [r.quarter(-4, 4), r.quarter(-4, 4)], tt = [r.range(-5, 5), r.range(-5, 5)];
        const s = P.solveCombo(a, b, tt), ref = solve2(a, b, tt);
        C.ok((s === null) === (ref === null), 'solvable disagrees with elimination');
        if (s) {
            C.ok(closeVec(s, ref, 1e-7), 'Cramer disagrees with elimination');
            C.ok(closeVec(P.combo(s[0], a, s[1], b), tt, 1e-9), 'c₁a + c₂b does not reach t');
        }
        C.ok(P.spanKind2(a, b) === kindOf(rank([a, b])), `span kind ${P.spanKind2(a, b)} vs rank ${rank([a, b])}`);
        // a parallel pair: b = k a spans a line
        const k = r.quarter(-2, 2) || 1;
        if (Math.hypot(...a) > 0.3) C.ok(P.spanKind2(a, a.map(x => k * x)) === 'line', 'parallel pair is not a line');
        const u = [r.quarter(-3, 3), r.quarter(-3, 3), r.quarter(-3, 3)], v = [r.quarter(-3, 3), r.quarter(-3, 3), r.quarter(-3, 3)];
        C.ok(P.spanKind3(u, v) === kindOf(rank([u, v])), '3D span kind disagrees with rank');
        // every combination lies in the plane: perpendicular to u × v
        const n = P.cross(u, v), p = P.combo(r.range(-3, 3), u, r.range(-3, 3), v);
        C.ok(Math.abs(n[0] * p[0] + n[1] * p[1] + n[2] * p[2]) < 1e-9, 'a combination leaves the span plane');
    }

    const steps = P.STEPS;
    checkSteps(C, 'span', steps);
    const prompts = [];
    const spanCounts = {};
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        const res = P.combo(s.c[0], s.a, s.c[1], s.b);
        const lim = s.dim === 2 ? 5 : 4.5;
        if (s.show.includes('combo')) C.ok([...s.a, ...s.b, ...res].every(x => Math.abs(x) <= lim), `step ${i}: drawn off the view`);
        if (s.kind === 'target' || (s.t && s.dim === 2 && s.show.includes('combo') && P.spanKind2(s.a, s.b) === 'plane')) C.ok(closeVec(res, s.t, 1e-9), `step ${i}: combination misses the target`);
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(!/-intro$/.test(s.kind), `intro ${i} without prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        const next = steps[i + 1];
        if (s.kind === 'target-intro') {
            const truth = solve2(s.a, s.b, s.t);
            C.ok(p.options[p.correct] === P.tuple(truth.map(x => Math.round(x * 1e9) / 1e9)), `step ${i}: marks ${p.options[p.correct]}, truth ${truth}`);
            C.ok(next.kind === 'target' && closeVec(next.c, truth, 1e-9), `step ${i}: next step uses other coefficients`);
        } else {
            const truth = rank([s.a, s.b]) === 2 ? 'The whole plane' : 'A line';
            spanCounts[truth] = (spanCounts[truth] ?? 0) + 1;
            C.ok(p.options[p.correct] === truth, `step ${i}: marks ${p.options[p.correct]}, truth ${truth}`);
            C.ok(next.kind === 'span' && (truth === 'A line' ? /span is a line/ : /whole plane/).test(next.explanation), `step ${i}: next explanation disagrees`);
        }
    }
    C.ok(spanCounts['A line'] === spanCounts['The whole plane'], `span answers unbalanced ${JSON.stringify(spanCounts)}`);
    C.ok(prompts.length === 8, `prompts ${prompts.length}`);
    reportPrompts(C, 'span', checkPrompts(C, 'span', prompts));
    reportPrompts(C, 'span (line/plane only)', checkPrompts(C, 'span kind', prompts.filter(x => x.p.options.includes('A line'))));
    checkSource(C, 'span', FILE);
    console.log(`linear-combinations-and-span ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
