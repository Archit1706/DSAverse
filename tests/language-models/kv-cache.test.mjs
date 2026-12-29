// KV Cache page: node kv-cache.test.mjs <repo root>
// Ground truth: tinyGpt.forward on the full prefix (the uncached model the
// site already tests against PyTorch); an independent float64 forward pass
// with explicit positions for the position-0 bug; multiply-adds counted op
// by op from the matrix shapes; the 40-story misconception rerun.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { slicePage, loadModel, harness, clean, rateReport } from './_slice.mjs';

const root = process.argv[2] ?? process.cwd();
const H = harness('kv-cache');
const { ok } = H;
const { G, model } = await loadModel(root);
const S = await import(pathToFileURL(path.join(root, 'lib/ml/stories.js')).href);
const P = await slicePage(root, 'app/language-models/kv-cache/page.js', {
    name: 'kv-cache',
    imports: [['{ forward, nextToken, rankTokens }', 'lib/ml/tinyGpt.js'],
        ['{ mat, matmul, add, scale, map, transpose, sliceCols, concatCols, softmax, softmaxRows, layerNormRows, gelu }', 'lib/ml/tensor.js']],
    icons: ['Compass', 'MousePointer2', 'Repeat', 'DatabaseZap', 'Equal', 'Calculator', 'Bug', 'HardDrive', 'ListChecks', 'Wrench', 'Play', 'Loader2'],
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'cachedStep', 'createCache', 'runBoth', 'generateCached', 'macCounts', 'COUNT_PLAN', 'PROMPT', 'K_AT', 'BIG'],
});
const tok = model.tokenizer, V = 640;
const { d, heads, layers, ctx } = model.config;
const t = model.tensors, ffn = t['h0.w1'].cols, hd = d / heads;
const enc = (s) => [10, ...tok.encode(s)];
const lastLogits = (ids) => { const { logits } = G.forward(model, ids, { capture: false }); return Array.from(logits.data.subarray((logits.rows - 1) * V, logits.rows * V)); };
const argmax = (p) => p.reduce((b, v, i) => (v > p[b] ? i : b), 0);
const maxAbs = (a, b) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);
const num = (n) => Math.round(n).toLocaleString('en-US');

/* Independent float64 forward with explicit positions; returns the last row's logits. */
function ref64(ids, pos) {
    const W = (n) => t[n];
    let x = ids.map((id, i) => Array.from({ length: d }, (_, j) => t.wte.data[id * d + j] + t.wpe.data[pos[i] * d + j]));
    const lin = (X, w, b) => X.map(r => { const o = new Float64Array(w.cols); for (let i = 0; i < w.rows; i++) { const ri = r[i]; for (let j = 0; j < w.cols; j++) o[j] += ri * w.data[i * w.cols + j]; } if (b) for (let j = 0; j < w.cols; j++) o[j] += b.data[j]; return Array.from(o); });
    const ln = (X, g, b) => X.map(r => { const m = r.reduce((a, v) => a + v, 0) / r.length; const v = r.reduce((a, u) => a + (u - m) ** 2, 0) / r.length; const s = 1 / Math.sqrt(v + 1e-5); return r.map((u, j) => (u - m) * s * g.data[j] + b.data[j]); });
    const gelu = (z) => 0.5 * z * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (z + 0.044715 * z ** 3)));
    const T = ids.length;
    for (let l = 0; l < layers; l++) {
        const p = (n) => W(`h${l}.${n}`);
        const a = ln(x, p('ln1_g'), p('ln1_b'));
        const Q = lin(a, p('wq'), p('bq')), K = lin(a, p('wk'), p('bk')), Vv = lin(a, p('wv'), p('bv'));
        const cat = Array.from({ length: T }, () => new Array(d).fill(0));
        for (let h = 0; h < heads; h++) {
            for (let i = 0; i < T; i++) {
                const sc = [];
                for (let j = 0; j <= i; j++) { let s = 0; for (let c = 0; c < hd; c++) s += Q[i][h * hd + c] * K[j][h * hd + c]; sc.push(s / Math.sqrt(hd)); }
                const m = Math.max(...sc); const e = sc.map(v => Math.exp(v - m)); const z = e.reduce((u, v) => u + v, 0);
                for (let j = 0; j <= i; j++) for (let c = 0; c < hd; c++) cat[i][h * hd + c] += (e[j] / z) * Vv[j][h * hd + c];
            }
        }
        const o = lin(cat, p('wo'), p('bo'));
        const r1 = x.map((r, i) => r.map((v, j) => v + o[i][j]));
        const f = lin(lin(ln(r1, p('ln2_g'), p('ln2_b')), p('w1'), p('b1')).map(r => r.map(gelu)), p('w2'), p('b2'));
        x = r1.map((r, i) => r.map((v, j) => v + f[i][j]));
    }
    const fin = ln([x[T - 1]], t.lnf_g, t.lnf_b);
    return lin(fin, t.wteT)[0];
}

/* 0. Sanity of the reference: it matches tinyGpt.forward on a normal prefix. */
{
    const ids = enc('One day, Mia went to the park.');
    const r = ref64(ids, ids.map((_, i) => i));
    ok(maxAbs(r, lastLogits(ids)) < 2e-3, `float64 reference matches forward (${maxAbs(r, lastLogits(ids)).toExponential(2)})`);
}

/* 1. Cached logits are bit-identical to uncached on every position of 40 held-out stories. */
const train = new Set(S.storyCorpus().split('\n'));
const held = S.generateStories(40, 99);
let positions = 0, worstAll = 0, inTrain = 0;
for (const story of held) {
    if (train.has(story)) inTrain++;
    const ids = enc(story).slice(0, 64);
    const cache = P.createCache(model);
    ids.forEach((id, i) => {
        const { logits } = P.cachedStep(model, cache, id);
        const full = lastLogits(ids.slice(0, i + 1));
        const dd = maxAbs(logits, full);
        worstAll = Math.max(worstAll, dd);
        positions++;
    });
    ok(cache.n === ids.length && cache.k.every(L => L.length === ids.length), 'cache holds one row per token per layer');
}
ok(positions === 2412, `2,412 positions (${positions})`);
ok(worstAll === 0, `cached = uncached exactly over ${positions} positions (max ${worstAll})`);
console.log(`   misconception: ${positions} positions in 40 held-out stories (${inTrain} in training set), max |Δ| = ${worstAll}`);

/* 2. The cached K rows equal forward's K rows, layer by layer. */
{
    const ids = enc(held[3]).slice(0, 40);
    const cache = P.createCache(model);
    ids.forEach(id => P.cachedStep(model, cache, id));
    const cap = G.forward(model, ids);
    for (let l = 0; l < layers; l++) {
        let dk = 0, dv = 0;
        for (let i = 0; i < ids.length; i++) for (let j = 0; j < d; j++) {
            dk = Math.max(dk, Math.abs(cache.k[l][i][j] - cap.blocks[l].k.data[i * d + j]));
            dv = Math.max(dv, Math.abs(cache.v[l][i][j] - cap.blocks[l].v.data[i * d + j]));
        }
        ok(dk === 0 && dv === 0, `layer ${l + 1}: cached K and V equal forward's (${dk}, ${dv})`);
    }
}

/* 3. The story and the tour. */
const steps = P.generateSteps(model);
const prompt = enc(P.PROMPT);
let ids = [...prompt];
while (ids.length < ctx) { const c = argmax(lastLogits(ids)); ids.push(c); if (c === 10) break; }
const story = ids, N = story.length;
console.log(`   story (${N} tokens): ${JSON.stringify(tok.decode(story))}`);
ok(story[N - 1] === 10, 'greedy story ends with the stop token');
const byKind = (k) => steps.filter(s => s.kind === k);

steps.forEach((s, i) => {
    ok(clean(s.explanation), () => `step ${i} explanation clean: ${s.explanation}`);
    ok(clean(P.formulaFor(s)), () => `step ${i} formula clean: ${P.formulaFor(s)}`);
    ok(Number.isInteger(s.act) && s.act >= 1 && s.act <= 7 && (i === 0 || s.act >= steps[i - 1].act), `step ${i} act order`);
    if (s.facts) s.facts.forEach(([a, b]) => ok(clean(a) && clean(b), 'recap clean'));
});
ok(new Set(steps.map(s => s.act)).size === 7, 'all 7 acts present');

// Act 1: K for 20 and 21 tokens; first 20 rows identical.
const km = byKind('kmatrix');
{
    const kA = G.forward(model, story.slice(0, P.K_AT)).blocks[0].k;
    const kB = G.forward(model, story.slice(0, P.K_AT + 1)).blocks[0].k;
    let dmax = 0; for (let i = 0; i < P.K_AT * d; i++) dmax = Math.max(dmax, Math.abs(kA.data[i] - kB.data[i]));
    ok(dmax === 0 && km[0].kDiff === 0, `old K rows unchanged (${dmax})`);
    ok(km[0].k.length === P.K_AT + 1 && km[0].k[0].length === hd && km[0].newRow === P.K_AT, 'K heatmap shape [21, 16], new row last');
    km[0].k.forEach((r, i) => r.forEach((v, j) => ok(v === kB.data[i * d + j], 'K heatmap values are head 1 of layer 1')));
    let rows = 0; for (let T = prompt.length; T < N; T++) rows += T;
    ok(km[1].rows === rows && km[1].N === N, `uncached K/V rows ${rows}`);
    ok(km[1].explanation.includes(num(rows)) && km[1].explanation.includes(`${N - 1} distinct`), 'act 1 text quotes the counts');
}

// Act 2: one cached step's weights = forward's layer-1 weights on the last row.
{
    const st = byKind('onestep')[0];
    const cap = G.forward(model, story.slice(0, st.T));
    for (let h = 0; h < heads; h++) {
        const w = cap.blocks[0].heads[h].weights;
        const last = Array.from(w.data.subarray((st.T - 1) * st.T, st.T * st.T));
        ok(st.w[h].length === st.T && maxAbs(st.w[h], last) === 0, `head ${h + 1} weights over ${st.T} keys equal forward's last row`);
        ok(Math.abs(st.w[h].reduce((a, b) => a + b, 0) - 1) < 1e-5, 'weights sum to 1');
    }
    const c = byKind('cache')[0];
    ok(c.T === st.T - 1 && c.layers === 3 && c.d === 64, 'cache diagram shape');
}

// Act 3: same logits, both bars from real logits.
{
    const s3 = byKind('same')[0];
    const u = lastLogits(story.slice(0, s3.T));
    const z = Math.max(...u), e = u.map(v => Math.exp(v - z)), Z = e.reduce((a, b) => a + b, 0);
    s3.u.forEach(b => ok(Math.abs(b.p - e[b.id] / Z) < 1e-6, 'uncached bar p'));
    ok(s3.diff === 0 && s3.worst === 0 && s3.count === N - prompt.length, `act 3: zero difference over ${s3.count} steps`);
    ok(s3.u.map(b => b.id).join() === s3.c.map(b => b.id).join(), 'same top-5 both ways');
}

// Act 4: multiply-adds counted op by op.
const macU = (T) => {
    let m = 0;
    for (let l = 0; l < layers; l++) {
        m += 3 * T * d * d;                      // Q, K, V
        m += heads * T * hd * T;                 // scores, full T × T
        m += heads * T * T * hd;                 // weights × V
        m += T * d * d;                          // output projection
        m += T * d * ffn + T * ffn * d;          // feed-forward
    }
    return m + d * V;                            // logits for the last row
};
const macC = (T) => {
    let m = 0;
    for (let l = 0; l < layers; l++) m += 3 * d * d + heads * hd * T + heads * T * hd + d * d + 2 * d * ffn;
    return m + d * V;
};
{
    const M = P.macCounts(model);
    for (let T = 1; T <= 64; T++) ok(M.uncached(T) === macU(T) && M.cached(T) === macC(T), `MACs at T=${T}`);
    ok(M.perRow === 49152 && M.logits === 40960, 'per-row and logits constants');
    ok(macC(1) === macU(1), 'one token: both ways the same work');
    const cnt = byKind('count');
    const total = cnt.find(s => s.total);
    let U = 0, C = 0;
    for (let T = prompt.length; T < N; T++) U += macU(T);
    for (let T = 1; T < N; T++) C += macC(T);
    ok(total.totalU === U && total.totalC === C, `totals ${U} vs ${C}`);
    ok(total.explanation.includes(num(U)) && total.explanation.includes(num(C)) && total.explanation.includes((U / C).toFixed(1)), 'totals quoted');
    console.log(`   whole story: ${num(U)} vs ${num(C)} multiply-adds, ratio ${(U / C).toFixed(2)}`);
    ok(Math.round(U / C) === 22, `misconception card's "22 times" (${(U / C).toFixed(2)})`);
    cnt[0].series.forEach(x => ok(x.u === macU(x.T) && x.c === macC(x.T), 'series values'));
    ok(cnt[0].series.length === N - prompt.length && cnt[0].series[0].T === prompt.length, 'series covers every generation step');
}

// Predict prompts: answer = keys actually scored by the cached step at that length.
const prompts = [];
const run = P.runBoth(model, prompt);
ok(run.ids.join() === story.join(), 'runBoth uncached = independent greedy');
ok(run.cachedIds.join() === story.join(), 'cached generation writes the same story');
ok(run.cacheRows === N - 1, 'cache ends with N−1 rows');
steps.forEach((s, i) => {
    const pr = P.predictFor(s, steps[i + 1]);
    if (s.kind === 'count' && s.reveal === false) ok(!!pr, 'question step has a prompt');
    if (!pr) return;
    const next = steps[i + 1];
    const keys = run.steps.find(x => x.T === s.T).weights0[0].length;
    ok(Number(pr.options[pr.correct]) === s.T && keys === s.T, `prompt at T=${s.T}: ${keys} keys`);
    ok(next.reveal && next.T === s.T && next.c === macC(s.T) && next.u === macU(s.T), 'reveal step numbers');
    ok(next.explanation.includes(`scores ${s.T} keys`), 'reveal text quotes the answer');
    ok(s.cacheBefore === s.T - 1 && s.explanation.includes(`holds ${s.T - 1} keys`), 'question shows the cache size');
    ok(!s.explanation.includes(`${s.T} keys`) || s.T - 1 === s.T, 'question text does not leak the answer');
    ok(new Set(pr.options).size === 4 && pr.options.every(o => clean(o)), 'four distinct clean options');
    ok(clean(pr.question) && clean(pr.because), 'prompt strings clean');
    ok(pr.options.map(Number).every((v, k) => k === 0 || v === Number(pr.options[k - 1]) + 1), 'options ascending, consecutive');
    prompts.push({ ...pr, T: s.T });
});
ok(prompts.length === P.COUNT_PLAN.length, `${prompts.length} prompts`);
const pick = (p, v) => p.options.findIndex(o => Number(o) === v);
rateReport('kv-cache prompts', prompts, {
    'cache size only (T−1)': (p) => pick(p, p.T - 1),
    'cache + 2': (p) => pick(p, p.T + 1),
    'smallest option': () => 0,
    'largest option': () => 3,
    'second option': () => 1,
});

// Act 5: bugs.
for (const bug of ['noappend', 'pos0']) {
    const s5 = byKind('bug').find(s => s.bug === bug);
    const r = P.runBoth(model, prompt, { bug });
    ok(r.ids.join() === story.join(), `${bug}: uncached side unchanged`);
    // Independent: the bug's logits at each step from a float64 forward pass with the positions the bug uses.
    const P0 = prompt.length;
    let worst = 0, refWorst = 0;
    r.steps.forEach((st, i) => {
        const T = st.T;
        worst = Math.max(worst, st.maxDiff);
        const first = bug === 'noappend' ? 2 : 1;
        if (i < first) { ok(st.maxDiff === 0, `${bug}: step ${i} still exact`); if (i === 0) return; }
        if (i > 12) return;  // the float64 reference is slow; 12 steps are enough
        let rids, rpos;
        if (bug === 'noappend') { rids = [...story.slice(0, P0), story[T - 1]]; rpos = [...rids.keys()].map((k) => k); }
        else { rids = story.slice(0, T); rpos = rids.map((_, k) => (k < P0 ? k : 0)); }
        const ref = ref64(rids, rpos);
        const dd = maxAbs(ref, st.c);
        refWorst = Math.max(refWorst, dd);
        ok(dd < 2e-3, `${bug} step ${i}: cached logits match the float64 model of the bug (${dd.toExponential(2)})`);
        if (i >= first) ok(st.maxDiff > 0, `${bug} step ${i}: differs from the correct run`);
    });
    ok(s5.worst === worst && s5.first === (bug === 'noappend' ? 2 : 1), `${bug}: worst ${worst.toFixed(2)}, first drift at step ${s5.first}`);
    if (bug === 'noappend') {
        const gram = (k) => r.cachedIds.slice(k, k + 8).join();
        const seen = new Set(); let loops = false;
        for (let k = r.prompt; k + 8 <= r.cachedIds.length; k++) { if (seen.has(gram(k))) loops = true; seen.add(gram(k)); }
        ok(loops, 'noappend: its own text repeats an 8-token run (the "loop" in the text)');
    }
    ok(s5.cachedIds.join() === r.cachedIds.join() && s5.cachedIds.join() !== story.join(), `${bug}: its own text differs`);
    // Its own text replayed independently, token by token.
    const gen = [...prompt];
    while (gen.length < ctx) {
        const P1 = prompt.length;
        let rids, rpos;
        if (gen.length === P1) { rids = gen; rpos = gen.map((_, k) => k); }
        else if (bug === 'noappend') { rids = [...gen.slice(0, P1), gen[gen.length - 1]]; rpos = rids.map((_, k) => k); }
        else { rids = gen; rpos = gen.map((_, k) => (k < P1 ? k : 0)); }
        const c = argmax(ref64(rids, rpos));
        gen.push(c);
        if (c === 10) break;
        if (gen.length > P1 + 25) break;
    }
    const n = gen.length;
    ok(r.cachedIds.slice(0, n).join() === gen.join(), `${bug}: own text replayed by the float64 model (${n} tokens)`);
    const diffAt = r.cachedIds.findIndex((id, i) => id !== story[i]);
    ok(s5.diffAt === diffAt && s5.explanation.includes(`token ${diffAt}`), `${bug}: text departs at token ${diffAt}`);
    console.log(`   ${bug}: worst ${worst.toFixed(2)}, departs at token ${diffAt}: ${JSON.stringify(tok.decode(r.cachedIds.slice(1)))}`);
}

// Act 6: memory.
{
    const m = byKind('memory')[0];
    ok(m.perTok === 2 * 3 * 64 && m.perTok * 64 === 24576, 'cache per token 384, 24,576 for 64 tokens');
    ok(m.explanation.includes('24,576') && m.explanation.includes('96 KiB'), 'full-window size quoted');
    ok(m.bigPerTok === 262144 && m.bigPerTok * 2 / 1024 === 512 && m.bigPerTok * 2 * 4096 / 1024 ** 3 === 2, 'scale-up: 512 KiB per token, 2 GiB at 4,096');
    ok(m.explanation.includes('512 KiB') && m.explanation.includes('2 GiB'), 'scale-up quoted');
}

// Explore: own prompts both ways, with and without bugs.
for (const text of ['One day,', 'Last week, Lily lost her blue hat.', 'After lunch, Omar and Zoe', '', 'x'.repeat(200)]) {
    const p = enc(text).slice(0, ctx - 1);
    const r = P.runBoth(model, p);
    ok(r.cachedIds.join() === r.ids.join() && Math.max(...r.steps.map(x => x.maxDiff)) === 0, `explore "${text.slice(0, 20)}": cached = uncached`);
    ok(r.ids.length <= ctx && r.cachedIds.length <= ctx, 'explore stays inside the window');
    ok(Number.isFinite(r.msU) && Number.isFinite(r.msC), 'timings finite');
}
{
    const p = enc('Last week, Lily lost her blue hat.');
    const g = P.generateCached(model, p, null);
    ok(g.rows === g.ids.length - 1 || g.ids.length === ctx, 'generateCached rows');
}

console.log(`   prompt rates above; quiz check: 2 × 3 × 64 × 64 = ${2 * 3 * 64 * 64}`);
{ const src = (await import("node:fs")).readFileSync(path.join(root, "app/language-models/kv-cache/page.js"), "utf8"); ok(src.includes("22 times fewer multiply-adds") && src.includes("Over 2,412 positions in 40 held-out stories"), "misconception card quotes the measured numbers"); }
H.done();
