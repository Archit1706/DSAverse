// lib/ml/gptVariants.js: defaults reproduce tinyGpt.forward exactly; each
// switch changes only what it says; attend() against hand loops; the
// sinusoid and RoPE identities.
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { loadTinyGptFromDisk, checker, root } from '../lib/harness.mjs';
const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
const G = await imp('lib/ml/tinyGpt.js');
const V = await imp('lib/ml/gptVariants.js');
const Tn = await imp('lib/ml/tensor.js');
const { generateStories } = await imp('lib/ml/stories.js');
const { createRng } = await imp('lib/random.js');
const model = await loadTinyGptFromDisk();
const T = checker('gpt-variants');
const { ok } = T;
const same = (a, b) => a.data.length === b.data.length && a.data.every((v, i) => Object.is(v, b.data[i]));
const r = createRng(8);

for (const s of generateStories(40, 3)) {
    const ids = model.tokenizer.encode(s).slice(0, 40);
    const a = G.forward(model, ids), b = V.forwardWith(model, ids);
    ok(same(a.logits, b.logits) && a.blocks.every((bl, l) => same(bl.output, b.blocks[l].output) && bl.heads.every((h, k) => same(h.weights, b.blocks[l].heads[k].weights))), 'defaults = tinyGpt.forward');
    const un = G.forward(model, ids, { unscaled: true }), un2 = V.forwardWith(model, ids, { scaled: false });
    ok(same(un.logits, un2.logits), 'scaled:false = unscaled');
    // mask off: every weight row sums to 1 over all T, future weights > 0
    const nm = V.forwardWith(model, ids, { mask: false });
    ok(nm.blocks.every(bl => bl.heads.every(h => { for (let i = 0; i < ids.length - 1; i++) if (!(Tn.get(h.weights, i, ids.length - 1) > 0)) return false; return true; })), 'unmasked: future weights positive');
    ok(a.blocks.every(bl => bl.heads.every(h => { for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) if (Tn.get(h.weights, i, j) !== 0) return false; return true; })), 'masked weights exactly 0');
    // positions off: posEmb zero, first token's logits unchanged? (position 0 still differs: wpe[0] removed)
    const np = V.forwardWith(model, ids, { positions: false });
    ok(np.posEmb.data.every(v => v === 0) && !same(np.logits, a.logits), 'positions off');
    // heads off: zero out every head of every layer = attention contributes only its bias
    const allOff = V.forwardWith(model, ids, { headsOff: [0, 1, 2].flatMap(l => [0, 1, 2, 3].map(h => [l, h])) });
    ok(allOff.blocks.every((bl, l) => { const bo = model.tensors[`h${l}.bo`].data; for (let i = 0; i < ids.length; i++) for (let c = 0; c < 64; c++) if (Tn.get(bl.attnOut, i, c) !== bo[c]) return false; return true; }), 'heads off leave only the bias');
    const sc = V.nextTokenScore(a.logits, ids);
    ok(sc.n === ids.length - 1 && sc.loss > 0 && sc.accuracy > 0.4, 'score');
}

// attend(): hand loops
for (let t = 0; t < 200; t++) {
    const n = r.int(2, 6), dk = r.int(1, 5);
    const Q = Array.from({ length: n }, () => Array.from({ length: dk }, () => r.normal(0, 1)));
    const K = Array.from({ length: n }, () => Array.from({ length: dk }, () => r.normal(0, 1)));
    const Vv = Array.from({ length: n }, () => Array.from({ length: 3 }, () => r.normal(0, 1)));
    for (const mask of [false, true]) {
        const A = V.attend(Q, K, Vv, { mask });
        for (let i = 0; i < n; i++) {
            const s = K.map((k, j) => (mask && j > i ? -Infinity : k.reduce((a, x, c) => a + x * Q[i][c], 0) / Math.sqrt(dk)));
            const m = Math.max(...s), e = s.map(x => Math.exp(x - m)), z = e.reduce((a, b) => a + b, 0);
            ok(A.weights[i].every((w, j) => Math.abs(w - e[j] / z) < 1e-12 && (!mask || j <= i || w === 0)), 'attend weights');
            ok(A.out[i].every((o, c) => Math.abs(o - e.reduce((a, ej, j) => a + (ej / z) * Vv[j][c], 0)) < 1e-12), 'attend out');
        }
    }
}

// sinusoids: PE(p)·PE(p+k) depends only on k (= Σ cos(k wᵢ)); RoPE keeps norms, scores depend only on the offset
for (const d of [4, 16, 64]) {
    for (let t = 0; t < 100; t++) {
        const p = r.int(0, 200), k = r.int(0, 60), p2 = r.int(0, 200);
        const a = Tn.dot(V.sinusoidal(p, d), V.sinusoidal(p + k, d)), b = Tn.dot(V.sinusoidal(p2, d), V.sinusoidal(p2 + k, d));
        let closed = 0; for (let i = 0; i < d; i += 2) closed += Math.cos(k / 10000 ** (i / d));
        ok(Math.abs(a - b) < 1e-9 && Math.abs(a - closed) < 1e-9, 'sinusoid dot depends only on the offset');
        const q = Array.from({ length: d }, () => r.normal(0, 1)), kk = Array.from({ length: d }, () => r.normal(0, 1));
        ok(Math.abs(Tn.norm(V.rope(q, p)) - Tn.norm(q)) < 1e-9, 'rope keeps norms');
        const s1 = Tn.dot(V.rope(q, p + k), V.rope(kk, p)), s2 = Tn.dot(V.rope(q, p2 + k), V.rope(kk, p2));
        ok(Math.abs(s1 - s2) < 1e-9, 'rope score depends only on the relative offset');
        ok(Tn.dot(V.rope(q, 0), V.rope(kk, 0)) - Tn.dot(q, kk) < 1e-12, 'rope at 0 is the identity');
    }
}
T.done('variants');
