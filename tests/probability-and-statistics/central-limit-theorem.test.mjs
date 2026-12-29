import { loadPure, checkPageShape, makeChecker, close, walkSteps, auditPrompts, simpson } from './harness.mjs';

const FILE = 'app/probability-and-statistics/central-limit-theorem/page.js';
const { ok, report } = makeChecker('central-limit-theorem');
const P = loadPure(FILE, ['SHAPES', 'VALUES', 'population', 'drawValue', 'sampleSums', 'binning', 'histogram', 'normalDensity', 'summary', 'STEPS', 'predictFor', 'SEED', 'M_TOUR']);
checkPageShape('central-limit-theorem', FILE, ok);

// population moments against direct sums
for (const key of Object.keys(P.SHAPES)) {
    const w = P.SHAPES[key].weights, t = w.reduce((a, b) => a + b, 0);
    const mu = w.reduce((s, x, i) => s + i * x, 0) / t;
    const v = w.reduce((s, x, i) => s + i * i * x, 0) / t - mu * mu;
    const pop = P.population(key);
    ok(close(pop.mu, mu) && close(pop.sigma, Math.sqrt(v)), `${key} moments`);
    // inverse-CDF sampler on a fine grid
    const counts = new Array(10).fill(0), G = 50000;
    for (let i = 0; i < G; i++) counts[P.drawValue(pop.ps, (i + 0.5) / G)]++;
    counts.forEach((c, i) => ok(Math.abs(c / G - pop.ps[i]) < 2 / G + 1e-12, `${key} sampler value ${i}`));
}
ok(close(P.population('skewed').mu, 1.99, 1e-12), 'skewed μ = 1.99');
// the theorem, checked on the seeded simulation: centre, spread, shape, coverage
for (const key of Object.keys(P.SHAPES)) {
    const pop = P.population(key);
    let prevSkew = Infinity;
    for (const n of [1, 4, 16, 36]) {
        const M = 6000;
        const sums = P.sampleSums(key, n, M, 41);
        const st = P.summary(sums, n);
        const se = pop.sigma / Math.sqrt(n);
        ok(Math.abs(st.mean - pop.mu) < 4.5 * se / Math.sqrt(M), `${key} n=${n}: mean ${st.mean} vs ${pop.mu}`);
        ok(Math.abs(st.sd / se - 1) < 0.06, `${key} n=${n}: sd ${st.sd} vs σ/√n ${se}`);
        if (key === 'skewed') { ok(Math.abs(st.skew) < Math.abs(prevSkew) + 0.05, `skewness falls with n (${st.skew})`); prevSkew = st.skew; }
        if (n === 36) {
            let inside = 0; for (const v of sums) if (Math.abs(v / n - pop.mu) <= 2 * se) inside++;
            ok(Math.abs(inside / M - 0.954) < 0.025, `${key} n=36: ${inside / M} inside ±2σ/√n`);
        }
        // histogram partitions the samples and bins line up with sums
        const h = P.histogram(sums, n, pop.sigma);
        ok(h.counts.reduce((a, b) => a + b, 0) === M, 'histogram counts all samples');
        ok(h.g === P.binning(n, pop.sigma) && close(h.width, h.g / n), 'bin width');
        // a sum s lies in bin floor(s/g), whose centre is within half a bin of s/n
        for (const s of [0, 1, 9 * n, Math.floor(4.5 * n)]) ok(Math.abs(h.centre(Math.floor(s / h.g)) - s / n) <= h.width / 2 + 1e-12, 'bin centre');
    }
}
// reproducibility and the normal density
ok(JSON.stringify([...P.sampleSums('skewed', 5, 300, 9)]) === JSON.stringify([...P.sampleSums('skewed', 5, 300, 9)]), 'seeded');
ok(Math.abs(simpson(x => P.normalDensity(x, 2, 0.7), -10, 14, 4000) - 1) < 1e-9, 'density integrates to 1');

const steps = P.STEPS;
const records = walkSteps('central-limit-theorem', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    const pop = P.population(s.shape);
    if (s.question === 'spread') {
        ok(answer === 'half as wide' && close(1 / Math.sqrt(s.target), 0.5), `${where}: spread`);
        ok(next.n === s.target, `${where}: next n`);
        const sim = P.summary(P.sampleSums(next.shape, next.n, next.M, next.seed), next.n);
        const single = P.summary(P.sampleSums(s.shape, 1, s.M, s.seed), 1);
        ok(Math.abs(sim.sd / single.sd - 0.5) < 0.05, `${where}: the shown runs are not half as wide (${sim.sd / single.sd})`);
    } else if (s.question === 'centre') {
        ok(Number(answer) === Math.round(pop.mu * 100) / 100, `${where}: centre`);
        const sim = P.summary(P.sampleSums(next.shape, next.n, next.M, next.seed), next.n);
        ok(Math.abs(sim.mean - pop.mu) < 0.05, `${where}: the shown means are not centred on μ`);
    } else if (s.question === 'band') {
        const sums = P.sampleSums(next.shape, next.n, next.M, next.seed);
        let inside = 0; for (const v of sums) if (Math.abs(v / next.n - pop.mu) <= 2 * pop.sigma / Math.sqrt(next.n)) inside++;
        ok(answer === 'about 95%' && Math.abs(inside / sums.length - 0.95) < 0.025, `${where}: band share ${inside / sums.length}`);
    } else {
        ok(answer === '9' && close(1 / Math.sqrt(9), 1 / 3), `${where}: third`);
        ok(next.n === 9, `${where}: next n`);
    }
    ok(next.explanation.includes(answer.replace('about ', '').replace(' as wide', '').replace('half', 'half')), `${where}: next explanation quotes ${answer}`);
});
ok(records.length === 4, `expected 4 prompts, got ${records.length}`);
auditPrompts('central-limit-theorem', records, ok);

const res = report();
console.log(`central-limit-theorem: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
