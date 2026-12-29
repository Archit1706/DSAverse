// How LLMs Are Trained page: node how-llms-are-trained.test.mjs <repo root>
// Ground truth: the training log and model.json as shipped; the corpus
// re-tokenized and its baselines recounted with Maps; every loss recomputed
// from nextToken probabilities on each prefix; the random model and its
// sample rebuilt independently; the floor statistics rerun over all held-out
// stories; three Adam steps of the bigram replayed by a separate
// implementation; the learning-rate break run.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { slicePage, loadModel, harness, clean, rateReport } from './_slice.mjs';

const root = process.argv[2] ?? process.cwd();
const H = harness('how-llms-are-trained');
const { ok } = H;
const { G, model } = await loadModel(root);
const log = model.trainingLog;
const S = await import(pathToFileURL(path.join(root, 'lib/ml/stories.js')).href);
const R = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const Tn = await import(pathToFileURL(path.join(root, 'lib/ml/tensor.js')).href);
const P = await slicePage(root, 'app/language-models/how-llms-are-trained/page.js', {
    name: 'how-llms-are-trained',
    imports: [['{ forward, nextToken, rankTokens, sampleToken, TINY_GPT_BASE }', 'lib/ml/tinyGpt.js'], ['{ mat, transpose, softmax }', 'lib/ml/tensor.js'],
        ['{ storyCorpus }', 'lib/ml/stories.js'], ['{ createRng }', 'lib/random.js'], ['{ rankedChoices }', 'lib/ml/predictChoices.js']],
    icons: ['Compass', 'MousePointer2', 'Target', 'Dices', 'TrendingDown', 'Scale', 'Mountain', 'MessageSquareText', 'ThumbsUp', 'ListChecks', 'Play', 'Pause', 'StepForward', 'RotateCcw', 'Wrench'],
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'prepareCorpus', 'tokenLosses', 'randomInit', 'sampleText', 'dpoLoss', 'initBigram', 'bigramStep', 'bigramVal', 'bigramSample', 'rowLoss',
        'FLOOR', 'CHECKPOINT_NOTES', 'SFT_PROMPT', 'SFT_ANSWER', 'PREF', 'BETA', 'SHIFT', 'VAL_N', 'ALPHA', 'visible'],
});
const tok = model.tokenizer, V = 640;
const enc = (s) => [10, ...tok.encode(s)];
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const num = (n) => Math.round(n).toLocaleString('en-US');
/** −ln p of each next token, from nextToken on every prefix, in float64. */
const refLosses = (m, ids) => ids.slice(0, -1).map((_, i) => {
    const lg = Array.from(G.nextToken(m, ids.slice(0, i + 1)).logits);
    const mx = Math.max(...lg); const lse = mx + Math.log(lg.reduce((a, v) => a + Math.exp(v - mx), 0));
    return lse - lg[ids[i + 1]];
});

/* 1. The log and the model card. */
ok(log.samples.length === 7 && log.samples.map(s => s.step).join() === '0,50,150,400,1000,2500,6000', 'seven checkpoints');
log.samples.forEach((s, i) => ok(log.valLoss[log.valSteps.indexOf(s.step)] === s.valLoss, `checkpoint ${s.step} val loss matches the curve`));
ok(model.training.trainTokens === 702005 && model.training.valTokens === 36948 && model.params === 195136, 'model card');
const notesHold = {
    50: ['kite', 'asked', 'yellow'], 150: ['Zoe are are you proud'], 400: ['Max was scared', 'Ruby asked Kai'],
    1000: ['gave him', 'Max was scared', 'asked Max'], 2500: ['Zoe and Omar went to the river', 'Zoe was proud'],
};
for (const [st, frags] of Object.entries(notesHold)) {
    const text = log.samples.find(s => s.step === Number(st)).text;
    frags.forEach(f => ok(text.includes(f), `sample at ${st} contains ${JSON.stringify(f)}`));
}
ok(/�/.test(log.samples[0].text) && /[\u0000-\u0009\u000b-\u001f]/.test(log.samples[0].text), 'step-0 sample has invalid bytes and control characters');
ok(!/[\u0000-\u0009\u000b-\u001f]/.test(P.visible(log.samples[0].text)), 'control characters are made visible');
{
    const a = log.samples.find(s => s.step === 2500).text, b = log.samples.find(s => s.step === 6000).text;
    let same = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] === b[i]) same++;
    ok(same / Math.max(a.length, b.length) > 0.9, `steps 2,500 and 6,000 write nearly the same story (${(100 * same / b.length).toFixed(0)}% same characters)`);
}

/* 2. The corpus, the split and the baselines, recounted. */
const corpus = P.prepareCorpus(model);
const text = S.storyCorpus();
const ids = tok.encode(text);
ok(corpus.train.length === 702005 && corpus.val.length === 36948 && ids.length === 738953, 'split sizes');
ok(Array.from(corpus.train).every((v, i) => v === ids[i]) && Array.from(corpus.val).every((v, i) => v === ids[702005 + i]), 'split tokens');
{
    const tr = ids.slice(0, 702005), va = ids.slice(702005);
    const pair = new Map(), row = new Map(), uni = new Map();
    for (let i = 0; i + 1 < tr.length; i++) { const k = tr[i] + ',' + tr[i + 1]; pair.set(k, (pair.get(k) ?? 0) + 1); row.set(tr[i], (row.get(tr[i]) ?? 0) + 1); uni.set(tr[i + 1], (uni.get(tr[i + 1]) ?? 0) + 1); }
    let lu = 0, lb = 0;
    for (let i = 0; i + 1 < va.length; i++) {
        lu -= Math.log(((uni.get(va[i + 1]) ?? 0) + 0.01) / (tr.length - 1 + 6.4));
        lb -= Math.log(((pair.get(va[i] + ',' + va[i + 1]) ?? 0) + 0.01) / ((row.get(va[i]) ?? 0) + 6.4));
    }
    lu /= va.length - 1; lb /= va.length - 1;
    ok(Math.abs(lu - corpus.unigramLoss) < 1e-9 && Math.abs(lb - corpus.bigramLoss) < 1e-9, `baselines unigram ${lu.toFixed(4)} bigram ${lb.toFixed(4)}`);
}
const lines = text.split('\n').filter(Boolean);
const trainChars = tok.decode(ids.slice(0, 702005)).length;
let off = 0; const startOf = lines.map(l => { const o = off; off += l.length + 1; return o; });
const firstHeld = startOf.findIndex(o => o >= trainChars);
ok(corpus.held.length === lines.length - firstHeld && corpus.held[0] === lines[firstHeld] && corpus.held.length === 599, `held-out stories: ${corpus.held.length} from story ${firstHeld}`);
ok(startOf[firstHeld - 1] < trainChars, 'the story before the first held-out one straddles the split');

/* 3. The tour. */
const steps = P.generateSteps(model, log, corpus);
const byKind = (k) => steps.filter(s => s.kind === k);
steps.forEach((s, i) => {
    ok(clean(s.explanation), () => `step ${i} explanation: ${s.explanation}`);
    ok(clean(P.formulaFor(s)), () => `step ${i} formula: ${P.formulaFor(s)}`);
    ok(i === 0 || s.act >= steps[i - 1].act, 'acts in order');
    if (s.facts) s.facts.forEach(([a, b]) => ok(clean(a) && clean(b), 'recap clean'));
});
ok(new Set(steps.map(s => s.act)).size === 8, 'eight acts');
console.log(`   ${steps.length} steps`);

// Act 1: losses on the held-out story.
const story = corpus.held[0];
const sids = [10, ...tok.encode(story), 10].slice(0, 65);
const ref = refLosses(model, sids);
const st1 = byKind('story')[0];
ok(st1.losses.length === ref.length && st1.losses.every((x, i) => Math.abs(x - ref[i]) < 1e-4), `story losses match (${ref.length} tokens)`);
ok(Math.abs(st1.L - mean(ref)) < 1e-5, `story loss ${mean(ref).toFixed(4)}`);
ok(st1.explanation.includes(st1.losses[st1.focus].toFixed(3)) && st1.losses[st1.focus] < 0.05, 'act 1 focus token');
ok(byKind('story')[1].explanation.includes(`L = ${mean(ref).toFixed(3)}`) && byKind('story')[1].explanation.includes(Math.exp(mean(ref)).toFixed(3)), 'act 1 quotes L and PPL');
ok(!S.storyCorpus().split('\n').slice(0, firstHeld).includes(story), 'the act-1 story is not among the training stories');

// Act 2: random weights, rebuilt independently.
{
    const rng = R.createRng(1706), t = {};
    for (const [name, m] of Object.entries(model.tensors)) {
        if (name === 'wteT') continue;
        const out = Tn.mat(m.rows, m.cols), b = name.split('.').pop();
        for (let i = 0; i < out.data.length; i++) {
            if (b.endsWith('_g')) out.data[i] = 1;
            else if (b.endsWith('_b') || b.startsWith('b')) out.data[i] = 0;
            else out.data[i] = rng.normal(0, b === 'wo' || b === 'w2' ? 0.02 / Math.sqrt(6) : 0.02);
        }
        t[name] = out;
    }
    t.wteT = Tn.transpose(t.wte);
    const rm = { ...model, tensors: t };
    const pm = P.randomInit(model, 1706);
    let same = true; for (const k of Object.keys(t)) if (!pm.tensors[k].data.every((v, i) => v === t[k].data[i])) same = false;
    ok(same, 'random init rebuilt independently');
    const rl = refLosses(rm, sids);
    const r2 = byKind('random')[0];
    ok(Math.abs(r2.rL - mean(rl)) < 1e-4 && Math.abs(r2.rL - Math.log(640)) < 0.05, `random model loss ${mean(rl).toFixed(4)} ≈ ln 640`);
    let more = []; for (const st of corpus.held.slice(0, 20)) more.push(...refLosses(rm, [10, ...tok.encode(st), 10].slice(0, 65)));
    ok(Math.abs(mean(more) - Math.log(640)) < 0.05, `random model over 20 held-out stories: ${mean(more).toFixed(4)}`);
    // Its sample, drawn independently.
    const rng2 = R.createRng(7); const s = tok.encode('One day,');
    for (let k = 0; k < 40; k++) { const { probs } = G.nextToken(rm, s, { temperature: 0.8 }); const c = G.sampleToken(probs, rng2); s.push(c); if (c === 10) break; }
    ok(r2.rSample === tok.decode(s).replace(/\n$/, ''), 'random sample reproduced');
    ok(byKind('random')[1].explanation.includes('6.461') && byKind('random')[1].explanation.includes(String(log.valLoss[0])), 'act 2 quotes ln 640 and the logged loss');
}

// Act 3: checkpoints and prompts.
const prompts = [];
steps.forEach((s, i) => {
    const pr = P.predictFor(s, steps[i + 1]);
    if (s.kind === 'checkpoint' && s.reveal === false) ok(!!pr, 'checkpoint question has a prompt');
    if (!pr) return;
    const ppl = Math.exp(s.L);
    const label = pr.options[pr.correct];
    const fmt = (v) => (v >= 1000 ? num(v) : v >= 100 ? String(Math.round(v)) : v.toPrecision(3));
    ok(label === fmt(ppl), `prompt at ${s.cpStep}: ${label} = e^${s.L}`);
    ok(new Set(pr.options).size === 4 && pr.options.every(clean), 'four distinct clean options');
    const vals = pr.options.map(o => Number(o.replace(/,/g, '')));
    ok(vals.every((v, k) => k === 0 || v > vals[k - 1]), 'options ascending');
    ok(!steps[i].explanation.includes(label), 'question text does not show the answer');
    ok(steps[i + 1].reveal && steps[i + 1].explanation.includes(`e^${s.L} = ${label}`), 'reveal shows the answer');
    ok(clean(pr.question) && clean(pr.because) && pr.question.includes(String(s.L)), 'prompt strings');
    prompts.push({ ...pr, L: s.L, vals });
});
ok(prompts.length === 7, `${prompts.length} prompts`);
const pickVal = (p, v) => p.vals.findIndex(x => Math.abs(x - v) / v < 0.006);
rateReport('training prompts', prompts, {
    'smallest': () => 0, 'largest': () => 3,
    '2^L (bits)': (p) => pickVal(p, 2 ** p.L), '10^L': (p) => pickVal(p, 10 ** p.L), 'the loss itself': (p) => pickVal(p, p.L),
});
byKind('checkpoint').filter(s => s.reveal).forEach(s => {
    const where = s.L > corpus.unigramLoss ? 'above the unigram' : s.L > corpus.bigramLoss ? 'above the bigram' : 'below the bigram';
    ok(s.explanation.includes(where), `checkpoint ${s.cpStep}: ${where}`);
});

// Act 4.
{
    const s4 = byKind('trainval')[0];
    ok(s4.seen === 12288000 && s4.explanation.includes('12,288,000') && s4.explanation.includes('17.5'), 'tokens read and passes');
    ok(s4.tr === 0.4328 && s4.va === 0.437, 'final train and validation loss');
    // "the curves never separate": at every validation point after step 250, |val − nearest train EMA| < 0.1
    log.valSteps.forEach((vs, i) => {
        if (vs < 1000) return;
        const j = log.steps.reduce((b, x, k) => (Math.abs(x - vs) < Math.abs(log.steps[b] - vs) ? k : b), 0);
        ok(Math.abs(log.valLoss[i] - log.trainLoss[j]) < 0.05, `train and val close at ${vs}`);
    });
}

// Act 5: the floor.
const NAMES = ['Mia', 'Sam', 'Leo', 'Ava', 'Noah', 'Zoe', 'Max', 'Lily', 'Ben', 'Ella', 'Omar', 'Nina', 'Theo', 'Ruby', 'Kai', 'Iris'];
const nameIds = new Set(NAMES.map(n => { const e = tok.encode(' ' + n); return e.length === 1 ? e[0] : -1; }));
ok(!nameIds.has(-1) && nameIds.size === 16, 'every name is one token');
{
    const s5 = byKind('names')[0];
    ok(s5.items.slice(0, 16).every(it => nameIds.has(it.id)) && !nameIds.has(s5.items[16].id), 'the 16 most likely tokens are exactly the 16 names');
    const probs = G.nextToken(model, enc(s5.opening + ',')).probs;
    ok(s5.items.every(it => Math.abs(it.p - probs[it.id]) < 1e-7), 'name bar probabilities');
    ok(Math.abs(s5.nameMass - [...nameIds].reduce((a, id) => a + probs[id], 0)) < 1e-6 && s5.nameMass > 0.99, `name mass ${s5.nameMass.toFixed(4)}`);
    const dear = byKind('story')[2];
    const top5 = ref.map((x, i) => [x, i]).sort((a, b) => b[0] - a[0]).slice(0, 5).map(x => x[1]);
    ok(dear.dear.join() === top5.join(), 'act 5 costly tokens');
    ok(dear.explanation.includes(`${ref.filter(x => x < 0.05).length} of ${ref.length} tokens cost under 0.05`), 'act 5 cheap count');
    // The floor numbers, over every held-out story.
    let first = [], all = [];
    for (const st of corpus.held) {
        const idsH = [10, ...tok.encode(st), 10].slice(0, 65);
        const L = P.tokenLosses(model, idsH);
        all.push(...L);
        const k = idsH.findIndex((id, i) => i > 0 && nameIds.has(id));
        if (k > 0) first.push(L[k - 1]);
    }
    const tot = all.reduce((a, b) => a + b, 0);
    const fn = mean(first), cheapPct = 100 * all.filter(x => x < 0.05).length / all.length;
    const lossShare = 100 * first.reduce((a, b) => a + b, 0) / tot, tokShare = 100 * first.length / all.length;
    console.log(`   floor: ${first.length} first names, mean ${fn.toFixed(4)} vs ln 16 ${Math.log(16).toFixed(4)}; cheap ${cheapPct.toFixed(2)}%; name loss share ${lossShare.toFixed(2)}%, token share ${tokShare.toFixed(2)}%`);
    ok(first.length === P.FLOOR.stories && fn.toFixed(2) === String(P.FLOOR.firstName), 'misconception: first-name loss');
    ok(cheapPct.toFixed(1) === String(P.FLOOR.cheapShare) && lossShare.toFixed(1) === String(P.FLOOR.nameLossShare) && tokShare.toFixed(1) === String(P.FLOOR.nameTokenShare), 'misconception: shares');
    ok(fn >= Math.log(16) - 0.05, 'nobody beats the floor by more than noise');
}

// Act 6: fine-tuning.
{
    const pre = enc(P.SFT_PROMPT), full = [...pre, ...tok.encode(P.SFT_ANSWER)];
    const rl = refLosses(model, full);
    const [a, b] = byKind('sft');
    ok(a.losses.every((x, i) => Math.abs(x - rl[i]) < 1e-3 * Math.max(1, rl[i])), 'SFT losses');
    const ans = rl.slice(pre.length - 1);
    ok(Math.abs(b.answerLoss - mean(ans)) < 1e-3 && Math.abs(b.allLoss - mean(rl)) < 1e-3 && b.promptLen === pre.length - 1, `masked ${mean(ans).toFixed(3)} vs all ${mean(rl).toFixed(3)}`);
    let g = [...pre]; for (let k = 0; k < 12 && g.length < 64; k++) { const c = G.rankTokens(G.nextToken(model, g).probs)[0]; g.push(c); if (c === 10) break; }
    ok(a.reply === tok.decode(g.slice(pre.length)).replace(/\n$/, ''), `greedy reply ${JSON.stringify(a.reply)}`);
    ok(a.inFormat > 5 * a.inStory, `format tokens cost far more (${a.inFormat.toFixed(2)} vs ${a.inStory.toFixed(2)})`);
    console.log(`   SFT: story ${a.inStory.toFixed(2)}, format ${a.inFormat.toFixed(2)}, answer ${mean(ans).toFixed(3)}, reply ${JSON.stringify(a.reply)}`);
}

// Act 7: preferences.
{
    const lp = (pre, cont) => { const p = enc(pre), full = [...p, ...tok.encode(cont)]; return -refLosses(model, full).slice(p.length - 1).reduce((x, y) => x + y, 0); };
    const lw = lp(P.PREF.prompt, P.PREF.chosen), ll = lp(P.PREF.prompt, P.PREF.rejected);
    const [a, b] = byKind('pref');
    ok(Math.abs(a.lw - lw) < 1e-3 && Math.abs(a.ll - ll) < 1e-3, `log-probs chosen ${lw.toFixed(2)}, rejected ${ll.toFixed(2)}`);
    ok(ll > lw, 'the base model prefers the rejected reply');
    ok(Math.abs(P.dpoLoss(0, 0) - Math.LN2) < 1e-12 && Math.abs(b.after - Math.log1p(Math.exp(-P.BETA * 2 * P.SHIFT))) < 1e-12, 'DPO values');
    ok(Math.abs(P.dpoLoss(-300, 300) - 60) < 1e-9 && Math.abs(P.dpoLoss(300, -300)) < 1e-20, 'DPO stable at the extremes');
}

/* 4. The bigram trainer. */
{
    const st = P.initBigram(V, 1);
    ok(Math.abs(P.bigramVal(st, corpus.val) - Math.log(640)) < 1e-9, 'zero table = uniform guess');
    // Three steps replayed by a separate Adam.
    const W = new Float64Array(V * V), m = new Float64Array(V * V), v = new Float64Array(V * V), tcount = new Array(V).fill(0);
    const rng = R.createRng(1);
    for (let s = 0; s < 3; s++) {
        P.bigramStep(st, corpus.train, { lr: 0.1 });
        const g = new Map();
        for (let k = 0; k < 64; k++) {
            const i = rng.int(0, corpus.train.length - 2), a = corpus.train[i], b = corpus.train[i + 1];
            const row = Array.from(W.subarray(a * V, (a + 1) * V)); const mx = Math.max(...row); const e = row.map(x => Math.exp(x - mx)); const z = e.reduce((x, y) => x + y, 0);
            if (!g.has(a)) g.set(a, new Float64Array(V));
            const gr = g.get(a); for (let j = 0; j < V; j++) gr[j] += e[j] / z / 64; gr[b] -= 1 / 64;
        }
        for (const [a, gr] of g) {
            tcount[a]++;
            for (let j = 0; j < V; j++) { const x = a * V + j; m[x] = 0.9 * m[x] + 0.1 * gr[j]; v[x] = 0.999 * v[x] + 0.001 * gr[j] ** 2; W[x] -= 0.1 * (m[x] / (1 - 0.9 ** tcount[a])) / (Math.sqrt(v[x] / (1 - 0.999 ** tcount[a])) + 1e-8); }
        }
    }
    let d = 0; for (let i = 0; i < V * V; i++) d = Math.max(d, Math.abs(W[i] - st.W[i]));
    ok(d < 1e-5, `three Adam steps match an independent replay (${d.toExponential(2)})`);
    for (let s = 3; s < 1500; s++) P.bigramStep(st, corpus.train, { lr: 0.1 });
    const vl = P.bigramVal(st, corpus.val);
    ok(vl < corpus.bigramLoss + 0.1 && vl > corpus.bigramLoss - 0.1, `after 1,500 steps val ${vl.toFixed(3)} near the counted bigram ${corpus.bigramLoss.toFixed(3)}`);
    ok(vl > 0.437, 'the bigram stays above the GPT');
    const sample = P.bigramSample(st, tok);
    ok(clean(sample) && sample.length > 10, `trained bigram writes: ${JSON.stringify(sample)}`);
    // Break: learning rate 20.
    const bad = P.initBigram(V, 1);
    for (let s = 0; s < 400; s++) P.bigramStep(bad, corpus.train, { lr: 20 });
    const bv = P.bigramVal(bad, corpus.val);
    ok(bv > Math.log(640) && bad.ema > Math.log(640), `lr 20: val ${bv.toFixed(2)}, train ${bad.ema.toFixed(2)} — above the uniform guess`);
    console.log(`   bigram: lr 0.1 → val ${vl.toFixed(3)} at 1,500 steps; lr 20 → val ${bv.toFixed(2)}`);
}

/* 5. Static claims. */
{
    const src = (await import('node:fs')).readFileSync(path.join(root, 'app/language-models/how-llms-are-trained/page.js'), 'utf8');
    ok(src.includes('print(np.log(V))                  # 6.4614') && src.includes('# 0.566 1.761') && src.includes('# 0.198') && src.includes('# 0.693 0.313'), 'InCode comments carry the values the snippet prints');
}
H.done();
