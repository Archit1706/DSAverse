// Tokenization page: slices the pure code out of page.js and checks it against
// an independent BPE (naive recount every merge), random-Unicode round trips,
// merge replay order, and the predict prompts against the next real step.
//   node tokenization.test.mjs <repoRoot>
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { slicePage, harness, clean, rateReport } from './_slice.mjs';

const root = process.argv[2];
const P = await slicePage(root, 'app/language-models/tokenization/page.js', {
    name: 'tokenization',
    imports: [['{ trainBPE, makeTokenizer, pretokenize }', 'lib/ml/bpe.js'], ['{ storyCorpus, generateStories }', 'lib/ml/stories.js']],
    icons: ['Binary', 'Hand', 'Layers3', 'Scissors', 'Columns3', 'Languages'],
    exports: ['generateSteps', 'predictFor', 'formulaFor', 'TINY_PRESETS', 'TINY_MERGES', 'ACTS', 'trainOn', 'encodeTrace', 'SAMPLE', 'LANGUAGES'],
});
const { storyCorpus, generateStories } = await import(pathToFileURL(path.join(root, 'lib/ml/stories.js')).href);
const { createRng } = await import(pathToFileURL(path.join(root, 'lib/random.js')).href);
const { pretokenize, makeTokenizer } = await import(pathToFileURL(path.join(root, 'lib/ml/bpe.js')).href);
const H = harness('tokenization');
const { ok } = H;
const enc = new TextEncoder(), dec = new TextDecoder();

/* Independent BPE: words as byte arrays, recount every pair from scratch on
   every iteration, merge the max (ties to the smaller (a, b) in byte order). */
function naiveBPE(text, merges) {
    const counts = new Map();
    for (const w of pretokenize(text)) counts.set(w, (counts.get(w) ?? 0) + 1);
    let words = [...counts].map(([w, n]) => ({ ids: Array.from(enc.encode(w)), n }));
    const out = [];
    for (let k = 0; k < merges; k++) {
        const tally = new Map();
        for (const { ids, n } of words) for (let i = 0; i + 1 < ids.length; i++) {
            const key = `${ids[i]},${ids[i + 1]}`;
            tally.set(key, (tally.get(key) ?? 0) + n);
        }
        let best = null;
        for (const [key, c] of tally) {
            const [a, b] = key.split(',').map(Number);
            if (!best || c > best.count || (c === best.count && (a < best.a || (a === best.a && b < best.b)))) best = { a, b, count: c };
        }
        if (!best || best.count < 2) break;
        const id = 256 + k;
        const sorted = [...tally].sort((x, y) => y[1] - x[1]);
        out.push({ ...best, id, second: sorted[1]?.[1] ?? 0, tally });
        words = words.map(({ ids, n }) => {
            const r = [];
            for (let i = 0; i < ids.length; i++) {
                if (i + 1 < ids.length && ids[i] === best.a && ids[i + 1] === best.b) { r.push(id); i++; } else r.push(ids[i]);
            }
            return { ids: r, n };
        });
    }
    return out;
}

/* Sequential replay: apply merge 1 everywhere, then merge 2, … — the
   training order. Must equal the tokenizer's rank-greedy encoding. */
function replay(word, merges) {
    let ids = Array.from(enc.encode(word));
    for (const m of merges) {
        const r = [];
        for (let i = 0; i < ids.length; i++) {
            if (i + 1 < ids.length && ids[i] === m.a && ids[i + 1] === m.b) { r.push(m.id); i++; } else r.push(ids[i]);
        }
        ids = r;
    }
    return ids;
}

function randomUnicode(rng, len) {
    const ranges = [[0x20, 0x7e], [0x20, 0x7e], [0xa0, 0x24f], [0x370, 0x3ff], [0x400, 0x4ff], [0x4e00, 0x9fff], [0x3040, 0x30ff], [0x1f300, 0x1faff], [0x300, 0x36f], [0x600, 0x6ff]];
    let s = '';
    for (let i = 0; i < len; i++) {
        if (rng.chance(0.08)) { s += rng.pick([' ', '\n', '  ', '\t', '. ', "'s"]); continue; }
        const [lo, hi] = rng.pick(ranges);
        s += String.fromCodePoint(rng.int(lo, hi));
    }
    return s;
}

const tokLabel = (tok, id) => tok.tokenLabel(id);
const vis = (t) => t.replace(/ /g, '␣').replace(/\n/g, '↵');

// ── the full shipped tour on the real corpus ──
const corpus = storyCorpus();
const naiveFull = naiveBPE(corpus, 384);
const shipped = [];
for (let p = 0; p < P.TINY_PRESETS.length; p++) shipped.push(P.generateSteps(corpus, p));
const fullTok = shipped[0].find(s => s.kind === 'scale-merge').tok;
ok(fullTok.merges.length === naiveFull.length, `full merge count ${fullTok.merges.length} vs ${naiveFull.length}`);
naiveFull.forEach((m, k) => ok(fullTok.merges[k].a === m.a && fullTok.merges[k].b === m.b, `full merge ${k}`));
const scaleMerges = shipped[0].filter(s => s.kind === 'scale-merge');
scaleMerges.forEach((s, k) => {
    ok(s.merge.count === naiveFull[k].count, `scale count ${k}`);
    ok(s.top[0].count === s.merge.count && s.top.every((t, i) => i === 0 || t.count <= s.top[i - 1].count), `leaderboard sorted ${k}`);
    ok(naiveFull[k].tally.get(`${s.top[1].a},${s.top[1].b}`) === s.top[1].count, `runner-up count ${k}`);
});
// the model's own tokenizer is exactly what Act 3 trains
const modelTok = JSON.parse((await import('node:fs')).readFileSync(path.join(root, 'public/models/tiny-gpt/tokenizer.json'), 'utf8')).merges;
ok(modelTok.length === fullTok.merges.length && modelTok.every((m, i) => (Array.isArray(m) ? m[0] === fullTok.merges[i].a && m[1] === fullTok.merges[i].b : m.a === fullTok.merges[i].a && m.b === fullTok.merges[i].b)), 'Act 3 reproduces the tiny GPT tokenizer');

// merges replay in training order, for every distinct word of the corpus
const distinct = new Set(pretokenize(corpus));
for (const w of distinct) {
    const seq = replay(w, fullTok.merges);
    const greedy = fullTok.encode(w);
    ok(seq.length === greedy.length && seq.every((x, i) => x === greedy[i]), `replay = encode for ${JSON.stringify(w)}`);
    const trail = P.encodeTrace(w, fullTok.merges);
    const last = trail[trail.length - 1].ids;
    ok(last.length === greedy.length && last.every((x, i) => x === greedy[i]), `encodeTrace for ${JSON.stringify(w)}`);
    ok(trail.every((t, i) => i < 2 || t.rank > trail[i - 1].rank), `ranks increase along the trail for ${JSON.stringify(w)}`);
}
// and for words it never saw
const rngW = createRng(5);
for (let i = 0; i < 400; i++) {
    const w = ' ' + Array.from({ length: rngW.int(1, 12) }, () => rngW.pick('abcdefghijklmnopqrstuvwxyzáéñ'.split(''))).join('');
    const seq = replay(w, fullTok.merges), greedy = fullTok.encode(w);
    ok(seq.length === greedy.length && seq.every((x, k) => x === greedy[k]), `replay unseen ${w}`);
}

// decode(encode(s)) = s on random Unicode, for the full tokenizer and the explore ones
const rng = createRng(2027);
const explore = [P.trainOn(20, 400), P.trainOn(200, 256), P.trainOn(2000, 520)].map(t => t.tok);
for (let i = 0; i < 1500; i++) {
    const s = randomUnicode(rng, rng.int(0, 40));
    for (const t of [fullTok, ...explore]) {
        const ids = t.encode(s);
        ok(t.decode(ids) === s, () => `round trip ${JSON.stringify(s)}`);
        ok(ids.every(id => Number.isInteger(id) && id >= 0 && id < t.vocabSize), 'ids in range');
    }
    ok(dec.decode(enc.encode(s)) === s, 'generator makes valid strings');
}
ok(explore[1].vocabSize === 256 && explore[1].encode('abc').length === 3, 'vocab 256 is bytes only');

// Act 1 / 5 / 6 numbers
for (const steps of shipped) {
    const cmp = steps.find(s => s.kind === 'compare');
    ok(cmp.ids.length === fullTok.encode(P.SAMPLE).length, 'compare tokens');
    ok(cmp.explanation.includes(`${[...P.SAMPLE].length} characters, ${enc.encode(P.SAMPLE).length} bytes, ${P.SAMPLE.match(/\S+/g).length} words, ${cmp.ids.length} tokens`), `compare numbers: ${cmp.explanation}`);
    const langs = steps.find(s => s.kind === 'languages');
    langs.rows.forEach((r, i) => {
        ok(r.tokens === fullTok.encode(P.LANGUAGES[i].text).length && r.bytes === enc.encode(P.LANGUAGES[i].text).length, `language row ${r.name}`);
    });
    const vocab = steps.find(s => s.kind === 'scale-vocab');
    ok(vocab.curve.every((c, i) => i === 0 || c.tokens <= vocab.curve[i - 1].tokens), 'more merges never cost more tokens');
    ok(vocab.curve[0].tokens === enc.encode(generateStories(40, 7).join('\n')).length, 'zero merges = byte count');
    const straw = steps.find(s => s.kind === 'strawberry');
    ok(fullTok.decode(straw.ids) === ' strawberry', 'strawberry ids decode');
}

// ── the hand-sized act, shipped presets plus random corpora ──
// Random corpora built like the shipped ones: a few stems sharing endings.
const STEMS = ['lo', 'ne', 'wi', 'hu', 'pu', 'bu', 'ca', 'ha', 'tha', 'pla', 'sa', 'si', 'ru', 'ma', 'ta', 'co'];
const ENDS = ['', 'w', 'g', 'n', 't', 'y', 'er', 'est', 'ing', 's', 'st', 'ed', 'wer', 'gs', 'ng'];
const SYL = null;
const small = generateStories(150, 3).join('\n') + '\n';
const shippedCount = P.TINY_PRESETS.length;
const rngC = createRng(11);
while (P.TINY_PRESETS.length < shippedCount + 400) {
    const words = new Map();
    const nw = rngC.int(4, 6);
    const stems = rngC.shuffle(STEMS).slice(0, rngC.int(2, 3));
    while (words.size < nw) words.set(rngC.pick(stems) + rngC.pick(ENDS) + (rngC.chance(0.2) ? rngC.pick(ENDS) : ''), rngC.int(2, 12));
    P.TINY_PRESETS.push({ label: `random ${P.TINY_PRESETS.length}`, words: [...words] });
}

const promptsShipped = [], promptsAll = [];
const lengths = new Set();
let skippedTies = 0, tinyMerges = 0;
for (let p = 0; p < P.TINY_PRESETS.length; p++) {
    const steps = p < shippedCount ? shipped[p] : P.generateSteps(small, p);
    lengths.add(steps.length);
    const preset = P.TINY_PRESETS[p];
    const text = preset.words.flatMap(([w, n]) => Array(n).fill(w)).join('\n');
    const naive = naiveBPE(text, P.TINY_MERGES);
    const merged = steps.filter(s => s.kind === 'tiny-merge');
    ok(merged.length === naive.length, `tiny merge count ${p}: ${merged.length} vs ${naive.length}`);
    merged.forEach((s, k) => {
        tinyMerges++;
        const m = naive[k];
        ok(s.merge.a === m.a && s.merge.b === m.b && s.merge.count === m.count, `tiny merge ${p}/${k} is the most frequent pair`);
        ok(s.contributions.reduce((a, c) => a + c.n * c.times, 0) === m.count, `contributions sum ${p}/${k}`);
        const tex = P.formulaFor(s);
        ok(tex.includes(`= ${m.count} \\;\\Rightarrow`), `formula count ${p}/${k}`);
        // the word table after the merge is the sequential replay
        s.segs.forEach(w => {
            const r = replay(w.word, merged.slice(0, k + 1).map(x => x.merge));
            ok(r.length === w.ids.length && r.every((x, i) => x === w.ids[i]), `segmentation ${p}/${k}`);
        });
    });
    // acts in order, all present
    ok(steps.every((s, n) => n === 0 || s.act >= steps[n - 1].act), `act order ${p}`);
    ok(new Set(steps.map(s => s.act)).size === P.ACTS.length, `all acts ${p}`);
    for (const s of steps) {
        ok(clean(s.explanation), () => `bad explanation ${p}: ${s.explanation}`);
        ok(clean(P.formulaFor(s)), () => `bad tex ${p}: ${P.formulaFor(s)}`);
    }
    // predict prompts
    for (let n = 0; n < steps.length - 1; n++) {
        const pr = P.predictFor(steps[n], steps[n + 1]);
        if (steps[n].kind !== 'tiny-count') { ok(pr === null, 'prompts only on count steps'); continue; }
        const nx = steps[n + 1];
        const m = naive[nx.mergeIndex];
        const tied = m.count === m.second;
        if (!pr) {
            ok(tied || nx.top.length < 4, `prompt skipped without a tie ${p}`);
            skippedTies++;
            continue;
        }
        ok(!tied, `prompt asked on a tie ${p}`);
        ok(pr.options.length === 4 && new Set(pr.options).size === 4, `options ${pr.options}`);
        const want = `${vis(nx.tok.tokenLabel(m.a))} + ${vis(nx.tok.tokenLabel(m.b))}`;
        ok(pr.options[pr.correct] === want, `correct = independent argmax ${p}: ${pr.options[pr.correct]} vs ${want}`);
        ok(nx.merge.a === m.a && nx.merge.b === m.b, 'next step merges the answer');
        ok(nx.explanation.includes(want), 'the reveal names the pair');
        ok([pr.question, pr.because, ...pr.options].every(clean), 'clean prompt');
        // every option is a real pair of the corpus, and every wrong one has a lower count
        const tally = naive[nx.mergeIndex].tally;
        const countOf = (o) => { const pair = nx.pairs.find(t => `${vis(nx.tok.tokenLabel(t.a))} + ${vis(nx.tok.tokenLabel(t.b))}` === o); return pair ? tally.get(`${pair.a},${pair.b}`) : undefined; };
        ok(pr.options.every(o => countOf(o) > 0), 'options are real pairs');
        ok(pr.options.every((o, i) => i === pr.correct || countOf(o) < m.count), 'wrong options are rarer');
        ok(pr.options.every(o => pr.because.includes(`${o} ${countOf(o)}`)), 'because gives every count');
        const rec = { ...pr, step: steps[n], next: nx };
        promptsAll.push(rec);
        if (p < shippedCount) promptsShipped.push(rec);
    }
}

// label strategies a learner could use without counting
const topWordPairs = (r) => {
    const w = [...r.step.segs].sort((a, b) => b.n - a.n)[0];
    const labels = [];
    for (let i = 0; i + 1 < w.ids.length; i++) labels.push(`${vis(r.next.tok.tokenLabel(w.ids[i]))} + ${vis(r.next.tok.tokenLabel(w.ids[i + 1]))}`);
    return labels;
};
const strategies = {
    'pair inside the most frequent word': (r) => { const l = topWordPairs(r); const i = r.options.findIndex(o => l.includes(o)); return i; },
    'alphabetically first': (r) => r.options.indexOf([...r.options].sort()[0]),
    'alphabetically last': (r) => r.options.indexOf([...r.options].sort().at(-1)),
    'longest merged token': (r) => { const len = r.options.map(o => o.replace(/ \+ /, '').length); return len.indexOf(Math.max(...len)); },
    'shortest merged token': (r) => { const len = r.options.map(o => o.replace(/ \+ /, '').length); return len.indexOf(Math.min(...len)); },
    'reuses a merged token': (r) => r.options.findIndex(o => o.split(' + ').some(x => x.length > 1)),
};
rateReport('shipped presets', promptsShipped, strategies);
rateReport('all corpora', promptsAll, strategies);
console.log(`tiny merges checked ${tinyMerges}; prompts skipped at ties ${skippedTies}; tour lengths ${[...lengths].join(', ')}`);

// numbers the misconception card quotes
const unseen = generateStories(1000, 99);
const chars = unseen.reduce((a, s) => a + [...s].length, 0), toks = unseen.reduce((a, s) => a + fullTok.encode(s).length, 0);
console.log(`chars per token over 1000 unseen stories: ${(chars / toks).toFixed(2)}; sample ${([...P.SAMPLE].length / fullTok.encode(P.SAMPLE).length).toFixed(2)}; Chinese ${([...P.LANGUAGES[3].text].length / fullTok.encode(P.LANGUAGES[3].text).length).toFixed(2)}; strawberry pieces ${fullTok.encode(' strawberry').length}`);
H.done();
