import { loadPure, makeChecker, close, closeVec, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from './harness.mjs';

const FILE = 'app/vectors/vector-projection/page.js';

export default function run() {
    const C = makeChecker('projection');
    const P = loadPure(FILE, ['dot', 'projLine', 'projPlane', 'tuple', 'STEPS', 'predictFor', 'LINE_PRESETS', 'PLANE_PRESETS']);
    const r = lcg(505);
    const dot = (u, v) => u.reduce((s, x, i) => s + x * v[i], 0);
    // independent projection onto a line: minimise |b − t a|² over t by ternary search
    const closestOnLine = (a, b) => {
        let lo = -50, hi = 50;
        const f = (t) => a.reduce((s, x, i) => s + (b[i] - t * x) ** 2, 0);
        for (let k = 0; k < 200; k++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if (f(m1) < f(m2)) hi = m2; else lo = m1; }
        return a.map(x => x * (lo + hi) / 2);
    };
    // independent projection onto a plane: build an orthonormal basis of the plane by Gram–Schmidt
    const onPlane = (n, b) => {
        const seeds = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
        const nn = n.map(x => x / Math.hypot(...n));
        const basis = [];
        for (const s of seeds) {
            let v = s.map((x, i) => x - dot(s, nn) * nn[i]);
            for (const e of basis) v = v.map((x, i) => x - dot(v, e) * e[i]);
            const L = Math.hypot(...v);
            if (L > 1e-6 && basis.length < 2) basis.push(v.map(x => x / L));
        }
        return basis.reduce((acc, e) => acc.map((x, i) => x + dot(b, e) * e[i]), [0, 0, 0]);
    };

    for (let t = 0; t < 1500; t++) {
        const a = [r.range(-4, 4), r.range(-4, 4)], b = [r.range(-4, 4), r.range(-4, 4)];
        if (Math.hypot(...a) < 0.3) continue;
        const p = P.projLine(a, b);
        C.ok(closeVec(p, closestOnLine(a, b), 1e-6), 'projLine is not the closest point on the line');
        C.ok(closeVec(P.projLine(a, p), p, 1e-9), 'projecting twice moves the point');
        C.ok(Math.abs(dot(b.map((x, i) => x - p[i]), a)) < 1e-9, 'line leftover not perpendicular');
        C.ok(closeVec(P.projLine(a.map(x => 3 * x), b), p, 1e-9), 'projection depends on the length of a');
        const n = [r.range(-3, 3), r.range(-3, 3), r.range(-3, 3)], b3 = [r.range(-3, 3), r.range(-3, 3), r.range(-3, 3)];
        if (Math.hypot(...n) < 0.3) continue;
        const q = P.projPlane(n, b3);
        C.ok(closeVec(q, onPlane(n, b3), 1e-9), 'projPlane disagrees with the Gram–Schmidt projection');
        C.ok(Math.abs(dot(q, n)) < 1e-9, 'projection is not in the plane');
        C.ok(closeVec(P.projPlane(n, q), q, 1e-9), 'plane projection is not idempotent');
        const left = b3.map((x, i) => x - q[i]);
        C.ok(Math.abs(left[0] * n[1] - left[1] * n[0]) < 1e-9 && Math.abs(left[1] * n[2] - left[2] * n[1]) < 1e-9, 'plane leftover not along n');
        // Pythagoras: |b|² = |p|² + |b − p|²
        C.ok(close(dot(b3, b3), dot(q, q) + dot(left, left), 1e-9), 'Pythagoras fails for the plane split');
    }

    const steps = P.STEPS;
    checkSteps(C, 'projection', steps);
    const prompts = [];
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        if (s.dim === 2) C.ok([...s.a, ...s.b, ...P.projLine(s.a, s.b)].every(x => Math.abs(x) <= 5), `step ${i}: 2D off the plane`);
        else C.ok([...s.b, ...P.projPlane(s.n, s.b)].every(x => Math.abs(x) <= 4.5), `step ${i}: 3D out of view`);
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(!/-intro$/.test(s.kind), `intro ${i} without prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        const truth = s.dim === 2 ? closestOnLine(s.a, s.b) : onPlane(s.n, s.b);
        const truthText = P.tuple(truth.map(x => Math.round(x * 1e6) / 1e6));
        C.ok(p.options[p.correct] === truthText, `step ${i}: marks ${p.options[p.correct]}, truth ${truthText}`);
        const next = steps[i + 1];
        C.ok(next.dim === s.dim && next.b === s.b && next.show.includes('proj') && next.explanation.includes(truthText), `step ${i}: next step disagrees`);
    }
    C.ok(prompts.length === P.LINE_PRESETS.length + P.PLANE_PRESETS.length, `prompts ${prompts.length}`);
    reportPrompts(C, 'projection', checkPrompts(C, 'projection', prompts));
    checkSource(C, 'projection', FILE);
    console.log(`vector-projection            ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
