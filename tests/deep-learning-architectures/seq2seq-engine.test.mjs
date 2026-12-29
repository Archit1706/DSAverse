// lib/ml/seq2seq.js: every gradient against central finite differences, with
// and without attention; recurrent.backward's dhExtra; greedy translation
// against the teacher-forced pass; attention recomputed by hand; the toy
// translation grammar's invariants.
import { href, checker } from '../lib/harness.mjs';
const R = await import(JSON.parse(href('lib/ml/recurrent.js')));
const S2 = await import(JSON.parse(href('lib/ml/seq2seq.js')));
const ST = await import(JSON.parse(href('lib/ml/sequenceTasks.js')));
const { createRng } = await import(JSON.parse(href('lib/random.js')));
const T = checker('seq2seq engine');
const { ok, close } = T;
const rng = createRng(3);

// dhExtra on a plain recurrent net: a loss on every state, against finite differences
for (const kind of ['rnn', 'lstm', 'gru']) {
    const net = R.createRecurrent(kind, { input: 2, hidden: 3, output: 1, seed: 7 });
    for (const v of Object.values(net.p)) for (let i = 0; i < v.length; i++) v[i] += (rng.next() - 0.5) * 0.6;
    const xs = Array.from({ length: 5 }, () => [rng.next() * 2 - 1, rng.next()]);
    const W = xs.map(() => [rng.next() - 0.5, rng.next() - 0.5, rng.next() - 0.5]);
    const f = () => R.runSequence(net, xs).steps.reduce((a, s, t) => a + W[t].reduce((b, w, k) => b + w * s.h[k], 0), 0);
    const grads = R.zeroGrads(net);
    R.backward(net, R.runSequence(net, xs), xs.map(() => null), grads, { dhExtra: W });
    for (const [k, v] of Object.entries(net.p)) for (let i = 0; i < v.length; i++) {
        const old = v[i]; v[i] = old + 1e-5; const a = f(); v[i] = old - 1e-5; const b = f(); v[i] = old;
        ok(Math.abs((a - b) / 2e-5 - grads[k][i]) < 1e-7, `${kind} dhExtra ${k}[${i}]`);
    }
}

// seq2seq gradients
let worst = 0;
for (const attention of [false, true]) {
    for (let trial = 0; trial < 4; trial++) {
        const Vs = rng.int(3, 5), Vt = rng.int(4, 6), H = rng.int(2, 4);
        const model = S2.createSeq2Seq({ srcVocab: Vs, tgtVocab: Vt, hidden: H, attention, seed: rng.int(1, 1e6) });
        for (const v of Object.values(model.p)) for (let i = 0; i < v.length; i++) v[i] += (rng.next() - 0.5) * 0.8;
        const bos = Vt - 1;
        const batch = Array.from({ length: 2 }, () => ({
            src: Array.from({ length: rng.int(1, 5) }, () => rng.int(0, Vs - 1)),
            tgt: Array.from({ length: rng.int(1, 5) }, () => rng.int(0, Vt - 2)),
        }));
        const { grads } = S2.seq2seqLossAndGrads(model, batch, bos);
        ok(Object.keys(grads).sort().join() === Object.keys(model.p).sort().join(), 'grads keyed like p');
        for (const [k, v] of Object.entries(model.p)) for (let i = 0; i < v.length; i++) {
            const old = v[i], e = 1e-5;
            v[i] = old + e; const lp = S2.seq2seqLossAndGrads(model, batch, bos).loss;
            v[i] = old - e; const lm = S2.seq2seqLossAndGrads(model, batch, bos).loss;
            v[i] = old;
            const num = (lp - lm) / (2 * e);
            worst = Math.max(worst, Math.abs(num - grads[k][i]));
            ok(Math.abs(num - grads[k][i]) <= 1e-7 + 1e-5 * Math.abs(num), `attention=${attention} ${k}[${i}]: ${grads[k][i]} vs ${num}`);
        }
        // unused readouts get no gradient
        ok(grads['enc.V'].every(g => g === 0) && grads['enc.c'].every(g => g === 0), 'encoder readout unused');
        if (attention) ok(grads['dec.V'].every(g => g === 0), 'decoder readout unused with attention');
    }
}
console.log(`seq2seq gradients: worst absolute mismatch ${worst.toExponential(2)}`);

// attention by hand, and greedy translation against the teacher-forced pass
for (const attention of [false, true]) {
    const model = S2.createSeq2Seq({ srcVocab: 14, tgtVocab: 16, hidden: 6, attention, seed: 9 });
    for (const v of Object.values(model.p)) for (let i = 0; i < v.length; i++) v[i] += (rng.next() - 0.5);
    const src = [0, 2, 6, 10, 1, 7];
    const tr = S2.translate(model, src, { bos: 14, eos: 15, maxLen: 9 });
    const fw = S2.forward(model, src, [14, ...tr.steps.slice(0, -1).map(s => s.word)]);
    ok(tr.steps.length === fw.steps.length, 'same number of steps');
    tr.steps.forEach((s, t) => {
        const pr = R.softmax(fw.steps[t].logits);
        ok(pr.every((p, v) => close(p, s.probs[v], 1e-12)), `attention=${attention} greedy step ${t} matches teacher forcing`);
        ok(s.probs.indexOf(Math.max(...s.probs)) === s.word, 'greedy picks the argmax');
        if (attention) {
            const h = fw.decRun.steps[t].h;
            const sc = fw.E.map(e => e.reduce((a, x, k) => a + x * h[k], 0));
            const m = Math.max(...sc), ex = sc.map(x => Math.exp(x - m)), Z = ex.reduce((a, b) => a + b);
            ok(ex.every((x, j) => close(x / Z, s.alpha[j], 1e-12)), 'attention weights by hand');
            ok(close(s.alpha.reduce((a, b) => a + b), 1, 1e-12), 'weights sum to 1');
        }
    });
    const round = S2.unpackSeq2Seq(JSON.parse(JSON.stringify(S2.packSeq2Seq(model))));
    const tr2 = S2.translate(round, src, { bos: 14, eos: 15, maxLen: 9 });
    ok(JSON.stringify(tr2.ids) === JSON.stringify(tr.ids) && tr2.steps.every((s, t) => s.probs.every((p, v) => p === tr.steps[t].probs[v])), 'pack/unpack round trip');
}
{
    const a = S2.createSeq2Seq({ srcVocab: 14, tgtVocab: 16, hidden: 32, attention: false });
    const b = S2.createSeq2Seq({ srcVocab: 14, tgtVocab: 16, hidden: 32, attention: true });
    // GRU: 3 × (H² + H·I + H); plain readout V·H + V; attention readout V·2H + V
    ok(S2.seq2seqParamCount(a) === 3 * (1024 + 32 * 14 + 32) + 3 * (1024 + 32 * 16 + 32) + 16 * 32 + 16, `plain count ${S2.seq2seqParamCount(a)}`);
    ok(S2.seq2seqParamCount(b) === 3 * (1024 + 32 * 14 + 32) + 3 * (1024 + 32 * 16 + 32) + 16 * 64 + 16, `attention count ${S2.seq2seqParamCount(b)}`);
}

// the grammar
const g = createRng(1);
const lens = new Set();
for (let n = 0; n < 3000; n++) {
    const ex = ST.translateExample(g);
    lens.add(ex.src.length);
    ok(ex.tgt.length === ex.src.length + 1 && ex.tgt[ex.tgt.length - 1] === ST.EOS, 'target = source length + end marker');
    ok(ex.align.length === ex.src.length && new Set(ex.align.map(a => a[0])).size === ex.src.length && new Set(ex.align.map(a => a[1])).size === ex.src.length, 'alignment is a permutation');
    ok(ex.align.every(([t, s]) => ex.tgt[t] === ex.src[s]), 'aligned words translate each other');
    ok(ex.tgtWords.every(w => ST.TGT_WORDS.includes(w)) && !ex.tgtWords.includes('<s>'), 'words');
    // adjectives come right after their noun in the target, before it in the source
    for (let i = 0; i < ex.tgt.length - 1; i++) {
        const w = ST.TGT_WORDS[ex.tgt[i]];
        if (['rouge', 'grand', 'petit', 'vieux'].includes(w)) ok(['chat', 'chien', 'oiseau', 'renard', 'rouge', 'grand', 'petit', 'vieux'].includes(ST.TGT_WORDS[ex.tgt[i - 1]]), 'adjective follows the noun');
    }
    for (let i = 0; i < ex.src.length; i++) {
        const w = ST.SRC_WORDS[ex.src[i]];
        if (['red', 'big', 'small', 'old'].includes(w)) ok(['the', 'a', 'red', 'big', 'small', 'old'].includes(ST.SRC_WORDS[ex.src[i - 1]]), 'adjective precedes the noun');
    }
}
console.log('source lengths seen:', [...lens].sort((a, b) => a - b).join(' '));
ok(Math.min(...lens) === 5 && Math.max(...lens) === 29, 'lengths 5–29');
T.done();
