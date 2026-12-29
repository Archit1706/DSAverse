// Word Embeddings page: node word-embeddings.test.mjs <repo root>
// Ground truth is independent of the page's helpers: cosines by the
// polarisation identity, neighbours by a full sort, the full-precision GloVe
// file for the quantisation claim, and PCA checked by its own invariants.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { slicePage, loadVectors, harness, clean, rateReport } from './_slice.mjs';

const root = process.argv[2] ?? process.cwd();
const { ok, done } = harness('word-embeddings');
const wv = await loadVectors(root);
const P = await slicePage(root, 'app/language-models/word-embeddings/page.js', {
    name: 'word-embeddings',
    imports: [['{ pca }', 'lib/ml/pca.js'], ['{ createRng }', 'lib/random.js']],
    icons: ['Compass', 'MousePointer2', 'Grid3x3', 'Ruler', 'Users', 'Sparkles', 'MapIcon', 'ListChecks', 'Wrench', 'Box', 'Square'],
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'pairStats', 'makeSpace', 'mapOf', 'BUCKETS', 'GROUPS', 'TOUR_GROUPS', 'COSINE_PAIRS', 'SURPRISE_PAIRS'],
});

// Independent cosine: ‖a + b‖² = ‖a‖² + ‖b‖² + 2 a·b.
const sq = (v) => v.reduce((s, x) => s + x * x, 0);
const cosPolar = (a, b) => {
    const s = Array.from(a, (x, j) => x + b[j]);
    return (sq(s) - sq(a) - sq(b)) / (2 * Math.sqrt(sq(a) * sq(b)));
};
const cosW = (a, b) => cosPolar(wv.vector(a), wv.vector(b));

/* 1. pairStats against the identity, on 3,000 random pairs. */
let seed = 99;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = () => wv.words[Math.floor(rnd() * wv.words.length)];
for (let t = 0; t < 3000; t++) {
    const a = pick(), b = pick();
    const st = P.pairStats(wv.vector(a), wv.vector(b));
    ok(Math.abs(st.cos - cosW(a, b)) < 1e-9, () => `pairStats cos ${a}/${b}`);
    ok(Math.abs(st.products.reduce((x, y) => x + y, 0) - st.dot) < 1e-9, 'products sum to the dot product');
    ok(Math.abs(st.na - Math.sqrt(sq(wv.vector(a)))) < 1e-9, 'norm a');
}

/* 2. nearest() against a full sort, in the real, truncated and random spaces. */
for (const [dims, random] of [[100, false], [5, false], [37, false], [100, true]]) {
    const sp = P.makeSpace(wv, dims, random);
    for (let t = 0; t < 12; t++) {
        const w = pick();
        const q = sp.raw(w);
        ok(q.length === dims, 'space vector length');
        const all = wv.words.filter(u => u !== w).map(u => ({ u, c: cosPolar(q, sp.raw(u)) })).sort((x, y) => y.c - x.c);
        const got = sp.nearest(w, 10);
        ok(got.length === 10, 'ten neighbours');
        got.forEach((g, k) => ok(Math.abs(g.sim - all[k].c) < 1e-9, () => `nearest ${w} dims ${dims} random ${random} rank ${k}: ${g.word} ${g.sim} vs ${all[k].u} ${all[k].c}`));
    }
    if (random) {
        // Random 100-number vectors are nearly orthogonal: the best neighbour is weak.
        const best = wv.words.slice(0, 200).map(w => sp.nearest(w, 1)[0].sim);
        ok(Math.max(...best) < 0.6, 'random space has no strong neighbours');
        console.log(`random space: best neighbour cosine over 200 words ≤ ${Math.max(...best).toFixed(3)}`);
    }
}
const sameSeed = P.makeSpace(wv, 100, true), again = P.makeSpace(wv, 100, true);
ok(sameSeed.raw('cat').every((x, j) => x === again.raw('cat')[j]), 'random space is seeded');

/* 3. mapOf: PCA invariants and nearest-neighbour bookkeeping. */
const tourWords = P.GROUPS.filter(g => P.TOUR_GROUPS.includes(g.id)).flatMap(g => g.words);
ok(tourWords.every(w => wv.has(w)), 'every tour word is in the vocabulary');
ok(P.GROUPS.flatMap(g => g.words).every(w => wv.has(w)), 'every group word is in the vocabulary');
for (const words of [tourWords, P.GROUPS.flatMap(g => g.words), ['cat', 'dog', 'paris', 'france', 'red']]) {
    const m = P.mapOf(wv.unitVector, words);
    const n = words.length;
    for (let c = 0; c < 3; c++) ok(Math.abs(m.coords.reduce((s, r) => s + r[c], 0)) < 1e-9, 'projections are centred');
    // Variance along each component equals its eigenvalue: explained × total variance.
    const rows = words.map(w => Array.from(wv.unitVector(w)));
    const mean = rows[0].map((_, j) => rows.reduce((s, r) => s + r[j], 0) / n);
    const total = rows.reduce((s, r) => s + r.reduce((t, x, j) => t + (x - mean[j]) ** 2, 0), 0) / (n - 1);
    for (let c = 0; c < 3; c++) {
        const v = m.coords.reduce((s, r) => s + r[c] ** 2, 0) / (n - 1);
        ok(Math.abs(v / total - m.explained[c]) < 1e-9, () => `explained ${c}: ${v / total} vs ${m.explained[c]}`);
    }
    ok(m.explained[0] >= m.explained[1] && m.explained[1] >= m.explained[2], 'components ordered');
    words.forEach((w, i) => {
        const truth = words.map((u, j) => [j, j === i ? -Infinity : cosW(w, u)]).sort((x, y) => y[1] - x[1])[0][0];
        ok(m.trueNN[i] === truth, () => `true NN of ${w}`);
        const d2 = words.map((_, j) => [j, j === i ? Infinity : (m.coords[i][0] - m.coords[j][0]) ** 2 + (m.coords[i][1] - m.coords[j][1]) ** 2]).sort((x, y) => x[1] - y[1])[0][0];
        ok(m.nn2[i] === d2, () => `2D NN of ${w}`);
    });
    ok(m.agree2 === m.trueNN.filter((t, i) => t === m.nn2[i]).length, 'agree2 count');
    if (words === tourWords) {
        console.log(`tour map: ${n} words, 2 PCs keep ${(100 * (m.explained[0] + m.explained[1])).toFixed(1)}%, 3 keep ${(100 * (m.explained[0] + m.explained[1] + m.explained[2])).toFixed(1)}%; NN kept ${m.agree2} in 2D, ${m.agree3} in 3D`);
        ok(n === 40, 'tour map has 40 words');
        ok(m.agree2 < n / 2, 'quiz claim: most of the 40 words have a different NN on the map');
    }
}

/* 4. The tour: strings, numbers and predict prompts. */
const steps = P.generateSteps(wv);
ok(steps.length > 20, 'tour length');
const prompts = [];
steps.forEach((s, i) => {
    ok(clean(s.explanation), () => `explanation ${i}: ${s.explanation}`);
    ok(clean(s.actName), 'act name');
    ok(clean(P.formulaFor(s)), () => `formula ${i}`);
    if (s.kind === 'cosine') {
        ok(Math.abs(s.cos - cosW(s.a, s.b)) < 1e-9, () => `step cos ${s.a}/${s.b}`);
        if (!s.reveal) ok(!s.explanation.includes(s.cos.toFixed(3)), () => `the hidden step leaks its cosine (${s.a}/${s.b})`);
    }
    if (s.kind === 'neighbours') {
        const truth = wv.words.filter(u => u !== s.word).map(u => [u, cosW(s.word, u)]).sort((x, y) => y[1] - x[1]).slice(0, 8);
        s.list.forEach((x, k) => ok(x.word === truth[k][0], () => `neighbour ${s.word} ${k}`));
    }
    if (s.kind === 'recap') s.facts.forEach(([a, b]) => ok(clean(a) && clean(b), 'recap fact'));
    const p = P.predictFor(s, steps[i + 1]);
    if (p) {
        const next = steps[i + 1];
        const c = cosW(next.a, next.b);
        const truth = P.BUCKETS.findIndex(([lo, hi]) => c >= lo && c < hi);
        ok(p.correct === truth, () => `prompt ${s.a}/${s.b}: ${p.correct} vs ${truth}`);
        ok(next.reveal && next.a === s.a && next.b === s.b, 'prompt matches the next real step');
        ok(P.BUCKETS.every(([lo]) => lo === -1 || Math.abs(c - lo) >= 0.02), 'prompt not within 0.02 of an edge');
        ok(new Set(p.options).size === p.options.length, 'distinct options');
        ok(clean(p.question) && clean(p.because) && p.options.every(clean), 'prompt strings');
        prompts.push({ ...p, dot: s.dot, na: s.na, nb: s.nb, related: s.act === 2 ? s.b !== 'democracy' && s.b !== 'car' : s.a !== 'guitar' });
    }
});
// Prompts over many random word pairs, through the page's own step shape.
const randomPrompts = [];
for (let t = 0; t < 2000; t++) {
    const a = pick(), b = pick();
    if (a === b) continue;
    const st = { kind: 'cosine', a, b, ...P.pairStats(wv.vector(a), wv.vector(b)) };
    const p = P.predictFor({ ...st, reveal: false }, { ...st, reveal: true });
    const c = cosW(a, b);
    if (!p) { ok(P.BUCKETS.some(([lo]) => lo > -1 && Math.abs(c - lo) < 0.02), 'skipped only near an edge'); continue; }
    ok(p.correct === P.BUCKETS.findIndex(([lo, hi]) => c >= lo && c < hi), 'random prompt correct');
    ok(clean(p.because) && clean(p.question), 'random prompt strings');
}
const bucketFor = (c) => P.BUCKETS.findIndex(([lo, hi]) => c >= lo && c < hi);
rateReport('shipped prompts', prompts, {
    'top bucket always': () => 3,
    'dot ÷ 36 (ignore the lengths)': (p) => bucketFor(p.dot / 36),
    'related words → top bucket, else bottom': (p) => (p.related ? 3 : 0),
});
ok(prompts.length === 8, 'eight cosine prompts');
const best = Math.max(...[0, 1, 2, 3].map(k => prompts.filter(p => p.correct === k).length)) / prompts.length;
ok(best <= 0.35, 'best fixed button within ten points of chance');

/* 5. Claims on the page, against the data. */
const ant = [['hot', 'cold'], ['good', 'bad'], ['up', 'down'], ['love', 'hate'], ['buy', 'sell'], ['win', 'lose'], ['day', 'night'], ['black', 'white'], ['rich', 'poor'], ['true', 'false'], ['open', 'close'], ['begin', 'end'], ['old', 'new'], ['high', 'low'], ['left', 'right'], ['early', 'late'], ['strong', 'weak'], ['north', 'south'], ['east', 'west'], ['male', 'female'], ['push', 'pull'], ['inside', 'outside'], ['first', 'last'], ['more', 'less'], ['accept', 'reject'], ['war', 'peace'], ['increase', 'decrease'], ['young', 'old'], ['wet', 'dry'], ['heavy', 'light']];
const syn = [['big', 'large'], ['quick', 'fast'], ['happy', 'glad'], ['begin', 'start'], ['smart', 'intelligent'], ['small', 'tiny'], ['ship', 'boat'], ['stone', 'rock'], ['buy', 'purchase'], ['help', 'assist'], ['end', 'finish'], ['angry', 'mad'], ['rich', 'wealthy'], ['hard', 'difficult'], ['easy', 'simple'], ['house', 'home'], ['car', 'automobile'], ['shout', 'yell'], ['choose', 'select'], ['sick', 'ill'], ['child', 'kid'], ['gift', 'present'], ['error', 'mistake'], ['job', 'work'], ['answer', 'reply'], ['fast', 'rapid'], ['quiet', 'silent'], ['couch', 'sofa'], ['big', 'huge'], ['start', 'commence']];
const meanCos = (ps, get) => { const okp = ps.filter(([a, b]) => wv.has(a) && wv.has(b)); return [okp.length, okp.reduce((s, [a, b]) => s + get(a, b), 0) / okp.length]; };
const [na, ma] = meanCos(ant, cosW), [ns, ms] = meanCos(syn, cosW);
console.log(`antonyms ${na} mean ${ma.toFixed(3)}; synonyms ${ns} mean ${ms.toFixed(3)}`);
ok(na === 30 && ma.toFixed(2) === '0.77', 'misconception: 30 opposites, mean 0.77');
ok(ns === 26 && ms.toFixed(2) === '0.69', 'misconception: 26 synonyms, mean 0.69');
ok(cosW('buy', 'sell').toFixed(2) === '0.94' && cosW('big', 'large').toFixed(2) === '0.71', 'buy/sell 0.94, big/large 0.71');
ok(wv.words.length === 8674, '8,674 words');

/* 6. The full-precision file: quantisation error and the NumPy snippet's numbers. */
const gz = path.join(os.homedir(), 'gensim-data', 'glove-wiki-gigaword-100', 'glove-wiki-gigaword-100.gz');
if (fs.existsSync(gz)) {
    const need = new Set(wv.words);
    const full = new Map();
    const rl = readline.createInterface({ input: fs.createReadStream(gz).pipe(zlib.createGunzip()), crlfDelay: Infinity });
    let first = true;
    for await (const line of rl) {
        if (first) { first = false; continue; }
        const sp = line.indexOf(' ');
        const w = line.slice(0, sp);
        if (need.has(w)) full.set(w, line.slice(sp + 1).split(' ').map(Number));
    }
    ok(full.size === wv.words.length, 'every loaded word is in the full file');
    const cf = (a, b) => cosPolar(full.get(a), full.get(b));
    let worst = 0;
    for (let t = 0; t < 4000; t++) { const a = pick(), b = pick(); worst = Math.max(worst, Math.abs(cf(a, b) - cosW(a, b))); }
    console.log(`quantised vs full-precision cosine: worst error ${worst.toFixed(4)} over 4,000 pairs`);
    ok(worst < 0.01, 'sidebar claim: within 0.01 of the full-precision file');
    ok(cf('cat', 'dog').toFixed(2) === '0.88' && cf('cat', 'car').toFixed(2) === '0.31' && cf('buy', 'sell').toFixed(2) === '0.94', 'snippet values');
    const [fa, fma] = meanCos(ant, cf), [fs2, fms] = meanCos(syn, cf);
    console.log(`full precision: antonyms ${fma.toFixed(3)}, synonyms ${fms.toFixed(3)}`);
    ok(fa === 30 && fs2 === 26 && fma.toFixed(2) === '0.77' && fms.toFixed(2) === '0.69', 'misconception holds at full precision');
} else console.log('full GloVe file not found; skipped the precision checks');

done();
