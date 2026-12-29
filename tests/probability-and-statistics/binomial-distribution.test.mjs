import { loadPure, checkPageShape, makeChecker, enumProduct, binomBig, close, walkSteps, auditPrompts } from './harness.mjs';

const FILE = 'app/probability-and-statistics/binomial-distribution/page.js';
const { ok, report } = makeChecker('binomial-distribution');
const P = loadPure(FILE, ['binom', 'pmf', 'simulate', 'rightsOf', 'modeOf', 'STEPS', 'predictFor', 'SEED', 'SEED_TILT']);
checkPageShape('binomial-distribution', FILE, ok);

// pmf against enumerating every path with its probability
for (let n = 1; n <= 10; n++) for (const p of [0.1, 0.3, 0.5, 0.75]) {
    const paths = enumProduct(Array(n).fill(2));
    const byK = new Array(n + 1).fill(0);
    for (const path of paths) { const k = path.reduce((a, b) => a + b, 0); byK[k] += p ** k * (1 - p) ** (n - k); }
    for (let k = 0; k <= n; k++) {
        ok(close(P.pmf(n, p, k), byK[k], 1e-10), `pmf(${n},${p},${k})`);
        ok(BigInt(P.binom(n, k)) === binomBig(n, k), 'binom');
    }
    ok(close(byK.reduce((a, b) => a + b, 0), 1, 1e-12), 'pmf sums to 1');
    // mode against a brute argmax
    ok(byK[P.modeOf(n, p)] >= Math.max(...byK) - 1e-12, `mode n=${n} p=${p}`);
}
// the simulation: reproducible, prefix-consistent, bins = rights, and within statistical tolerance of the exact pmf
for (const [n, p, seed] of [[8, 0.5, 7], [8, 0.3, 11], [12, 0.5, 3], [5, 0.8, 99], [10, 0.15, 2024]]) {
    const N = 20000;
    const a = P.simulate(n, p, N, seed), b = P.simulate(n, p, 1000, seed);
    ok(JSON.stringify(a.paths.slice(0, 1000)) === JSON.stringify(b.paths), `prefix consistency ${n},${p},${seed}`);
    ok(a.bins.reduce((x, y) => x + y, 0) === N, 'bins add to N');
    const recount = new Array(n + 1).fill(0); a.paths.forEach(path => recount[P.rightsOf(path)]++);
    ok(JSON.stringify(recount) === JSON.stringify(a.bins), 'bins count rights');
    // each bin within 4.5 standard errors of N·pmf (a fixed-seed check, so it is deterministic)
    for (let k = 0; k <= n; k++) {
        const e = N * P.pmf(n, p, k), sd = Math.sqrt(N * P.pmf(n, p, k) * (1 - P.pmf(n, p, k)));
        ok(Math.abs(a.bins[k] - e) <= 4.5 * sd + 1, `bin ${k} (${n},${p}): ${a.bins[k]} vs ${e.toFixed(1)}`);
    }
    // sample mean and variance near np and np(1 − p)
    const ks = a.paths.map(P.rightsOf);
    const m = ks.reduce((x, y) => x + y, 0) / N, v = ks.reduce((x, y) => x + (y - m) ** 2, 0) / N;
    ok(Math.abs(m - n * p) < 4.5 * Math.sqrt((n * p * (1 - p)) / N), `mean ${m} vs ${n * p}`);
    ok(Math.abs(v - n * p * (1 - p)) < 0.06 * n * p * (1 - p) + 0.01, `variance ${v} vs ${n * p * (1 - p)}`);
}

const steps = P.STEPS;
const records = walkSteps('binomial-distribution', steps, P.predictFor, ok, (s, next, p, where) => {
    const answer = p.options[p.correct];
    if (s.question === 'bin') {
        const path = P.simulate(s.n, s.p, 1, s.seed).paths[0];
        const rights = path.filter(x => x === 1).length;
        ok(answer === `bin ${rights}`, `${where}: bin ${answer} vs ${rights}`);
        // the next step drops the same ball into that bin
        const sim = P.simulate(next.n, next.p, next.count, next.seed);
        ok(next.count === 1 && sim.bins[rights] === 1 && !next.inFlight, `${where}: next step lands the ball in bin ${rights}`);
        ok(p.options.every(o => /^bin \d+$/.test(o) && Number(o.slice(4)) <= s.n), `${where}: option out of range`);
    } else if (s.question === 'paths') {
        ok(answer === String(enumProduct(Array(s.n).fill(2)).filter(t => t.reduce((x, y) => x + y, 0) === s.k).length), `${where}: paths`);
    } else if (s.question === 'expected') {
        ok(Number(answer) === Math.round(s.total * Number(binomBig(s.n, s.k)) / 2 ** s.n), `${where}: expected`);
        // and the 1000-ball step is close to it
        const sim = P.simulate(next.n, next.p, next.count, next.seed);
        ok(Math.abs(sim.bins[s.k] - Number(answer)) < 4.5 * Math.sqrt(Number(answer)), `${where}: the shown pile is far from ${answer}`);
    } else {
        const ks = Array.from({ length: s.n + 1 }, (_, k) => Number(binomBig(s.n, k)) * s.p ** k * (1 - s.p) ** (s.n - k));
        ok(answer === `bin ${ks.indexOf(Math.max(...ks))}`, `${where}: mode`);
        const sim = P.simulate(next.n, next.p, next.count, next.seed);
        ok(sim.bins.indexOf(Math.max(...sim.bins)) === ks.indexOf(Math.max(...ks)), `${where}: the shown pile does not peak there`);
    }
    ok(next.explanation.includes(answer.replace('bin ', '')), `${where}: next explanation quotes ${answer}`);
});
ok(records.length === 4, `expected 4 prompts, got ${records.length}`);
auditPrompts('binomial-distribution', records, ok);

const res = report();
console.log(`binomial-distribution: ${res.checks} checks, ${res.failures} failures, ${steps.length} steps`);
export default res;
