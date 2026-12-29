import { loadPure, checkPageShape, makeChecker, close, walkSteps, auditPrompts } from './harness.mjs';

const FILE = 'app/probability-and-statistics/law-of-large-numbers/page.js';
const { ok, report } = makeChecker('law-of-large-numbers');
const P = loadPure(FILE, ['SOURCES', 'momentsOf', 'drawFrom', 'simulateRuns', 'bandAt', 'STEPS', 'predictFor', 'SEED', 'N_TOUR']);
checkPageShape('law-of-large-numbers', FILE, ok);

// moments against direct sums
{
    const d = P.momentsOf(P.SOURCES.die);
    ok(close(d.mu, 3.5) && close(d.sigma ** 2, 35 / 12), 'die moments');
    const c = P.momentsOf(P.SOURCES.coin);
    ok(close(c.mu, 0.5) && close(c.sigma, 0.5), 'coin moments');
}
// the inverse-CDF sampler maps uniform u to each value with exactly its probability (on a fine grid of u)
for (const [k, src] of Object.entries(P.SOURCES)) {
    const { ps } = P.momentsOf(src);
    const counts = src.values.map(() => 0), G = 100000;
    for (let i = 0; i < G; i++) counts[src.values.indexOf(P.drawFrom(src, ps, (i + 0.5) / G))]++;
    counts.forEach((c, i) => ok(Math.abs(c / G - ps[i]) < 2 / G + 1e-12, `${k}: value ${src.values[i]} share ${c / G} vs ${ps[i]}`));
}
// running averages are the means of the draws; seeded runs are reproducible; runs differ from each other
for (const key of Object.keys(P.SOURCES)) {
    const a = P.simulateRuns(key, 3000, 4, 123), b = P.simulateRuns(key, 3000, 4, 123);
    ok(a.every((r, i) => r.avg.every((v, j) => v === b[i].avg[j])), `${key}: not reproducible`);
    ok(a[0].avg[2999] !== a[1].avg[2999], `${key}: runs are identical`);
    for (const r of a) {
        let s = 0;
        for (let j = 0; j < 3000; j++) { s += r.draws[j]; if (j % 97 === 0) ok(close(r.avg[j], s / (j + 1), 1e-12), 'running mean'); }
        ok(r.draws.every(x => P.SOURCES[key].values.includes(x)), 'draws are legal values');
    }
}
// the law itself: over many seeds, |avg_N − μ| shrinks like σ/√N and the 2σ/√n band holds about 95% of runs
for (const key of ['die', 'coin', 'skewed']) {
    const { mu, sigma } = P.momentsOf(P.SOURCES[key]);
    const runs = P.simulateRuns(key, 4000, 400, 99);
    for (const n of [100, 1000, 4000]) {
        const inside = runs.filter(r => Math.abs(r.avg[n - 1] - mu) <= P.bandAt(sigma, n)).length / runs.length;
        ok(inside > 0.91 && inside < 0.99, `${key} n=${n}: ${inside} of runs in the band`);
        const rms = Math.sqrt(runs.reduce((acc, r) => acc + (r.avg[n - 1] - mu) ** 2, 0) / runs.length);
        ok(Math.abs(rms / (sigma / Math.sqrt(n)) - 1) < 0.12, `${key} n=${n}: rms error ${rms} vs σ/√n ${sigma / Math.sqrt(n)}`);
    }
}
ok(close(P.bandAt(1.7078, 400), P.bandAt(1.7078, 100) / 2), 'band halves at 4n');

const steps = P.STEPS;
const records = walkSteps('law-of-large-numbers', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    const { sigma } = P.momentsOf(P.SOURCES[s.source]);
    if (s.question === 'band') {
        ok(answer === `±${(Math.round(P.bandAt(sigma, s.target) * 100) / 100)}`, `${where}: band ${answer}`);
        ok(next.n === s.target, `${where}: next step is not at n = ${s.target}`);
    } else if (s.question === 'sixes') {
        ok(answer === `about ${Math.round(s.target / 6)}`, `${where}: sixes`);
        const run = P.simulateRuns('die', s.N, 1, s.seed)[0];
        const sixes = run.draws.filter(x => x === 6).length;
        ok(Math.abs(sixes - s.target / 6) < 4 * Math.sqrt(s.target * (1 / 6) * (5 / 6)), `${where}: the seeded run has ${sixes} sixes`);
        ok(next.explanation.includes(String(sixes)), `${where}: next explanation does not quote the real count`);
    } else if (s.question === 'quadruple') {
        ok(answer === '8,000' && close(P.bandAt(sigma, 8000), P.bandAt(sigma, 2000) / 2), `${where}: quadruple`);
    } else {
        ok(answer === 'Still 1/2', `${where}: fallacy`);
    }
    ok(next.explanation.toLowerCase().includes(answer.replace('±', '').replace('about ', '').toLowerCase()), `${where}: next explanation quotes ${answer}`);
});
ok(records.length === 4, `expected 4 prompts, got ${records.length}`);
// quoted band widths
ok(steps[2].explanation.includes(`±${Math.round(P.bandAt(P.momentsOf(P.SOURCES.die).sigma, 100) * 100) / 100}`), 'band at 100 quoted correctly');
ok(steps[5].explanation.includes(`±${Math.round(P.bandAt(0.5, 2000) * 1000) / 1000}`), 'coin band at 2000 quoted correctly');
auditPrompts('law-of-large-numbers', records, ok);

const res = report();
console.log(`law-of-large-numbers: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
