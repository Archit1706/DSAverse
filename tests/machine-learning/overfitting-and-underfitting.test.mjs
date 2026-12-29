// Overfitting and Underfitting — property suite.
// Ground truth is independent of the page's QR solver: normal equations by
// Gaussian elimination with partial pivoting, Newton divided differences for
// the degree-11 interpolant, and bias/variance recomputed from the fits via
// E[p²] − E[p]² on a different grid order.
import { loadPage, counter, clean, balance } from './_slice.mjs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = process.argv[2];
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const m = await loadPage(root, 'app/machine-learning/overfitting-and-underfitting/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/polyfit.js': ['fitPolynomial', 'evalPoly', 'polyMse as mse'] },
    exports: ['makeData', 'makeSample', 'sweep', 'fitPoly', 'evalPoly', 'mse', 'coefNorm', 'biasVariance', 'bvSide', 'bvClear', 'perfectFitStudy',
        'generateSteps', 'predictFor', 'formulaFor', 'truth', 'LAMBDAS', 'BV_DEGREES', 'BV_OPTIONS', 'CLEAR_RATIO', 'MAX_DEG', 'N_TRAIN', 'N_VAL', 'NOISE', 'fe'],
});
const t = counter('overfitting-and-underfitting');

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
/** Ridge by the normal equations: (XᵀX/n + λD) c = Xᵀy/n, D = diag(0, 1, …, 1). */
function ridgeNormal(pts, d, lambda) {
    const n = pts.length;
    const M = Array.from({ length: d + 1 }, (_, i) => Array.from({ length: d + 1 }, (_, j) => pts.reduce((s, [x]) => s + x ** (i + j), 0) / n + (i === j && i > 0 ? lambda : 0)));
    const v = Array.from({ length: d + 1 }, (_, i) => pts.reduce((s, [x, y]) => s + x ** i * y, 0) / n);
    return gaussSolve(M, v);
}
/** Newton divided differences: the unique interpolant through all points. */
function newton(pts) {
    const xs = pts.map(p => p[0]), coef = pts.map(p => p[1]);
    for (let j = 1; j < xs.length; j++) for (let i = xs.length - 1; i >= j; i--) coef[i] = (coef[i] - coef[i - 1]) / (xs[i] - xs[i - j]);
    return (x) => { let v = coef[coef.length - 1]; for (let i = coef.length - 2; i >= 0; i--) v = v * (x - xs[i]) + coef[i]; return v; };
}
const predMse = (fn, pts) => pts.reduce((s, [x, y]) => s + (fn(x) - y) ** 2, 0) / pts.length;
const rel = (a, b) => Math.abs(a - b) / Math.max(1e-12, Math.abs(b));

const rng = createRng(2024);
const SEEDS = [4, ...Array.from({ length: 120 }, () => rng.int(1, 1e9))];

// 1. Data shape.
for (const seed of SEEDS) {
    for (const n of [m.N_TRAIN, 6]) {
        const { train, val } = m.makeData(seed, n);
        t.ok(train.length === n && val.length === m.N_VAL, `seed ${seed}: sizes`);
        t.ok(train[0][0] === -1 && train[n - 1][0] === 1, `seed ${seed}: ends pinned`);
        for (let i = 1; i < n; i++) t.ok(train[i][0] - train[i - 1][0] >= 2 / (n - 1) - 0.8 / (n - 1) - 0.011, () => `seed ${seed} n ${n}: gap ${train[i][0] - train[i - 1][0]}`);
        for (const [x, y] of [...train, ...val]) t.ok(x >= -1 && x <= 1 && Number.isFinite(y), `seed ${seed}: point in range`);
    }
}

// 2. Fits against the normal equations (small degrees, where they are well conditioned),
//    interpolation at degree 11, training error never rising, ridge monotonicity.
for (const seed of SEEDS) {
    const data = m.makeData(seed);
    for (const d of [0, 1, 2, 3, 4, 5]) for (const l of [0, 1e-4, 1e-2, 1]) {
        const a = m.fitPoly(data.train, d, l), b = ridgeNormal(data.train, d, l);
        const diff = Math.max(...a.map((v, i) => Math.abs(v - b[i]))) / Math.max(1, ...b.map(Math.abs));
        t.ok(diff < 1e-7, () => `seed ${seed} d ${d} λ ${l}: QR vs normal equations ${diff}`);
    }
    const c11 = m.fitPoly(data.train, m.MAX_DEG);
    const interp = newton(data.train);
    t.ok(m.mse(c11, data.train) < 1e-18, `seed ${seed}: degree 11 interpolates`);
    for (let i = 0; i <= 40; i++) { const x = -1 + i / 20; t.ok(Math.abs(m.evalPoly(c11, x) - interp(x)) < 1e-6 * Math.max(1, Math.abs(interp(x))), () => `seed ${seed}: degree 11 = Newton interpolant at ${x}`); }
    const rows = m.sweep(data);
    for (let d = 1; d <= m.MAX_DEG; d++) t.ok(rows[d].train <= rows[d - 1].train + 1e-12, () => `seed ${seed}: training MSE rose at degree ${d}`);
    const lams = [1e-8, ...m.LAMBDAS, 10];
    const fits = lams.map(l => m.fitPoly(data.train, m.MAX_DEG, l));
    for (let i = 1; i < lams.length; i++) {
        t.ok(m.coefNorm(fits[i]) <= m.coefNorm(fits[i - 1]) * (1 + 1e-9), () => `seed ${seed}: ‖c‖ grew from λ ${lams[i - 1]} to ${lams[i]}`);
        t.ok(m.mse(fits[i], data.train) >= m.mse(fits[i - 1], data.train) * (1 - 1e-9), () => `seed ${seed}: training MSE fell from λ ${lams[i - 1]} to ${lams[i]}`);
    }
    // The ridge solution minimises MSE + λ‖c‖²: no coordinate nudge improves it.
    for (const l of m.LAMBDAS) {
        const c = m.fitPoly(data.train, m.MAX_DEG, l);
        const obj = (cc) => m.mse(cc, data.train) + l * m.coefNorm(cc) ** 2;
        const base = obj(c);
        for (let k = 0; k <= m.MAX_DEG; k++) for (const h of [1e-4, -1e-4]) {
            const cc = c.slice(); cc[k] += h;
            t.ok(obj(cc) >= base - 1e-12, () => `seed ${seed} λ ${l}: nudging c${k} by ${h} lowered the objective`);
        }
    }
}

// 3. Bias and variance: the identity, and an independent recomputation.
for (const seed of SEEDS.slice(0, 40)) for (const d of m.BV_DEGREES) {
    const bv = m.biasVariance(seed, d);
    t.ok(rel(bv.miss, bv.bias2 + bv.variance) < 1e-9, `seed ${seed} d ${d}: miss = bias² + variance`);
    const grid = Array.from({ length: 41 }, (_, i) => 1 - i / 20);
    let b2 = 0, v = 0;
    for (const x of grid) {
        const p = bv.fits.map(c => m.evalPoly(c, x));
        const e1 = p.reduce((a, q) => a + q, 0) / p.length, e2 = p.reduce((a, q) => a + q * q, 0) / p.length;
        b2 += (m.evalPoly(bv.mean, x) - m.truth(x)) ** 2;
        v += e2 - e1 * e1;
        t.ok(Math.abs(m.evalPoly(bv.mean, x) - e1) < 1e-9 * Math.max(1, Math.abs(e1)), `seed ${seed} d ${d}: average fit = fit of average coefficients`);
    }
    t.ok(rel(b2 / 41, bv.bias2) < 1e-6 || Math.abs(b2 / 41 - bv.bias2) < 1e-12, () => `seed ${seed} d ${d}: bias² ${bv.bias2} vs ${b2 / 41}`);
    t.ok(rel(v / 41, bv.variance) < 1e-6 || Math.abs(v / 41 - bv.variance) < 1e-10, () => `seed ${seed} d ${d}: variance ${bv.variance} vs ${v / 41}`);
}

// 4. Steps, text and prompts.
const prompts = [];
const askedByDegree = {};
for (const seed of SEEDS) {
    const data = m.makeData(seed);
    const steps = m.generateSteps(data, seed);
    const rows = m.sweep(data);
    const best = rows.reduce((a, r) => (r.val < a.val ? r : a), rows[0]);
    t.ok(steps.every((s, i) => i === 0 || s.act >= steps[i - 1].act), `seed ${seed}: acts in order`);
    t.ok(new Set(steps.map(s => s.act)).size === 5, `seed ${seed}: all five acts`);
    const sweepSteps = steps.filter(s => s.act === 2);
    t.ok(sweepSteps.length === 12 && sweepSteps.every((s, i) => s.degree === i), `seed ${seed}: one sweep step per degree`);
    for (const s of sweepSteps) {
        const d = s.degree;
        if (d > 0 && d < m.MAX_DEG && d !== best.d && d !== 1) {
            const up = rows[d].val > rows[d - 1].val;
            t.ok(up ? /rises/.test(s.explanation) : /(falls|dips) to/.test(s.explanation.split(';')[1] ?? s.explanation), () => `seed ${seed} d ${d}: direction text "${s.explanation}"`);
        }
        if (d === best.d) t.ok(/lowest validation error/.test(s.explanation), `seed ${seed}: best degree announced`);
    }
    for (const s of steps) {
        t.ok(clean(s.explanation), () => `seed ${seed}: dirty text "${s.explanation}"`);
        t.ok(clean(m.formulaFor(s)), () => `seed ${seed}: dirty formula ${m.formulaFor(s)}`);
    }
    // Peak claim on the degree-11 coefficient step.
    const coefStep = steps.find(s => s.act === 3 && s.coefs);
    const c11 = rows[m.MAX_DEG].c;
    const peak = Math.max(...Array.from({ length: 2001 }, (_, i) => Math.abs(newton(data.train)(-1 + i / 1000))));
    const said = Number(coefStep.explanation.match(/never exceed ([\d.]+)/)[1]);
    t.ok(Math.abs(said - peak) <= 0.051 + 0.01 * peak, () => `seed ${seed}: peak said ${said}, measured ${peak}`);
    t.ok(Math.max(...c11.map(Math.abs)) > 1, `seed ${seed}: degree-11 coefficients large`);
    // Prompts.
    let sides = [0, 0];
    for (let i = 0; i < steps.length - 1; i++) {
        const p = m.predictFor(steps[i], steps[i + 1]);
        if (!p) { t.ok(!(steps[i].bvHidden), `seed ${seed}: picture-only step without prompt`); continue; }
        const next = steps[i + 1];
        t.ok(steps[i].bvHidden && next.bvAsk && next.degree === steps[i].degree, `seed ${seed}: prompt sits on the picture step`);
        t.ok(new Set(p.options).size === p.options.length, 'distinct options');
        t.ok([p.question, p.because, ...p.options].every(clean), () => `seed ${seed}: dirty prompt ${JSON.stringify(p)}`);
        // Independent: bias² and variance from the fits by E[p²] − E[p]².
        let b2 = 0, v = 0;
        for (let k = 0; k <= 40; k++) {
            const x = -1 + k / 20, ps = next.bv.fits.map(c => m.evalPoly(c, x));
            const e1 = ps.reduce((a, q) => a + q, 0) / ps.length;
            b2 += (e1 - m.truth(x)) ** 2; v += ps.reduce((a, q) => a + q * q, 0) / ps.length - e1 * e1;
        }
        const truthSide = b2 > v ? 0 : 1;
        t.ok(p.correct === truthSide, `seed ${seed}: prompt answer matches recomputed bias/variance`);
        t.ok(Math.max(b2, v) >= m.CLEAR_RATIO * Math.min(b2, v) * 0.999, `seed ${seed}: only clear cases asked`);
        t.ok(/Bias² [\d.]/.test(p.because), 'because quotes numbers');
        t.ok(!steps[i + 1].bvHidden && clean(steps[i + 1].explanation), 'next step reveals');
        sides[p.correct]++;
        askedByDegree[next.degree] = (askedByDegree[next.degree] ?? 0) + 1;
        prompts.push({ ...p, degree: next.degree });
    }
    t.ok(sides[0] === sides[1], () => `seed ${seed}: unbalanced ${sides}`);
}
const bal = balance(prompts, {
    'degree ≤ 1 → bias': (p) => (p.degree <= 1 ? 0 : 1),
    'always variance': () => 1,
});
console.log(bal.text);
console.log('asked by degree', JSON.stringify(askedByDegree));
t.ok(bal.best <= bal.chance + 10 && bal.bestLabel <= bal.chance + 10, 'fixed-button and fixed-label rates within ten points of chance');

// 5. The misconception card, recomputed with Newton interpolation and normal equations.
{
    const s = m.perfectFitStudy();
    const r = createRng(61);
    const ratios = [];
    let worst = 0;
    for (let k = 0; k < s.count; k++) {
        const data = m.makeData(r.int(1, 1e9));
        const f11 = newton(data.train), c3 = ridgeNormal(data.train, 3, 0);
        const f3 = (x) => c3.reduce((a, c, i) => a + c * x ** i, 0);
        worst = Math.max(worst, predMse(f11, data.train));
        ratios.push(predMse(f11, data.val) / predMse(f3, data.val));
    }
    ratios.sort((a, b) => a - b);
    const worse = ratios.filter(x => x > 1).length / s.count;
    t.ok(rel(ratios[s.count >> 1], s.median) < 1e-5, () => `median ratio ${s.median} vs ${ratios[s.count >> 1]}`);
    t.ok(worse === s.worse, () => `worse share ${s.worse} vs ${worse}`);
    t.ok(s.worstTrain < 1e-12 && worst < 1e-12, 'every degree-11 fit perfect on training');
    console.log(`misconception: degree 11 worse than degree 3 in ${(100 * s.worse).toFixed(1)}% of ${s.count}, median ${s.median.toFixed(1)}×, worst training MSE ${s.worstTrain.toExponential(1)}`);
}

// 6. Number formatting.
for (const v of [0, 1e-30, 4e-4, 0.00099, 0.001, 0.0123, 0.5, 9.99, 99.4, 150, 2.3e6]) t.ok(clean(m.fe(v)) && !/e\+/.test(m.fe(v)), () => `fe(${v}) = ${m.fe(v)}`);

t.done();
