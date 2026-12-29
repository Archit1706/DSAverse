// Inside a Tiny GPT: the whole forward pass recomputed in float64 from the
// raw tensors (tokens → logits, tied unembedding) against the page's trace
// and the library's own tinyGpt.forward; parameter groups counted from the
// tensors; greedy continuation against tinyGpt.forward argmax; counting
// prompts against the tensors and every rank shortcut; GPT_STATS re-measured.
import { slicePage, iconsIn, checker, tally, href, loadTinyGptFromDisk } from '../lib/harness.mjs';

const PAGE = 'app/transformers/inside-a-tiny-gpt/page.js';
const P = await slicePage(PAGE, {
    imports: [
        `import { forwardWith, nextTokenScore } from ${href('lib/ml/gptVariants.js')};`,
        `import { toRows, softmax } from ${href('lib/ml/tensor.js')};`,
        `import { generateStories } from ${href('lib/ml/stories.js')};`,
    ],
    icons: iconsIn(PAGE),
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'paramGroups', 'greedy', 'PRESETS', 'GPT_STATS', 'COUNT_QS', 'ORDERS'],
});
const V = await import(JSON.parse(href('lib/ml/gptVariants.js')));
const G = await import(JSON.parse(href('lib/ml/tinyGpt.js')));
const S = await import(JSON.parse(href('lib/ml/stories.js')));
const { ok, clean, done } = checker('inside-a-tiny-gpt');
const model = await loadTinyGptFromDisk();
const t = model.tensors;
const rows = (x) => Array.from({ length: x.rows }, (_, i) => Array.from(x.data.subarray(i * x.cols, (i + 1) * x.cols)));
const vec = (x) => Array.from(x.data);
const size = (...names) => names.reduce((s, n) => s + t[n].data.length, 0);

// tied unembedding
let tied = true;
for (let v = 0; v < 640 && tied; v++) for (let c = 0; c < 64; c++) if (t.wteT.data[c * 640 + v] !== t.wte.data[v * 64 + c]) { tied = false; break; }
ok(tied, 'wteT is wte transposed');

// parameter groups
const pg = P.paramGroups(model);
ok(pg.total === 195136, () => `total ${pg.total}`);
ok(pg.groups[0][1] === 40960 && pg.groups[1][1] === 4096 && pg.groups.slice(2, 5).every(g => g[1] === 49984) && pg.groups[5][1] === 128, 'groups');

// counting prompts: the right answers, from the tensors
const truthCounts = [size('wte'), size('wpe'), size('h0.wq', 'h0.bq', 'h0.wk', 'h0.bk', 'h0.wv', 'h0.bv', 'h0.wo', 'h0.bo'), size('h0.w1', 'h0.b1', 'h0.w2', 'h0.b2')];
ok(JSON.stringify(P.COUNT_QS.map(c => c.list[0])) === JSON.stringify(truthCounts), () => `counts ${P.COUNT_QS.map(c => c.list[0])} vs ${truthCounts}`);

// independent float64 forward pass
const ln = (X, g, b) => X.map(r => { const m = r.reduce((a, c) => a + c, 0) / r.length; const v = r.reduce((a, c) => a + (c - m) ** 2, 0) / r.length; return r.map((c, j) => (c - m) / Math.sqrt(v + 1e-5) * g[j] + b[j]); });
const mm = (A, W, b) => A.map(r => W[0].map((_, c) => r.reduce((s, x, k) => s + x * W[k][c], b ? b[c] : 0)));
const gelu = (x) => 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x ** 3)));
function refLogits(ids) {
    let X = ids.map((id, i) => Array.from({ length: 64 }, (_, c) => t.wte.data[id * 64 + c] + t.wpe.data[i * 64 + c]));
    for (let l = 0; l < 3; l++) {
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
        X = r1.map((r, i) => r.map((x, c) => x + f[i][c]));
    }
    const fin = ln(X, vec(t.lnf_g), vec(t.lnf_b));
    return fin.map(r => Array.from({ length: 640 }, (_, v) => r.reduce((s, x, c) => s + x * t.wte.data[v * 64 + c], 0)));
}

const T4 = tally(4);
for (let pi = 0; pi < P.PRESETS.length; pi++) {
    const text = P.PRESETS[pi].text;
    const ids = model.tokenizer.encode(text);
    const T = ids.length;
    const run = V.forwardWith(model, ids), lib = G.forward(model, ids);
    const ref = refLogits(ids);
    let m1 = 0, m2 = 0;
    ref.forEach((r, i) => r.forEach((v, c) => { m1 = Math.max(m1, Math.abs(v - run.logits.data[i * 640 + c])); m2 = Math.max(m2, Math.abs(run.logits.data[i * 640 + c] - lib.logits.data[i * 640 + c])); }));
    ok(m1 < 2e-3, () => `reference vs page trace ${m1}`);
    ok(m2 < 1e-4, () => `page trace vs tinyGpt.forward ${m2}`);
    ok(model.tokenizer.decode ? model.tokenizer.decode(ids) === text : true, 'round trip');

    // greedy continuation against the library forward's argmax
    const g = P.greedy(model, ids, 10);
    let cur = ids.slice();
    g.out.forEach((id, k) => {
        const L = G.forward(model, cur).logits;
        const row = Array.from(L.data.subarray((cur.length - 1) * 640, cur.length * 640));
        ok(row.indexOf(Math.max(...row)) === id, `greedy ${k}`);
        cur = [...cur, id];
    });

    const steps = P.generateSteps(model, pi);
    let asked = 0;
    steps.forEach((s, i) => {
        ok(clean(s.explanation), () => `explanation ${pi}/${i}: ${s.explanation}`);
        const f = P.formulaFor(s);
        if (f) ok(clean(f), 'formula');
        if (s.kind === 'tokens') ok(s.explanation.includes(`${new TextEncoder().encode(text).length} bytes`) && s.explanation.includes(`${T} tokens`), 'byte and token counts');
        if (s.kind === 'probs') {
            const sc = V.nextTokenScore(run.logits, ids);
            ok(s.explanation.includes(`${Math.round(sc.accuracy * sc.n)} of ${sc.n} positions`), 'accuracy count');
        }
        const pr = P.predictFor(s, steps[i + 1]);
        if (!pr) return;
        const k = asked++;
        ok(new Set(pr.options).size === 4 && pr.options.every(clean) && clean(pr.question) && clean(pr.because), 'prompt text');
        ok(pr.options[pr.correct] === truthCounts[k].toLocaleString('en-US'), () => `count prompt ${k}: ${pr.options[pr.correct]}`);
        const vals = pr.options.map(o => Number(o.replace(/,/g, '')));
        const order = vals.map((v, z) => [v, z]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
        T4.add(pr.correct, { largest: order[0], second: order[1], third: order[2], smallest: order[3], 'button = question number': k, 'a power of two': vals.findIndex(v => (v & (v - 1)) === 0) });
    });
    ok(asked === 4, 'four prompts');
}
const rep = T4.report('count prompts');
ok(rep.best <= 25.01, 'buttons');
for (const [k, v] of Object.entries(rep.strategies)) ok(v <= 25.01, `strategy ${k} ${v}`);

// GPT_STATS re-measured
{
    const B = P.GPT_STATS;
    const stories = S.generateStories(B.stories, 41).map(s => model.tokenizer.encode(s).slice(0, 64));
    const cfgs = [{}, ...[0, 1, 2].map(l => ({ headsOff: [0, 1, 2, 3].map(h => [l, h]) }))];
    const want = [B.full, ...B.layerOff];
    cfgs.forEach((cfg, z) => {
        let ls = 0, acc = 0, n = 0;
        for (const ids of stories) { const s = V.nextTokenScore(V.forwardWith(model, ids, cfg).logits, ids); ls += s.loss * s.n; acc += s.accuracy * s.n; n += s.n; }
        ok(n === B.tokens, 'tokens');
        ok((ls / n).toFixed(3) === want[z][0].toFixed(3) && (acc / n).toFixed(3) === want[z][1].toFixed(3), () => `stats ${z}: ${(ls / n).toFixed(3)} ${(acc / n).toFixed(3)}`);
    });
}
done();
