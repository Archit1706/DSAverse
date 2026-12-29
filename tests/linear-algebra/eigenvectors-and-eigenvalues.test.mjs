import { loadPure, makeChecker, close, lcg, checkPrompts, reportPrompts, checkSteps, checkSource } from '../vectors/harness.mjs';

const FILE = 'app/linear-algebra/eigenvectors-and-eigenvalues/page.js';

export default function run() {
    const C = makeChecker('eigen');
    const P = loadPure(FILE, ['eigen2', 'powerIterate', 'apply', 'staysOnLine', 'atAngle', 'num', 'pair', 'STEPS', 'predictFor']);
    const r = lcg(1808);
    const det = (M) => M[0][0] * M[1][1] - M[0][1] * M[1][0];

    for (let t = 0; t < 4000; t++) {
        const M = [[r.quarter(-3, 3), r.quarter(-3, 3)], [r.quarter(-3, 3), r.quarter(-3, 3)]];
        const { pairs, tr, det: d } = P.eigen2(M);
        C.ok(close(tr, M[0][0] + M[1][1]) && close(d, det(M)), 'trace or det');
        for (const { lambda, v } of pairs) {
            const Av = P.apply(M, v);
            C.ok(Math.hypot(...v) > 0.5, 'eigenvector is (near) zero');
            C.ok(Math.abs(Av[0] - lambda * v[0]) < 1e-7 && Math.abs(Av[1] - lambda * v[1]) < 1e-7, `Av != λv for ${JSON.stringify(M)}, λ = ${lambda}`);
            // λ is a root of the characteristic polynomial det(A − λI)
            C.ok(Math.abs(det([[M[0][0] - lambda, M[0][1]], [M[1][0], M[1][1] - lambda]])) < 1e-7, 'λ is not a root of det(A − λI)');
        }
        // real eigenvalues exist exactly when the discriminant is non-negative
        C.ok((pairs.length > 0) === (tr * tr - 4 * d >= -1e-12), 'real eigenvalues iff disc ≥ 0');
        if (pairs.length === 2 && Math.abs(pairs[0].lambda - pairs[1].lambda) > 1e-9) {
            C.ok(close(pairs[0].lambda + pairs[1].lambda, tr, 1e-9) && close(pairs[0].lambda * pairs[1].lambda, d, 1e-9), 'sum/product of eigenvalues');
            // power iteration converges to the dominant one when it is clearly dominant
            const [big, small] = [...pairs].sort((x, y) => Math.abs(y.lambda) - Math.abs(x.lambda));
            // (skipped when the start has almost no component along the dominant direction,
            // where power iteration genuinely stalls)
            const v0 = [0.3, 1];
            const cr = (a, b) => a[0] * b[1] - a[1] * b[0];
            const cBig = cr(v0, small.v) / cr(big.v, small.v);
            if (Math.abs(small.lambda) / Math.abs(big.lambda) < 0.6 && Math.abs(big.lambda) > 0.3 && Math.abs(cBig) > 0.05) {
                const run = P.powerIterate(M, v0, 150);
                const last = run[run.length - 1];
                C.ok(Math.abs(last.estimate - big.lambda) < 1e-6, `power iteration ${last.estimate} vs ${big.lambda}`);
                C.ok(P.staysOnLine(M, last.v) || Math.abs(last.v[0] * big.v[1] - last.v[1] * big.v[0]) < 1e-6, 'power iteration did not reach the eigen-direction');
            }
        }
    }

    const steps = P.STEPS;
    checkSteps(C, 'eigen', steps);
    const prompts = [];
    for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        const Av = P.apply(s.M, s.v);
        C.ok(Av.every(x => Math.abs(x) <= 3.5), `step ${i}: Av off the plane`);
        if (s.kind === 'sweep') C.ok(!P.staysOnLine(s.M, s.v), `step ${i}: a sweep step is secretly an eigenvector`);
        if (s.kind === 'eig') C.ok(P.staysOnLine(s.M, s.v) && Math.abs(Av[0] - s.lambda * s.v[0]) < 1e-9, `step ${i}: eig step is not Av = λv`);
        const p = P.predictFor(s, steps[i + 1]);
        if (!p) { C.ok(!/-intro$/.test(s.kind), `intro ${i} without prompt`); continue; }
        prompts.push({ p, where: `step ${i}` });
        const next = steps[i + 1];
        if (s.kind === 'eig-intro') {
            // ground truth: Av / v along the line
            const truth = Av[0] * s.v[0] + Av[1] * s.v[1];
            C.ok(p.options[p.correct] === P.num(truth), `step ${i}: marks ${p.options[p.correct]}, λ ${truth}`);
            C.ok(next.kind === 'eig' && next.explanation.includes(`λ = ${P.num(truth)}`), `step ${i}: next step disagrees`);
        } else if (s.kind === 'evec-intro') {
            p.options.forEach((o, k) => {
                const w = JSON.parse(`[${o.replace(/[()]/g, '').replace(/−/g, '-')}]`);
                C.ok(P.staysOnLine(s.M, w) === (k === p.correct), `step ${i}: option ${o} eigen-status is wrong`);
            });
            C.ok(next.kind === 'evec' && P.staysOnLine(next.M, next.v), `step ${i}: next step does not show an eigenvector`);
        } else {
            const run = steps.slice(i + 1).filter(x => x.kind === 'power');
            const lastOfRun = run.find((x, k) => x.iteration === 6 && steps.indexOf(x) > i);
            const longRun = P.powerIterate(s.M, s.v, 80);
            const truth = P.num(longRun[longRun.length - 1].estimate);
            C.ok(p.options[p.correct] === truth, `step ${i}: marks ${p.options[p.correct]}, power iteration gives ${truth}`);
            C.ok(lastOfRun && Math.abs(lastOfRun.estimate - longRun[longRun.length - 1].estimate) < 0.05, `step ${i}: six rounds have not settled`);
        }
    }
    C.ok(prompts.length === 9, `prompts ${prompts.length}`);
    reportPrompts(C, 'eigen', checkPrompts(C, 'eigen', prompts));
    checkSource(C, 'eigen', FILE);
    console.log(`eigenvectors-and-eigenvalues ${steps.length} steps, ${prompts.length} prompts`);
    return C;
}
