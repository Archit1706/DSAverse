// What Is Machine Learning? — pure code sliced from page.js, checked against
// independent arithmetic: MSE recomputed, the closed form from Cramer's rule,
// gradient descent replayed, the parabola's normal equations, and the
// stability limit 2/λ found by actually running gradient descent.
import { loadPage, counter, clean, balance } from './_slice.mjs';
const root = process.argv[2];
const m = await loadPage(root, 'app/machine-learning/what-is-machine-learning/page.js', {
    libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/useTrainer.js': ['useTrainer'] },
    exports: ['makeData', 'generateSteps', 'predictFor', 'formulaFor', 'bestLine', 'bestParabola', 'lossOf', 'gradOf', 'criticalRate', 'START', 'GD_RATE', 'GD_SHOWN', 'DEFAULT_SEED'],
});
const { ok, done } = counter('what-is-machine-learning');

const mse = (pts, w, b) => { let s = 0; for (const [x, y] of pts) s += (w * x + b - y) * (w * x + b - y); return s / pts.length; };
function cramer(pts) {
    let n = 0, sx = 0, sxx = 0, sy = 0, sxy = 0;
    for (const [x, y] of pts) { n++; sx += x; sxx += x * x; sy += y; sxy += x * y; }
    const det = sxx * n - sx * sx;
    return { w: (sxy * n - sx * sy) / det, b: (sxx * sy - sx * sxy) / det };
}
const close = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * (1 + Math.abs(b));

const prompts = [];
let triesTotal = 0, improvedTotal = 0;
for (let trial = 0; trial < 400; trial++) {
    const seed = trial === 0 ? m.DEFAULT_SEED : 1000 + trial * 37;
    for (const shape of ['straight', 'curved']) {
        const pts = m.makeData(seed, shape);
        ok(pts.length === 12, 'twelve points');
        ok(pts.every(([x, y]) => Math.abs(x * 10 - Math.round(x * 10)) < 1e-9 && Math.abs(y * 10 - Math.round(y * 10)) < 1e-9), 'one decimal');
        ok(pts.every((p, i) => i === 0 || pts[i - 1][0] <= p[0]), 'sorted by x');
        const cf = cramer(pts), bl = m.bestLine(pts);
        ok(close(bl.w, cf.w, 1e-9) && close(bl.b, cf.b, 1e-9), `closed form ${seed}`);
        const g = m.gradOf(pts, cf.w, cf.b);
        ok(Math.abs(g.gw) < 1e-9 && Math.abs(g.gb) < 1e-9, 'gradient zero at the closed form');
        // finite-difference gradient at a random point
        const w0 = -1 + (trial % 7) * 0.3, b0 = 2 - (trial % 5) * 0.5, h = 1e-6;
        const gg = m.gradOf(pts, w0, b0);
        ok(close(gg.gw, (mse(pts, w0 + h, b0) - mse(pts, w0 - h, b0)) / (2 * h), 1e-5), 'dL/dw finite difference');
        ok(close(gg.gb, (mse(pts, w0, b0 + h) - mse(pts, w0, b0 - h)) / (2 * h), 1e-5), 'dL/db finite difference');
        // parabola: normal equations hold (residual orthogonal to 1, x, x²)
        const par = m.bestParabola(pts);
        const res = pts.map(([x, y]) => par.at(x) - y);
        for (let k = 0; k < 3; k++) ok(Math.abs(pts.reduce((s, [x], i) => s + res[i] * x ** k, 0)) < 1e-8, `parabola normal eq ${k}`);
        ok(par.loss <= mse(pts, cf.w, cf.b) + 1e-12, 'parabola never worse than the line');
        // stability limit: GD just below converges, just above diverges
        const crit = m.criticalRate(pts);
        const run = (lr) => { let w = 0.123, b = -0.77; for (let t = 0; t < 3000; t++) { const q = m.gradOf(pts, w, b); w -= lr * q.gw; b -= lr * q.gb; } return mse(pts, w, b); };
        ok(Math.abs(run(crit * 0.97) - mse(pts, cf.w, cf.b)) < 1e-6, `converges below 2/λ ${seed}`);
        ok(!(run(crit * 1.03) < 10), `diverges above 2/λ ${seed}`);
    }

    const pts = m.makeData(seed);
    const steps = m.generateSteps(pts, seed);
    for (const s of steps) {
        ok(clean(s.explanation), () => `explanation: ${s.explanation}`);
        const tex = m.formulaFor(s);
        ok(clean(tex), () => `tex: ${tex}`);
        if (s.loss !== undefined && s.line) ok(close(s.loss, mse(pts, s.line.w, s.line.b), 1e-12), 'step loss is the MSE of its line');
    }
    // the hand search
    const tries = steps.filter(s => s.act === 4 && s.move);
    ok(tries.length === 6, 'six tries');
    const seen = new Set();
    tries.forEach((t, k) => {
        triesTotal++;
        const key = `${t.guess.w},${t.guess.b}`;
        ok(!seen.has(key), `repeated guess ${key} seed ${seed}`);
        seen.add(key);
        ok(close(t.guessLoss, mse(pts, t.guess.w, t.guess.b), 1e-12), 'guess loss');
        ok(close(t.bestLoss, mse(pts, t.line.w, t.line.b), 1e-12), 'best loss is the shown line');
        ok(t.improved === (mse(pts, t.guess.w, t.guess.b) < mse(pts, t.line.w, t.line.b)), 'improved flag');
        if (t.improved) improvedTotal++;
        ok(t.move.param === 'w' ? t.guess.b === t.line.b : t.guess.w === t.line.w, 'one knob at a time');
        const after = steps[steps.indexOf(t) + 1];
        const kept = after.line;
        ok(t.improved ? (kept.w === t.guess.w && kept.b === t.guess.b) : (kept.w === t.line.w && kept.b === t.line.b), 'keep only improvements');
    });
    // gradient descent replayed independently
    const lastTry = tries[tries.length - 1];
    let best = lastTry.improved ? lastTry.guess : lastTry.line;
    let w = best.w, b = best.b;
    const shown = steps.filter(s => s.act === 5 && s.t);
    for (let t = 1; t <= m.GD_SHOWN[m.GD_SHOWN.length - 1]; t++) {
        let gw = 0, gb = 0;
        for (const [x, y] of pts) { const e = w * x + b - y; gw += 2 * e * x / pts.length; gb += 2 * e / pts.length; }
        w -= m.GD_RATE * gw; b -= m.GD_RATE * gb;
        const s = shown.find(q => q.t === t);
        if (s) ok(close(s.line.w, w, 1e-10) && close(s.line.b, b, 1e-10), `GD step ${t}`);
    }
    const cf = cramer(pts);
    const fin = shown[shown.length - 1];
    ok(Math.abs(fin.line.w - cf.w) < 2e-3 && Math.abs(fin.line.b - cf.b) < 2e-3, `GD reaches closed form seed ${seed}: ${fin.line.w} ${cf.w} ${fin.line.b} ${cf.b}`);
    ok(shown.every((s, i) => i === 0 || s.loss <= shown[i - 1].loss + 1e-12), 'GD loss never rises at this step size');

    for (let i = 0; i < steps.length - 1; i++) {
        const p = m.predictFor(steps[i], steps[i + 1]);
        if (steps[i + 1].act === 4 && steps[i + 1].move) {
            ok(p !== null, 'prompt before every try');
            if (!p) continue;
            ok(new Set(p.options).size === p.options.length, 'unique options');
            ok(clean(p.question) && clean(p.because) && p.options.every(clean), () => `prompt text ${p.question} ${p.because}`);
            const truth = mse(pts, steps[i + 1].guess.w, steps[i + 1].guess.b) < mse(pts, steps[i + 1].line.w, steps[i + 1].line.b);
            ok(p.correct === (truth ? 0 : 1), 'prompt answer = ground truth');
            ok(p.correct === (steps[i + 1].improved ? 0 : 1), 'prompt answer = next step');
            prompts.push({ ...p, tryIndex: steps[i + 1].tryIndex, param: steps[i + 1].move.param });
        } else ok(p === null, 'no prompt elsewhere');
    }
}
const bal = balance(prompts, {
    'improves when w': (p) => (p.param === 'w' ? 0 : 1),
    'improves when b': (p) => (p.param === 'b' ? 0 : 1),
    'first half improves': (p) => (p.tryIndex < 3 ? 0 : 1),
});
ok(bal.best - bal.chance < 10, `best fixed button ${bal.best}`);
done(`${bal.text}; improved ${(100 * improvedTotal / triesTotal).toFixed(1)}% of tries`);
