// Encoder–Decoder and Cross-Attention: the page's decode equals seq2seq's
// translate (words and weights), alignOf equals the generator's alignment,
// context = weights × encoder states, masks exact, shape prompts against the
// next step's matrices and shortcuts, CROSS constants re-measured.
import fs from 'node:fs'; import path from 'node:path';
import { slicePage, iconsIn, checker, tally, href, root } from '../lib/harness.mjs';

const PAGE = 'app/transformers/encoder-decoder-and-cross-attention/page.js';
const P = await slicePage(PAGE, {
    imports: [
        `import { encode } from ${href('lib/ml/seq2seq.js')};`,
        `import { runSequence, softmax, oneHot } from ${href('lib/ml/recurrent.js')};`,
        `import { SRC_WORDS, TGT_WORDS, BOS, EOS, translateExample } from ${href('lib/ml/sequenceTasks.js')};`,
    ],
    icons: iconsIn(PAGE),
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'decode', 'alignOf', 'allowed', 'srcIds', 'PRESETS', 'CROSS', 'ORDERS'],
});
const Q = await import(JSON.parse(href('lib/ml/seq2seq.js')));
const T = await import(JSON.parse(href('lib/ml/sequenceTasks.js')));
const R = await import(JSON.parse(href('lib/random.js')));
const { ok, clean, done } = checker('encoder-decoder-and-cross-attention');
const file = JSON.parse(fs.readFileSync(path.join(root, 'public/models/recurrent/translate.json'), 'utf8'));
const model = Q.unpackSeq2Seq(file.models.attention);

// decode equals the library's translate, words and weights; alignOf equals the generator's
for (const clauses of [1, 2]) {
    const rng = R.createRng(500 + clauses);
    for (let e = 0; e < 150; e++) {
        const ex = T.translateExample(rng, { clauses, maxAdj: 2 });
        const mine = P.decode(model, ex.src), lib = Q.translate(model, ex.src, { bos: T.BOS, eos: T.EOS });
        ok(JSON.stringify(mine.steps.map(s => s.word)) === JSON.stringify(lib.steps.map(s => s.word)), 'same words');
        ok(mine.steps.every((s, t) => s.alpha.every((a, j) => Math.abs(a - lib.steps[t].alpha[j]) < 1e-12)), 'same weights');
        ok(mine.steps.every(s => Math.abs(s.alpha.reduce((a, b) => a + b, 0) - 1) < 1e-9), 'weights sum to 1');
        if (JSON.stringify(mine.out) === JSON.stringify(ex.tgt.slice(0, -1))) {
            const al = P.alignOf(ex.src, mine.out);
            ok(JSON.stringify(al) === JSON.stringify(ex.align), () => `align ${JSON.stringify(al)} vs ${JSON.stringify(ex.align)}`);
        }
        // locked weights are one-hot on the same position
        const lk = P.decode(model, ex.src, { locked: true });
        ok(lk.steps.every((s, t) => s.alpha[Math.min(t, ex.src.length - 1)] === 1 && s.alpha.reduce((a, b) => a + b, 0) === 1), 'locked one-hot');
    }
}

// the tour
const T4 = tally(4);
const seenLabels = {};
for (let pi = 0; pi < P.PRESETS.length; pi++) {
    const src = P.srcIds(P.PRESETS[pi].text);
    ok(src.every(i => i >= 0), 'preset words in lexicon');
    const steps = P.generateSteps(model, pi);
    const lib = Q.translate(model, src, { bos: T.BOS, eos: T.EOS });
    const { E } = Q.encode(model, src);
    const Ts = src.length, Tt = P.PRESETS[pi].tt;
    ok(Ts !== Tt && Tt !== model.H && Tt <= lib.steps.length, 'distinct sizes');
    let asked = 0;
    steps.forEach((s, i) => {
        ok(clean(s.explanation), () => `explanation ${pi}/${i}: ${s.explanation}`);
        const f = P.formulaFor(s);
        if (f) ok(clean(f), 'formula');
        if (s.kind === 'mask') {
            const causal = s.act === 3;
            ok(s.mask.every((r, a) => r.every((v, b) => (causal && b > a ? v === -Infinity : v === 1))), 'mask exact');
        }
        if (s.kind === 'cross') ok(s.A.every((r, t) => r.every((a, j) => Math.abs(a - lib.steps[t].alpha[j]) < 1e-12)), 'cross = library weights');
        if (s.kind === 'ctx') {
            ok(s.C.every((c, t) => c.every((v, k) => Math.abs(v - lib.steps[t].alpha.reduce((acc, a, j) => acc + a * E[j][k], 0)) < 1e-9)), 'context = A × E');
        }
        if (s.kind === 'row') {
            ok(lib.steps[s.t].alpha.indexOf(Math.max(...lib.steps[s.t].alpha)) === s.s && s.s > s.t, () => `row ${s.t}→${s.s}`);
        }
        const pr = P.predictFor(s, steps[i + 1]);
        if (!pr) return;
        asked++;
        const nx = steps[i + 1];
        ok(new Set(pr.options).size === 4 && pr.options.every(clean) && clean(pr.question) && clean(pr.because), 'prompt text');
        const m = nx.kind === 'mask' ? nx.mask : nx.kind === 'cross' ? nx.A : nx.C;
        const truth = `[${m.length}, ${m[0].length}]`;
        ok(pr.options[pr.correct] === truth, () => `prompt ${pi}/${i}: ${pr.options[pr.correct]} vs ${truth}`);
        const name = { [`[${Ts}, ${Ts}]`]: 'Ts,Ts', [`[${Tt}, ${Tt}]`]: 'Tt,Tt', [`[${Tt}, ${Ts}]`]: 'Tt,Ts', [`[${Ts}, ${Tt}]`]: 'Ts,Tt', [`[${Tt}, ${model.H}]`]: 'Tt,H' };
        seenLabels[name[truth]] = (seenLabels[name[truth]] ?? 0) + 1;
        T4.add(pr.correct, {
            ...Object.fromEntries(Object.entries(name).map(([lab, nm]) => [`always ${nm}`, pr.options.indexOf(lab)])),
            'button = question number': asked - 1,
            'a square shape': pr.options.findIndex(o => { const [a, b] = o.slice(1, -1).split(', '); return a === b; }),
        });
    });
    ok(asked === 4, 'four prompts');
}
const rep = T4.report('shape prompts');
console.log('  answers', JSON.stringify(seenLabels));
ok(rep.best <= 25.01, 'buttons');
for (const [k, v] of Object.entries(rep.strategies)) ok(v <= 25.01, `strategy ${k} ${v}`);

// CROSS constants re-measured
{
    const C = P.CROSS;
    const res = [false, true].map(locked => {
        const rng = R.createRng(99);
        let exact = 0, right = 0, words = 0, steps = 0, aligned = 0, same = 0;
        for (let e = 0; e < C.sentences; e++) {
            const ex = T.translateExample(rng, { clauses: 1, maxAdj: 1 });
            const want = ex.tgt.slice(0, -1), run = P.decode(model, ex.src, { locked });
            if (JSON.stringify(run.out) === JSON.stringify(want)) exact++;
            want.forEach((w, i) => { words++; if (run.out[i] === w) right++; });
            if (!locked) {
                const al = Object.fromEntries(ex.align);
                run.steps.forEach((s, t) => { if (al[t] === undefined) return; const top = s.alpha.indexOf(Math.max(...s.alpha)); steps++; if (top === al[t]) aligned++; if (top === t) same++; });
            }
        }
        return { exact: exact / C.sentences, words: right / words, steps, aligned: aligned / steps, same: same / steps };
    });
    ok(res[0].exact.toFixed(3) === C.exact[0].toFixed(3) && res[1].exact.toFixed(3) === C.exact[1].toFixed(3), () => `exact ${res.map(r => r.exact)}`);
    ok(res[0].words.toFixed(3) === C.words[0].toFixed(3) && res[1].words.toFixed(3) === C.words[1].toFixed(3), () => `words ${res.map(r => r.words)}`);
    ok(res[0].steps === C.steps, () => `steps ${res[0].steps}`);
    ok(res[0].aligned.toFixed(2) === C.topAligned.toFixed(2) && res[0].same.toFixed(3) === C.topSame.toFixed(3), () => `aligned ${res[0].aligned} same ${res[0].same}`);
}
done();
