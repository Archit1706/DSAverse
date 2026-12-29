// lib/ml/recurrent.js: every gradient against central finite differences,
// for all three cells, both losses, and gradient arriving at the final state.
import { href, checker } from '../lib/harness.mjs';
const R = await import(JSON.parse(href('lib/ml/recurrent.js')));
const { createRng } = await import(JSON.parse(href('lib/random.js')));
const T = checker('recurrent engine');
const { ok } = T;
const rng = createRng(11);
let worst = 0;
for (const kind of ['rnn', 'lstm', 'gru']) {
    for (const mode of ['mse', 'xent']) {
        for (let trial = 0; trial < 6; trial++) {
            const I = rng.int(1, 3), H = rng.int(1, 4), O = rng.int(1, 3), len = rng.int(1, 6);
            const net = R.createRecurrent(kind, { input: I, hidden: H, output: O, seed: rng.int(1, 1e6) });
            // randomise biases too, so every path is exercised
            for (const v of Object.values(net.p)) for (let i = 0; i < v.length; i++) v[i] += (rng.next() - 0.5) * 0.6;
            const batch = Array.from({ length: 2 }, () => {
                const xs = Array.from({ length: len }, () => Array.from({ length: I }, () => rng.next() * 2 - 1));
                const targets = xs.map(() => (rng.chance(0.3) ? null : mode === 'xent' ? rng.int(0, O - 1) : Array.from({ length: O }, () => rng.next() * 2 - 1)));
                if (targets.every(t => t === null)) targets[len - 1] = mode === 'xent' ? 0 : Array(O).fill(0.5);
                return { xs, targets };
            });
            const { grads } = R.batchLossAndGrads(net, batch, mode);
            for (const [k, v] of Object.entries(net.p)) {
                for (let i = 0; i < v.length; i++) {
                    const old = v[i], e = 1e-5;
                    v[i] = old + e; const lp = R.batchLossAndGrads(net, batch, mode).loss;
                    v[i] = old - e; const lm = R.batchLossAndGrads(net, batch, mode).loss;
                    v[i] = old;
                    const num = (lp - lm) / (2 * e);
                    const err = Math.abs(num - grads[k][i]) / Math.max(1e-6, Math.abs(num) + Math.abs(grads[k][i]));
                    worst = Math.max(worst, Math.abs(num - grads[k][i]) > 1e-7 ? err : 0);
                    ok(Math.abs(num - grads[k][i]) <= 1e-6 + 1e-5 * Math.abs(num), `${kind} ${mode} ${k}[${i}]: ${grads[k][i]} vs ${num}`);
                }
            }
        }
    }
    // gradient from outside at the final state (an encoder feeding a decoder), and into the start state
    const I = 2, H = 3;
    const net = R.createRecurrent(kind, { input: I, hidden: H, output: 1, seed: 5 });
    const xs = Array.from({ length: 4 }, () => [rng.next(), rng.next() - 0.5]);
    const h0 = [0.2, -0.3, 0.1], c0 = [0.5, -0.1, 0.3];
    const wh = [0.7, -1.2, 0.4], wc = [0.3, 0.9, -0.6];
    const f = () => { const r = R.runSequence(net, xs, { h: h0, c: c0 }); return wh.reduce((a, w, k) => a + w * r.h[k] + (kind === 'lstm' ? wc[k] * r.c[k] : 0), 0); };
    const run = R.runSequence(net, xs, { h: h0, c: c0 });
    const grads = R.zeroGrads(net);
    const { dh0, dc0 } = R.backward(net, run, xs.map(() => null), grads, { dhFinal: wh, dcFinal: kind === 'lstm' ? wc : null });
    for (const [k, v] of Object.entries(net.p)) for (let i = 0; i < v.length; i++) {
        const old = v[i]; v[i] = old + 1e-5; const a = f(); v[i] = old - 1e-5; const b = f(); v[i] = old;
        ok(Math.abs((a - b) / 2e-5 - grads[k][i]) < 1e-7, `${kind} dhFinal ${k}[${i}]`);
    }
    for (let k = 0; k < H; k++) {
        const old = h0[k]; h0[k] = old + 1e-5; const a = f(); h0[k] = old - 1e-5; const b = f(); h0[k] = old;
        ok(Math.abs((a - b) / 2e-5 - dh0[k]) < 1e-7, `${kind} dh0[${k}]`);
        if (kind === 'lstm') { const o2 = c0[k]; c0[k] = o2 + 1e-5; const a2 = f(); c0[k] = o2 - 1e-5; const b2 = f(); c0[k] = o2; ok(Math.abs((a2 - b2) / 2e-5 - dc0[k]) < 1e-7, `lstm dc0[${k}]`); }
    }
}
// forward against an independent float64 implementation of the equations
{
    const net = R.createRecurrent('gru', { input: 2, hidden: 2, output: 1, seed: 3 });
    const p = net.p, x = [0.4, -0.7], h = [0.1, 0.5];
    const run = R.runSequence(net, [x], { h });
    const sig = v => 1 / (1 + Math.exp(-v));
    for (let k = 0; k < 2; k++) {
        const lin = (W, U, b, kk) => W[kk * 2] * h[0] + W[kk * 2 + 1] * h[1] + U[kk * 2] * x[0] + U[kk * 2 + 1] * x[1] + b[kk];
        const z = sig(lin(p.Wz, p.Uz, p.bz, k)), r = sig(lin(p.Wr, p.Ur, p.br, k));
        const n = Math.tanh(p.Un[k * 2] * x[0] + p.Un[k * 2 + 1] * x[1] + p.bn[k] + r * (p.Wn[k * 2] * h[0] + p.Wn[k * 2 + 1] * h[1]));
        ok(Math.abs(run.h[k] - ((1 - z) * n + z * h[k])) < 1e-12, 'gru forward by hand');
    }
}
// clamped gates: the gate holds the constant, and gradients (with the gate as a constant) match finite differences
for (const [kind, clamp] of [['lstm', { f: 0.8 }], ['lstm', { i: 0.3, o: 1 }], ['gru', { z: 0 }], ['gru', { r: 1, z: 0.5 }]]) {
    const net = R.createRecurrent(kind, { input: 2, hidden: 3, output: 2, seed: 9 });
    for (const v of Object.values(net.p)) for (let i = 0; i < v.length; i++) v[i] += (rng.next() - 0.5) * 0.6;
    const xs = Array.from({ length: 5 }, () => [rng.next() * 2 - 1, rng.next()]);
    const run = R.runSequence(net, xs, {}, { clamp });
    for (const s of run.steps) for (const [g, val] of Object.entries(clamp)) ok(s[g].every(v => v === val) && s.clamped[g], `${kind} ${g} clamped`);
    const lossOf = () => { const r = R.runSequence(net, xs, {}, { clamp }); return R.stepLoss(r.steps[4].y, 1, 'xent').loss; };
    const grads = R.zeroGrads(net);
    R.backward(net, run, run.steps.map((s, t) => (t === 4 ? R.stepLoss(s.y, 1, 'xent').dy : null)), grads);
    for (const [k, v] of Object.entries(net.p)) for (let i = 0; i < v.length; i++) {
        const old = v[i]; v[i] = old + 1e-5; const a = lossOf(); v[i] = old - 1e-5; const b = lossOf(); v[i] = old;
        ok(Math.abs((a - b) / 2e-5 - grads[k][i]) < 1e-7, `${kind} clamp ${JSON.stringify(clamp)} ${k}[${i}]: ${grads[k][i]} vs ${(a - b) / 2e-5}`);
    }
}
// input gradients: dxAt[t] against finite differences on every input, with and without a clamp
for (const [kind, clamp] of [['rnn', null], ['lstm', null], ['gru', null], ['lstm', { f: 0.9 }], ['gru', { z: 0.5 }]]) {
    const net = R.createRecurrent(kind, { input: 2, hidden: 3, output: 2, seed: 21 });
    for (const v of Object.values(net.p)) for (let i = 0; i < v.length; i++) v[i] += (rng.next() - 0.5) * 0.6;
    const xs = Array.from({ length: 6 }, () => [rng.next() * 2 - 1, rng.next()]);
    const wy = [[0.4, -0.8], null, [1.1, 0.3], null, null, [-0.7, 0.9]];
    const lossOf = () => { const r = R.runSequence(net, xs, {}, { clamp }); return r.steps.reduce((a, st, t) => a + (wy[t] ? wy[t][0] * st.y[0] + wy[t][1] * st.y[1] : 0), 0); };
    const run = R.runSequence(net, xs, {}, { clamp });
    const { dxAt } = R.backward(net, run, wy, R.zeroGrads(net));
    ok(dxAt.length === xs.length, `${kind} dxAt length`);
    for (let t = 0; t < xs.length; t++) for (let i = 0; i < 2; i++) {
        const old = xs[t][i]; xs[t][i] = old + 1e-5; const a = lossOf(); xs[t][i] = old - 1e-5; const b = lossOf(); xs[t][i] = old;
        ok(Math.abs((a - b) / 2e-5 - dxAt[t][i]) < 1e-7, `${kind} ${JSON.stringify(clamp)} dx[${t}][${i}]: ${dxAt[t][i]} vs ${(a - b) / 2e-5}`);
    }
}
console.log('worst relative mismatch above 1e-7 absolute:', worst.toExponential(2));
T.done();
