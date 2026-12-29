// Chunking page: node chunking.test.mjs <repo root>
// Ground truth is computed here without the library's chunkers: words by a
// plain white-space split, fixed chunks by a start-and-step loop, sentence
// packing by its own greedy pass over sentence indices, coverage by
// substring search on the chunk text (as the Python snippet does), BM25 by
// its own term counts. MiniLM piece counts come from the tokenizer fixture.
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { slicePage, harness, clean, rateReport } from './_slice.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = process.argv[2] ?? process.cwd();
const H = harness('chunking');
const { ok } = H;
const R = await import(pathToFileURL(path.join(root, 'lib/ml/retrieval.js')).href);
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const rel = 'app/rag-and-vector-search/chunking/page.js';
const src = fs.readFileSync(path.join(root, rel), 'utf8');
const P = await slicePage(root, rel, {
    name: 'chunking',
    imports: [
        ['{ parseArticle, chunkArticle, fixedCount, covers, rangeText, terms, buildBM25, bm25Search, bm25Score }', 'lib/ml/retrieval.js'],
        ['{ rankedChoices }', 'lib/ml/predictChoices.js'],
    ],
    icons: ['Compass', 'MousePointer2', 'FileText', 'Scissors', 'Layers', 'AlignLeft', 'Pilcrow', 'Search', 'LineChart', 'ListChecks', 'Check', 'X', 'RotateCcw', 'Minimize2', 'ExternalLink'],
    exports: ['ARTICLE', 'QUESTIONS', 'PIECES', 'MAX_PIECES', 'DOC', 'N', 'SPANS', 'KEPT_WORDS', 'PIECES_TOTAL', 'piecesOf', 'FIXED_ASKS', 'TALLY', 'SWEEP_SIZES',
        'evaluate', 'sweep', 'generateSteps', 'predictFor', 'formulaFor', 'ACTS', 'MEAN_ANSWER'],
});

// ── exports ──
const exportLines = src.split('\n').filter(l => /^export /.test(l));
ok(exportLines.length === 1 && /^export default function ChunkingPage/.test(exportLines[0]), 'page.js exports only its default component');

// ── the article ──
const words = P.ARTICLE.join(' ').split(/\s+/).filter(Boolean);
ok(words.length === P.N && words.every((w, i) => w === P.DOC.words[i]), `words: ${words.length}`);
const paraWords = P.ARTICLE.map(p => p.split(/\s+/).filter(Boolean).length);
ok(JSON.stringify(paraWords) === JSON.stringify(P.DOC.paragraphs.map(p => p.end - p.start)), `paragraph lengths ${paraWords.join(',')}`);
const sentenceEnds = P.ARTICLE.map(p => (p.match(/[.!?](?=\s|$)/g) ?? []).length);
ok(sentenceEnds.reduce((a, x) => a + x, 0) === P.DOC.sentences.length, `sentences: ${P.DOC.sentences.length}`);
P.DOC.sentences.forEach((s, i) => ok(/[.!?]$/.test(P.DOC.words[s.end - 1]) && (i === 0 || P.DOC.sentences[i - 1].end === s.start), `sentence ${i} ends on punctuation and follows on`));
ok(!/\b(Mr|Mrs|Dr|St|No)\.\s/.test(P.ARTICLE.join(' ')) && !/\d\.\d/.test(P.ARTICLE.join(' ')), 'no full stops inside sentences');

// Sentence ranges by paragraph, independently.
const sentRanges = [];
{
    let w = 0;
    P.ARTICLE.forEach((p, pi) => {
        const sents = p.split(/(?<=[.!?])\s+/);
        const list = [];
        for (const s of sents) { const n = s.split(/\s+/).filter(Boolean).length; list.push({ start: w, end: w + n, para: pi }); w += n; }
        sentRanges.push(list);
    });
}
const flatSents = sentRanges.flat();
ok(JSON.stringify(flatSents) === JSON.stringify(P.DOC.sentences), 'sentence ranges match an independent split');

// Answer spans and their text.
const spanText = (sp) => words.slice(sp.start, sp.end).join(' ');
P.QUESTIONS.forEach((q, i) => {
    const sp = { start: sentRanges[q.from[0]][q.from[1]].start, end: sentRanges[q.to[0]][q.to[1]].end };
    ok(sp.start === P.SPANS[i].start && sp.end === P.SPANS[i].end, `span ${i}`);
    ok(words.join(' ').split(spanText(sp)).length === 2, `span ${i} text occurs once in the article`);
});
const paraOfWord = (w) => flatSents.find(s => s.start <= w && w < s.end).para;
const crossing = P.SPANS.filter(sp => paraOfWord(sp.start) !== paraOfWord(sp.end - 1)).length;
ok(crossing === 1, 'exactly one answer crosses a paragraph break');

// ── MiniLM pieces ──
const fx = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'chunking_pieces.json'), 'utf8'));
ok(fx.pieces === P.PIECES && fx.words === P.N && fx.total === P.PIECES_TOTAL && fx.wholeText === fx.total, `pieces match the tokenizer fixture (${fx.total})`);
let acc = 0, kept = 0;
for (const c of P.PIECES) { if (acc + Number(c) > P.MAX_PIECES - 2) break; acc += Number(c); kept++; }
ok(kept === P.KEPT_WORDS && kept === 227, `MiniLM keeps ${kept} words`);
ok(P.piecesOf({ start: 0, end: kept }) <= 256 && P.piecesOf({ start: 0, end: kept + 1 }) > 256, 'piecesOf agrees at the cut');
const lost = P.SPANS.filter(sp => sp.start >= kept).length;
ok(lost === 4, `answers lost to truncation: ${lost}`);

// ── independent chunkers ──
function fixedLoop(n, S, O) {
    const out = [];
    for (let start = 0; ; start += S - O) {
        out.push({ start, end: Math.min(start + S, n) });
        if (start + S >= n) break;
    }
    return out;
}
function packSentences(sents, S, O) {
    // Units: sentences, or fixed pieces of a sentence longer than S.
    const units = [];
    for (const s of sents) {
        if (s.end - s.start <= S) units.push(s);
        else for (const c of fixedLoop(s.end - s.start, S, Math.min(O, S - 1))) units.push({ start: s.start + c.start, end: s.start + c.end });
    }
    const out = [];
    let i = 0, from = 0;
    while (from < units.length) {
        let len = 0, j = from;
        while (j < units.length && (j === from || len + units[j].end - units[j].start <= S)) { len += units[j].end - units[j].start; j++; }
        out.push({ start: units[from].start, end: units[j - 1].end });
        if (j >= units.length) break;
        // carry back: the longest tail of units[from..j) within O words that still leaves room for units[j]
        let k = j, carry = 0;
        const nextLen = units[j].end - units[j].start;
        while (k > from) {
            const w = units[k - 1].end - units[k - 1].start;
            if (carry + w > O || carry + w + nextLen > S) break;
            carry += w; k--;
        }
        from = k;
        i++;
    }
    return out;
}
const sentenceChunks = (S, O) => packSentences(flatSents, S, O);
const paragraphChunks = (S, O) => sentRanges.flatMap((list, pi) => {
    const p = { start: list[0].start, end: list[list.length - 1].end };
    return p.end - p.start <= S ? [p] : packSentences(list, S, O);
});
const indep = (strategy, S, O) => (strategy === 'fixed' ? fixedLoop(words.length, S, O) : strategy === 'sentences' ? sentenceChunks(S, O) : paragraphChunks(S, O));
const textCovers = (c, sp) => words.slice(c.start, c.end).join(' ').includes(spanText(sp));

// Fixed counts over a wide grid, for this article and other lengths.
let countChecks = 0;
for (const n of [1, 7, 100, 476, 1000, 1337]) {
    for (let S = 1; S <= 120; S++) for (let O = 0; O < S; O += Math.max(1, Math.floor(S / 7))) {
        const loop = fixedLoop(n, S, O);
        ok(R.fixedCount(n, S, O) === loop.length, () => `fixedCount(${n}, ${S}, ${O})`);
        ok(JSON.stringify(R.chunkFixed(n, S, O)) === JSON.stringify(loop), () => `chunkFixed(${n}, ${S}, ${O})`);
        countChecks++;
    }
}
console.log(`   fixed chunk counts checked on ${countChecks} settings`);

// Random settings: library chunks equal the independent ones; structural properties; coverage by substring.
const rng = createRng(4242);
let sentSettings = 0;
for (let t = 0; t < 700; t++) {
    const strategy = ['fixed', 'sentences', 'paragraphs'][t % 3];
    const S = rng.int(8, 320);
    const O = rng.int(0, Math.floor(S / 2));
    const lib = R.chunkArticle(P.DOC, strategy, S, O);
    const mine = indep(strategy, S, O);
    ok(JSON.stringify(lib) === JSON.stringify(mine), () => `${strategy} ${S}/${O} matches the independent chunker`);
    const seen = new Array(words.length).fill(0);
    lib.forEach(c => { for (let i = c.start; i < c.end; i++) seen[i]++; });
    ok(seen.every(x => x >= 1), () => `${strategy} ${S}/${O}: every word in some chunk`);
    ok(lib.every(c => c.end - c.start <= S && c.end > c.start), () => `${strategy} ${S}/${O}: chunks within the size`);
    ok(lib.every((c, k) => k === 0 || (c.start > lib[k - 1].start && c.end > lib[k - 1].end)), () => `${strategy} ${S}/${O}: chunks advance`);
    ok(lib.every((c, k) => k === 0 || Math.max(0, lib[k - 1].end - c.start) <= O), () => `${strategy} ${S}/${O}: overlap at most O`);
    if (strategy === 'fixed') ok(lib.every((c, k) => k === 0 || lib[k - 1].end - c.start === O), () => `fixed ${S}/${O}: overlap exactly O`);
    if (strategy === 'paragraphs') ok(lib.every(c => paraOfWord(c.start) === paraOfWord(c.end - 1)), () => `paragraphs ${S}/${O}: no chunk crosses a paragraph`);
    if (strategy === 'sentences' && S >= 31) {
        sentSettings++;
        const starts = new Set(flatSents.map(s => s.start)), ends = new Set(flatSents.map(s => s.end));
        ok(lib.every(c => starts.has(c.start) && ends.has(c.end)), () => `sentences ${S}/${O}: chunks cut only at sentence boundaries`);
    }
    // evaluate(): coverage by substring, BM25 top-1 recomputed
    const e = P.evaluate(strategy, S, O);
    P.SPANS.forEach((sp, i) => {
        const home = mine.findIndex(c => textCovers(c, sp));
        ok(e.rows[i].home === home, () => `${strategy} ${S}/${O}: q${i} home chunk`);
    });
}
console.log(`   700 random settings; ${sentSettings} sentence settings with no cut inside a sentence`);

// ── BM25, independently ──
const STOP = R.STOP_WORDS;
function myTerms(text) {
    const out = [];
    for (let w of text.toLowerCase().replace(/’/g, "'").match(/[a-z0-9]+(?:'[a-z]+)?/g) ?? []) {
        if (w.endsWith("'s")) w = w.slice(0, -2);
        if (STOP.has(w)) continue;
        if (w.length > 3) {
            if (w.endsWith('ies') && w.length > 4) w = w.slice(0, -3) + 'y';
            else if (w.endsWith('sses')) w = w.slice(0, -2);
            else if (/(ch|sh|x|z)es$/.test(w)) w = w.slice(0, -2);
            else if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
        }
        out.push(w);
    }
    return out;
}
function myBM25(chunks, query, k1 = 1.2, b = 0.75) {
    const docs = chunks.map(c => myTerms(words.slice(c.start, c.end).join(' ')));
    const avg = docs.reduce((a, d) => a + d.length, 0) / docs.length;
    const qs = [...new Set(myTerms(query))];
    return docs.map(d => qs.reduce((sum, t) => {
        const f = d.filter(x => x === t).length;
        if (!f) return sum;
        const df = docs.filter(x => x.includes(t)).length;
        const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
        return sum + idf * f * (k1 + 1) / (f + k1 * (1 - b + b * d.length / avg));
    }, 0));
}
for (const [strategy, S, O] of [...P.TALLY, ['fixed', 15, 3], ['sentences', 25, 6], ['paragraphs', 40, 10], ['fixed', 200, 50]]) {
    const e = P.evaluate(strategy, S, O);
    P.QUESTIONS.forEach((q, i) => {
        const sc = myBM25(e.chunks, q.text);
        const best = sc.reduce((bi, v, k) => (v > sc[bi] + 1e-12 ? k : bi), 0);
        ok(e.rows[i].top === best, () => `${strategy} ${S}/${O}: q${i} BM25 top chunk (${e.rows[i].top} vs ${best})`);
        ok(Math.abs(e.rows[i].ranked[0].score - sc[best]) < 1e-9, () => `${strategy} ${S}/${O}: q${i} BM25 score`);
        ok(e.rows[i].answered === textCovers(e.chunks[best], P.SPANS[i]), () => `${strategy} ${S}/${O}: q${i} answered`);
        const parts = R.bm25Score(e.index, R.terms(q.text), best);
        ok(Math.abs(parts.parts.reduce((a, p) => a + p.score, 0) - parts.score) < 1e-12, () => `q${i} parts add up`);
    });
}

// ── steps ──
const steps = P.generateSteps();
ok(steps.length >= 25 && steps.length <= 32, `${steps.length} steps`);
ok(steps.every((s, i) => i === 0 || s.act >= steps[i - 1].act), 'acts never go backwards');
ok(P.ACTS.every(a => steps.some(s => s.act === a.id)), 'every act has a step');
steps.forEach((s, i) => {
    ok(clean(s.explanation), () => `step ${i} explanation clean: ${s.explanation}`);
    const f = P.formulaFor(s);
    ok(clean(f), () => `step ${i} formula clean: ${f}`);
});
const reveals = steps.filter(s => s.kind === 'chunks' && s.reveal);
reveals.forEach((s, i) => {
    const mine = indep(s.setting.strategy, s.setting.size, s.setting.overlap);
    const covered = P.SPANS.filter(sp => mine.some(c => textCovers(c, sp))).length;
    ok(s.ev.chunks.length === mine.length && s.ev.covered === covered, `reveal ${i}: ${mine.length} chunks, ${covered} whole`);
    ok(s.explanation.includes(`${covered} of 10`), () => `reveal ${i} quotes ${covered} of 10: ${s.explanation}`);
    ok(s.explanation.includes(`${mine.length} chunks`), () => `reveal ${i} quotes the count`);
});
const asks = steps.filter(s => s.kind === 'chunks' && !s.reveal);
ok(asks.length === 8, 'eight count questions');
asks.forEach((s, i) => {
    ok(!/\d+ chunks/.test(s.explanation.replace(/chunks of \d+/g, '')), () => `ask ${i} does not give the count: ${s.explanation}`);
    ok(P.formulaFor(s).endsWith('= \\;?'), `ask ${i} formula ends unanswered`);
});
const block = steps.filter(s => s.kind === 'block');
ok(block[1].explanation.includes(`first ${kept} words`) && block[1].explanation.includes(`${lost} of the 10`), 'truncation step quotes kept words and lost answers');

// ── predict prompts ──
const prompts = [];
steps.forEach((s, i) => {
    const p = P.predictFor(s, steps[i + 1]);
    if (!p) return;
    prompts.push({ ...p, step: s, next: steps[i + 1] });
    const count = fixedLoop(words.length, s.setting.size, s.setting.overlap).length;
    const vals = p.options.map(o => Number(o.replace(' chunks', '')));
    ok(p.options.length === 4 && new Set(p.options).size === 4, `prompt ${prompts.length}: four distinct options`);
    ok(vals.every((v, k) => Number.isInteger(v) && v > 0 && (k === 0 || v > vals[k - 1])), () => `prompt ${prompts.length}: ascending positive counts ${vals}`);
    ok(vals[p.correct] === count, `prompt ${prompts.length}: correct is ${count}`);
    ok(steps[i + 1].ev.chunks.length === count, `prompt ${prompts.length}: the next step shows ${count} chunks`);
    ok(p.correct === s.slot, `prompt ${prompts.length}: answer at its planned rank`);
    ok([p.question, p.because, ...p.options].every(clean), `prompt ${prompts.length}: strings clean`);
});
ok(prompts.length === 8, `${prompts.length} prompts`);
// Only the two act-3 steps that precede a reveal of the same setting ask; nothing else does.
ok(steps.every((s, i) => !!P.predictFor(s, steps[i + 1]) === (s.kind === 'chunks' && !s.reveal)), 'prompts only on unrevealed fixed settings');
const nOf = (p) => p.options.map(o => Number(o.replace(' chunks', '')));
const closest = (target) => (p) => { const v = nOf(p); return v.reduce((bi, x, k) => (Math.abs(x - target(p)) < Math.abs(v[bi] - target(p)) ? k : bi), 0); };
const { best } = rateReport('chunking', prompts, {
    'largest': (p) => 3,
    'smallest': (p) => 0,
    'closest to N / S': closest(p => 476 / p.step.setting.size),
    'closest to N / (S − O)': closest(p => 476 / (p.step.setting.size - p.step.setting.overlap)),
    'same rank as last time': (() => { let last = 0; return (p) => { const r = last; last = p.correct; return r; }; })(),
});
ok(best <= 0.35, `best fixed button ${(100 * best).toFixed(1)}%`);

// The retrieval miss: its quoted term counts, recounted.
const miss = steps.filter(s => s.kind === 'retrieve')[1];
{
    const r = miss.ev.rows[miss.q];
    const m = miss.explanation.match(/says "([a-z]+)" (\d+) times to chunk (\d+)'s (\d+)/);
    ok(!!m, `miss step explains by term count: ${miss.explanation}`);
    if (m) {
        const count = (id) => myTerms(words.slice(miss.ev.chunks[id].start, miss.ev.chunks[id].end).join(' ')).filter(t => t === m[1]).length;
        ok(count(r.top) === Number(m[2]) && count(r.home) === Number(m[4]) && Number(m[3]) === r.home + 1, `"${m[1]}" ${m[2]} vs ${m[4]} times`);
        ok(!r.answered && r.home >= 0 && textCovers(miss.ev.chunks[r.home], P.SPANS[miss.q]), 'the miss is a covered answer ranked second');
    }
}

// ── tally, sweep, misconception ──
const tally = steps.find(s => s.kind === 'tally');
tally.rows.forEach(({ setting, ev }) => {
    const mine = indep(setting.strategy, setting.size, setting.overlap);
    ok(ev.chunks.length === mine.length, `tally ${setting.strategy} ${setting.size}: chunks`);
    console.log(`   ${setting.strategy.padEnd(10)} ${String(setting.size).padStart(3)}/${String(setting.overlap).padEnd(2)}  chunks ${String(ev.chunks.length).padStart(2)}  whole ${ev.covered}/10  top-1 ${ev.answered}/10  words sent ${ev.topWords.toFixed(1)}`);
});
const sw = steps.find(s => s.kind === 'sweep').sweep;
ok(sw.length === 3 && sw.every(x => x.points.length === P.SWEEP_SIZES.length), 'sweep: three strategies over every size');
sw.forEach(x => x.points.forEach(p => {
    const mine = indep(x.strategy, p.size, Math.floor(p.size / 4));
    ok(p.covered === P.SPANS.filter(sp => mine.some(c => textCovers(c, sp))).length, () => `sweep ${x.strategy} ${p.size}: covered`);
    ok(p.overLimit === mine.filter(c => P.piecesOf(c) > 256).length, () => `sweep ${x.strategy} ${p.size}: over the piece limit`);
}));
const fx15 = P.evaluate('fixed', 15, 3), fx100 = P.evaluate('fixed', 100, 25);
console.log(`   misconception: 15 words whole ${fx15.covered}, top-1 ${fx15.answered}; 100 words whole ${fx100.covered}, top-1 ${fx100.answered}; mean answer ${P.MEAN_ANSWER.toFixed(1)} words`);
ok(fx15.answered < fx100.answered, 'small chunks answer fewer questions than 100-word chunks');
const firstOver = sw[0].points.find(p => p.overLimit > 0);
console.log(`   fixed chunks first exceed 256 pieces at ${firstOver ? firstOver.size : 'never'} words`);

// ── quiz ──
const quizSrc = src.slice(src.indexOf('const quizQuestions'), src.indexOf('const codeExample'));
const quiz = new Function(quizSrc.replace('const quizQuestions =', 'return'))();
ok(quiz.length === 3, '3 questions');
quiz.forEach((qq, i) => {
    ok(qq.options.length === 4 && new Set(qq.options).size === 4 && qq.correct >= 0 && qq.correct < 4, `quiz ${i} shape`);
    ok(![qq.question, qq.explanation, ...qq.options].some(t => /\\[a-z]+|undefined|NaN/.test(t)), `quiz ${i} plain Unicode`);
});
ok(Number(quiz[0].options[quiz[0].correct]) === fixedLoop(1000, 200, 50).length, 'quiz 1: 7 chunks');
ok(quiz[1].question.includes(`${P.PIECES_TOTAL}-piece`) && quiz[1].explanation.includes(`last ${words.length - kept} words`) && quiz[1].explanation.includes('four of the ten'), 'quiz 2 numbers');
console.log(`   quiz answers at ${quiz.map(qq => qq.correct).join(', ')}`);

// ── InCode snippet ──
const start = src.indexOf('const codeExample = `') + 'const codeExample = `'.length;
const code = src.slice(start, src.indexOf('`;', start));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsaverse-test-'));
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'halvard_point.txt'), P.ARTICLE.join('\n\n') + '\n', 'utf8');
fs.writeFileSync(path.join(dir, 'answers.txt'), P.SPANS.map(spanText).join('\n') + '\n', 'utf8');
fs.writeFileSync(path.join(dir, 'snippet.py'), code + '\n');
const out = execFileSync('python', ['-I', 'snippet.py'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } }).trim().split(/\r?\n/).map(s => s.trim());
console.log(`   snippet printed: ${out.join(' | ')}`);
ok(JSON.stringify(out) === JSON.stringify(['476', '60 0 8 5', '60 15 11 10']), 'snippet output matches its comments');
ok(code.includes('# 476') && code.includes('# 60 0 8 5, then 60 15 11 10'), 'comments quote those values');
const e60 = P.evaluate('fixed', 60, 0), e6015 = P.evaluate('fixed', 60, 15);
ok(e60.chunks.length === 8 && e60.covered === 5 && e6015.chunks.length === 11 && e6015.covered === 10, 'page agrees with the snippet');

H.done(`${prompts.length} prompts`);
