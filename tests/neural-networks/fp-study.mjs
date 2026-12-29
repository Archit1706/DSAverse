// Forward Pass: reproduce the rounded network, measure the far-circle claim, scan seeds and prompt balance.
import { loadPage } from './_slice.mjs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
export const RECIPE = { n: 120, noise: 0.1, dataSeed: 11, init: 7, lr: 0.05, l2: 0.002, steps: 3000 };
export async function trainRecipe(root, init = RECIPE.init) {
    const mlp = await import(pathToFileURL(path.join(root, 'lib/ml/mlp.js')).href);
    const ds = await import(pathToFileURL(path.join(root, 'lib/ml/datasets.js')).href);
    const d = ds.makeDataset('xor', { n: RECIPE.n, noise: RECIPE.noise, seed: RECIPE.dataSeed });
    const net = mlp.createMLP([2, 3, 2], { activation: 'relu', output: 'softmax', seed: init });
    const opt = mlp.createOptimizer(net, { type: 'adam', lr: RECIPE.lr });
    for (let s = 0; s < RECIPE.steps; s++) opt.step(mlp.lossAndGrads(net, d.X, d.y, { l2: RECIPE.l2 }));
    const W1 = [0, 1, 2].map(k => [net.W[0][2 * k], net.W[0][2 * k + 1]]), b1 = [...net.b[0]];
    const W2 = [0, 1].map(o => [0, 1, 2].map(k => net.W[1][3 * o + k])), b2 = [...net.b[1]];
    return { W1, b1, W2, b2, data: d, acc: mlp.accuracy(net, d.X, d.y) };
}
const sm = (z) => { const m = Math.max(...z); const e = z.map(v => Math.exp(v - m)); const s = e[0] + e[1]; return e.map(v => v / s); };
export function farShare(P, radius = 5, dirs = 360) {
    let hi = 0, sum = 0;
    for (let i = 0; i < dirs; i++) {
        const a = (2 * Math.PI * i) / dirs, x = [radius * Math.cos(a), radius * Math.sin(a)];
        const h = P.W1.map((w, k) => Math.max(0, w[0] * x[0] + w[1] * x[1] + P.b1[k]));
        const z = P.W2.map((w, o) => w[0] * h[0] + w[1] * h[1] + w[2] * h[2] + P.b2[o]);
        const top = Math.max(...sm(z)); sum += top; if (top >= 0.99) hi++;
    }
    return { share: hi / dirs, meanTop: sum / dirs };
}
export async function study(root, nets = 100) {
    const shares = []; let kept = 0;
    for (let s = 1; s <= nets; s++) { const P = await trainRecipe(root, s); if (P.acc >= 0.9) { kept++; shares.push(farShare(P).share); } }
    shares.sort((a, b) => a - b);
    const med = shares.length % 2 ? shares[shares.length >> 1] : (shares[shares.length / 2 - 1] + shares[shares.length / 2]) / 2;
    return { kept, median: med, shares };
}
if (process.argv[1].endsWith('fp-study.mjs')) {
    const root = process.argv[2];
    const P = await trainRecipe(root);
    const r1 = (v) => Math.round(v * 10) / 10;
    console.log('rounded', JSON.stringify({ W1: P.W1.map(r => r.map(r1)), b1: P.b1.map(r1), W2: P.W2.map(r => r.map(r1)), b2: P.b2.map(r1) }), 'acc', P.acc);
    const m = await loadPage(root, 'app/neural-networks/forward-pass/page.js', {
        libs: { 'lib/random.js': ['createRng', 'randomSeed'], 'lib/ml/datasets.js': ['makeDataset'] },
        exports: ['NET', 'trace', 'tourPoints', 'generateSteps', 'predictFor', 'XOR'],
    });
    console.log('page far', farShare(m.NET), 'data max |coord|', Math.max(...m.XOR.X.flat().map(Math.abs)), 'max radius', Math.max(...m.XOR.X.map(x => Math.hypot(...x))));
    const st = await study(root, 100);
    console.log('nets kept', st.kept, 'median share', st.median, 'min', st.shares[0], 'max', st.shares.at(-1));
    // default seed candidates
    for (let seed = 1; seed <= 40; seed++) {
        const pts = m.tourPoints(seed); const ts = pts.map(x => m.trace(x));
        const on = ts[0].h.filter(v => v > 0).length;
        const extreme = ts.some(t => Math.max(...t.p) > 0.9995);
        if (on >= 1 && on <= 2 && !extreme) console.log('seed', seed, JSON.stringify(pts), ts.map(t => t.h.map(v => (v > 0 ? 1 : 0)).join('')).join(' '), ts.map(t => Math.max(...t.p).toFixed(3)).join(' '));
    }
}
