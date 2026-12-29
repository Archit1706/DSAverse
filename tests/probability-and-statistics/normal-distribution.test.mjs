import { loadPure, checkPageShape, makeChecker, rng, close, walkSteps, auditPrompts, simpson, normalPdf, normalCdfNumeric } from './harness.mjs';

const FILE = 'app/probability-and-statistics/normal-distribution/page.js';
const { ok, report } = makeChecker('normal-distribution');
const P = loadPure(FILE, ['density', 'erf', 'Phi', 'zOf', 'areaBetween', 'STEPS', 'predictFor', 'SQRT2PI']);
checkPageShape('normal-distribution', FILE, ok);

// density integrates to 1 and matches the textbook formula
for (const [mu, sd] of [[0, 1], [2, 0.5], [-3, 2.5], [1, 3]]) {
    ok(Math.abs(simpson(x => P.density(x, mu, sd), mu - 12 * sd, mu + 12 * sd, 4000) - 1) < 1e-9, `density integrates to 1 (${mu}, ${sd})`);
    for (let x = -8; x <= 8; x += 0.37) ok(close(P.density(x, mu, sd), normalPdf(x, mu, sd), 1e-12), 'density formula');
}
// Φ against numerical integration of the density, and its symmetry
for (let z = -5; z <= 5; z += 0.05) {
    ok(Math.abs(P.Phi(z) - normalCdfNumeric(z)) < 2e-7, `Phi(${z.toFixed(2)}) = ${P.Phi(z)} vs ${normalCdfNumeric(z)}`);
    ok(Math.abs(P.Phi(z) + P.Phi(-z) - 1) < 1e-12, 'Phi symmetry');
}
// areas between random bounds against direct integration, for random μ, σ
const r = rng(31);
for (let t = 0; t < 600; t++) {
    const mu = r.range(-4, 4), sd = r.range(0.5, 3), a = r.range(-8, 8), b = r.range(-8, 8);
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const direct = simpson(x => normalPdf(x, mu, sd), lo, hi, 2000);
    ok(Math.abs(P.areaBetween(a, b, mu, sd) - direct) < 3e-7, `area [${lo.toFixed(2)}, ${hi.toFixed(2)}] (${mu.toFixed(2)}, ${sd.toFixed(2)})`);
    ok(close(P.zOf(mu + 1.7 * sd, mu, sd), 1.7, 1e-12), 'z-score');
}
// the 68–95–99.7 numbers the page quotes
ok(Math.abs(P.areaBetween(-1, 1, 0, 1) - 0.682689) < 1e-6 && Math.abs(P.areaBetween(-2, 2, 0, 1) - 0.954500) < 1e-6 && Math.abs(P.areaBetween(-3, 3, 0, 1) - 0.997300) < 1e-6, '68–95–99.7');
ok(Math.abs(1 - P.Phi(1.5) - 0.0668) < 1e-4, 'tail beyond 1.5');

const steps = P.STEPS;
const records = walkSteps('normal-distribution', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    if (s.question === 'share') {
        const k = Math.round(s.b);
        const truth = simpson(x => normalPdf(x, 0, 1), -k, k, 2000);
        const shown = Number(answer.replace('%', '')) / 100;
        ok(Math.abs(shown - truth) < 0.006, `${where}: ${answer} vs ${truth}`);
        ok(next.shade && next.a === s.a && next.b === s.b, `${where}: next step shades the same interval`);
    } else if (s.question === 'peak') {
        ok(answer === 'half as high' && close(normalPdf(0, 0, 2) / normalPdf(0, 0, 1), 0.5), `${where}: peak`);
    } else {
        ok(close(Number(answer), (s.point - s.mu) / s.sigma, 1e-9), `${where}: z`);
    }
    ok(next.explanation.includes(answer.replace('%', '').replace('half as high', 'half as high')), `${where}: next explanation quotes ${answer}`);
});
ok(records.length === 4, `expected 4 prompts, got ${records.length}`);
// every quoted percentage in the tour matches the area of its shaded interval
for (const [i, s] of steps.entries()) {
    const m = /(\d+\.\d)% of the area|(\d+\.\d)% lies/.exec(s.explanation);
    if (m && s.shade) {
        const q = Number(m[1] ?? m[2]);
        ok(Math.abs(q - P.areaBetween(s.a, s.b, s.mu, s.sigma) * 100) < 0.06, `step ${i}: quotes ${q}%, area ${(P.areaBetween(s.a, s.b, s.mu, s.sigma) * 100).toFixed(2)}%`);
    }
}
auditPrompts('normal-distribution', records, ok);

const res = report();
console.log(`normal-distribution: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
