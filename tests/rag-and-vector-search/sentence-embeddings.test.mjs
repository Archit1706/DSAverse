// Sentence Embeddings page: node sentence-embeddings.test.mjs <repo root>
// Ground truth: averages recomputed word by word from the GloVe rows with
// this file's own tokenizer and float64 cosine; MiniLM similarities and
// rankings recomputed from the stored vectors and compared with a
// full-precision run of the real model (fixtures/minilm_full.json);
// "same vector" decided by comparing word counts, never by cosine.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { slicePage, loadVectors, loadRag, harness, clean, rateReport } from './_slice.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = process.argv[2] ?? process.cwd();
const H = harness('sentence-embeddings');
const { ok } = H;
const wv = await loadVectors(root);
const rag = await loadRag(root);
const full = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/minilm_full.json'), 'utf8'));
const src = fs.readFileSync(path.join(root, 'app/rag-and-vector-search/sentence-embeddings/page.js'), 'utf8');
const P = await slicePage(root, 'app/rag-and-vector-search/sentence-embeddings/page.js', {
    name: 'sentence-embeddings',
    imports: [['{ textWords }', 'lib/ml/embeddings.js'], ['{ createRng, randomSeed }', 'lib/random.js']],
    icons: ['Compass', 'MousePointer2', 'TextQuote', 'Sigma', 'Shuffle', 'Blend', 'Cpu', 'Search', 'ListChecks', 'RotateCcw'],
    exports: ['prepare', 'generateSteps', 'predictFor', 'formulaFor', 'shuffleWords', 'PREDICT_PAIRS', 'BAR_PAIRS', 'SEARCH_QUERY', 'WORDS_SENTENCE', 'ACTS', 'SHOW_DIMS'],
});

// ── independent helpers ──
const myWords = (t) => t.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) ?? [];
function myAvg(text) {
    const v = new Float64Array(100); let n = 0;
    for (const w of myWords(text)) { const r = wv.vector(w); if (!r) continue; for (let j = 0; j < 100; j++) v[j] += r[j]; n++; }
    if (n) for (let j = 0; j < 100; j++) v[j] /= n;
    return v;
}
const myCos = (a, b) => { let s = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return s / Math.sqrt(x * y); };
const counts = (t) => { const m = {}; for (const w of myWords(t)) if (wv.has(w)) m[w] = (m[w] ?? 0) + 1; return JSON.stringify(Object.entries(m).sort()); };
const S = rag.demoSentences;

// ── exports: only the default component ──
const exportLines = src.split('\n').filter(l => /^export /.test(l));
ok(exportLines.length === 1 && /^export default function SentenceEmbeddingsPage/.test(exportLines[0]), 'page.js exports only its default component');
ok(src.indexOf('const quizQuestions') > src.indexOf('function generateSteps'), 'pure code sits above quizQuestions');

// ── prepare ──
const prep = P.prepare(wv, rag);
for (let i = 0; i < 12; i++) {
    const mine = myAvg(S[i]);
    ok(Math.max(...mine.map((x, j) => Math.abs(x - prep.avg[i][j]))) < 1e-12, `average of sentence ${i}`);
    for (let j = 0; j < 12; j++) {
        ok(Math.abs(prep.simAvg[i][j] - myCos(myAvg(S[i]), myAvg(S[j]))) < 1e-12, `avg sim ${i},${j}`);
        ok(Math.abs(prep.simMini[i][j] - myCos(rag.sentenceVectors[i], rag.sentenceVectors[j])) < 1e-12, `mini sim ${i},${j}`);
        ok(Math.abs(prep.simMini[i][j] - full.sentenceSims[i][j]) < 0.006, () => `mini sim ${i},${j} vs full precision: ${prep.simMini[i][j]} vs ${full.sentenceSims[i][j]}`);
    }
}
let worst = 0;
for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) worst = Math.max(worst, Math.abs(prep.simMini[i][j] - full.sentenceSims[i][j]));
console.log(`   int8 vs full-precision MiniLM: worst sentence cosine error ${worst.toFixed(4)}`);
ok(worst < 0.005, 'sidebar: int8 storage moves a cosine by about 0.001');
ok(prep.simMini[0][8].toFixed(3) === '0.244' && full.sentenceSims[0][8].toFixed(3) === '0.245', 'sidebar: 0.244 here, 0.245 in full precision');
ok(Math.abs(Math.sqrt(rag.sentenceVectors[0].reduce((s, x) => s + x * x, 0)) - 1) < 1e-12, 'MiniLM vectors are unit length');

// partners and spread
const partnersOf = (sim) => S.filter((_, i) => { let b = -1, bs = -Infinity; for (let j = 0; j < 12; j++) if (j !== i && sim[i][j] > bs) { bs = sim[i][j]; b = j; } return b === (i ^ 1); }).length;
ok(prep.partnersAvg === partnersOf(prep.simAvg) && prep.partnersMini === partnersOf(prep.simMini), 'partner counts');
ok(prep.partnersMini === partnersOf(full.sentenceSims), 'MiniLM partner count holds in full precision');
const spreadOf = (sim) => { const m = [], o = []; for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) ((i ^ 1) === j ? m : o).push(sim[i][j]); const mean = a => a.reduce((s, x) => s + x, 0) / a.length; return { matched: mean(m), other: mean(o), otherMax: Math.max(...o) }; };
for (const [k, sim] of [['spreadAvg', prep.simAvg], ['spreadMini', prep.simMini]]) {
    const r = spreadOf(sim);
    ok(Math.abs(prep[k].matched - r.matched) < 1e-12 && Math.abs(prep[k].other - r.other) < 1e-12 && Math.abs(prep[k].otherMax - r.otherMax) < 1e-12, `${k}`);
}
console.log(`   partners avg ${prep.partnersAvg}/12, MiniLM ${prep.partnersMini}/12; spread avg ${prep.spreadAvg.matched.toFixed(3)}/${prep.spreadAvg.other.toFixed(3)}, MiniLM ${prep.spreadMini.matched.toFixed(3)}/${prep.spreadMini.other.toFixed(3)} (max other ${prep.spreadMini.otherMax.toFixed(3)})`);

// search tallies, recomputed
const isRel = (qi, id) => (rag.queries[qi].relevant[rag.docs[id].route] ?? 0) > 0;
const docA = rag.docs.map(d => myAvg(d.text));
let t1a = 0, t5a = 0, t1m = 0, t5m = 0, t1f = 0, t5f = 0;
rag.queries.forEach((q, qi) => {
    const qa = myAvg(q.text);
    const ra = docA.map((v, i) => [i, myCos(v, qa)]).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const rm = rag.docVectors.map((v, i) => [i, myCos(v, rag.queryVectors[qi])]).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    ok(JSON.stringify(ra.slice(0, 5).map(x => x[0])) === JSON.stringify(prep.searches[qi].avg.map(x => x.id)), `avg top 5 for query ${qi}`);
    ok(JSON.stringify(rm.slice(0, 5).map(x => x[0])) === JSON.stringify(prep.searches[qi].mini.map(x => x.id)), `MiniLM top 5 for query ${qi}`);
    prep.searches[qi].mini.forEach((r, k) => ok(Math.abs(r.score - rm[k][1]) < 1e-12, 'MiniLM score'));
    if (isRel(qi, ra[0][0])) t1a++;
    if (ra.slice(0, 5).some(x => isRel(qi, x[0]))) t5a++;
    if (isRel(qi, rm[0][0])) t1m++;
    if (rm.slice(0, 5).some(x => isRel(qi, x[0]))) t5m++;
    const top = full.queryDocTop[qi];
    if (isRel(qi, top[0])) t1f++;
    if (top.slice(0, 5).some(id => isRel(qi, id))) t5f++;
});
ok(prep.tallyAvg.top1 === t1a && prep.tallyAvg.top5 === t5a, 'averaging tally');
ok(prep.tallyMini.top1 === t1m && prep.tallyMini.top5 === t5m, 'MiniLM tally');
console.log(`   tallies: avg ${t1a}/${t5a}, MiniLM int8 ${t1m}/${t5m}, MiniLM full precision ${t1f}/${t5f}`);
ok(Math.abs(t1f - t1m) <= 1 && Math.abs(t5f - t5m) <= 1, 'tally holds in full precision (±1)');

// nearest words
const nearestOf = (vec) => wv.words.map(w => [w, myCos(wv.vector(w), vec)]).sort((a, b) => b[1] - a[1]).slice(0, 6).map(x => x[0]);
ok(JSON.stringify(nearestOf(prep.avg[P.WORDS_SENTENCE])) === JSON.stringify(prep.meanNearest.map(x => x.word)), 'nearest words to the plain average');

// ── steps ──
const steps = P.generateSteps(wv, rag, prep);
console.log(`   ${steps.length} steps, acts ${[...new Set(steps.map(s => s.act))].join(',')}`);
ok(steps.length >= 20, 'enough steps');
ok(new Set(steps.map(s => s.act)).size === P.ACTS.length, 'every act has a step');
steps.forEach((s, i) => {
    ok(clean(s.explanation), () => `step ${i} explanation clean: ${s.explanation}`);
    ok(s.actName === P.ACTS[s.act - 1].label, `step ${i} act name`);
    const f = P.formulaFor(s, prep);
    ok(clean(f), () => `step ${i} formula clean: ${f}`);
    if (i > 0) ok(s.act >= steps[i - 1].act, 'acts in order');
});
const st = (k) => steps.find(s => s.kind === k);
ok(st('vector').explanation.includes('1.0000'), 'vector length quoted');
ok(st('bars').explanation.includes(prep.simAvg[0][8].toFixed(3)), 'unrelated pair cosine quoted');
ok(st('tally').explanation.includes(`${t1a} times`) && st('tally').explanation.includes(`MiniLM ${t1m} and ${t5m}`), 'tally explanation');
ok(st('order').explanation.includes(prep.simMini[0][1].toFixed(3)), 'order step quotes MiniLM cosine');
const words = myWords(S[P.WORDS_SENTENCE]);
const col1 = words.reduce((s, w) => s + wv.vector(w)[0], 0) / words.length;
ok(steps.filter(s => s.kind === 'words')[1].explanation.includes(col1.toFixed(3)), 'mean column 1 quoted');
const fWords = P.formulaFor(steps.filter(s => s.kind === 'words')[1], prep);
ok(fWords.includes(col1.toFixed(3)) && words.every(w => fWords.includes(Math.abs(wv.vector(w)[0]).toFixed(2))), () => `mean formula substitutes the real numbers: ${fWords}`);
const sq = st('search');
const relIn = (list) => list.filter(r => isRel(sq.qi, r.id)).length;
ok(sq.explanation.includes(`averaging puts ${relIn(prep.searches[sq.qi].avg)} relevant`) && sq.explanation.includes(`MiniLM puts ${relIn(prep.searches[sq.qi].mini)},`), 'search step counts');
const nw = st('nearestWords');
ok(prep.meanNearest.slice(0, 4).every(x => nw.explanation.includes(`"${x.word}"`)), 'nearest words quoted');

// ── pairs and predict prompts ──
const prompts = [];
const pairSteps = steps.filter(s => s.kind === 'pair');
ok(pairSteps.length === 2 * P.PREDICT_PAIRS.length, 'two steps per pair');
P.PREDICT_PAIRS.forEach(([a, b], i) => {
    const same = counts(a) === counts(b);
    const c = myCos(myAvg(a), myAvg(b));
    ok(same === (c > 1 - 1e-12), () => `pair ${i}: same counts iff cosine 1 (${c})`);
    const ask = pairSteps[2 * i], rev = pairSteps[2 * i + 1];
    ok(!ask.reveal && rev.reveal && ask.pair === i && rev.pair === i, `pair ${i} order`);
    ok(ask.same === same && Math.abs(ask.cos - c) < 1e-12, `pair ${i} data`);
    ok(rev.explanation.startsWith(same ? 'Identical' : 'Different'), `pair ${i} reveal wording`);
    ok(rev.explanation.includes(c.toFixed(4)), `pair ${i} reveal quotes the cosine`);
    ok(!ask.explanation.includes(c.toFixed(4)) && !/Identical|Different/.test(ask.explanation), `pair ${i} ask step does not leak`);
    ok(!P.formulaFor(ask, prep).includes(c.toFixed(4)), `pair ${i} ask formula does not leak`);
    const idx = steps.indexOf(ask);
    const p = P.predictFor(steps[idx], steps[idx + 1]);
    ok(p && p.correct === (same ? 0 : 1), `pair ${i} prompt answer`);
    ok(p && new Set(p.options).size === p.options.length && p.options.every(clean) && clean(p.question) && clean(p.because), `pair ${i} prompt strings`);
    ok(steps[idx + 1].same === (p.correct === 0), `pair ${i} next step agrees`);
    prompts.push({ ...p, a, b, i });
});
steps.forEach((s, i) => { if (s.kind !== 'pair' || s.reveal) ok(P.predictFor(s, steps[i + 1]) === null, `no prompt on step ${i}`); });
const r = rateReport('sentence-embeddings prompts', prompts, {
    'same number of words → yes': (p) => (myWords(p.a).length === myWords(p.b).length ? 0 : 1),
    'same set of known words → yes (near the reasoning)': (p) => { const A = new Set(myWords(p.a).filter(w => wv.has(w))), B = new Set(myWords(p.b).filter(w => wv.has(w))); return A.size === B.size && [...A].every(w => B.has(w)) ? 0 : 1; },
    'first word equal → yes': (p) => (myWords(p.a)[0] === myWords(p.b)[0] ? 0 : 1),
    'first word differs → yes': (p) => (myWords(p.a)[0] !== myWords(p.b)[0] ? 0 : 1),
    'same counts (the reasoning)': (p) => (counts(p.a) === counts(p.b) ? 0 : 1),
});
ok(r.best - r.chance <= 0.1, 'best fixed button within 10 points of chance');
const changes = prompts.slice(1).filter((p, i) => p.correct !== prompts[i].correct).length;
console.log(`   answer changes between consecutive prompts: ${changes} of ${prompts.length - 1}; opposite-of-previous with a coin-toss first ${((changes + 0.5) / prompts.length * 100).toFixed(1)}%`);
ok((changes + 0.5) / prompts.length - 0.5 <= 0.1, 'opposite-of-previous within 10 points');
const countRate = prompts.filter(p => (myWords(p.a).length === myWords(p.b).length ? 0 : 1) === p.correct).length / prompts.length;
ok(countRate - 0.5 <= 0.1, 'word-count strategy within 10 points');
const firstRate = prompts.filter(p => (myWords(p.a)[0] === myWords(p.b)[0] ? 0 : 1) === p.correct).length / prompts.length;
ok(Math.abs(firstRate - 0.5) <= 0.1, 'first-word strategy and its opposite within 10 points');

// ── explore break: shuffled words give the same average ──
for (let i = 0; i < 12; i++) for (let seed = 1; seed <= 40; seed++) {
    const sh = P.shuffleWords(S[i], seed);
    ok(counts(sh) === counts(S[i]) && myCos(myAvg(sh), myAvg(S[i])) > 1 - 1e-12, `shuffle ${i}/${seed}`);
}
ok(P.shuffleWords(S[0], 7) === P.shuffleWords(S[0], 7), 'shuffle is seeded');

// ── misconception numbers equal the computed ones ──
const fallbacks = [...src.matchAll(/prep \? (?:f3\()?prep\.([a-zA-Z.0-9]+)\)? : '?([\d.]+)'?/g)];
ok(fallbacks.length === 6, `six misconception numbers (${fallbacks.length})`);
for (const [, key, val] of fallbacks) {
    const v = key.split('.').reduce((o, k) => o[k], prep);
    ok((Number.isInteger(v) ? String(v) : v.toFixed(3)) === val, `misconception ${key} = ${val}`);
}

// ── quiz ──
const quizSrc = src.slice(src.indexOf('const quizQuestions'), src.indexOf('const codeExample'));
const quiz = new Function(`${quizSrc.replace('const quizQuestions =', 'return')}`)();
ok(quiz.length === 3, '3 questions');
quiz.forEach((q, i) => {
    ok(q.options.length === 4 && new Set(q.options).size === 4 && q.correct >= 0 && q.correct < 4, `quiz ${i} shape`);
    ok(![q.question, q.explanation, ...q.options].some(t => /\\[a-z]+|undefined|NaN/.test(t)), `quiz ${i} plain Unicode`);
});
console.log(`   quiz answers at ${quiz.map(q => q.correct).join(', ')}`);
ok(quiz[1].question.includes(prep.spreadAvg.other.toFixed(2)) && quiz[1].question.includes(prep.spreadAvg.matched.toFixed(2)), 'quiz 2 quotes the measured spread');

// ── InCode snippet: run it and compare with its comments ──
const start = src.indexOf('const codeExample = `') + 'const codeExample = `'.length;
const code = src.slice(start, src.indexOf('`;', start));
const py = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-')), 'se_incode.py');
fs.writeFileSync(py, 'import os\nos.environ["HF_HUB_OFFLINE"] = "1"\n' + code + '\nprint("params", sum(p.numel() for p in model.parameters()))\n');
const out = execFileSync('python', ['-I', py], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split(/\r?\n/);
console.log(`   snippet printed: ${out.join(' | ')}`);
ok(out[0] === 'True', 'snippet: True');
ok(out[1] === '(3, 384)', 'snippet: shape');
ok(out[2] === '0.978 0.245', 'snippet: cosines match the comment');
const params = Number(out[3].split(' ')[1]);
ok(params > 21.5e6 && params < 23.5e6, `22-million parameters (${params})`);

H.done();
