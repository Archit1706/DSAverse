// sequence-to-sequence/page.js: the shipped models re-evaluated from the
// file's own test sets, the page's reference translator against the grammar
// generator, the vector-swap decoder against greedy translation, the tour's
// text against the numbers. The page has no predict prompts, deliberately
// (see the note in page.js); the leak measurements are in s2s-prompt-variants.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { slicePage, iconsIn, href, checker, root } from '../lib/harness.mjs';
const PAGE = 'app/deep-learning-architectures/sequence-to-sequence/page.js';
const M = await slicePage(PAGE, {
    imports: [
        `import { translate, encode, seq2seqParamCount, loadTranslateModels } from ${href('lib/ml/seq2seq.js')};`,
        `import { runSequence, softmax, oneHot } from ${href('lib/ml/recurrent.js')};`,
        `import { SRC_WORDS, TGT_WORDS, BOS, EOS } from ${href('lib/ml/sequenceTasks.js')};`,
        `import { slotOf } from ${href('lib/ml/predictChoices.js')};`,
        `import { createRng } from ${href('lib/random.js')};`,
    ],
    icons: iconsIn(PAGE),
    exports: ['KIND', 'ids', 'referenceOf', 'alignmentOf', 'PRESETS', 'TAIL', 'ACTS', 'run', 'score', 'decodeFrom', 'generateSteps', 'formulaFor', 'randomSentence', 'SWAP_WITH'],
});
const S2 = await import(JSON.parse(href('lib/ml/seq2seq.js')));
const ST = await import(JSON.parse(href('lib/ml/sequenceTasks.js')));
const { createRng } = await import(JSON.parse(href('lib/random.js')));
const T = checker('sequence-to-sequence');
const { ok, clean } = T;

const json = JSON.parse(fs.readFileSync(path.join(root, 'public/models/recurrent/translate.json'), 'utf8'));
const file = { ...json, nets: { plain: S2.unpackSeq2Seq(json.models.plain), attention: S2.unpackSeq2Seq(json.models.attention) } };
ok(!file.nets.plain.attention && file.nets.attention.attention && file.nets.plain.H === 32, 'two models, 32 units');
ok(S2.seq2seqParamCount(file.nets.plain) === 9744 && S2.seq2seqParamCount(file.nets.attention) === 10256, 'parameter counts');

// the reference translator against the generator, both adjective caps
for (const maxAdj of [1, 2]) {
    const r = createRng(5 + maxAdj);
    for (let n = 0; n < 3000; n++) {
        const ex = ST.translateExample(r, { maxAdj });
        ok(JSON.stringify(M.referenceOf(ex.src)) === JSON.stringify(ex.tgt.slice(0, -1)), 'reference = generator target');
        const al = M.alignmentOf(ex.src);
        ok(ex.align.every(([t, s]) => al[t] === s) && al.length === ex.src.length, 'alignment = generator alignment');
    }
}

// the file's evaluation, recomputed from its own test sets
const test = [1, 2, 3].flatMap(c => { const r = createRng(98 + c); return Array.from({ length: 400 }, () => ST.translateExample(r, { clauses: c, maxAdj: 1 })); });
for (const name of ['plain', 'attention']) {
    const byC = {};
    test.forEach((ex, i) => {
        const out = M.run(file.nets[name], ex.src).ids, want = ex.tgt.slice(0, -1);
        const s = M.score(out, want);
        const b = (byC[1 + Math.floor(i / 400)] ??= { sentences: 0, words: 0, right: 0, exact: 0 });
        b.sentences++; b.words += s.words; b.right += s.right; b.exact += s.exact ? 1 : 0;
        // independent greedy decode by hand for a sample
        if (i % 97 === 0) {
            const tr = S2.translate(file.nets[name], ex.src, { bos: ST.BOS, eos: ST.EOS, maxLen: 40 });
            const fw = S2.forward(file.nets[name], ex.src, [ST.BOS, ...tr.steps.slice(0, -1).map(x => x.word)]);
            ok(fw.steps.every((st, t) => { const lg = Array.from(st.logits); return lg.indexOf(Math.max(...lg)) === tr.steps[t].word; }), 'greedy = argmax of the teacher-forced pass');
        }
    });
    for (const c of [1, 2, 3]) ok(JSON.stringify(byC[c]) === JSON.stringify(file.evaluation[name].byClauses[c]), `${name} ${c} clauses: ${JSON.stringify(byC[c])}`);
}
const ev = file.evaluation;
const rate = (b) => b.right / b.words;
console.log(`plain words right by clauses ${[1, 2, 3].map(c => rate(ev.plain.byClauses[c]).toFixed(3)).join(' ')}; attention ${[1, 2, 3].map(c => rate(ev.attention.byClauses[c]).toFixed(3)).join(' ')}`);
ok(rate(ev.plain.byClauses[1]) > rate(ev.plain.byClauses[2]) && rate(ev.plain.byClauses[2]) > rate(ev.plain.byClauses[3]), 'plain quality falls with length');
ok(ev.plain.byClauses[2].exact === 0 && ev.plain.byClauses[3].exact === 0, 'no long sentence entirely right (the misconception card says so)');
ok(rate(ev.attention.byClauses[3]) > 0.99, 'attention holds up');
ok(Object.values(ev.plain.byLength).reduce((a, b) => a + b.sentences, 0) === 1200, 'by-length covers every test sentence');

// the swap decoder: started from a sentence's own vector it must equal greedy translation
{
    const r = createRng(11);
    for (let n = 0; n < 300; n++) {
        const src = M.randomSentence(r, 1 + (n % 3));
        ok(src.every(i => i >= 0) && JSON.stringify(M.referenceOf(src)).length > 2, 'random sentence is in the lexicon');
        const h = S2.encode(file.nets.plain, src).E.at(-1);
        ok(JSON.stringify(M.decodeFrom(file.nets.plain, h)) === JSON.stringify(M.run(file.nets.plain, src).ids), 'decodeFrom = translate');
    }
    const other = M.run(file.nets.plain, M.SWAP_WITH).ids;
    ok(JSON.stringify(other) === JSON.stringify(M.referenceOf(M.SWAP_WITH)), 'the swap sentence itself translates correctly');
}

// tour steps and text
function checkSteps(steps, p, { shipped }) {
    ok(M.ACTS.every(a => steps.some(s => s.act === a.id)), 'every act has a step');
    for (const s of steps) {
        ok(clean(s.explanation) && s.explanation.length > 50, () => `explanation ${s.kind}: ${s.explanation}`);
        ok(!/\\[a-z]/.test(s.explanation), 'no LaTeX');
    }
    const src = M.ids(M.PRESETS[p].short), want = M.referenceOf(src);
    const dec = steps.filter(s => s.kind === 'decode');
    const tr = M.run(file.nets.plain, src);
    ok(dec.length === tr.steps.length && dec.every((s, u) => s.word === tr.steps[u].word), 'decode steps follow greedy translation');
    if (shipped) ok(M.score(tr.ids, want).exact, `preset ${p} translates correctly`);
}
for (let p = 0; p < M.PRESETS.length; p++) {
    const steps = M.generateSteps(file, p);
    checkSteps(steps, p, { shipped: true });
    const long = steps.find(s => s.kind === 'long');
    ok(!M.score(long.out, long.want).exact, 'the long sentence goes wrong');
    ok(long.explanation.includes(`${M.score(long.out, long.want).right} of ${long.want.length}`), 'long text quotes the score');
    const att = steps.find(s => s.kind === 'attention');
    ok(att.alpha.every(r => Math.abs(r.reduce((a, b) => a + b, 0) - 1) < 1e-12), 'attention rows sum to 1');
    // the attention model's weights peak on the aligned source word
    const al = M.alignmentOf(att.src);
    const hits = att.out.filter((w, u) => { const r = att.alpha[u]; return r.indexOf(Math.max(...r)) === al[u]; }).length;
    console.log(`preset ${p}: attention argmax on the aligned word for ${hits}/${att.out.length} output words`);
    ok(steps.every(s => s.kind === 'task' || s.kind === 'quality' || typeof M.formulaFor(s) === 'string'), 'formulas');
}

// every one-clause sentence shape, through every preset slot: the tour still builds
{
    const orig = M.PRESETS.map(p => p.short);
    const r = createRng(21);
    for (let n = 0; n < 500; n++) {
        const src = M.randomSentence(r, 1);
        const p = n % 4;
        M.PRESETS[p].short = src.map(i => ST.SRC_WORDS[i]).join(' ');
        checkSteps(M.generateSteps(file, p), p, { shipped: false });
    }
    M.PRESETS.forEach((pr, p) => { pr.short = orig[p]; });
}


{
    const src = fs.readFileSync(path.join(root, PAGE), 'utf8');
    const quiz = src.slice(src.indexOf('const quizQuestions'), src.indexOf('const codeExample'));
    ok((quiz.match(/correct: \d/g) ?? []).length === 3 && !/\\[a-zA-Z]/.test(quiz), 'three plain-Unicode quiz questions');
    ok(quiz.includes('44%') === (Math.round(rate(ev.plain.byClauses[3]) * 100) === 44), 'quiz quotes the measured three-clause rate');
    ok(src.includes('# 9936'), 'snippet count (checked by running it in PyTorch)');
    ok(!/usePredict|PredictPrompt|function predictFor/.test(src), 'no predict prompt (deliberate)');
}
T.done('tour, models, swap decoder');
