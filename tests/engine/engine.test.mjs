// Property tests for lib/ml. Every check compares against something
// computed independently: finite differences, naive loops, brute force.
//   node engine.test.mjs <repoRoot>
import { pathToFileURL } from 'node:url';
const root = process.argv[2];
const imp = (p) => import(pathToFileURL(`${root}/${p}`).href);
const T = await imp('lib/ml/tensor.js');
const { Value, val, numericGrad } = await imp('lib/ml/autograd.js');
const M = await imp('lib/ml/mlp.js');
const D = await imp('lib/ml/datasets.js');
const B = await imp('lib/ml/bpe.js');
const S = await imp('lib/ml/stories.js');
const V = await imp('lib/ml/vectorIndex.js');
const { createRng } = await imp('lib/random.js');

let checks = 0, failures = 0;
const ok = (cond, msg) => { checks++; if (!cond) { failures++; if (failures <= 25) console.log('FAIL', msg); } };
const close = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const rng = createRng(99);
const randMat = (r, c) => T.fromRows(Array.from({ length: r }, () => Array.from({ length: c }, () => rng.normal())));

// ---- tensor ----
for (let t = 0; t < 200; t++) {
    const r = rng.int(1, 6), n = rng.int(1, 6), c = rng.int(1, 6);
    const a = randMat(r, n), b = randMat(n, c);
    const p = T.matmul(a, b);
    for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) {
        let s = 0; for (let k = 0; k < n; k++) s += T.get(a, i, k) * T.get(b, k, j);
        ok(close(T.get(p, i, j), s), `matmul ${i},${j}`);
    }
    ok(JSON.stringify(T.toRows(T.transpose(T.transpose(a)))) === JSON.stringify(T.toRows(a)), 'transpose involution');
    const xs = Array.from({ length: rng.int(1, 10) }, () => rng.normal(0, 5));
    const sm = T.softmax(xs);
    ok(close(sm.reduce((s, x) => s + x, 0), 1, 1e-12), 'softmax sums to 1');
    const shifted = T.softmax(xs.map(x => x + 123.4));
    ok(sm.every((x, i) => close(x, shifted[i], 1e-9)), 'softmax shift invariance');
    const cold = T.softmax(xs, 1e-4);
    ok(close(cold[T.argmax(xs)], 1, 1e-6) || xs.filter(x => x === Math.max(...xs)).length > 1, 'temperature → 0 gives argmax');
    const hot = T.softmax(xs, 1e6);
    ok(hot.every(x => close(x, 1 / xs.length, 1e-4)), 'temperature → ∞ gives uniform');
    const TT = rng.int(1, 8);
    const masked = T.softmaxRows(T.add(randMat(TT, TT), T.causalMask(TT)));
    for (let i = 0; i < TT; i++) {
        let s = 0;
        for (let j = 0; j < TT; j++) { s += T.get(masked, i, j); if (j > i) ok(T.get(masked, i, j) === 0, 'masked entry exactly 0'); }
        ok(close(s, 1, 1e-12), 'masked row sums to 1');
    }
    const ln = T.layerNormRows(randMat(3, 8), null, null, 0);
    for (let i = 0; i < 3; i++) {
        const rw = T.row(ln, i);
        const mean = rw.reduce((s, x) => s + x, 0) / 8;
        const v = rw.reduce((s, x) => s + (x - mean) ** 2, 0) / 8;
        ok(close(mean, 0, 1e-9) && close(v, 1, 1e-9), 'layernorm mean 0 var 1');
    }
}
let threw = false;
try { T.matmul(T.mat(2, 3), T.mat(4, 2)); } catch (e) { threw = /\[2, 3\] × \[4, 2\]/.test(e.message); }
ok(threw, 'matmul shape error names both shapes');

// ---- autograd: random expression graphs against finite differences ----
const OPS = ['add', 'mul', 'sub', 'tanh', 'sigmoid', 'exp', 'pow2', 'relu', 'div'];
function randomExpr(seed, nLeaves) {
    const r = createRng(seed);
    const plan = [];
    let count = nLeaves;
    for (let i = 0; i < 8; i++) {
        const op = r.pick(OPS);
        plan.push({ op, a: r.int(0, count - 1), b: r.int(0, count - 1) });
        count++;
    }
    const evalNum = (xs) => {
        const vals = [...xs];
        for (const { op, a, b } of plan) {
            const x = vals[a], y = vals[b];
            vals.push(op === 'add' ? x + y : op === 'mul' ? x * y : op === 'sub' ? x - y : op === 'tanh' ? Math.tanh(x)
                : op === 'sigmoid' ? 1 / (1 + Math.exp(-x)) : op === 'exp' ? Math.exp(x)
                    : op === 'pow2' ? x * x : op === 'relu' ? Math.max(0, x) : x / (1.5 + y * y));
        }
        return vals[vals.length - 1];
    };
    const evalVal = (leaves) => {
        const vals = [...leaves];
        for (const { op, a, b } of plan) {
            const x = vals[a], y = vals[b];
            vals.push(op === 'add' ? x.add(y) : op === 'mul' ? x.mul(y) : op === 'sub' ? x.sub(y) : op === 'tanh' ? x.tanh()
                : op === 'sigmoid' ? x.sigmoid() : op === 'exp' ? x.exp() : op === 'pow2' ? x.pow(2) : op === 'relu' ? x.relu()
                    : x.div(y.mul(y).add(1.5)));
        }
        return vals[vals.length - 1];
    };
    return { evalNum, evalVal };
}
let graphsChecked = 0;
for (let t = 0; t < 400; t++) {
    const n = rng.int(1, 4);
    const xs = Array.from({ length: n }, () => rng.normal(0, 0.8));
    const { evalNum, evalVal } = randomExpr(t + 1, n);
    const leaves = xs.map((x, i) => val(x, `x${i}`));
    const out = evalVal(leaves);
    if (!Number.isFinite(out.data) || Math.abs(out.data) > 1e6) continue;
    ok(close(out.data, evalNum(xs), 1e-12), 'autograd forward matches plain arithmetic');
    const records = out.backward();
    // relu kinks make finite differences meaningless right at 0; skip those.
    if (xs.some(x => Math.abs(x) < 1e-3)) continue;
    xs.forEach((_, i) => {
        const num = numericGrad(evalNum, xs, i);
        if (Number.isFinite(num)) ok(close(leaves[i].grad, num, 1e-4), `autograd grad x${i} graph ${t}: ${leaves[i].grad} vs ${num}`);
    });
    // Each leaf's final gradient is the sum of the contributions recorded into it.
    for (const leaf of leaves) {
        const sum = records.filter(r => r.to === leaf.id).reduce((s, r) => s + r.contribution, 0);
        ok(close(sum, leaf.grad, 1e-12), 'records sum to the leaf gradient');
    }
    graphsChecked++;
}
{
    const x = val(3);
    const y = x.mul(x);
    y.backward();
    ok(x.grad === 6, 'x·x collects gradient from both uses');
}

// ---- MLP: gradients against finite differences, and against autograd ----
function lossOf(net, X, Y, opts) { return M.lossAndGrads(net, X, Y, opts).loss; }
let mlpChecks = 0, kinks = 0;
for (let t = 0; t < 120; t++) {
    const act = rng.pick(['tanh', 'sigmoid', 'relu', 'leakyRelu', 'linear']);
    const output = rng.pick(['sigmoid', 'softmax', 'linear']);
    const k = output === 'softmax' ? rng.int(2, 4) : 1;
    const sizes = [2, ...Array.from({ length: rng.int(0, 2) }, () => rng.int(1, 5)), k];
    const net = M.createMLP(sizes, { activation: act, output, seed: t + 3 });
    const N = rng.int(1, 6);
    const X = Array.from({ length: N }, () => [rng.normal(), rng.normal()]);
    const Y = Array.from({ length: N }, () => (output === 'sigmoid' ? rng.int(0, 1) : output === 'softmax' ? rng.int(0, k - 1) : rng.normal()));
    const l2 = rng.chance(0.3) ? 0.05 : 0;
    const dropout = rng.chance(0.3) && sizes.length > 2 ? 0.3 : 0;
    const opts = () => ({ l2, dropout, rng: dropout ? createRng(555) : null });   // same mask every evaluation
    const { gradW, gradB } = M.lossAndGrads(net, X, Y, opts());
    const analytic = M.flatGrads({ gradW, gradB });
    const flat = M.flatParams(net);
    const f = (ps) => { const c = M.cloneMLP(net); M.setFlatParams(c, ps); return lossOf(c, X, Y, opts()); };
    flat.forEach((_, i) => {
        // At a ReLU kink (a pre-activation exactly 0, e.g. a dead unit feeding a
        // zero bias) the left and right slopes differ and there is no derivative
        // to compare; one-sided differences detect it.
        const h = 1e-6, f0 = f(flat);
        const up = flat.slice(); up[i] += h;
        const dn = flat.slice(); dn[i] -= h;
        const fwd = (f(up) - f0) / h, bwd = (f0 - f(dn)) / h;
        if (Math.abs(fwd - bwd) > 1e-3 * Math.max(1, Math.abs(fwd))) { kinks++; return; }
        const num = (fwd + bwd) / 2;
        ok(close(analytic[i], num, 1e-4), `mlp grad ${act}/${output} param ${i}: ${analytic[i]} vs ${num}`);
        mlpChecks++;
    });
}
// Independent cross-check: a 2-3-1 tanh/sigmoid net built from autograd Values.
for (let t = 0; t < 50; t++) {
    const net = M.createMLP([2, 3, 1], { activation: 'tanh', output: 'sigmoid', seed: 900 + t });
    const x = [rng.normal(), rng.normal()], y = rng.int(0, 1);
    const W1 = Array.from(net.W[0], w => val(w)), b1 = Array.from(net.b[0], w => val(w));
    const W2 = Array.from(net.W[1], w => val(w)), b2 = Array.from(net.b[1], w => val(w));
    const h = [0, 1, 2].map(o => W1[o * 2].mul(x[0]).add(W1[o * 2 + 1].mul(x[1])).add(b1[o]).tanh());
    const p = h.reduce((s, hv, i) => s.add(W2[i].mul(hv)), b2[0]).sigmoid();
    const loss = y === 1 ? p.log().neg() : val(1).sub(p).log().neg();
    loss.backward();
    const { gradW } = M.lossAndGrads(net, [x], [y]);
    W1.forEach((w, i) => ok(close(w.grad, gradW[0][i], 1e-8), 'mlp vs autograd W1'));
    W2.forEach((w, i) => ok(close(w.grad, gradW[1][i], 1e-8), 'mlp vs autograd W2'));
}
// Training: XOR is learned, and the same seed gives the identical curve.
function trainXor(seed, type) {
    const data = D.makeDataset('xor', { n: 120, seed, noise: 0.05 });
    const net = M.createMLP([2, 6, 1], { activation: 'tanh', output: 'sigmoid', seed });
    const opt = M.createOptimizer(net, { type, lr: { sgd: 0.5, momentum: 0.1, rmsprop: 0.01, adam: 0.03 }[type] });
    const curve = [];
    for (let s = 0; s < 1500; s++) { const r = M.lossAndGrads(net, data.X, data.y); opt.step(r); curve.push(r.loss); }
    return { curve, acc: M.accuracy(net, data.X, data.y) };
}
for (const type of ['sgd', 'momentum', 'rmsprop', 'adam']) {
    const a = trainXor(4, type), b = trainXor(4, type);
    ok(a.curve.every((x, i) => x === b.curve[i]), `${type}: same seed, identical loss curve`);
    ok(a.acc >= 0.95, `${type}: learns XOR (accuracy ${a.acc})`);
    ok(a.curve[a.curve.length - 1] < a.curve[0], `${type}: loss falls`);
}

// ---- datasets ----
for (const kind of Object.keys(D.DATASETS)) {
    const a = D.makeDataset(kind, { n: 150, seed: 3 }), b = D.makeDataset(kind, { n: 150, seed: 3 });
    ok(JSON.stringify(a) === JSON.stringify(b), `${kind}: deterministic`);
    const pts = a.points ?? a.X;
    ok(pts.every(p => p.every(c => Math.abs(c) <= 1.5)), `${kind}: inside [-1.5, 1.5]`);
    if (a.classes) {
        const counts = new Array(a.classes).fill(0);
        a.y.forEach(l => counts[l]++);
        ok(counts.every(c => c > 0), `${kind}: every class present`);
    }
}

// ---- BPE ----
const corpus = S.storyCorpus(2000, 5);
const trained = B.trainBPE(corpus, 500);
const tok = B.makeTokenizer(trained.merges);
ok(tok.decode(tok.encode(corpus)) === corpus, 'BPE round-trips the corpus');
const randomText = () => {
    const pools = [[0x20, 0x7e], [0xc0, 0x24f], [0x391, 0x3c9], [0x4e00, 0x4e80], [0x1f600, 0x1f640], [0x300, 0x36f], [0x0a, 0x0a]];
    let s = '';
    const n = rng.int(0, 40);
    for (let i = 0; i < n; i++) { const [lo, hi] = rng.pick(pools); s += String.fromCodePoint(rng.int(lo, hi)); }
    return s;
};
for (let t = 0; t < 2000; t++) {
    const s = randomText();
    const ids = tok.encode(s);
    ok(tok.decode(ids) === s, `BPE round trip ${JSON.stringify(s)}`);
    ok(ids.length <= new TextEncoder().encode(s).length, 'never more tokens than bytes');
    ok(ids.every(id => id >= 0 && id < tok.vocabSize), 'ids in range');
}
// Encoding replays training: each word's encoding equals training's final segmentation.
{
    const words = [...new Set(B.pretokenize(corpus))];
    const replay = (w) => {
        let ids = Array.from(new TextEncoder().encode(w));
        for (const { a, b, id } of trained.merges) {
            const out = [];
            for (let i = 0; i < ids.length; i++) { if (ids[i] === a && ids[i + 1] === b) { out.push(id); i++; } else out.push(ids[i]); }
            ids = out;
        }
        return ids;
    };
    for (const w of words) ok(JSON.stringify(tok.encode(w)) === JSON.stringify(replay(w)), `BPE encode replays merges for ${JSON.stringify(w)}`);
}
ok(JSON.stringify(B.trainBPE(corpus, 400).merges) === JSON.stringify(B.trainBPE(corpus, 400).merges), 'BPE training deterministic');

// ---- vector search ----
const gauss = (n, d, seed) => { const r = createRng(seed); return Array.from({ length: n }, () => Array.from({ length: d }, () => r.normal())); };
{
    const data = gauss(600, 8, 1);
    for (let t = 0; t < 40; t++) {
        const q = gauss(1, 8, 100 + t)[0];
        const exact = data.map((v, id) => ({ id, dist: V.squaredL2(v, q) })).sort((a, b) => a.dist - b.dist || a.id - b.id).slice(0, 10);
        const bf = V.bruteForce(data, q, 10).results;
        ok(JSON.stringify(bf.map(r => r.id)) === JSON.stringify(exact.map(r => r.id)), 'brute force = sort');
        const ivf = V.buildIVF(data, 12, { seed: 2 });
        const all = V.searchIVF(ivf, data, q, 10, 12).results;
        ok(JSON.stringify(all.map(r => r.id)) === JSON.stringify(exact.map(r => r.id)), 'IVF with nprobe = nlist is exact');
        const few = V.searchIVF(ivf, data, q, 10, 3);
        ok(few.comparisons < 600 && few.probed.length === 3, 'IVF with fewer probes compares fewer vectors');
    }
    const km = V.kmeans(data, 6, { seed: 4 });
    let prev = Infinity;
    for (const h of km.history) {
        ok(h.objectiveAfterAssign <= prev + 1e-9, 'k-means: assignment never raises the objective');
        ok(h.objective <= h.objectiveAfterAssign + 1e-9, 'k-means: update never raises the objective');
        prev = h.objective;
    }
}
{
    const data = gauss(2000, 16, 7);
    const index = V.buildHNSW(data, { M: 8, efConstruction: 64, seed: 3 });
    let recall = 0, comps = 0;
    const Q = 60;
    for (let t = 0; t < Q; t++) {
        const q = gauss(1, 16, 500 + t)[0];
        const exact = V.bruteForce(data, q, 10).results;
        const r = V.searchHNSW(index, data, q, 10, 48);
        recall += V.recallAtK(r.results, exact);
        comps += r.comparisons;
    }
    recall /= Q;
    console.log(`HNSW recall@10 ${recall.toFixed(3)} at ef 48, ${Math.round(comps / Q)} distance computations vs 2000`);
    ok(recall >= 0.95, `HNSW recall@10 ${recall}`);
    ok(comps / Q < 2000, 'HNSW computes fewer distances than brute force');
}
{
    const data = gauss(400, 12, 9);
    const pq = V.trainPQ(data, 4, 16, { seed: 1 });
    const codes = data.map(v => V.encodePQ(pq, v));
    for (let t = 0; t < 30; t++) {
        const q = gauss(1, 12, 900 + t)[0];
        const table = V.adcTable(pq, q);
        codes.forEach(c => ok(close(V.adcDistance(table, c), V.squaredL2(q, V.decodePQ(pq, c)), 1e-9), 'PQ: table sum = distance to reconstruction'));
    }
}

console.log(`${checks} checks (${graphsChecked} autograd graphs, ${mlpChecks} MLP gradients, ${kinks} kinks skipped), ${failures} failures`);
process.exit(failures ? 1 : 0);
