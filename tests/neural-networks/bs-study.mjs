// How Networks Bend Space: the training recipes behind the page's three networks, and the ring study.
import { pathToFileURL } from 'node:url';
import path from 'node:path';
export const MOONS_RECIPE = { kind: 'moons', n: 160, noise: 0.08, dataSeed: 5, sizes: [2, 2, 2, 1], init: 16, lr: 0.02, steps: 700, decimals: 1 };
export const RING2_RECIPE = { kind: 'circles', n: 160, noise: 0.08, dataSeed: 5, sizes: [2, 2, 2, 2, 1], init: 17, lr: 0.03, steps: 4000, decimals: 2 };
export const RING3_RECIPE = { kind: 'circles', n: 160, noise: 0.08, dataSeed: 5, sizes: [2, 3, 1], init: 1, lr: 0.03, steps: 4000, decimals: 2 };
export async function libs(root) {
    const mlp = await import(pathToFileURL(path.join(root, 'lib/ml/mlp.js')).href);
    const ds = await import(pathToFileURL(path.join(root, 'lib/ml/datasets.js')).href);
    return { mlp, ds };
}
export function train({ mlp, ds }, R, init = R.init, sizes = R.sizes) {
    const d = ds.makeDataset(R.kind, { n: R.n, noise: R.noise, seed: R.dataSeed });
    const net = mlp.createMLP(sizes, { activation: 'tanh', output: 'sigmoid', seed: init });
    const opt = mlp.createOptimizer(net, { type: 'adam', lr: R.lr });
    for (let s = 0; s < R.steps; s++) opt.step(mlp.lossAndGrads(net, d.X, d.y));
    const k = 10 ** R.decimals;
    const r = mlp.cloneMLP(net);
    r.W = r.W.map(w => w.map(v => Math.round(v * k) / k)); r.b = r.b.map(w => w.map(v => Math.round(v * k) / k));
    return { net, rounded: r, d };
}
/** Rows of a flat [out*in] weight array. */
export const rows = (w, out, inp) => Array.from({ length: out }, (_, o) => Array.from(w.slice(o * inp, o * inp + inp)));
export function trueCircles(per = 720) {
    const X = [], y = [];
    for (let i = 0; i < per; i++) { const t = 2 * Math.PI * i / per; X.push([0.35 * Math.cos(t), 0.35 * Math.sin(t)]); y.push(0); X.push([0.85 * Math.cos(t), 0.85 * Math.sin(t)]); y.push(1); }
    return { X, y };
}
export function ringStudy(L, { seeds = 20 } = {}) {
    const { X, y } = trueCircles();
    const out = {};
    const arch = { 'w2-d1': [2, 2, 1], 'w2-d2': [2, 2, 2, 1], 'w2-d3': [2, 2, 2, 2, 1], 'w2-d4': [2, 2, 2, 2, 2, 1], 'w3-d1': [2, 3, 1] };
    for (const [name, sizes] of Object.entries(arch)) {
        out[name] = [];
        for (let s = 1; s <= seeds; s++) { const r = train(L, { ...RING2_RECIPE, decimals: 6 }, s, sizes); out[name].push({ train: L.mlp.accuracy(r.net, r.d.X, r.d.y), truth: L.mlp.accuracy(r.net, X, y) }); }
    }
    return out;
}
if (process.argv[1].endsWith('bs-study.mjs')) {
    const L = await libs(process.argv[2]);
    const { X, y } = trueCircles();
    for (const R of [MOONS_RECIPE, RING2_RECIPE, RING3_RECIPE]) {
        const r = train(L, R);
        const W = r.rounded.W.map((w, l) => rows(w, R.sizes[l + 1], R.sizes[l]));
        console.log(R.kind, R.sizes.join('-'), 'acc', L.mlp.accuracy(r.net, r.d.X, r.d.y), 'rounded', L.mlp.accuracy(r.rounded, r.d.X, r.d.y),
            R.kind === 'circles' ? `truth ${L.mlp.accuracy(r.rounded, X, y)}` : '');
        console.log(' W', JSON.stringify(W), '\n b', JSON.stringify(r.rounded.b.map(v => Array.from(v))));
    }
    if (process.argv[3] === 'study') {
        const st = ringStudy(L);
        for (const [k, v] of Object.entries(st)) {
            const t = v.map(e => e.truth).sort((a, b) => a - b);
            console.log(k, 'train100', v.filter(e => e.train === 1).length, 'truth100', v.filter(e => e.truth === 1).length, 'max', t[t.length - 1].toFixed(4), 'median', ((t[9] + t[10]) / 2).toFixed(4));
        }
    }
}
