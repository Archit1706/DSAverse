// The Context Window page: node the-context-window.test.mjs <repo root>
// Ground truth: the stories regenerated from lib/ml/stories.js and checked
// against the training corpus; every probability recomputed from a fresh
// forward pass on exactly the tokens the window allows, with a float64
// softmax; the swap act checked by comparing the two windows token by token;
// the forgetting rule swept over every window size on every recall point of
// Kai's story; the 300-story recall statistics rerun; each attention grid
// recomputed from a separate run on the prefix (causality makes it the
// top-left block of the full run).
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { slicePage, loadModel, harness, clean, rateReport } from './_slice.mjs';

const root = process.argv[2] ?? process.cwd();
const H = harness('the-context-window');
const { ok } = H;
const { G, model } = await loadModel(root);
const S = await import(pathToFileURL(path.join(root, 'lib/ml/stories.js')).href);
const P = await slicePage(root, 'app/language-models/the-context-window/page.js', {
    name: 'the-context-window',
    imports: [['{ forward, nextToken, rankTokens }', 'lib/ml/tinyGpt.js'], ['{ sequential }', 'components/ml/colors.js']],
    icons: ['Compass', 'MousePointer2', 'Ruler', 'Scissors', 'MoveRight', 'EyeOff', 'ScanSearch', 'Grid3x3', 'TrendingUp', 'ListChecks', 'Wrench', 'AlertTriangle'],
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'KAI', 'ELLA', 'MAP', 'LONG_TAIL', 'RECALL_PLAN', 'PLACE_Q', 'GRID', 'RECALL_STATS', 'CTX'],
});
const tok = model.tokenizer, V = 640;
const enc = (s) => [10, ...tok.encode(s)];
const lastProbs = (ids) => { const { logits } = G.forward(model, ids, { capture: false }); const z = Array.from(logits.data.subarray((logits.rows - 1) * V, logits.rows * V)); const m = Math.max(...z); const e = z.map(v => Math.exp(v - m)); const t = e.reduce((a, b) => a + b, 0); return e.map(v => v / t); };
const argmax = (p) => p.reduce((b, v, i) => (v > p[b] ? i : b), 0);
const steps = P.generateSteps(model);
const byKind = (k) => steps.filter(s => s.kind === k);

/* 1. The stories: held out, and Kai's fills the window exactly. */
const held = S.generateStories(30, 99);
ok(held[17] === P.KAI && held[5] === P.ELLA && held[16] === P.MAP, 'stories are generateStories(30, 99) #17, #5, #16');
const train = new Set(S.storyCorpus().split('\n'));
ok(!train.has(P.KAI) && !train.has(P.ELLA) && !train.has(P.MAP), 'none of the three is in the training set');
const kai = enc(P.KAI), ella = enc(P.ELLA), map = enc(P.MAP);
ok(kai.length === 64, `Kai's story is 64 tokens (${kai.length})`);
ok(model.config.ctx === 64 && model.weights?.wpe?.rows !== undefined ? model.weights.wpe.rows === 64 : true, 'position table has 64 rows');

/* 2. Overflow: the real error, and 64 tokens run. */
const long = [...kai, ...ella.slice(0, P.LONG_TAIL)];
let err = '';
try { G.forward(model, long, { capture: false }); } catch (e) { err = e.message; }
ok(err.length > 0 && byKind('overflow')[0].error === err, `overflow error: ${err}`);
ok(err.includes('111'), 'error names 111 tokens');
let ran = true; try { G.forward(model, kai, { capture: false }); } catch { ran = false; }
ok(ran, '64 tokens run');

/* 3. Truncation and the swap. */
const st2 = byKind('long')[0];
ok(st2.ids.join() === long.join() && st2.start === long.length - 64 && st2.start === 47, 'long text and window start');
const pl = lastProbs(long.slice(-64));
st2.top.forEach(t => ok(Math.abs(t.p - pl[t.id]) < 1e-5, 'long probs'));
ok(st2.top[0].id === argmax(pl) && tok.decode([st2.top[0].id]) === ' Omar', 'long: top is Omar');
const sw = byKind('swap')[0];
ok(sw.ids.slice(-64).join() === long.slice(-64).join(), 'swap keeps the same 64-token window');
ok(sw.ids.slice(0, 47).join() === map.slice(0, 47).join() && sw.ids.slice(0, 47).join() !== long.slice(0, 47).join(), 'swap replaces the dropped tokens');
const ps = lastProbs(sw.ids.slice(-64));
ok(ps.every((v, i) => v === pl[i]) && sw.maxDiff === 0, 'swap: identical probabilities');

/* 4. Sliding: independent greedy, dropped token = first of the old window. */
let ids = [...long];
byKind('slide').forEach((s, k) => {
    const p = lastProbs(ids.slice(-64));
    const c = argmax(p);
    const dropped = ids.slice(-64)[0];
    ids = [...ids, c];
    ok(s.added === c && s.dropped === dropped && s.ids.join() === ids.join() && s.start === ids.length - 64, `slide ${k}`);
    ok(s.explanation.includes(`token ${ids.length - 64} of the text`), 'slide: 1-indexed position of the dropped token');
});

/* 5. Forgetting prompts. */
const prompts = [];
steps.forEach((s, i) => {
    const pr = P.predictFor(s, steps[i + 1]);
    if (!pr) { if (s.kind === 'recall' && s.reveal === false) ok(false, 'question step without a prompt'); return; }
    const next = steps[i + 1];
    let prev = -1; for (let j = s.ids.length - 1; j >= 0; j--) if (kai[j] === s.target) { prev = j; break; }
    const d = s.ids.length - prev;
    const probs = lastProbs(kai.slice(0, s.ids.length).slice(-s.W));
    const recalled = argmax(probs) === s.target;
    ok(s.d === d && s.target === kai[s.ids.length], `prompt ${s.k}: d`);
    ok(pr.correct === (recalled ? 0 : 1), `prompt ${s.k}: correct matches the model`);
    ok(recalled === (d <= s.W), `prompt ${s.k}: recalled iff the mention is in the window (d ${d}, W ${s.W})`);
    ok(next.top[0].id === argmax(probs) && Math.abs(next.p - probs[s.target]) < 1e-5, `prompt ${s.k}: reveal matches`);
    ok([pr.question, pr.because, ...pr.options].every(clean) && new Set(pr.options).size === pr.options.length, 'clean prompt strings');
    prompts.push({ ...pr, step: s });
});
ok(prompts.length === P.RECALL_PLAN.length, `${P.RECALL_PLAN.length} prompts`);
const rep = rateReport('forgetting prompts', prompts, {
    'always yes': () => 0,
    ...Object.fromEntries([4, 8, 14, 20, 23].map(t => [`yes if W ≥ ${t}`, (p) => (p.step.W >= t ? 0 : 1)])),
    ...Object.fromEntries([4, 8, 14, 20, 23].map(t => [`yes if d ≤ ${t}`, (p) => (p.step.d <= t ? 0 : 1)])),
    'opposite of previous answer': (p) => { const k = prompts.indexOf(p); return k ? 1 - prompts[k - 1].correct : 0; },
    'same as previous answer': (p) => { const k = prompts.indexOf(p); return k ? prompts[k - 1].correct : 0; },
});
ok(rep.best - rep.chance <= 0.1, 'best fixed button within 10 points');
// The rule over every window size at every recall point in Kai's story.
let sweep = 0, holds = 0;
for (let qi = 2; qi < kai.length; qi++) {
    const w = tok.decode([kai[qi]]);
    if (!/^ [A-Za-z]{3,}$/.test(w)) continue;
    let prev = -1; for (let j = qi - 1; j >= 0; j--) if (kai[j] === kai[qi]) { prev = j; break; }
    if (prev < 0) continue;
    const d = qi - prev;
    if (argmax(lastProbs(kai.slice(prev + 1, qi))) === kai[qi]) continue;   // guessable without the mention
    for (let W = 1; W <= qi; W++) {
        const r = argmax(lastProbs(kai.slice(0, qi).slice(-W))) === kai[qi];
        sweep++; if (r === (d <= W)) holds++;
    }
}
console.log(`rule "top guess is the word iff d ≤ W": holds for ${holds}/${sweep} (point, window) pairs in Kai's story`);
ok(holds / sweep > 0.95, 'the rule holds for nearly every window');

/* 6. Inside, unused. */
const un = byKind('unused')[0];
const pp = lastProbs(ella.slice(0, P.PLACE_Q));
const place = ella[P.PLACE_Q];
ok(tok.decode([place]) === ' kitchen' && un.ids.length - un.mention === 42, 'kitchen, 42 tokens back');
ok(Math.abs(un.p - pp[place]) < 1e-5 && un.p < 0.1, `P(kitchen) ${un.p}`);
const rank = [...pp.keys()].sort((a, b) => pp[b] - pp[a] || a - b).indexOf(place) + 1;
ok(un.rank === rank, `rank ${rank}`);

/* 7. The 300-story statistics, rerun. */
const stories = S.generateStories(300, 99);
const near = { n: 0, p: 0, top: 0, cut: 0, dMax: 0 }, far = { n: 0, p: 0, top: 0, cut: 0, dMin: 99, dMax: 0, places: new Set() };
for (const s of stories) {
    const x = enc(s);
    for (let qi = 2; qi < x.length; qi++) {
        if (!/^ [A-Za-z]{3,}$/.test(tok.decode([x[qi]]))) continue;
        const prevs = []; for (let i = 1; i < qi; i++) if (x[i] === x[qi]) prevs.push(i);
        if (prevs.length !== 1) continue;
        const d = qi - prevs[0];
        const cutP = lastProbs(x.slice(prevs[0] + 1, qi).slice(-64))[x[qi]];
        if (cutP > 0.2) continue;
        const full = lastProbs(x.slice(0, qi).slice(-64));
        const B = d <= 30 ? near : d >= 41 ? far : null;
        ok(B !== null, `no case at d ${d}`);
        if (!B) continue;
        B.n++; B.p += full[x[qi]]; B.cut += cutP; if (argmax(full) === x[qi]) B.top++;
        if (B === near) near.dMax = Math.max(near.dMax, d); else { far.dMin = Math.min(far.dMin, d); far.dMax = Math.max(far.dMax, d); far.places.add(x[qi]); }
    }
}
const R = P.RECALL_STATS;
const r3 = (x) => Math.round(x * 1000) / 1000;
console.log(`near: n ${near.n}, P ${r3(near.p / near.n)}, top-1 ${(100 * near.top / near.n).toFixed(1)}%, cut ${r3(near.cut / near.n)}, dMax ${near.dMax}; far: n ${far.n}, P ${r3(far.p / far.n)}, top-1 ${(100 * far.top / far.n).toFixed(1)}%, cut ${r3(far.cut / far.n)}, d ${far.dMin}-${far.dMax}, places ${far.places.size}`);
ok(near.n === R.near.n && r3(near.p / near.n) === R.near.p && (100 * near.top / near.n).toFixed(1) === String(R.near.top1) && r3(near.cut / near.n) === R.near.cut && near.dMax === R.near.dMax, 'near statistics');
ok(far.n === R.far.n && r3(far.p / far.n) === R.far.p && (100 * far.top / far.n).toFixed(1) === String(R.far.top1) && r3(far.cut / far.n) === R.far.cut && far.dMin === R.far.dMin && far.dMax === R.far.dMax && far.places.size === R.far.places, 'far statistics');
ok(Math.abs(R.far.p - 1 / R.far.places) < 0.001, 'far P is chance among the places');

/* 8. The grids: separate runs on each prefix; rows sum to 1; future masked. */
byKind('grid').forEach(g => {
    const { blocks } = G.forward(model, kai.slice(0, g.T), { capture: true });
    const w = blocks[P.GRID.layer].heads[P.GRID.head].weights;
    let mx = 0;
    for (let i = 0; i < g.T; i++) {
        let sum = 0;
        for (let j = 0; j < g.T; j++) {
            mx = Math.max(mx, Math.abs(w.data[i * g.T + j] - g.w[i][j]));
            if (j > i) ok(g.w[i][j] === 0, 'future masked');
            sum += g.w[i][j];
        }
        ok(Math.abs(sum - 1) < 1e-4, 'row sums to 1');
    }
    ok(mx < 1e-5, `grid ${g.T}: prefix run equals the block (max diff ${mx})`);
    ok(g.explanation.includes((g.T * g.T).toLocaleString('en-US')) && g.explanation.includes((g.T * (g.T + 1) / 2).toLocaleString('en-US')) && g.explanation.includes((g.T * g.T * 12).toLocaleString('en-US')), `grid ${g.T}: counts`);
});

/* 9. Scaling numbers and every string. */
ok(8192 ** 2 === 67108864 && 131072 ** 2 === 17179869184, 'scale: 67 million and 17 billion');
ok(byKind('scale')[0].explanation.includes('67 million') && byKind('scale')[0].explanation.includes('17 billion'), 'scale text');
for (const s of steps) {
    ok(clean(s.explanation), () => `explanation: ${s.explanation}`);
    ok(clean(P.formulaFor(s)), () => `formula: ${P.formulaFor(s)}`);
}
const recap = steps[steps.length - 1];
recap.facts.forEach(([a, b]) => ok(clean(a) && clean(b), 'recap'));
ok(recap.facts[2][1].includes('window of 14 (0.999)') && recap.facts[2][1].includes('lost at 13 (0.054)'), () => `recap quotes the tour: ${recap.facts[2][1]}`);
ok(steps.length === 36, `36 steps (${steps.length})`);
ok((4000 / 1000) ** 2 === 16, 'quiz: 16 times');

H.done(`best fixed button ${(100 * rep.best).toFixed(1)}% vs chance ${(100 * rep.chance).toFixed(1)}%`);
