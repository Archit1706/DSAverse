// Multi-Head Attention: one head equals plain attention, four heads on the
// tiny GPT's weights equal the model's attnOut (recomputed in float64 from
// scratch, not with the page's helpers), the W_O split identity, prompts
// against the next step, HEAD_STATS and BASE_LOSS re-measured.
import { slicePage, iconsIn, checker, tally, href, loadTinyGptFromDisk } from '../lib/harness.mjs';

const PAGE = 'app/transformers/multi-head-attention/page.js';
const P = await slicePage(PAGE, {
    imports: [
        `import { forwardWith, nextTokenScore, attend } from ${href('lib/ml/gptVariants.js')};`,
        `import { toRows, softmax } from ${href('lib/ml/tensor.js')};`,
        `import { generateStories } from ${href('lib/ml/stories.js')};`,
    ],
    icons: iconsIn(PAGE),
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'multiHead', 'layerWeights', 'PRESETS', 'HEAD_STATS', 'BASE_LOSS', 'STAT_STORIES', 'ORDERS', 'RANGES'],
});
const V = await import(JSON.parse(href('lib/ml/gptVariants.js')));
const S = await import(JSON.parse(href('lib/ml/stories.js')));
const { ok, close, clean, done } = checker('multi-head-attention');
const model = await loadTinyGptFromDisk();

// independent float64 attention: explicit loops, own softmax, own mask
function refAttention(X, W, heads) {
    const T = X.length, d = X[0].length, hd = d / heads;
    const proj = (M, b) => X.map(x => Array.from({ length: d }, (_, c) => { let s = b ? b[c] : 0; for (let k = 0; k < d; k++) s += x[k] * M[k][c]; return s; }));
    const Q = proj(W.wq, W.bq), K = proj(W.wk, W.bk), Vv = proj(W.wv, W.bv);
    const concat = X.map(() => new Array(d).fill(0));
    for (let h = 0; h < heads; h++) {
        for (let i = 0; i < T; i++) {
            const sc = [];
            for (let j = 0; j <= i; j++) { let s = 0; for (let c = h * hd; c < (h + 1) * hd; c++) s += Q[i][c] * K[j][c]; sc.push(s / Math.sqrt(hd)); }
            const m = Math.max(...sc), e = sc.map(x => Math.exp(x - m)), z = e.reduce((a, b) => a + b, 0);
            for (let c = h * hd; c < (h + 1) * hd; c++) { let s = 0; for (let j = 0; j <= i; j++) s += (e[j] / z) * Vv[j][c]; concat[i][c] = s; }
        }
    }
    return X.map((_, i) => Array.from({ length: d }, (_, c) => { let s = W.bo ? W.bo[c] : 0; for (let k = 0; k < d; k++) s += concat[i][k] * W.wo[k][c]; return s; }));
}
const maxDiff = (A, B) => { let m = 0; A.forEach((r, i) => r.forEach((v, c) => { m = Math.max(m, Math.abs(v - B[i][c])); })); return m; };

// 1) a single head is plain attention, on random inputs of several sizes
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 * 2 - 1; };
for (let trial = 0; trial < 60; trial++) {
    const T = 2 + (trial % 9), d = [4, 8, 16][trial % 3];
    const M = () => Array.from({ length: d }, () => Array.from({ length: d }, rnd));
    const b = () => Array.from({ length: d }, rnd);
    const X = Array.from({ length: T }, () => Array.from({ length: d }, rnd));
    const W = { wq: M(), wk: M(), wv: M(), wo: M(), bq: b(), bk: b(), bv: b(), bo: b() };
    const one = P.multiHead(X, W, 1), ref1 = refAttention(X, W, 1);
    ok(maxDiff(one.out, ref1) < 1e-9, () => `h=1 vs reference ${maxDiff(one.out, ref1)}`);
    // and the h=1 concat equals plain attend on the projected Q, K, V
    const plain = V.attend(one.Q, one.K, one.V, { mask: true });
    ok(maxDiff(one.concat, plain.out) < 1e-12, 'h=1 concat = attend');
    for (const h of [2, 4].filter(x => d % x === 0)) {
        const mh = P.multiHead(X, W, h), ref = refAttention(X, W, h);
        ok(maxDiff(mh.out, ref) < 1e-9, () => `h=${h} vs reference`);
        // split identity: concat · W_O = Σ head_h · W_O rows of h
        const hd = d / h;
        const sum = X.map(() => new Array(d).fill(0));
        mh.outs.forEach((o, k) => o.out.forEach((r, i) => { for (let c = 0; c < d; c++) for (let q = 0; q < hd; q++) sum[i][c] += r[q] * W.wo[k * hd + q][c]; }));
        const noBias = mh.out.map(r => r.map((v, c) => v - W.bo[c]));
        ok(maxDiff(noBias, sum) < 1e-9, 'W_O split identity');
        // more heads is a different function, with the same parameters
        if (trial % 3 === 2) ok(maxDiff(mh.out, one.out) > 1e-6, 'h=4 differs from h=1');
    }
}

// 2) four heads on the tiny GPT's weights match the model's own trace, every layer
const T4 = tally(4);
for (let pi = 0; pi < P.PRESETS.length; pi++) {
    const ids = model.tokenizer.encode(P.PRESETS[pi].text);
    const run = V.forwardWith(model, ids);
    for (let l = 0; l < 3; l++) {
        const W = P.layerWeights(model, l);
        const X = toRowsLocal(run.blocks[l].ln1);
        const ref = refAttention(X, W, 4), own = P.multiHead(X, W, 4);
        const trace = toRowsLocal(run.blocks[l].attnOut);
        ok(maxDiff(ref, trace) < 2e-4, () => `layer ${l} reference vs model ${maxDiff(ref, trace)}`);
        ok(maxDiff(own.out, trace) < 2e-4, () => `layer ${l} page vs model`);
    }
    const steps = P.generateSteps(model, pi);
    const seen = [];
    steps.forEach((s, i) => {
        ok(clean(s.explanation), () => `explanation ${pi}/${i}: ${s.explanation}`);
        const f = P.formulaFor(s);
        if (f) ok(clean(f), 'formula');
        if (s.kind === 'mix') {
            ok(s.err < 1e-4, () => `mix err ${s.err}`);
            ok(s.contrib.every(c => Number.isFinite(c) && c > 0), 'contrib');
        }
        if (s.kind === 'off') {
            const losses = [...Array(12).keys()].map(k => V.nextTokenScore(V.forwardWith(model, ids, { headsOff: [[Math.floor(k / 4), k % 4]] }).logits, ids).loss);
            ok(losses.every(x => x <= losses[s.hk]), () => `most damaging head ${s.hk}`);
            console.log(`  preset ${pi}: most damaging head L${Math.floor(s.hk / 4) + 1}H${s.hk % 4 + 1}, ${V.nextTokenScore(run.logits, ids).loss.toFixed(3)} -> ${losses[s.hk].toFixed(3)}`);
        }
        const pr = P.predictFor(s, steps[i + 1]);
        if (!pr) return;
        const nx = steps[i + 1];
        ok(nx.kind === 'head' && nx.h === s.h, 'prompt precedes its head');
        ok(new Set(pr.options).size === 4 && pr.options.every(clean) && clean(pr.question) && clean(pr.because), 'prompt text');
        // ground truth: the next step's Q block equals Q columns 16h..16h+15
        const Q = toRowsLocal(run.blocks[0].q);
        const truthH = [0, 1, 2, 3].find(h => maxDiff(Q.map(r => r.slice(h * 16, h * 16 + 16)), nx.Qh) === 0);
        ok(pr.options[pr.correct] === `columns ${truthH * 16 + 1}–${truthH * 16 + 16}`, () => `answer ${pr.options[pr.correct]} vs head ${truthH}`);
        seen.push(truthH);
        T4.add(pr.correct, { 'ascending order': seen.length - 1, 'button = head number': truthH });
    });
    ok(seen.length === 4 && new Set(seen).size === 4, () => `four heads once each: ${seen}`);
}
const rep = T4.report('column prompts');
ok(rep.best <= 25.01, 'buttons even');
// the "ascending order" strategy picks 0,1,2,3 in turn: must not beat a quarter
for (const [k, v] of Object.entries(rep.strategies)) ok(v <= 25.01, `strategy ${k} ${v}`);
// each ordinal position of the tour asks a different head across presets
for (let k = 0; k < 4; k++) ok(new Set(P.ORDERS.map(o => o[k])).size === 4, `position ${k} Latin`);

// 3) HEAD_STATS and BASE_LOSS re-measured
{
    const stories = S.generateStories(P.STAT_STORIES, 21).map(s => model.tokenizer.encode(s).slice(0, 64));
    const prof = Array.from({ length: 12 }, () => ({ prev: 0, self: 0, first: 0, dist: 0, top: 0, rows: 0 }));
    let base = 0, n = 0; const off = Array(12).fill(0);
    for (const ids of stories) {
        const T = ids.length, r = V.forwardWith(model, ids);
        const s0 = V.nextTokenScore(r.logits, ids); base += s0.loss * s0.n; n += s0.n;
        r.blocks.forEach((b, l) => b.heads.forEach((h, hh) => {
            const p = prof[l * 4 + hh];
            for (let i = 1; i < T; i++) {
                let top = 0, dist = 0;
                for (let j = 0; j <= i; j++) { const w = h.weights.data[i * T + j]; top = Math.max(top, w); dist += w * (i - j); }
                p.prev += h.weights.data[i * T + i - 1]; p.self += h.weights.data[i * T + i]; p.first += h.weights.data[i * T]; p.dist += dist; p.top += top; p.rows++;
            }
        }));
        for (let k = 0; k < 12; k++) { const so = V.nextTokenScore(V.forwardWith(model, ids, { headsOff: [[Math.floor(k / 4), k % 4]] }).logits, ids); off[k] += so.loss * so.n; }
    }
    ok(close(base / n, P.BASE_LOSS, 6e-4), () => `base loss ${base / n}`);
    prof.forEach((p, k) => {
        const st = P.HEAD_STATS[k];
        ['prev', 'self', 'first', 'top'].forEach(f => ok(close(p[f] / p.rows, st[f], 6e-4), () => `head ${k} ${f} ${p[f] / p.rows}`));
        ok(close(p.dist / p.rows, st.dist, 6e-3), () => `head ${k} dist ${p.dist / p.rows}`);
        ok(close(off[k] / n, st.off, 6e-4), () => `head ${k} off ${off[k] / n}`);
    });
}
done();

function toRowsLocal(t) { return Array.from({ length: t.rows }, (_, i) => Array.from(t.data.subarray(i * t.cols, (i + 1) * t.cols))); }
