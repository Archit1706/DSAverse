// The Transformer Block: block 1 recomputed in float64 from the raw weights
// as x + Attn(LN(x)), then + FFN(LN(x)) (pre-norm), matching the model's
// trace; parameter count against the tensors; shape prompts against the
// next step's matrices; logit lens against forwardWith; BLOCK_STATS re-measured.
import { slicePage, iconsIn, checker, tally, href, loadTinyGptFromDisk } from '../lib/harness.mjs';

const PAGE = 'app/transformers/the-transformer-block/page.js';
const P = await slicePage(PAGE, {
    imports: [
        `import { forwardWith, nextTokenScore } from ${href('lib/ml/gptVariants.js')};`,
        `import { toRows, softmax } from ${href('lib/ml/tensor.js')};`,
    ],
    icons: iconsIn(PAGE),
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'PRESETS', 'BLOCK_STATS', 'BLOCK_PARAMS', 'ORDERS'],
});
const V = await import(JSON.parse(href('lib/ml/gptVariants.js')));
const S = await import(JSON.parse(href('lib/ml/stories.js')));
const { ok, clean, done } = checker('the-transformer-block');
const model = await loadTinyGptFromDisk();
const t = model.tensors;
const rows = (x) => Array.from({ length: x.rows }, (_, i) => Array.from(x.data.subarray(i * x.cols, (i + 1) * x.cols)));
const vec = (x) => Array.from(x.data);

// parameter count of one block from the tensors themselves
const blockNames = Object.keys(t).filter(k => k.startsWith('h0.'));
const counted = blockNames.reduce((s, k) => s + t[k].data.length, 0);
ok(counted === P.BLOCK_PARAMS && P.BLOCK_PARAMS === 49984, () => `block params ${counted} vs ${P.BLOCK_PARAMS}`);
const total = Object.entries(t).filter(([k]) => k !== 'wteT').reduce((s, [, x]) => s + x.data.length, 0);
ok(total === 195136, () => `total ${total}`);

// independent float64 block (pre-norm)
const ln = (X, g, b) => X.map(r => { const m = r.reduce((a, c) => a + c, 0) / r.length; const v = r.reduce((a, c) => a + (c - m) ** 2, 0) / r.length; return r.map((c, j) => (c - m) / Math.sqrt(v + 1e-5) * g[j] + b[j]); });
const mm = (A, W, b) => A.map(r => W[0].map((_, c) => r.reduce((s, x, k) => s + x * W[k][c], b ? b[c] : 0)));
const gelu = (x) => 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x ** 3)));
function block(X, l) {
    const p = (n) => t[`h${l}.${n}`];
    const h = ln(X, vec(p('ln1_g')), vec(p('ln1_b')));
    const Q = mm(h, rows(p('wq')), vec(p('bq'))), K = mm(h, rows(p('wk')), vec(p('bk'))), Vv = mm(h, rows(p('wv')), vec(p('bv')));
    const T = X.length, cat = X.map(() => new Array(64).fill(0));
    for (let hd = 0; hd < 4; hd++) for (let i = 0; i < T; i++) {
        const sc = []; for (let j = 0; j <= i; j++) { let s = 0; for (let c = hd * 16; c < hd * 16 + 16; c++) s += Q[i][c] * K[j][c]; sc.push(s / 4); }
        const m = Math.max(...sc), e = sc.map(x => Math.exp(x - m)), z = e.reduce((a, b) => a + b, 0);
        for (let c = hd * 16; c < hd * 16 + 16; c++) { let s = 0; for (let j = 0; j <= i; j++) s += e[j] / z * Vv[j][c]; cat[i][c] = s; }
    }
    const attn = mm(cat, rows(p('wo')), vec(p('bo')));
    const r1 = X.map((r, i) => r.map((x, c) => x + attn[i][c]));
    const f = mm(mm(ln(r1, vec(p('ln2_g')), vec(p('ln2_b'))), rows(p('w1')), vec(p('b1'))).map(r => r.map(gelu)), rows(p('w2')), vec(p('b2')));
    return r1.map((r, i) => r.map((x, c) => x + f[i][c]));
}
const maxDiff = (A, B) => { let m = 0; A.forEach((r, i) => r.forEach((v, c) => { m = Math.max(m, Math.abs(v - B[i][c])); })); return m; };

const T4 = tally(4);
const labelCounts = {};
for (let pi = 0; pi < P.PRESETS.length; pi++) {
    const ids = model.tokenizer.encode(P.PRESETS[pi].text);
    const T = ids.length;
    const run = V.forwardWith(model, ids);
    // three blocks recomputed from scratch, starting from token + position rows
    let X = ids.map((id, i) => Array.from({ length: 64 }, (_, c) => t.wte.data[id * 64 + c] + t.wpe.data[i * 64 + c]));
    for (let l = 0; l < 3; l++) { X = block(X, l); ok(maxDiff(X, rows(run.blocks[l].output)) < 5e-4, () => `block ${l} preset ${pi}: ${maxDiff(X, rows(run.blocks[l].output))}`); }

    const steps = P.generateSteps(model, pi);
    let asked = 0;
    steps.forEach((s, i) => {
        ok(clean(s.explanation), () => `explanation ${pi}/${i}: ${s.explanation}`);
        const f = P.formulaFor(s);
        if (f) ok(clean(f), 'formula');
        if (s.kind === 'stack') {
            [1, 2, 3].forEach(l => {
                const r = V.forwardWith(model, ids, { layers: l });
                const lg = Array.from(r.logits.data.subarray((T - 1) * 640, T * 640));
                const best = lg.indexOf(Math.max(...lg));
                const name = (model.tokenizer.tokenText(best) ?? '').trim() || '␣';
                ok(s.lensRows[l - 1][0].label === name, () => `lens ${l}: ${s.lensRows[l - 1][0].label} vs ${name}`);
            });
        }
        if (s.kind === 'nores') ok(s.off.loss > s.on.loss * 3, 'no residual hurts');
        const pr = P.predictFor(s, steps[i + 1]);
        if (!pr) return;
        asked++;
        const nx = steps[i + 1];
        ok(new Set(pr.options).size === 4 && pr.options.every(clean) && clean(pr.question) && clean(pr.because), 'prompt text');
        // ground truth from the next step's actual matrix
        const m = nx.kind === 'attn' ? nx.heads[0] : nx.m;
        const truth = `[${m.length}, ${m[0].length}]`;
        ok(pr.options[pr.correct] === truth, () => `prompt ${pi}/${i}: ${pr.options[pr.correct]} vs ${truth}`);
        labelCounts[truth.replace(String(T), 'T').replace(String(T), 'T')] = (labelCounts[truth.replace(String(T), 'T').replace(String(T), 'T')] ?? 0) + 1;
        T4.add(pr.correct, {
            'always [T, 64]': pr.options.indexOf(`[${T}, 64]`),
            'always [T, T]': pr.options.indexOf(`[${T}, ${T}]`),
            'always [T, 256]': pr.options.indexOf(`[${T}, 256]`),
            'always [64, 256]': pr.options.indexOf('[64, 256]'),
            'button = question number': asked - 1,
        });
    });
    ok(asked === 4, 'four prompts');
}
const rep = T4.report('shape prompts');
console.log('  answers', JSON.stringify(labelCounts));
ok(rep.best <= 25.01, 'buttons');
for (const [k, v] of Object.entries(rep.strategies)) ok(v <= 25.01, `strategy ${k} ${v}`);

// BLOCK_STATS re-measured
{
    const B = P.BLOCK_STATS;
    const stories = S.generateStories(B.stories, 41).map(s => model.tokenizer.encode(s).slice(0, 64));
    const cfgs = { full: {}, noResidual: { residual: false }, layers1: { layers: 1 }, layers2: { layers: 2 } };
    let n = 0;
    for (const [name, cfg] of Object.entries(cfgs)) {
        let ls = 0, acc = 0; n = 0;
        for (const ids of stories) { const s = V.nextTokenScore(V.forwardWith(model, ids, cfg).logits, ids); ls += s.loss * s.n; acc += s.accuracy * s.n; n += s.n; }
        ok((ls / n).toFixed(3) === B[name][0].toFixed(3) && (acc / n).toFixed(3) === B[name][1].toFixed(3), () => `${name}: ${(ls / n).toFixed(3)} ${(acc / n).toFixed(3)}`);
    }
    ok(n === B.tokens, 'tokens');
    let cnt = 0, small = 0, tot = 0; const nr = { x: [0, 0, 0], attn: [0, 0, 0], ffn: [0, 0, 0], out: [0, 0, 0] };
    for (const ids of stories) {
        const r = V.forwardWith(model, ids);
        const rn = (x, i) => Math.hypot(...x.data.subarray(i * x.cols, (i + 1) * x.cols));
        for (let i = 0; i < ids.length; i++) { r.blocks.forEach((b, l) => { nr.x[l] += rn(b.input, i); nr.attn[l] += rn(b.attnOut, i); nr.ffn[l] += rn(b.ffnOut, i); nr.out[l] += rn(b.output, i); }); cnt++; }
        r.blocks.forEach(b => { for (const v of b.ffnAct.data) { tot++; if (Math.abs(v) < 0.05) small++; } });
    }
    for (const k of Object.keys(nr)) nr[k].forEach((v, l) => ok((v / cnt).toFixed(2) === B.norms[k][l].toFixed(2), () => `norm ${k} ${l}: ${(v / cnt).toFixed(2)}`));
    ok((small / tot).toFixed(3) === B.geluSmall.toFixed(3), 'gelu small');
}
done();
