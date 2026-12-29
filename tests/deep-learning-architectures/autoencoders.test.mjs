// autoencoders/page.js: the pictures recomputed from their formula, the
// decoder half against the library's forward pass, every measured number on
// the page re-measured (including the 1-number net and PCA constants, from
// lib/ml/pca.js), the tour's text against those numbers, and the code-map
// prompts: answerable from the thumbnails, blind strategies at chance.
import { slicePage, iconsIn, href, checker, tally, root } from '../lib/harness.mjs';
import fs from 'node:fs';
import path from 'node:path';
const PAGE = 'app/deep-learning-architectures/autoencoders/page.js';
const M = await slicePage(PAGE, {
    imports: [
        `import { createMLP, forward, lossAndGrads, createOptimizer, cloneMLP } from ${href('lib/ml/mlp.js')};`,
        `import { createRng } from ${href('lib/random.js')};`,
    ],
    icons: iconsIn(PAGE),
    exports: ['S', 'CENTRES', 'IMAGES', 'MEAN_MSE', 'NARROW_MSE', 'PCA_MSE', 'PARAMS', 'TRAIN', 'createRun', 'trainStep', 'encodeAll', 'decode',
        'reconError', 'createTourJob', 'REFS', 'PRESETS', 'querySets', 'ACTS', 'generateSteps', 'predictFor', 'formulaFor', 'nearestImage', 'MIX_PAIRS', 'SPOT'],
});
const MLP = await import(JSON.parse(href('lib/ml/mlp.js')));
const { pca } = await import(JSON.parse(href('lib/ml/pca.js')));
const { createRng } = await import(JSON.parse(href('lib/random.js')));
const T = checker('autoencoders');
const { ok, clean } = T;
const close = (a, b, tol) => Math.abs(a - b) <= tol;
const mse = (a, b) => a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0) / a.length;
const d2 = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

// the pictures, from the formula
{
    const r = createRng(4);
    M.CENTRES.forEach((c, i) => {
        const cx = 1.5 + 8 * r.next(), cy = 1.5 + 8 * r.next();
        ok(c[0] === cx && c[1] === cy && cx >= 1.5 && cx <= 9.5, 'centres');
        for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) ok(close(M.IMAGES[i][y * 12 + x], Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * 1.69)), 1e-15), 'pixel');
    });
    const avg = Array.from({ length: 144 }, (_, k) => M.IMAGES.reduce((a, im) => a + im[k], 0) / 400);
    ok(close(M.MEAN_MSE, M.IMAGES.reduce((a, im) => a + mse(im, avg), 0) / 400, 1e-15), 'mean-image error');
    ok(M.PARAMS === 9554, 'parameter count 9554');
}

// train the tour's network
const job = M.createTourJob();
let slices = 0;
while (!job.advance(50)) slices++;
const info = job.result();
ok(info.net.W.reduce((a, w) => a + w.length, 0) + info.net.b.reduce((a, b) => a + b.length, 0) === M.PARAMS, 'trained net has PARAMS numbers');
// the job trained exactly TRAIN.steps steps in order: same as one uninterrupted run
{
    const run = M.createRun(2);
    for (let s = 0; s < M.TRAIN.steps; s++) M.trainStep(run);
    ok(run.net.W.every((w, l) => w.every((v, k) => v === info.net.W[l][k])), 'sliced training = straight training');
    const r100 = M.createRun(2);
    for (let s = 0; s < 100; s++) M.trainStep(r100);
    ok(r100.net.W.every((w, l) => w.every((v, k) => v === info.snaps[100].W[l][k])), 'snapshot at 100 steps');
    ok(M.createRun(2).net.W.every((w, l) => w.every((v, k) => v === info.snaps[0].W[l][k])), 'snapshot at 0 steps');
}
// decoder half and codes against the library forward pass
{
    const { A } = MLP.forward(info.net, M.IMAGES);
    let worst = 0;
    M.IMAGES.forEach((_, i) => {
        ok(info.codes[i][0] === A[2][2 * i] && info.codes[i][1] === A[2][2 * i + 1], 'codes');
        const out = M.decode(info.net, info.codes[i]);
        for (let k = 0; k < 144; k++) worst = Math.max(worst, Math.abs(out[k] - A[4][i * 144 + k]));
    });
    ok(worst < 1e-12, `decoder half = forward pass (worst ${worst})`);
    const e = M.IMAGES.reduce((a, im, i) => a + mse(im, Array.from(A[4].slice(i * 144, i * 144 + 144))), 0) / 400;
    ok(close(e, info.mse, 1e-12), 'reconstruction error');
    console.log(`two-number code: error ${e.toFixed(5)}; average picture ${M.MEAN_MSE.toFixed(5)} (${(M.MEAN_MSE / e).toFixed(1)}x); training slices ${slices}`);
}
// neighbours and the halfway numbers, brute force
{
    let nn = 0;
    for (let i = 0; i < 400; i++) {
        let best = -1, bd = Infinity;
        for (let j = 0; j < 400; j++) if (j !== i) { const d = d2(info.codes[i], info.codes[j]); if (d < bd) { bd = d; best = j; } }
        nn += d2(M.CENTRES[i], M.CENTRES[best]);
    }
    ok(close(nn / 400, info.nnMean, 1e-12), 'nearest-code neighbour distance');
    ok(info.nnMean < info.pairMean / 4, `code neighbours are blob neighbours: ${info.nnMean.toFixed(2)} vs ${info.pairMean.toFixed(2)}`);
    let pm = 0, lm = 0, pp = 0, lp = 0;
    for (const [i, j] of M.MIX_PAIRS) {
        ok(d2(M.CENTRES[i], M.CENTRES[j]) >= 5, 'pairs at least 5 apart');
        const c = [(M.CENTRES[i][0] + M.CENTRES[j][0]) / 2, (M.CENTRES[i][1] + M.CENTRES[j][1]) / 2];
        const mid = Array.from({ length: 144 }, (_, k) => Math.exp(-((k % 12 - c[0]) ** 2 + (Math.floor(k / 12) - c[1]) ** 2) / 3.38));
        const pix = M.IMAGES[i].map((v, k) => (v + M.IMAGES[j][k]) / 2);
        const { A } = MLP.forward(info.net, [M.IMAGES[i], M.IMAGES[j]]);
        const z = [(A[2][0] + A[2][2]) / 2, (A[2][1] + A[2][3]) / 2];
        const lat = M.decode(info.net, z);
        pm += mse(pix, mid); lm += mse(lat, mid); pp += Math.max(...pix); lp += Math.max(...lat);
    }
    const n = M.MIX_PAIRS.length;
    ok(info.mix.n === n && close(pm / n, info.mix.pixMse, 1e-12) && close(lm / n, info.mix.latMse, 1e-12) && close(pp / n, info.mix.pixPeak, 1e-12) && close(lp / n, info.mix.latPeak, 1e-12), 'halfway numbers');
    ok(info.mix.latMse < info.mix.pixMse / 3 && info.mix.latPeak > info.mix.pixPeak + 0.15, 'codes beat pixels halfway');
    console.log(`halfway over ${n} pairs: pixels ${(pm / n).toFixed(4)} peak ${(pp / n).toFixed(2)}; codes ${(lm / n).toFixed(4)} peak ${(lp / n).toFixed(2)}; neighbours ${info.nnMean.toFixed(2)} vs random ${info.pairMean.toFixed(2)}`);
}
// the constants: one-number net and PCA
{
    const run = M.createRun(1);
    for (let s = 0; s < M.TRAIN.steps; s++) M.trainStep(run);
    const e1 = M.reconError(run.net);
    ok(close(e1, M.NARROW_MSE, 5e-5) && e1.toFixed(4) === M.NARROW_MSE.toFixed(4), `one-number error ${e1.toFixed(5)} vs constant ${M.NARROW_MSE}`);
    for (const k of [2, 8]) {
        const P = pca(M.IMAGES, k);
        const e = M.IMAGES.reduce((a, x, i) => a + mse(x, P.mean.map((m, j) => m + P.components.reduce((s, v, c) => s + v[j] * P.projected[i][c], 0))), 0) / 400;
        ok(close(e, M.PCA_MSE[k], 5e-6) && e.toFixed(4) === M.PCA_MSE[k].toFixed(4), `PCA ${k}: ${e.toFixed(5)} vs ${M.PCA_MSE[k]}`);
    }
    const ratio = M.NARROW_MSE / info.mse;
    ok(ratio > 3.5 && ratio < 4.5, `quiz says about four times worse: ${ratio.toFixed(2)}`);
    ok(M.PCA_MSE[2] > M.NARROW_MSE && M.NARROW_MSE < M.MEAN_MSE && M.PCA_MSE[8] < 1.5 * info.mse && M.PCA_MSE[8] > info.mse, 'narrow-act claims');
    console.log(`one number ${e1.toFixed(5)} (${ratio.toFixed(2)}x two numbers)`);
}

// the tour
const shippedButtons = [0, 0, 0, 0];
for (let p = 0; p < M.PRESETS.length; p++) {
    const steps = M.generateSteps(info, p);
    ok(M.ACTS.every(a => steps.some(s => s.act === a.id)), 'every act has a step');
    for (const s of steps) {
        ok(clean(s.explanation) && s.explanation.length > 60 && !/\\[a-z]/.test(s.explanation), () => `explanation ${s.kind}: ${s.explanation}`);
        const f = M.formulaFor(s);
        ok(f === null || (clean(f) && !f.includes('NaN')), 'formula');
        if (s.kind === 'snap') ok(s.explanation.includes(s.mse < M.MEAN_MSE ? 'better than the average picture' : 'no better yet'), 'snap text matches its number');
        if (s.kind === 'pixelMix') ok(Math.max(...s.mix) < 0.65, `preset ${p}: the pixel average really is two faint blobs (${Math.max(...s.mix).toFixed(2)})`);
        if (s.kind === 'codeMix') ok(Math.max(...s.mix) > 0.6 && mse(s.mix, s.mid) < mse(steps.find(t => t.kind === 'pixelMix').mix, s.mid) / 2, `preset ${p}: one blob in between`);
    }
    const a = M.nearestImage(M.PRESETS[p].a), b = M.nearestImage(M.PRESETS[p].b);
    ok(a !== b && d2(M.CENTRES[a], M.CENTRES[b]) >= 5, 'presets are far apart');
    ok(steps.filter(s => s.kind === 'ask').length === 4, '4 prompts per preset');
    for (let i = 0; i < steps.length; i++) {
        const pr = M.predictFor(steps[i], steps[i + 1]);
        if (!pr) continue;
        const s = steps[i], nx = steps[i + 1];
        ok(pr.options.length === 4 && new Set(pr.options).size === 4 && clean(pr.question) && clean(pr.because), 'prompt shape');
        ok(s.cands[pr.correct] === s.query && nx.query === s.query && pr.correct === M.PRESETS[p].order[s.k], 'answer is the query picture');
        ok(s.cands.every((c, j) => j === 0 || info.codes[c][0] >= info.codes[s.cands[j - 1]][0]), 'spots ordered left to right');
        ok(s.cands.every((c, j) => !M.REFS.includes(c) && s.cands.every((e, k) => k === j || d2(M.CENTRES[c], M.CENTRES[e]) >= 3)), 'four distinct pictures, none a thumbnail');
        const refOf = (c) => M.REFS.reduce((best, r) => (d2(M.CENTRES[r], M.CENTRES[c]) < d2(M.CENTRES[best], M.CENTRES[c]) ? r : best), M.REFS[0]);
        ok(s.cands.every(c => d2(M.CENTRES[c], M.CENTRES[refOf(c)]) <= 1.5) && new Set(s.cands.map(refOf)).size === 4, 'each ring by a different thumbnail');
        ok(!s.explanation.includes('Spot') && !/\(−?\d\.\d{3}/.test(s.explanation), 'the ask step does not give the answer away');
        shippedButtons[pr.correct]++;
    }
}
console.log(`shipped answers per spot: ${shippedButtons.join('/')}`);
ok(shippedButtons.every(v => v === 4), 'shipped answers spread evenly');

// prompts over many random sets: answerable from the thumbnails, blind strategies at chance
{
    const tl = tally(4);
    const r = createRng(2024);
    let oracle = 0, n = 0;
    const refCodes = M.REFS.map(i => info.codes[i]);
    const centroid = [0, 1].map(u => info.codes.reduce((a, z) => a + z[u], 0) / 400);
    for (let t = 0; t < 1500; t++) {
        const [set] = M.querySets(0, 1, r);
        const cands = [...set].sort((i, j) => info.codes[i][0] - info.codes[j][0]);
        const answer = r.int(0, 3), query = cands[answer];
        n++;
        // the intended reading: the thumbnail that looks most like the picture, then the spot nearest it
        let bi = 0;
        M.REFS.forEach((ri, k) => { if (mse(M.IMAGES[ri], M.IMAGES[query]) < mse(M.IMAGES[M.REFS[bi]], M.IMAGES[query])) bi = k; });
        const pick = (score) => { let b = 0; cands.forEach((c, j) => { if (score(c) < score(cands[b])) b = j; }); return b; };
        if (pick(c => d2(info.codes[c], refCodes[bi])) === answer) oracle++;
        tl.add(answer, {
            mostCentral: pick(c => d2(info.codes[c], centroid)),
            leastCentral: pick(c => -d2(info.codes[c], centroid)),
            nearestAnyThumbnail: pick(c => Math.min(...refCodes.map(z => d2(info.codes[c], z)))),
            farthestFromThumbnails: pick(c => -Math.min(...refCodes.map(z => d2(info.codes[c], z)))),
            highest: pick(c => -info.codes[c][1]),
            lowest: pick(c => info.codes[c][1]),
        });
    }
    console.log(`reading the map (nearest-looking thumbnail, then nearest spot): ${(100 * oracle / n).toFixed(1)}% of ${n}`);
    ok(oracle / n >= 0.9, 'answerable from what is on screen');
    const rep = tl.report('code-map prompts, random sets');
    ok(rep.best <= 35, 'best fixed spot');
    for (const [k, v] of Object.entries(rep.strategies)) ok(v <= 35, `strategy ${k} ${v.toFixed(1)}%`);
}

{
    const src = fs.readFileSync(path.join(root, PAGE), 'utf8');
    const quiz = src.slice(src.indexOf('const quizQuestions'), src.indexOf('const codeExample'));
    ok((quiz.match(/correct: \d/g) ?? []).length === 3 && !/\\[a-zA-Z]/.test(quiz), 'three plain-Unicode quiz questions');
    ok(src.includes('# 9554'), 'snippet parameter count');
}
T.done('autoencoder');
