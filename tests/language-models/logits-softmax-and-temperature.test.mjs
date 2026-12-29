// Logits, Softmax and Temperature page: node logits-softmax-and-temperature.test.mjs <repo root>
// Checks the page's softmax against an independent log-sum-exp in float64,
// the three properties the brief names (rows sum to 1, invariant to an added
// constant, T → 0 gives the argmax), the float32 overflow break, the ratio
// prompts against fresh forward passes, and every number quoted in fixed text.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { slicePage, loadModel, harness, clean, rateReport } from './_slice.mjs';

const root = process.argv[2] ?? process.cwd();
const H = harness('logits-softmax-and-temperature');
const { ok } = H;
const { G, model } = await loadModel(root);
const S = await import(pathToFileURL(path.join(root, 'lib/ml/stories.js')).href);
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const P = await slicePage(root, 'app/language-models/logits-softmax-and-temperature/page.js', {
    name: 'logits-softmax-and-temperature',
    imports: [['{ nextToken }', 'lib/ml/tinyGpt.js']],
    icons: ['Compass', 'MousePointer2', 'BarChart3', 'Sigma', 'MoveVertical', 'Thermometer', 'Target', 'Flame', 'ListChecks', 'Wrench'],
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'softmaxT', 'naiveSoftmax32', 'entropyBits', 'tableOf', 'logitsFor', 'PREFIXES', 'PROMPT_PLAN', 'RATIO_BUCKETS', 'F32_LOG_MAX', 'sci'],
});
const V = 640, tok = model.tokenizer;

/* Independent float64 softmax by log-sum-exp. */
function lse(xs) { let m = -Infinity; for (const x of xs) m = Math.max(m, x); let s = 0; for (const x of xs) s += Math.exp(x - m); return m + Math.log(s); }
const truthSoftmax = (z, T = 1) => { const s = z.map(v => v / T); const L = lse(s); return s.map(v => Math.exp(v - L)); };
const truthLogits = (text) => { const { logits } = G.forward(model, [10, ...tok.encode(text)], { capture: false }); return Array.from(logits.data.subarray((logits.rows - 1) * V, logits.rows * V)); };
const truthH = (p) => { let h = 0; for (const x of p) if (x > 0) h -= x * Math.log(x) / Math.LN2; return h; };

/* 1. Softmax properties over random logits. */
const rng = createRng(31);
for (let t = 0; t < 400; t++) {
    const n = 2 + rng.int(0, 60);
    const z = Array.from({ length: n }, () => rng.normal() * (1 + rng.int(0, 8)));
    const T = 10 ** (rng.next() * 2.6 - 1.3);
    const c = rng.int(-20, 30);
    const p = P.softmaxT(z, T).p;
    const pc = P.softmaxT(z, T, c).p;
    const truth = truthSoftmax(z, T);
    ok(Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 1e-12, 'row sums to 1');
    ok(p.every((x, i) => Math.abs(x - truth[i]) < 1e-12), 'matches log-sum-exp softmax');
    ok(pc.every((x, i) => Math.abs(x - p[i]) < 1e-12), 'invariant to an added constant');
    ok(Math.abs(P.entropyBits(p) - truthH(truth)) < 1e-9, 'entropy');
    const arg = z.indexOf(Math.max(...z));
    const sorted = [...z].sort((a, b) => b - a);
    if (sorted[0] - sorted[1] > 1e-3) ok(P.softmaxT(z, 1e-5).p[arg] > 0.999999, 'T → 0 puts everything on the argmax');
    const hot = P.softmaxT(z, 1e7).p;
    ok(hot.every(x => Math.abs(x - 1 / n) < 1e-5), 'T → ∞ is uniform');
    const rank = (q) => q.map((_, i) => i).sort((a, b) => q[b] - q[a] || a - b).join();
    ok(rank(P.softmaxT(z, T).p) === rank(z), 'temperature never reorders');
    // the float32 break
    const naive = P.naiveSoftmax32(z, T, c);
    const top = Math.max(...z.map(v => (v + c) / T));
    if (top > P.F32_LOG_MAX + 1e-3) ok(naive.some(Number.isNaN), () => `overflow at ${top} gives NaN`);
    else if (top < P.F32_LOG_MAX - 1e-3 && top > -80) ok(naive.every((x, i) => Math.abs(x - p[i]) < 1e-5), () => `naive float32 agrees below overflow (${top})`);
}
ok(Math.abs(P.F32_LOG_MAX - 88.7228) < 1e-3, 'float32 max = e^88.72');

/* 2. tableOf against the model, every prefix and a range of T and c. */
const modelZ = Object.fromEntries(P.PREFIXES.map(p => [p.id, truthLogits(p.text)]));
for (const pf of P.PREFIXES) {
    const z = P.logitsFor(model, pf.text);
    ok(z.every((v, i) => Math.abs(v - modelZ[pf.id][i]) < 1e-9), `logitsFor ${pf.id}`);
    for (const T of [0.05, 0.1, 0.5, 1, 2, 5, 100]) for (const c of [0, 5, -7]) {
        const t = P.tableOf(z, { T, c, k: 6 });
        const truth = truthSoftmax(z, T);
        const order = z.map((_, i) => i).sort((a, b) => z[b] - z[a] || a - b);
        t.rows.forEach((r, k) => ok(r.id === order[k] && Math.abs(r.p - truth[r.id]) < 1e-12, 'table row'));
        ok(Math.abs(t.rows.reduce((a, r) => a + r.p, 0) + t.rest.p - 1) < 1e-12, 'table rows + rest sum to 1');
        ok(t.rest.count === 634, 'rest count');
        ok(Math.abs(t.H - truthH(truth)) < 1e-9, 'table entropy');
    }
}

/* 3. The tour. */
const steps = P.generateSteps(model);
const prompts = [];
let reveals = 0;
steps.forEach((s, i) => {
    ok(clean(s.explanation), () => `explanation ${i}: ${s.explanation}`);
    ok(clean(P.formulaFor(s)), () => `formula ${i}: ${P.formulaFor(s)}`);
    if (s.rows) ok(new Set(s.rows.map(r => r.id)).size === s.rows.length, 'row keys unique');
    if (s.kind === 'table' || s.kind === 'ratio') {
        const truth = truthSoftmax(modelZ[s.prefix], s.T);
        s.rows.forEach(r => ok(Math.abs(r.p - truth[r.id]) < 1e-9, () => `step ${i} p`));
        if (s.cols.includes('exp')) {
            s.rows.forEach(r => ok(Math.abs(r.e / Math.exp((r.z + s.c) / s.T) - 1) < 1e-9, 'exp column'));
            ok(Math.abs(s.sumE / modelZ[s.prefix].reduce((a, v) => a + Math.exp((v + s.c) / s.T), 0) - 1) < 1e-9, 'exp sum');
        }
    }
    const pr = P.predictFor(s, steps[i + 1]);
    if (pr) {
        prompts.push(pr);
        ok(clean(pr.question) && clean(pr.because) && pr.options.every(clean), 'prompt strings clean');
        ok(new Set(pr.options).size === 4, 'labels unique');
        const z = modelZ[s.prefix];
        const sorted = [...z].sort((a, b) => b - a);
        const x = (sorted[0] - sorted[1]) / s.T;
        const truthBucket = x < Math.log(2) ? 0 : x < Math.log(10) ? 1 : x < Math.log(100) ? 2 : 3;
        ok(pr.correct === truthBucket, () => `prompt ${s.prefix} T=${s.T}: ${pr.correct} vs ${truthBucket}`);
        const nx = steps[i + 1];
        const truth = truthSoftmax(z, s.T);
        const ratio = truth[nx.rows[0].id] / truth[nx.rows[1].id];
        ok(nx.reveal && Math.abs(Math.log(ratio) - x) < 1e-9, 'the next step reveals exactly this ratio');
        ok(Math.min(...[2, 10, 100].map(e => Math.abs(x - Math.log(e)))) >= 0.15, 'clear of bucket edges');
        prompts[prompts.length - 1].meta = { gap: sorted[0] - sorted[1], T: s.T };
    }
    if (s.kind === 'ratio' && s.reveal) reveals++;
    if (s.kind === 'recap') s.facts.flat().forEach(f => ok(clean(f), 'recap'));
});
ok(prompts.length === 8 && reveals === 8, `8 prompts (${prompts.length})`);
const bucketOf = (x) => (x < Math.log(2) ? 0 : x < Math.log(10) ? 1 : x < Math.log(100) ? 2 : 3);
const rate = rateReport('ratio prompts', prompts, {
    'ignore T: bucket of e^Δ': (p) => bucketOf(p.meta.gap),
    'ignore Δ: T < 1 → 10×–100×, else 2×–10×': (p) => (p.meta.T < 1 ? 2 : 1),
    'Δ × T instead of Δ / T': (p) => bucketOf(p.meta.gap * p.meta.T),
});
ok(rate.best <= rate.chance + 0.1, 'best fixed button within 10 points');
console.log(`tour: ${steps.length} steps`);

/* 4. Numbers quoted in fixed text. */
const park = modelZ.park;
const top4 = [...park].sort((a, b) => b - a).slice(0, 4);
ok(top4.map(v => v.toFixed(2)).join() === '11.59,11.20,8.98,8.89', () => `InCode logits ${top4.map(v => v.toFixed(2))}`);
const snippet = [11.59, 11.20, 8.98, 8.89];
const want = { 0.5: ['0.681', '0.312', '0.004', '0.003', '0.96'], 1: ['0.550', '0.372', '0.040', '0.037', '1.37'], 2: ['0.425', '0.350', '0.115', '0.110', '1.76'] };
for (const T of [0.5, 1, 2]) {
    const p = truthSoftmax(snippet, T);
    ok([...p.map(x => x.toFixed(3)), truthH(p).toFixed(2)].join() === want[T].join(), () => `snippet T=${T}: ${p.map(x => x.toFixed(3))} ${truthH(p).toFixed(2)}`);
}
ok(P.naiveSoftmax32(snippet, 0.1).every(Number.isNaN), 'snippet: naive float32 at T = 0.1 is all NaN');
ok(Math.abs(snippet[0] / 0.1 - 115.9) < 1e-9, 'snippet: 115.9');
const startP = truthSoftmax(modelZ.start, 1);
const NAMES = ['Mia', 'Sam', 'Leo', 'Ava', 'Noah', 'Zoe', 'Max', 'Lily', 'Ben', 'Ella', 'Omar', 'Nina', 'Theo', 'Ruby', 'Kai', 'Iris'];
const nameIds = NAMES.map(n => tok.encode(' ' + n)[0]);
const top16 = startP.map((_, i) => i).sort((a, b) => startP[b] - startP[a]).slice(0, 16);
ok(top16.every(id => nameIds.includes(id)), '"One day," top 16 are the 16 names');
ok(truthH(startP).toFixed(2) === '4.00', `"One day," entropy ${truthH(startP).toFixed(2)}`);
ok(P.sci(107000).includes('10⁵') && P.sci(Infinity) === '∞' && P.sci(0.531) === '0.531', 'sci formatting');

// misconception over 300 held-out stories
const Ts = [0.25, 0.5, 1, 1.1, 1.25, 2, 3];
const acc = Ts.map(() => ({ loss: 0, hit: 0 }));
let n = 0;
for (const st of S.generateStories(300, 99)) {
    const x = [10, ...tok.encode(st), 10].slice(0, 65);
    const { logits } = G.forward(model, x.slice(0, -1), { capture: true });
    for (let i = 0; i + 1 < x.length; i++) {
        const z = Array.from(logits.data.subarray(i * V, (i + 1) * V));
        let arg = 0;
        for (let j = 1; j < V; j++) if (z[j] > z[arg]) arg = j;
        Ts.forEach((T, k) => { acc[k].loss += lse(z.map(v => v / T)) - z[x[i + 1]] / T; acc[k].hit += arg === x[i + 1] ? 1 : 0; });
        n++;
    }
}
ok(n === 18085, `18,085 tokens (${n})`);
const loss = (T) => acc[Ts.indexOf(T)].loss / n;
console.log(Ts.map(T => `T=${T} loss ${loss(T).toFixed(3)}`).join(', '), `top-1 ${(100 * acc[0].hit / n).toFixed(2)}%`);
ok(acc.every(a => a.hit === acc[0].hit) && (100 * acc[0].hit / n).toFixed(2) === '85.73', 'top-1 85.73% at every T');
ok(loss(1).toFixed(3) === '0.353' && loss(0.25).toFixed(3) === '0.419' && loss(3).toFixed(3) === '0.819', 'misconception losses');
ok(Math.abs(loss(1.1) - loss(1)) < 0.001 && Math.abs(loss(1.25) - loss(1)) < 0.001, 'loss within 0.001 of T = 1 up to 1.25');
ok(loss(0.5) > loss(1) && loss(2) > loss(1), 'loss lowest around T = 1');
// quiz 3 cites the same number
ok(Math.abs(-Math.log(0.5) - 0.693) < 0.001, 'e^0.69 = 2 in the prompt reference');

H.done();
