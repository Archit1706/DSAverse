// Why Attention: the page's decode loop against lib translate(), the
// reference translation against translateExample, the uniform-attention
// constant, the bucket prompts against an independent softmax, and claims.
import fs from 'node:fs';
import path from 'node:path';
import { slicePage, iconsIn, checker, tally, href, root } from '../lib/harness.mjs';

const PAGE = 'app/transformers/why-attention/page.js';
const S2 = await import(JSON.parse(href('lib/ml/seq2seq.js')));
const ST = await import(JSON.parse(href('lib/ml/sequenceTasks.js')));
const { createRng } = await import(JSON.parse(href('lib/random.js')));
const P = await slicePage(PAGE, {
    imports: [
        `import { encode, seq2seqParamCount, translate } from ${href('lib/ml/seq2seq.js')};`,
        `import { runSequence, softmax, oneHot } from ${href('lib/ml/recurrent.js')};`,
        `import { SRC_WORDS, TGT_WORDS, BOS, EOS, translateExample } from ${href('lib/ml/sequenceTasks.js')};`,
        `import { createRng } from ${href('lib/random.js')};`,
    ],
    icons: iconsIn(PAGE),
    exports: ['decode', 'generateSteps', 'predictFor', 'bucketOf', 'WEIGHT_CUTS', 'WEIGHT_BUCKETS', 'PRESETS', 'UNIFORM_RATE',
        'measureAlignment', 'referenceOf', 'alignmentOf', 'score', 'randomSentence', 'formulaFor', 'ids', 'EDGE'],
});
const { ok, close, clean, done } = checker('why-attention');
const json = JSON.parse(fs.readFileSync(path.join(root, 'public/models/recurrent/translate.json'), 'utf8'));
const file = { ...json, nets: Object.fromEntries(Object.entries(json.models).map(([k, m]) => [k, S2.unpackSeq2Seq(m)])) };
const { plain, attention } = file.nets;

// 1. the page's decode equals translate() exactly, and references match the generator
const r = createRng(5);
for (let t = 0; t < 300; t++) {
    const ex = ST.translateExample(r, { clauses: 1 + (t % 3), maxAdj: t % 2 ? 1 : 2 });
    ok(JSON.stringify(P.referenceOf(ex.src)) === JSON.stringify(ex.tgt.slice(0, -1)), 'referenceOf');
    ok(JSON.stringify(P.alignmentOf(ex.src)) === JSON.stringify(ex.align.map(a => a[1])), 'alignmentOf');
    for (const m of [plain, attention]) {
        const a = P.decode(m, ex.src), b = S2.translate(m, ex.src, { bos: ST.BOS, eos: ST.EOS, maxLen: 40 });
        ok(JSON.stringify(a.ids) === JSON.stringify(b.ids), 'decode ids');
        a.steps.forEach((s, u) => {
            if (m.attention) {
                ok(s.alpha.every((x, j) => close(x, b.steps[u].alpha[j], 1e-12)), 'alpha');
                // independent: weights are softmax of h·e_j, context is Σ α e
                const sc = a.E.map(e => e.reduce((acc, v, k) => acc + v * s.h[k], 0));
                const mx = Math.max(...sc), ex2 = sc.map(v => Math.exp(v - mx)), Z = ex2.reduce((x, y) => x + y, 0);
                ok(ex2.every((v, j) => close(v / Z, s.alpha[j], 1e-10)), 'softmax');
                ok(s.ctx.every((c, k) => close(c, a.E.reduce((acc, e, j) => acc + s.alpha[j] * e[k], 0), 1e-10)), 'context');
            }
            ok(close(s.probs.reduce((x, y) => x + y, 0), 1, 1e-12), 'probs sum');
        });
    }
}

// 2. the uniform-attention constant on the shipped 3-clause test set (seed 101, one adjective max)
{
    const rr = createRng(98 + 3);
    let right = 0, words = 0, rightP = 0;
    for (let n = 0; n < 400; n++) {
        const ex = ST.translateExample(rr, { clauses: 3, maxAdj: 1 });
        const want = ex.tgt.slice(0, -1);
        const u = P.score(P.decode(attention, ex.src, { uniform: true }).ids, want);
        const p = P.score(P.decode(plain, ex.src).ids, want);
        right += u.right; words += u.words; rightP += p.right;
    }
    console.log(`uniform attention, 3 clauses: ${(right / words).toFixed(4)} (plain ${(rightP / words).toFixed(4)})`);
    ok((right / words).toFixed(3) === P.UNIFORM_RATE.toFixed(3), () => `UNIFORM_RATE ${P.UNIFORM_RATE} vs ${(right / words).toFixed(4)}`);
    ok(rightP === json.evaluation.plain.byClauses[3].right, 'plain evaluation reproduced');
    ok(right / words < rightP / words, 'uniform worse than plain (claimed)');
}

// 3. alignment measurement
const m = P.measureAlignment(attention);
console.log(`alignment: ${m.n} words, hit ${(100 * m.hit).toFixed(1)}%, mean top ${(100 * m.top).toFixed(1)}%`);
ok(m.hit > 0.95 && m.top > 0.85, 'alignment strong');

// 4. tours and prompts
const T = tally(4);
const orders = [], kindAns = [];
for (let pi = 0; pi < P.PRESETS.length; pi++) {
    const steps = P.generateSteps(file, pi);
    ok(steps.length > 10, 'steps');
    ok(steps.filter(x => x.kind === 'score').map(x => x.u).join() === P.PRESETS[pi].asks.join(), 'asks used');
    ok(P.referenceOf(P.ids(P.PRESETS[pi].text)).length === P.ids(P.PRESETS[pi].text).length && P.ids(P.PRESETS[pi].text).every(i => i >= 0), 'preset words');
    ok(P.PRESETS[pi].text.startsWith(P.PRESETS[pi].label.replace(' …', '')), 'label');
    steps.forEach((s, i) => {
        ok(clean(s.explanation), () => `explanation ${pi}/${i}: ${s.explanation}`);
        const f = P.formulaFor(s);
        if (f) ok(clean(f), 'formula');
        const pr = P.predictFor(s, steps[i + 1]);
        if (!pr) return;
        const nx = steps[i + 1];
        ok(new Set(pr.options).size === 4 && pr.options.every(clean), 'options');
        ok(clean(pr.question) && clean(pr.because), () => `prompt text ${pr.because}`);
        // independent ground truth from the scores on screen
        const sc = s.scores, top = sc.indexOf(Math.max(...sc));
        const w = 1 / sc.reduce((a, v) => a + Math.exp(v - sc[top]), 0);
        ok(close(w, nx.alpha[top], 1e-10), 'top weight = next step');
        const want = [0.9, 0.95, 0.975].filter(c => w >= c).length;
        ok(pr.correct === want, 'bucket');
        ok([0.9, 0.95, 0.975].every(c => Math.abs(w - c) >= P.EDGE), 'clear of edges');
        // rounding scores to two decimals (what is shown) gives the same bucket
        const r2 = sc.map(v => Math.round(v * 100) / 100), t2 = r2.indexOf(Math.max(...r2));
        const w2 = 1 / r2.reduce((a, v) => a + Math.exp(v - r2[t2]), 0);
        ok([0.9, 0.95, 0.975].filter(c => w2 >= c).length === want, 'bucket from shown scores');
        ok(pr.because.includes(`${(w * 100).toFixed(1)}%`), 'because quotes the weight');
        const sorted = [...sc].sort((a, b) => b - a), gap = sorted[0] - sorted[1];
        const k = steps.slice(0, i).filter(x => x.kind === 'score').length;
        T.add(pr.correct, {
            'gap > 3.5 → over 97.5%': gap > 3.5 ? 3 : gap > 3 ? 2 : gap > 2.5 ? 1 : 0,
            'prompt order = bucket': k,
            'reverse order': 3 - k,
            'later in sentence → higher': Math.min(3, Math.floor(4 * s.u / steps.find(x => x.kind === 'alignment').out.length)),
            'kind rule (det/and 0, adj/verb 1, noun 2)': ({ the: 0, a: 0, and: 0 })[ST.SRC_WORDS[s.src[top]]] ?? (['cat', 'dog', 'bird', 'fox'].includes(ST.SRC_WORDS[s.src[top]]) ? 2 : 1),
            'kind rule, noun top': ({ the: 0, a: 0, and: 0 })[ST.SRC_WORDS[s.src[top]]] ?? (['cat', 'dog', 'bird', 'fox'].includes(ST.SRC_WORDS[s.src[top]]) ? 3 : 1),
        });
        orders.push(pr.correct); kindAns.push([ST.SRC_WORDS[s.src[top]], pr.correct]);
    });
}
const rep = T.report('weight-bucket prompts');
console.log('bucket order per preset:', JSON.stringify(orders));
{
    const KIND = { the: 'det', a: 'det', and: 'conj', red: 'adj', big: 'adj', small: 'adj', old: 'adj', sees: 'verb', likes: 'verb', chases: 'verb' };
    const kindOf = (w) => KIND[w] ?? 'noun';
    const by = {};
    kindAns.forEach(([w, b]) => { (by[kindOf(w)] ??= [0, 0, 0, 0])[b]++; });
    const fitted = Object.values(by).reduce((a, v) => a + Math.max(...v), 0) / kindAns.length * 100;
    console.log('kind → bucket counts', JSON.stringify(by), 'fitted kind oracle', fitted.toFixed(1) + '%');
    ok(fitted <= 37.5, 'fitted kind oracle ' + fitted);   // the minimum possible: only three kinds reach the top bucket
    for (let k = 0; k < 4; k++) ok(new Set(orders.filter((_, i) => i % 4 === k)).size === 4, 'Latin square column ' + k);
}
ok(T.total === 16, `16 prompts, got ${T.total}`);
ok(rep.best <= 25.01, 'buttons even');
for (const [k, v] of Object.entries(rep.strategies)) if (!k.startsWith('gap')) ok(v <= 35, `strategy ${k} ${v}`);

// 5. claims
const pb = json.evaluation.plain.byClauses, ab = json.evaluation.attention.byClauses;
ok(Math.round(100 * pb[3].right / pb[3].words) === 44 && ab[3].right === ab[3].words, 'index card 44% to 100%');
ok(pb[3].exact === 0, 'no three-clause sentence entirely right');
ok(S2.seq2seqParamCount(attention) - S2.seq2seqParamCount(plain) === 512 && S2.seq2seqParamCount(attention) === 10256, 'parameter claims');
const kb = Math.round(fs.statSync(path.join(root, 'public/models/recurrent/translate.json')).size / 1024);
console.log(`translate.json ${kb} KB`);
const src = fs.readFileSync(path.join(root, PAGE), 'utf8');
ok(src.includes(`(${kb} KB)`) || Math.abs(kb - 180) <= 10, `loading text size ${kb}`);
ok(!/\\frac|\\sum|\\alpha/.test(src.slice(src.indexOf('const quizQuestions'), src.indexOf('const codeExample'))), 'no LaTeX in quiz');
// random sentences from the explore builder are grammatical
const rg = createRng(3);
for (let n = 0; n < 200; n++) {
    const s = P.randomSentence(rg, 1 + (n % 3));
    ok(s.every(i => i >= 0), 'explore ids');
    ok(P.referenceOf(s).length === s.length, 'explore reference');
}
done();
