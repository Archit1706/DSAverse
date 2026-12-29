// Scaled Dot-Product Attention: every matrix in the tour recomputed in
// float64 from the layer's input and weights, shape prompts against the
// matrices that follow them, the √d experiment against theory, and the
// NO_SQRT constants re-measured.
import { slicePage, iconsIn, checker, tally, href, loadTinyGptFromDisk } from '../lib/harness.mjs';

const PAGE = 'app/transformers/scaled-dot-product-attention/page.js';
const P = await slicePage(PAGE, {
    imports: [
        `import { forwardWith, nextTokenScore } from ${href('lib/ml/gptVariants.js')};`,
        `import { matmul, transpose, toRows, softmax } from ${href('lib/ml/tensor.js')};`,
        `import { generateStories } from ${href('lib/ml/stories.js')};`,
        `import { createRng } from ${href('lib/random.js')};`,
    ],
    icons: iconsIn(PAGE),
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'saturation', 'PRESETS', 'NO_SQRT', 'D_VALUES', 'LAYER', 'HEAD'],
});
const V = await import(JSON.parse(href('lib/ml/gptVariants.js')));
const S = await import(JSON.parse(href('lib/ml/stories.js')));
const { ok, close, clean, done } = checker('scaled-dot-product-attention');
const model = await loadTinyGptFromDisk();
const t = model.tensors;

const T = tally(4);
const kinds = {};
for (let pi = 0; pi < P.PRESETS.length; pi++) {
    const steps = P.generateSteps(model, pi);
    const ids = model.tokenizer.encode(P.PRESETS[pi].text);
    const n = ids.length;
    ok(n !== 16 && n !== 64 && n >= 8 && n <= 15, () => `T = ${n}`);
    console.log(`preset ${pi}: T = ${n}`);

    // independent float64 head computation from ln1
    const run = model && (await import(JSON.parse(href('lib/ml/tinyGpt.js')))).forward(model, ids);
    const X = steps.find(s => s.kind === 'input').X;
    const blk = run.blocks[P.LAYER];
    ok(X.every((r, i) => r.every((v, c) => close(v, blk.ln1.data[i * 64 + c], 1e-6))), 'X = ln1');
    const proj = (w, b) => X.map(r => Array.from({ length: 16 }, (_, c) => {
        const col = P.HEAD * 16 + c;
        let a = b.data[col];
        for (let k = 0; k < 64; k++) a += r[k] * w.data[k * 64 + col];
        return a;
    }));
    const Q = proj(t['h0.wq'], t['h0.bq']), K = proj(t['h0.wk'], t['h0.bk']), Vm = proj(t['h0.wv'], t['h0.bv']);
    const qkv = steps.find(s => s.kind === 'qkv');
    ok(qkv.Q.every((r, i) => r.every((v, c) => close(v, Q[i][c], 1e-4))) && qkv.V.every((r, i) => r.every((v, c) => close(v, Vm[i][c], 1e-4))), 'Q, V');
    const raw = Q.map(q => K.map(k => q.reduce((a, x, c) => a + x * k[c], 0)));
    const st = (kind) => steps.find(s => s.kind === kind);
    ok(st('raw').M.every((r, i) => r.every((v, j) => Math.abs(v - raw[i][j]) < 1e-3)), 'raw');
    ok(st('scaled').M.every((r, i) => r.every((v, j) => Math.abs(v - raw[i][j] / 4) < 1e-3)), 'scaled');
    ok(st('masked').M.every((r, i) => r.every((v, j) => (j > i ? v === -Infinity : Math.abs(v - raw[i][j] / 4) < 1e-3))), 'masked');
    const W = raw.map((r, i) => { const s = r.slice(0, i + 1).map(v => v / 4), m = Math.max(...s), e = s.map(v => Math.exp(v - m)), Z = e.reduce((a, b) => a + b, 0); return r.map((_, j) => (j > i ? 0 : e[j] / Z)); });
    ok(st('weights').M.every((r, i) => r.every((v, j) => (j > i ? v === -Infinity : Math.abs(v - W[i][j]) < 1e-4))), 'weights (future drawn as −∞)');
    const O = W.map(w => Array.from({ length: 16 }, (_, c) => w.reduce((a, x, j) => a + x * Vm[j][c], 0)));
    ok(st('out').O.every((r, i) => r.every((v, c) => Math.abs(v - O[i][c]) < 1e-4)), 'out');
    const kt = st('kt').KT;
    ok(kt.length === 16 && kt[0].length === n && kt.every((r, c) => r.every((v, j) => close(v, K[j][c], 1e-4))), 'Kᵀ');

    // prompts: the right option is the shape (or count) the next step shows
    steps.forEach((s, i) => {
        ok(clean(s.explanation), () => `explanation ${pi}/${i}: ${s.explanation}`);
        const f = P.formulaFor(s);
        if (f) ok(clean(f), () => `formula ${f}`);
        const pr = P.predictFor(s, steps[i + 1]);
        if (!pr) return;
        const nx = steps[i + 1];
        ok(new Set(pr.options).size === 4 && pr.options.every(clean) && clean(pr.because) && clean(pr.question), 'prompt text');
        const ans = pr.options[pr.correct];
        let truth;
        if (nx.kind === 'qkv') truth = `[${nx.Q.length}, ${nx.Q[0].length}]`;
        else if (nx.kind === 'kt') truth = `[${nx.KT.length}, ${nx.KT[0].length}]`;
        else if (nx.kind === 'raw' || nx.kind === 'scaled') truth = `[${nx.M.length}, ${nx.M[0].length}]`;
        else if (nx.kind === 'masked') truth = `${nx.M.flat().filter(v => v === -Infinity).length} scores`;
        else if (nx.kind === 'out') truth = `[${nx.O.length}, ${nx.O[0].length}]`;
        ok(ans === truth, () => `prompt answer ${ans} vs ${truth}`);
        const pattern = (lab) => lab.replace(new RegExp(`\\b${n}\\b`, 'g'), 'T').replace(/\d+ scores/, 'count');
        const labelOf = (k) => pattern(pr.options[k]);
        const strat = {};
        for (const p of ['[T, T]', '[T, 16]', '[16, T]', '[16, 16]', '[T, 64]']) strat[`always ${p}`] = pr.options.findIndex(o => pattern(o) === p);
        strat['largest count'] = pr.options.map((o, k) => [parseInt(o, 10) || 0, k]).sort((a, b) => b[0] - a[0])[0][1];
        T.add(pr.correct, strat);
        kinds[labelOf(pr.correct)] = (kinds[labelOf(pr.correct)] ?? 0) + 1;
    });
}
const rep = T.report('shape prompts');
console.log('answers by kind', JSON.stringify(kinds));
ok(T.total === 24, 'six prompts per tour');
ok(rep.best <= 35, 'buttons');
for (const [k, v] of Object.entries(rep.strategies)) ok(v <= 35, `strategy ${k} ${v}`);

// √d experiment: spread ≈ √d, scaled top weights flat, unscaled rising, gradients shrinking
let prevU = 0;
for (const d of P.D_VALUES) {
    const s = P.saturation(d);
    ok(Math.abs(s.sd / Math.sqrt(d) - 1) < 0.1, () => `sd ${s.sd} for d ${d}`);
    ok(s.topU > prevU, 'unscaled top rises'); prevU = s.topU;
    ok(s.topS < 0.42 && s.topS > 0.3, () => `scaled top ${s.topS}`);
    if (d >= 16) ok(s.topU > s.topS + 0.2 && s.gradU < s.gradS, 'saturation');
    // the Jacobian norm against finite differences for one softmax
    const w = [0.5, 0.3, 0.2].map(Math.log), h = 1e-6;
    const base = w.map(Math.exp);
    let fro = 0;
    for (let j = 0; j < 3; j++) { const ww = w.slice(); ww[j] += h; const e = ww.map(Math.exp), Z = e.reduce((a, b) => a + b, 0); e.forEach((x, i) => { fro += ((x / Z - base[i]) / h) ** 2; }); }
    const jac = Math.sqrt(base.reduce((a, wi, i) => a + base.reduce((b, wj, j) => b + ((i === j ? wi : 0) - wi * wj) ** 2, 0), 0));
    ok(Math.abs(Math.sqrt(fro) - jac) < 1e-5, 'jacobian formula');
}
const s64 = P.saturation(64);
console.log(`d=64: sd ${s64.sd.toFixed(2)}, top ${s64.topS.toFixed(3)} / ${s64.topU.toFixed(3)}, grad ${s64.gradS.toFixed(3)} / ${s64.gradU.toFixed(3)}`);

// NO_SQRT re-measured
{
    const stories = S.generateStories(P.NO_SQRT.stories, 7);
    const agg = [true, false].map(() => ({ loss: 0, right: 0, n: 0, top: 0, rows: 0, sharp: 0, sd: 0, sdn: 0 }));
    for (const story of stories) {
        const ids = model.tokenizer.encode(story).slice(0, 64);
        [true, false].forEach((scaled, k) => {
            const run = V.forwardWith(model, ids, { scaled });
            const sc = V.nextTokenScore(run.logits, ids);
            const a = agg[k]; a.loss += sc.loss * sc.n; a.right += sc.accuracy * sc.n; a.n += sc.n;
            const n = ids.length;
            run.blocks.forEach(b => b.heads.forEach(hh => { for (let i = 2; i < n; i++) { let m = 0; for (let j = 0; j <= i; j++) { m = Math.max(m, hh.weights.data[i * n + j]); a.sd += hh.scores.data[i * n + j] ** 2; a.sdn++; } a.top += m; a.rows++; if (m > 0.9) a.sharp++; } }));
        });
    }
    const C = P.NO_SQRT;
    agg.forEach((a, k) => {
        ok((a.loss / a.n).toFixed(3) === C.loss[k].toFixed(3), `loss ${k} ${(a.loss / a.n).toFixed(4)}`);
        ok((a.right / a.n).toFixed(3) === C.acc[k].toFixed(3), `acc ${k} ${(a.right / a.n).toFixed(4)}`);
        ok((a.top / a.rows).toFixed(3) === C.top[k].toFixed(3), `top ${k}`);
        ok((a.sharp / a.rows).toFixed(3) === C.sharp[k].toFixed(3), `sharp ${k} ${(a.sharp / a.rows).toFixed(4)}`);
        ok(Math.sqrt(a.sd / a.sdn).toFixed(2) === C.rms[k].toFixed(2), `rms ${k}`);
        ok(a.n === C.tokens, 'token count');
    });
}
done();
