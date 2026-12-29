import { loadPure, makeChecker, close, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from '../vectors/harness.mjs';

const FILE = 'app/linear-algebra/least-squares/page.js';

export default function run() {
    const C = makeChecker('lsq');
    const P = loadPure(FILE, ['fitLine', 'residuals', 'sse', 'endpointsLine', 'reversedLine', 'lineText', 'triple', 'num', 'STEPS', 'predictFor', 'DATASETS', 'TRIPLES']);
    const r = lcg(2020);
    // independent fit: minimise SSE over (m, c) by solving the 2×2 normal equations with Cramer,
    // built from AᵀA and Aᵀb as explicit matrix products
    const independentFit = (pts) => {
        const A = pts.map(([x]) => [x, 1]), b = pts.map(p => p[1]);
        const AtA = [[0, 0], [0, 0]], Atb = [0, 0];
        for (let i = 0; i < A.length; i++) for (let j = 0; j < 2; j++) {
            Atb[j] += A[i][j] * b[i];
            for (let k = 0; k < 2; k++) AtA[j][k] += A[i][j] * A[i][k];
        }
        const d = AtA[0][0] * AtA[1][1] - AtA[0][1] * AtA[1][0];
        return [(Atb[0] * AtA[1][1] - AtA[0][1] * Atb[1]) / d, (AtA[0][0] * Atb[1] - Atb[0] * AtA[1][0]) / d];
    };
    for (let t = 0; t < 3000; t++) {
        const n = r.int(3, 8);
        const pts = Array.from({ length: n }, () => [r.quarter(-4, 4), r.quarter(-4, 4)]);
        const f = P.fitLine(pts);
        const allSameX = pts.every(p => p[0] === pts[0][0]);
        C.ok((f === null) === allSameX, 'fit exists iff two x-values differ');
        if (!f) continue;
        const [m, c] = independentFit(pts);
        C.ok(close(f.m, m, 1e-9) && close(f.c, c, 1e-9), 'fit disagrees with the normal equations');
        const res = P.residuals(pts, f.m, f.c);
        // Aᵀr = 0: the residual is perpendicular to both columns
        C.ok(Math.abs(res.reduce((s, x) => s + x, 0)) < 1e-9, 'residuals do not sum to 0');
        C.ok(Math.abs(res.reduce((s, x, i) => s + x * pts[i][0], 0)) < 1e-9, 'residuals are correlated with x');
        // optimality: nudging the line never lowers the error
        const best = P.sse(pts, f.m, f.c);
        for (const [dm, dc] of [[0.01, 0], [-0.01, 0], [0, 0.01], [0, -0.01], [0.3, -0.2]]) C.ok(P.sse(pts, f.m + dm, f.c + dc) >= best - 1e-12, 'a nudged line beats least squares');
        // Pythagoras in Rⁿ: |b|² = |p|² + |r|² since p ⟂ r
        const b = pts.map(q => q[1]), p = pts.map(([x]) => f.m * x + f.c);
        C.ok(close(b.reduce((s, x) => s + x * x, 0), p.reduce((s, x) => s + x * x, 0) + res.reduce((s, x) => s + x * x, 0), 1e-9), '|b|² != |p|² + |r|²');
        // projecting the fitted values again changes nothing
        const again = P.fitLine(pts.map(([x], i) => [x, p[i]]));
        C.ok(close(again.m, f.m, 1e-9) && close(again.c, f.c, 1e-9), 'projection is not idempotent');
    }

    const steps = P.STEPS;
    checkSteps(C, 'lsq', steps);
    const prompts = [];
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        if (s.dim === 2) C.ok(s.pts.flat().every(x => Math.abs(x) <= 4.5), `step ${i}: a point is off the plane`);
        else {
            const f = P.fitLine(s.pts);
            const p = s.pts.map(([x]) => f.m * x + f.c);
            C.ok([...s.pts.flat(), ...p].every(x => Math.abs(x) <= 4.5), `step ${i}: something is out of the 3D view`);
        }
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(!/-intro$/.test(s.kind), `intro ${i} without prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        const [m, c] = independentFit(s.pts);
        const next = steps[i + 1];
        if (s.kind === 'line-intro') {
            const truth = P.lineText({ m, c });
            C.ok(p.options[p.correct] === truth, `step ${i}: marks ${p.options[p.correct]}, truth ${truth}`);
            // every other option really does have a larger error
            p.options.forEach((o, k) => { if (k !== p.correct) C.ok(o !== truth, `step ${i}: duplicate of the fit`); });
            C.ok(next.kind === 'line' && next.explanation.startsWith(truth), `step ${i}: next step disagrees`);
        } else {
            const truth = P.triple(s.pts.map(([x]) => m * x + c));
            C.ok(p.options[p.correct] === truth, `step ${i}: marks ${p.options[p.correct]}, truth ${truth}`);
            C.ok(next.kind === 'proj' && next.explanation.includes(truth), `step ${i}: next step disagrees`);
        }
    }
    // the wrong-line options are genuinely worse fits
    for (const pts of P.DATASETS) {
        const f = P.fitLine(pts), best = P.sse(pts, f.m, f.c);
        for (const L of [P.endpointsLine(pts), P.reversedLine(pts)]) if (L) C.ok(P.sse(pts, L.m, L.c) > best, 'a distractor line fits as well as least squares');
    }
    C.ok(prompts.length === 8, `prompts ${prompts.length}`);
    reportPrompts(C, 'lsq', checkPrompts(C, 'lsq', prompts));
    checkSource(C, 'lsq', FILE);
    console.log(`least-squares                ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
