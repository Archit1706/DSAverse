// Next-Token Prediction page: node next-token-prediction.test.mjs <repo root>
// Ground truth is independent of the page's helpers: bigram counts from a Map
// over the encoded corpus, GPT probabilities from a float64 softmax of the
// last-row logits of a fresh forward pass per prefix, and losses from −ln p.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { slicePage, loadModel, harness, clean, rateReport } from './_slice.mjs';

const root = process.argv[2] ?? process.cwd();
const H = harness('next-token-prediction');
const { ok } = H;
const { G, model } = await loadModel(root);
const S = await import(pathToFileURL(path.join(root, 'lib/ml/stories.js')).href);
const P = await slicePage(root, 'app/language-models/next-token-prediction/page.js', {
    name: 'next-token-prediction',
    imports: [['{ forward, nextToken, rankTokens }', 'lib/ml/tinyGpt.js'], ['{ row, softmax }', 'lib/ml/tensor.js'], ['{ storyCorpus, generateStories }', 'lib/ml/stories.js']],
    icons: ['Compass', 'MousePointer2', 'HelpCircle', 'Hash', 'Eye', 'Brain', 'Target', 'BarChart3', 'ListChecks', 'Wrench', 'Plus'],
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'buildBigram', 'bigramP', 'unigramP', 'bigramRow', 'scoreStory', 'pickPositions', 'gptRows', 'idsFor', 'ALPHA', 'LOSS_BUCKETS', 'SCORE_ORDER', 'HELD_OUT_COUNT', 'HELD_OUT_SEED', 'FOX', 'ASK'],
});
const tok = model.tokenizer, V = 640;

/* Independent float64 softmax of the model's last-row logits. */
function truthProbs(ids) {
    const { logits } = G.forward(model, ids, { capture: false });
    const z = Array.from(logits.data.subarray((logits.rows - 1) * V, logits.rows * V));
    const m = Math.max(...z);
    const e = z.map(x => Math.exp(x - m));
    const s = e.reduce((a, b) => a + b, 0);
    return e.map(x => x / s);
}

/* 1. Bigram counts against a Map. */
const corpusIds = tok.encode(S.storyCorpus());
ok(corpusIds.length === 738953, () => `corpus tokens ${corpusIds.length}`);
const bg = P.buildBigram(corpusIds, V);
const pairs = new Map(), rowTot = new Map();
for (let i = 0; i + 1 < corpusIds.length; i++) {
    const k = corpusIds[i] * 1000 + corpusIds[i + 1];
    pairs.set(k, (pairs.get(k) ?? 0) + 1);
    rowTot.set(corpusIds[i], (rowTot.get(corpusIds[i]) ?? 0) + 1);
}
let nz = 0;
for (let i = 0; i < V * V; i++) if (bg.counts[i] > 0) nz++;
ok(nz === pairs.size, `non-zero cells ${nz} vs ${pairs.size}`);
for (const [k, n] of pairs) ok(bg.counts[Math.floor(k / 1000) * V + (k % 1000)] === n, () => `pair ${k}`);
for (const [a, n] of rowTot) ok(bg.rowTotal[a] === n, () => `row total ${a}`);
for (let a = 0; a < V; a += 7) {
    const r = P.bigramRow(bg, a);
    ok(Math.abs(r.reduce((s, x) => s + x, 0) - 1) < 1e-9, () => `bigram row ${a} sums to 1`);
    ok(r.every(x => x > 0), 'smoothing keeps every pair possible');
}
let uSum = 0;
for (let b = 0; b < V; b++) uSum += P.unigramP(bg, b);
ok(Math.abs(uSum - 1) < 1e-9, 'unigram sums to 1');

/* 2. gptRows against one fresh forward pass per prefix. */
const fox = P.idsFor(model, P.FOX);
const rows = P.gptRows(model, fox);
for (let i = 0; i < fox.length; i += 3) {
    const t = truthProbs(fox.slice(0, i + 1));
    ok(t.every((x, j) => Math.abs(x - rows[i][j]) < 1e-5), () => `gptRows row ${i}`);
}

/* 3. The tour. */
const steps = P.generateSteps(model, bg);
const prompts = [];
steps.forEach((s, i) => {
    ok(clean(s.explanation), () => `explanation ${i}: ${s.explanation}`);
    ok(clean(P.formulaFor(s)), () => `formula ${i}`);
    const pr = P.predictFor(s, steps[i + 1]);
    if (pr) {
        prompts.push(pr);
        ok(clean(pr.question) && clean(pr.because) && pr.options.every(clean), 'prompt strings clean');
        ok(new Set(pr.options).size === pr.options.length, 'prompt labels unique');
        const L = -Math.log(s.p);
        const truth = L < 0.1 ? 0 : L < 0.7 ? 1 : L < 2.3 ? 2 : 3;
        ok(pr.correct === truth, () => `prompt bucket ${pr.correct} vs ${truth} (L=${L})`);
        const nx = steps[i + 1];
        ok(nx.reveal && Math.abs(nx.loss - L) < 1e-12 && nx.n === s.n, 'next step reveals this loss');
        ok(Math.min(...[0.1, 0.7, 2.3].map(e => Math.abs(L - e))) >= 0.05, 'not within 0.05 of a bucket edge');
    }
    if (s.kind === 'score' && !s.reveal) {
        ok(Math.abs(s.loss + Math.log(s.p)) < 1e-12, 'loss = −ln p');
        ok(s.items.some(x => x.id === s.actual), 'the actual token is among the bars');
        ok(new Set(s.items.map(x => x.id)).size === s.items.length, 'bar keys unique');
    }
    if (s.kind === 'bigram-row') {
        s.rows.forEach(r => {
            ok(r.count === (pairs.get(s.prev * 1000 + r.id) ?? 0), 'bigram row count');
            ok(Math.abs(r.p - (r.count + 0.01) / (rowTot.get(s.prev) + 0.01 * V)) < 1e-12, 'bigram row p');
        });
        ok(s.rowTotal === rowTot.get(s.prev), 'bigram row total');
    }
    if (s.kind === 'bigram-grid') {
        ok(s.nonzero === pairs.size, 'grid non-zero count');
        ok(new Set(s.labels).size === s.labels.length, 'grid labels unique');
    }
    if (s.kind === 'twins' && s.which === 'bigram') ok(s.twins[0].items.every((x, k) => x.id === s.twins[1].items[k].id && x.p === s.twins[1].items[k].p), 'bigram identical for the twins');
    if (s.kind === 'recap') s.facts.flat().forEach(f => ok(clean(f), 'recap clean'));
});
ok(prompts.length === 8, `8 prompts (${prompts.length})`);
const rate = rateReport('loss-bucket prompts', prompts, {
    'p ≥ 0.5 → 0.1–0.7, else 0.7–2.3': (p) => (Number(p.question.match(/p = ([\d.]+)/)[1]) >= 0.5 ? 1 : 2),
    'always "below 0.1"': () => 0,
});
ok(rate.best <= rate.chance + 0.1, 'best fixed button within 10 points of chance');

/* Score steps against independent probabilities over the same held-out stories. */
const held = S.generateStories(P.HELD_OUT_COUNT, P.HELD_OUT_SEED);
const train = new Set(S.generateStories(12000, 2026));
ok(held.every(h => !train.has(h)), 'held-out stories are not in the training set');
const scoreSteps = steps.filter(s => s.kind === 'score' && !s.reveal);
const scored = held.map(h => P.scoreStory(model, bg, h));
for (const s of scoreSteps) {
    // find the story/position the step came from via its context tail
    const hit = scored.flatMap((sc, k) => sc.pos.map(x => ({ k, x, ids: sc.ids }))).find(({ x, ids }) => x.next === s.actual && Math.abs(x.p - s.p) < 1e-12 && ids.slice(Math.max(0, x.i - 14), x.i).join() === s.context.map(c => c.id).join());
    ok(hit, 'score step found in the held-out stream');
    if (hit) {
        const t = truthProbs(hit.ids.slice(0, hit.x.i));
        ok(Math.abs(t[s.actual] - s.p) < 1e-5, () => `score p ${s.p} vs ${t[s.actual]}`);
    }
}

/* Act 6 losses recomputed independently. */
const lossStep = steps.find(s => s.kind === 'losses');
let lg = 0, lb = 0, lu = 0, n = 0;
const uniTot = corpusIds.length - 1;
const uniCount = new Map();
for (let i = 1; i < corpusIds.length; i++) uniCount.set(corpusIds[i], (uniCount.get(corpusIds[i]) ?? 0) + 1);
for (const h of held) {
    const x = [10, ...tok.encode(h), 10].slice(0, 65);
    const { logits } = G.forward(model, x.slice(0, -1), { capture: true });
    for (let i = 0; i + 1 < x.length; i++) {
        const z = Array.from(logits.data.subarray(i * V, (i + 1) * V));
        const m = Math.max(...z), lse = m + Math.log(z.reduce((a, v) => a + Math.exp(v - m), 0));
        lg += lse - z[x[i + 1]];
        lb += -Math.log(((pairs.get(x[i] * 1000 + x[i + 1]) ?? 0) + 0.01) / (rowTot.get(x[i]) + 0.01 * V));
        lu += -Math.log(((uniCount.get(x[i + 1]) ?? 0) + 0.01) / (uniTot + 0.01 * V));
        n++;
    }
}
ok(lossStep.tokens === n, `token count ${lossStep.tokens} vs ${n}`);
const [u, b, g] = lossStep.losses.map(l => l.loss);
ok(Math.abs(u - lu / n) < 1e-6 && Math.abs(b - lb / n) < 1e-9 && Math.abs(g - lg / n) < 1e-5, () => `losses ${u} ${b} ${g} vs ${lu / n} ${lb / n} ${lg / n}`);
console.log(`tour losses over ${held.length} stories, ${n} tokens: unigram ${(lu / n).toFixed(3)} bigram ${(lb / n).toFixed(3)} gpt ${(lg / n).toFixed(3)}`);

/* 4. Fixed numbers the page quotes, over 300 held-out stories. */
const NAMES = ['Mia', 'Sam', 'Leo', 'Ava', 'Noah', 'Zoe', 'Max', 'Lily', 'Ben', 'Ella', 'Omar', 'Nina', 'Theo', 'Ruby', 'Kai', 'Iris'];
const nameIds = new Set(NAMES.map(x => tok.encode(' ' + x)).filter(e => e.length === 1).map(e => e[0]));
ok(nameIds.size === 16, '16 single-token names');
let cg = 0, cb = 0, cn = 0; lg = 0; lb = 0; n = 0;
for (const h of S.generateStories(300, 99)) {
    const x = [10, ...tok.encode(h), 10].slice(0, 65);
    const { logits } = G.forward(model, x.slice(0, -1), { capture: true });
    for (let i = 0; i + 1 < x.length; i++) {
        const z = Array.from(logits.data.subarray(i * V, (i + 1) * V));
        const m = Math.max(...z), se = z.reduce((a, v) => a + Math.exp(v - m), 0);
        const p = Math.exp(z[x[i + 1]] - m) / se;
        const pb = ((pairs.get(x[i] * 1000 + x[i + 1]) ?? 0) + 0.01) / (rowTot.get(x[i]) + 0.01 * V);
        lg += -Math.log(p); lb += -Math.log(pb); n++;
        if (nameIds.has(x[i + 1]) && x.slice(0, i + 1).includes(x[i + 1])) { cg += p; cb += pb; cn++; }
    }
}
console.log(`300 stories: name copies ${cn}, gpt ${(cg / cn).toFixed(3)}, bigram ${(cb / cn).toFixed(3)}; loss bigram ${(lb / n).toFixed(3)} gpt ${(lg / n).toFixed(3)}`);
ok(cn === 1596, 'misconception: 1,596 name positions');
ok((cg / cn).toFixed(2) === '0.97' && (cb / cn).toFixed(2) === '0.04', 'misconception: 0.97 vs 0.04');
ok((lg / n).toFixed(2) === '0.35' && (lb / n).toFixed(2) === '1.84', 'misconception: 0.35 vs 1.84');
const ask = P.ASK.map(a => truthProbs(P.idsFor(model, a)));
ok(ask[0][tok.encode(' Sam')[0]] > 0.99 && ask[1][tok.encode(' Nina')[0]] > 0.99, 'GPT copies the sad friend');
ok(corpusIds.length.toLocaleString('en-US') === '738,953', 'loading text: 738,953 tokens');

/* 5. Quiz: −ln 0.5 ≈ 0.69. */
ok(Math.abs(-Math.log(0.5) - 0.6931) < 1e-4, 'quiz −ln 0.5');

H.done();
