// Train, Validation and Test — property suite.
// Ground truth: polynomial fits by the normal equations (Gaussian
// elimination), fold bookkeeping recounted, the peeking study replayed with
// an independent loop, classifiers and feature scores re-implemented
// naively, and the claims in the text checked against measurements.
import { loadPage, counter, clean, balance } from './_slice.mjs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = process.argv[2];
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const m = await loadPage(root, 'app/machine-learning/train-validation-and-test/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/polyfit.js': ['fitPolynomial', 'evalPoly', 'polyMse'] },
    exports: ['makeData', 'pick', 'degreeTable', 'choose', 'peekStudy', 'foldsFor', 'cvTable', 'spreadStudy', 'noiseSet', 'featureScores', 'topK',
        'centroidCorrect', 'nearestNeighbourCorrect', 'cvAccuracy', 'dealFolds', 'PIPELINES', 'runPipeline', 'clearVerdict', 'generateSteps', 'predictFor', 'formulaFor',
        'truth', 'N_POINTS', 'SIZES', 'MAX_DEG', 'NOISE', 'K_FOLDS', 'PEEK_RUNS', 'FRESH', 'NOISE_ROWS', 'NOISE_FEATURES', 'KEEP', 'NOISE_RUNS', 'ABOUT_HALF', 'CLEARLY_ABOVE', 'LEAK_OPTIONS', 'SPREAD_DEGREE'],
});
const t = counter('train-validation-and-test');

function gaussSolve(M, v) {
    const n = v.length, A = M.map((r, i) => [...r, v[i]]);
    for (let c = 0; c < n; c++) {
        let p = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
        [A[c], A[p]] = [A[p], A[c]];
        for (let r = c + 1; r < n; r++) { const k = A[r][c] / A[c][c]; for (let j = c; j <= n; j++) A[r][j] -= k * A[c][j]; }
    }
    const x = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) { let s = A[i][n]; for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j]; x[i] = s / A[i][i]; }
    return x;
}
const fitNE = (pts, d) => gaussSolve(
    Array.from({ length: d + 1 }, (_, i) => Array.from({ length: d + 1 }, (_, j) => pts.reduce((s, [x]) => s + x ** (i + j), 0))),
    Array.from({ length: d + 1 }, (_, i) => pts.reduce((s, [x, y]) => s + x ** i * y, 0)));
const ev = (c, x) => c.reduce((a, ci, i) => a + ci * x ** i, 0);
const mseNE = (c, pts) => pts.reduce((s, [x, y]) => s + (ev(c, x) - y) ** 2, 0) / pts.length;
const rel = (a, b) => Math.abs(a - b) / Math.max(1e-12, Math.abs(b));
const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const r2d = (v) => Math.round(v * 100) / 100;

const rng = createRng(77);
const SEEDS = [7, ...Array.from({ length: 60 }, () => rng.int(1, 1e9))];

// 1. Data, roles, the degree table.
for (const seed of SEEDS) {
    const data = m.makeData(seed);
    t.ok(data.points.length === m.N_POINTS, 'forty points');
    t.ok(data.points.every((p, i) => i === 0 || p[0] >= data.points[i - 1][0]), 'sorted by x');
    for (const role of ['train', 'val', 'test']) t.ok(data.roles.filter(r => r === role).length === m.SIZES[role], `seed ${seed}: ${role} size`);
    const rows = m.degreeTable(data);
    const tr = m.pick(data, 'train'), va = m.pick(data, 'val'), te = m.pick(data, 'test');
    for (const r of rows) {
        const c = fitNE(tr, r.d);
        t.ok(rel(r.train, mseNE(c, tr)) < 1e-7 && rel(r.val, mseNE(c, va)) < 1e-7 && rel(r.test, mseNE(c, te)) < 1e-7, () => `seed ${seed} d ${r.d}: MSEs vs normal equations`);
        if (r.d) t.ok(r.train <= rows[r.d - 1].train + 1e-12, `seed ${seed}: training MSE never rises`);
    }
    for (const key of ['val', 'test']) {
        const want = rows.map(r => r[key]).indexOf(Math.min(...rows.map(r => r[key])));
        t.ok(m.choose(rows, key) === want, `seed ${seed}: choose by ${key}`);
    }
}

// 2. Folds and the CV table.
for (const seed of SEEDS) for (const k of [2, 3, 5, 8, 32]) {
    const folds = m.foldsFor(seed, 32, k);
    const sizes = Array.from({ length: k }, (_, j) => folds.filter(f => f === j).length);
    t.ok(Math.max(...sizes) - Math.min(...sizes) <= 1 && sizes.reduce((a, b) => a + b, 0) === 32, () => `seed ${seed} k ${k}: fold sizes ${sizes}`);
    if (k === 5 || k === 32) {
        const data = m.makeData(seed);
        const pool = [...m.pick(data, 'train'), ...m.pick(data, 'val')].sort((a, b) => a[0] - b[0]);
        const table = m.cvTable(pool, folds, k);
        const validated = new Array(32).fill(0);
        for (let j = 0; j < k; j++) folds.forEach((f, i) => { if (f === j) validated[i]++; });
        t.ok(validated.every(v => v === 1), 'each pool point validated exactly once');
        for (const row of table.slice(0, 4)) {
            row.perFold.forEach((v, j) => {
                const tr = pool.filter((_, i) => folds[i] !== j), va = pool.filter((_, i) => folds[i] === j);
                t.ok(rel(v, mseNE(fitNE(tr, row.d), va)) < 1e-6, () => `seed ${seed} k ${k} d ${row.d} fold ${j}`);
            });
            t.ok(rel(row.mean, avg(row.perFold)) < 1e-12, 'CV mean is the fold average');
        }
    }
}

// 3. The peeking study, replayed independently.
{
    const s = m.peekStudy();
    const r = createRng(99);
    const sample = (n) => Array.from({ length: n }, () => { const x = r2d(r.next() * 2 - 1); return [x, r2d(m.truth(x) + r.normal(0, m.NOISE))]; });
    const acc = { honestReported: [], honestTrue: [], peekReported: [], peekTrue: [] };
    for (let k = 0; k < m.PEEK_RUNS; k++) {
        const data = m.makeData(r.int(1, 1e9));
        const tr = m.pick(data, 'train'), va = m.pick(data, 'val'), te = m.pick(data, 'test');
        const fits = Array.from({ length: m.MAX_DEG + 1 }, (_, d) => fitNE(tr, d));
        const vs = fits.map(c => mseNE(c, va)), ts = fits.map(c => mseNE(c, te));
        const fresh = sample(m.FRESH);
        const dv = vs.indexOf(Math.min(...vs)), dt = ts.indexOf(Math.min(...ts));
        acc.honestReported.push(ts[dv]); acc.honestTrue.push(mseNE(fits[dv], fresh));
        acc.peekReported.push(ts[dt]); acc.peekTrue.push(mseNE(fits[dt], fresh));
    }
    for (const key of Object.keys(acc)) t.ok(rel(s[key], avg(acc[key])) < 1e-6, () => `peek ${key}: ${s[key]} vs ${avg(acc[key])}`);
    t.ok(Math.abs(s.honestReported - s.honestTrue) / s.honestTrue < 0.1, 'choosing by validation: report within 10% of the truth ("fair")');
    t.ok(1 - s.peekReported / s.peekTrue > 0.15, 'choosing by test: report at least 15% optimistic');
    console.log(`peek: honest ${s.honestReported.toFixed(4)} vs ${s.honestTrue.toFixed(4)}; peek ${s.peekReported.toFixed(4)} vs ${s.peekTrue.toFixed(4)} (${(100 * (1 - s.peekReported / s.peekTrue)).toFixed(1)}% optimistic)`);
}

// 4. Spread study: the text says 5-fold is steadier on every seed.
{
    let worstRatio = 0, worstAgree = 1, closeCalls = 0;
    for (const seed of SEEDS.slice(0, 25)) {
        const data = m.makeData(seed);
        const pool = [...m.pick(data, 'train'), ...m.pick(data, 'val')].sort((a, b) => a[0] - b[0]);
        const s = m.spreadStudy(pool, seed);
        t.ok(s.cv.sd < s.single.sd, () => `seed ${seed}: CV spread ${s.cv.sd} not below single ${s.single.sd}`);
        const text = m.generateSteps(seed).find(x => x.view === 'spread').explanation;
        t.ok(s.cv.agree > s.single.agree ? /steadier answer/.test(text) : /close call/.test(text), () => `seed ${seed}: agreement text`);
        if (s.cv.agree <= s.single.agree) closeCalls++;
        worstRatio = Math.max(worstRatio, s.cv.sd / s.single.sd);
        worstAgree = Math.min(worstAgree, s.cv.agree - s.single.agree);
    }
    console.log(`spread: close-call wording on ${closeCalls} of 25 seeds; worst CV/single sd ratio ${worstRatio.toFixed(2)}, smallest agreement gain ${(100 * worstAgree).toFixed(0)} points`);
}

// 5. Leakage machinery against naive re-implementations.
{
    const r = createRng(5);
    for (let rep = 0; rep < 40; rep++) {
        const { X, y } = m.noiseSet(r, 20, 30);
        t.ok(y.filter(v => v === 1).length === 10, 'balanced labels');
        const rows = Array.from({ length: 20 }, (_, i) => i).filter(i => r.next() < 0.7);
        if (new Set(rows.map(i => y[i])).size < 2) continue;
        const sc = m.featureScores(X, y, rows);
        for (let j = 0; j < 30; j++) {
            const g1 = rows.filter(i => y[i] === 1).map(i => X[i][j]), g0 = rows.filter(i => y[i] === 0).map(i => X[i][j]);
            t.ok(Math.abs(sc[j] - Math.abs(avg(g1) - avg(g0))) < 1e-12, 'feature score = |mean difference|');
        }
        const top = m.topK(sc, 5);
        const sorted = [...sc].sort((a, b) => b - a);
        t.ok(top.length === 5 && top.every(j => sc[j] >= sorted[4]), 'topK picks the five largest');
        const feats = top, train = rows, test = Array.from({ length: 20 }, (_, i) => i).filter(i => !rows.includes(i));
        // Naive nearest centroid and 1-NN.
        const cen = [0, 1].map(k => feats.map(j => avg(train.filter(i => y[i] === k).map(i => X[i][j]))));
        const dist = (a, b) => a.reduce((s, v, q) => s + (v - b[q]) ** 2, 0);
        const centroidRight = test.filter(i => { const v = feats.map(j => X[i][j]); return (dist(v, cen[1]) < dist(v, cen[0]) ? 1 : 0) === y[i]; }).length;
        t.ok(m.centroidCorrect(X, y, train, test, feats) === centroidRight, 'nearest centroid');
        const nnRight = test.filter(i => { const v = feats.map(j => X[i][j]); let best = Infinity, lab = 0; for (const tt of train) { const d = dist(v, feats.map(j => X[tt][j])); if (d < best) { best = d; lab = y[tt]; } } return lab === y[i]; }).length;
        t.ok(m.nearestNeighbourCorrect(X, y, train, test, feats) === nnRight, '1-nearest neighbour');
    }
    // cvAccuracy scores every row once.
    const { X, y } = m.noiseSet(r, 40, 20);
    const folds = m.dealFolds(r, 40, 5);
    let seen = 0;
    const acc = m.cvAccuracy(X, y, folds, 5, () => [0, 1, 2], (XX, yy, train, test) => { seen += test.length; t.ok(train.every(i => !test.includes(i)), 'train and test disjoint'); return test.length; });
    t.ok(seen === 40 && acc === 1, 'cvAccuracy tests each row exactly once');
}

// 6. Pipelines: honest ones are chance in expectation; leaky ones clearly above.
{
    for (const p of m.PIPELINES) {
        const big = m.runPipeline(p.id, 31337, 600);
        const se = Math.sqrt(big.accs.reduce((s, a) => s + (a - big.mean) ** 2, 0) / (big.accs.length - 1) / big.accs.length);
        if (p.leaky) t.ok(big.mean > 0.6, () => `${p.id}: leaky mean ${big.mean}`);
        else t.ok(Math.abs(big.mean - 0.5) < 4 * se + 0.005, () => `${p.id}: honest mean ${big.mean} ± ${se}`);
        console.log(`pipeline ${p.id.padEnd(16)} ${p.leaky ? 'leaky ' : 'honest'} mean ${(100 * big.mean).toFixed(1)}% ± ${(100 * se).toFixed(1)} over 600 runs`);
        t.ok(p.leaky === (p.leakBox !== undefined), `${p.id}: leaky pipelines name their leaking box`);
    }
}

// 7. Tours: steps, text, prompts.
const prompts = [];
let skipped = 0;
for (const seed of SEEDS) {
    const steps = m.generateSteps(seed);
    t.ok(steps.every((s, i) => i === 0 || s.act >= steps[i - 1].act) && new Set(steps.map(s => s.act)).size === 6, `seed ${seed}: six acts in order`);
    for (const s of steps) {
        t.ok(clean(s.explanation), () => `seed ${seed}: dirty "${s.explanation}"`);
        t.ok(clean(m.formulaFor(s)), () => `seed ${seed}: dirty formula ${m.formulaFor(s)}`);
    }
    const foldSteps = steps.filter(s => s.view === 'folds');
    t.ok(foldSteps.length === m.K_FOLDS && foldSteps.every((s, j) => s.round === j), 'one step per round');
    const pipeSteps = steps.filter(s => s.view === 'pipeline');
    t.ok(pipeSteps.length === 2 * m.PIPELINES.length, 'two steps per pipeline');
    for (const s of pipeSteps.filter(x => x.revealed)) {
        t.ok(s.explanation.includes(`${Math.round(s.result.mean * 100)}%`), 'explanation quotes the measured mean');
        t.ok(s.result.accs.length === m.NOISE_RUNS, 'run count');
        if (!m.clearVerdict(s.pipe, s.result)) skipped++;
    }
    const sides = [0, 0];
    for (let i = 0; i < steps.length - 1; i++) {
        const p = m.predictFor(steps[i], steps[i + 1]);
        if (!p) continue;
        const next = steps[i + 1];
        t.ok(steps[i].view === 'pipeline' && !steps[i].revealed && next.revealed && next.pipe.id === steps[i].pipe.id, 'prompt on the picture step, revealed next');
        t.ok(p.correct === (next.result.mean >= m.CLEARLY_ABOVE ? 1 : next.result.mean <= m.ABOUT_HALF ? 0 : -1), () => `seed ${seed}: answer ${p.correct} for mean ${next.result.mean}`);
        t.ok(p.correct === (next.pipe.leaky ? 1 : 0), 'answer matches the pipeline');
        t.ok(new Set(p.options).size === p.options.length && [p.question, p.because, ...p.options].every(clean), 'prompt text');
        sides[p.correct]++;
        prompts.push({ ...p, pipe: next.pipe, order: sides[0] + sides[1] });
    }
    t.ok(sides[0] === sides[1] && sides[0] >= 2, () => `seed ${seed}: asked ${sides}`);
}
const splitLate = (p) => p.pipe.boxes.findIndex(b => /Split/.test(b)) >= 2 ? 1 : 0;
console.log(balance(prompts, {
    'split comes late → leaky': splitLate,
    'mentions "all" → leaky': (p) => (/\ball\b/.test(p.pipe.name) ? 1 : 0),
    'mentions "labels" → leaky': (p) => (/label/.test(p.pipe.name) ? 1 : 0),
    'says "then cross-validate" → leaky': (p) => (/then cross-validate/.test(p.pipe.name) ? 1 : 0),
    'first half of the tour → leaky': (p) => (p.order <= 3 ? 1 : 0),
}).text);
console.log(`pipelines left unasked because their mean was not clearly on one side: ${skipped} of ${SEEDS.length * m.PIPELINES.length}`);
{
    const b = balance(prompts);
    t.ok(b.best <= b.chance + 10 && b.bestLabel <= b.chance + 10, 'fixed button and label within ten points of chance');
}

// 8. The misconception card.
{
    const a = m.runPipeline('select-all', 2024, 100), b = m.runPipeline('select-inside', 2024, 100);
    t.ok(a.mean > 0.75 && Math.abs(b.mean - 0.5) < 0.05, 'misconception numbers');
    console.log(`misconception: leaky selection ${(100 * a.mean).toFixed(1)}%, in-fold selection ${(100 * b.mean).toFixed(1)}% (100 runs each)`);
}

t.done();
