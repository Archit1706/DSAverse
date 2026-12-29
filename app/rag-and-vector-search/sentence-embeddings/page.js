"use client";

import React, { useMemo, useState } from 'react';
import {
    Compass, MousePointer2, TextQuote, Sigma, Shuffle, Blend, Cpu, Search, ListChecks, RotateCcw,
} from 'lucide-react';
import { loadWordVectors, loadRagData, textWords } from '@/lib/ml/embeddings';
import useLoaded from '@/lib/ml/useLoaded';
import { createRng, randomSeed } from '@/lib/random';
import Heatmap from '@/components/ml/Heatmap';
import ShapeTag from '@/components/ml/ShapeTag';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import Tex from '@/components/math/Tex';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, LoadingCard, LoadError, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* ── what the page measures ───────────────────────────────
   Two ways to turn a sentence into one vector, both real:
   - averaged GloVe word vectors (100 numbers per word), computed live in
     the browser for any text you type;
   - all-MiniLM-L6-v2, a trained sentence encoder (384 numbers), run offline
     on the 12 demo sentences, the site's 202 page descriptions and the 28
     graded questions, and stored to 8 bits per number.
   Every cosine, ranking and tally below is computed from those vectors when
   the page opens. */

const loadAll = () => Promise.all([loadWordVectors(), loadRagData()]).then(([wv, rag]) => ({ wv, rag }));

const SHOW_DIMS = 6;
const WORDS_SENTENCE = 0;                 // "The dog bit the man."
const SEARCH_QUERY = 9;                   // "rolling downhill to find the minimum of a function"
const BAR_PAIRS = [[0, 1], [2, 3], [4, 5], [6, 7], [8, 9], [10, 11], [0, 8], [4, 10], [2, 6]];

/* Pairs for the predict prompts: does averaging give both the same vector?
   Half do. The ones that do share every known word the same number of
   times; "rex" is not in the vocabulary, so it is dropped. Matching first
   words and matching word counts are each right exactly half the time, so
   neither shortcut beats a coin. */
const PREDICT_PAIRS = [
    ['The dog bit the man.', 'The man bit the dog.'],
    ['A cat sat on the mat.', 'A kitten rested on the rug.'],
    ['I love this movie.', 'I hate this movie.'],
    ['Quick sort picks a pivot.', 'A pivot picks quick sort.'],
    ['The dog bit the man.', 'Rex the dog bit the man.'],
    ['The dog bit the man.', 'Dog bit the man.'],
    ['The dog bit the man.', 'A dog bit the man.'],
    ['The cat chased the dog.', 'The dog chased the cat.'],
];

const ACTS = [
    { id: 1, label: 'One vector per text', icon: TextQuote },
    { id: 2, label: 'Average the words', icon: Sigma },
    { id: 3, label: 'Same words, same vector?', icon: Shuffle },
    { id: 4, label: 'Everything looks alike', icon: Blend },
    { id: 5, label: 'A trained encoder', icon: Cpu },
    { id: 6, label: 'Search the site', icon: Search },
    { id: 7, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
const f4 = (x) => x.toFixed(4);

function dot(a, b) {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += a[i] * b[i];
    return s;
}

function cosine(a, b) {
    const n = Math.sqrt(dot(a, a) * dot(b, b));
    return n === 0 ? 0 : dot(a, b) / n;
}

/** The text's words, each marked known or not (unknown words are dropped by averaging). */
const chipsOf = (wv, text) => textWords(text).map(w => ({ word: w, known: wv.has(w) }));

/** Known words with how often each appears: what the average depends on. */
function bagOf(wv, text) {
    const bag = new Map();
    for (const w of textWords(text)) if (wv.has(w)) bag.set(w, (bag.get(w) ?? 0) + 1);
    return bag;
}

function sameBag(x, y) {
    if (x.size !== y.size) return false;
    for (const [w, c] of x) if (y.get(w) !== c) return false;
    return true;
}

const bagText = (bag) => [...bag].map(([w, c]) => (c > 1 ? `${w} ×${c}` : w)).join(', ');

function nearestOther(sim, i) {
    let best = -1, bs = -Infinity;
    sim[i].forEach((s, j) => { if (j !== i && s > bs) { bs = s; best = j; } });
    return best;
}

function rankDocs(scores, k = 5) {
    return scores.map((score, id) => ({ id, score })).sort((a, b) => b.score - a.score || a.id - b.id).slice(0, k);
}

/** Everything the tour shows, computed from the real vectors. */
function prepare(wv, rag) {
    const S = rag.demoSentences;
    const avg = S.map(s => wv.embedText(s).vector);
    const mini = rag.sentenceVectors;
    const simAvg = S.map((_, i) => S.map((_, j) => cosine(avg[i], avg[j])));
    const simMini = S.map((_, i) => S.map((_, j) => dot(mini[i], mini[j])));
    const partners = (sim) => S.filter((_, i) => nearestOther(sim, i) === (i ^ 1)).length;
    const spread = (sim) => {
        const matched = [], other = [];
        for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) ((i ^ 1) === j ? matched : other).push(sim[i][j]);
        const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
        return { matched: mean(matched), other: mean(other), otherMax: Math.max(...other), otherMin: Math.min(...other) };
    };
    const docAvg = rag.docs.map(d => wv.embedText(d.text).vector);
    const searchFor = (qi) => ({
        avg: rankDocs(docAvg.map(v => cosine(v, wv.embedText(rag.queries[qi].text).vector))),
        mini: rankDocs(rag.docVectors.map(v => dot(v, rag.queryVectors[qi]))),
    });
    const searches = rag.queries.map((_, qi) => searchFor(qi));
    const isRel = (qi, id) => (rag.queries[qi].relevant[rag.docs[id].route] ?? 0) > 0;
    const tally = (kind) => ({
        top1: searches.filter((r, qi) => isRel(qi, r[kind][0].id)).length,
        top5: searches.filter((r, qi) => r[kind].some(x => isRel(qi, x.id))).length,
    });
    const meanNearest = wv.nearest(avg[WORDS_SENTENCE], 6);
    const sifNearest = wv.nearest(wv.embedText(S[WORDS_SENTENCE], { weighting: 'sif' }).vector, 6);
    return {
        S, avg, mini, simAvg, simMini,
        partnersAvg: partners(simAvg), partnersMini: partners(simMini),
        spreadAvg: spread(simAvg), spreadMini: spread(simMini),
        docAvg, searches, tallyAvg: tally('avg'), tallyMini: tally('mini'),
        meanNearest, sifNearest,
        wordVec: (w) => wv.vector(w),
    };
}

function generateSteps(wv, rag, prep) {
    const steps = [];
    const s = (act, data, explanation) => steps.push({ act, actName: ACTS[act - 1].label, ...data, explanation });
    const { S, simAvg, simMini, spreadAvg, spreadMini, tallyAvg, tallyMini } = prep;
    const n = rag.queries.length;

    // Act 1 — one vector per text
    s(1, { kind: 'list' },
        `Retrieval compares a question with thousands of passages, so every text has to become something a computer can compare quickly: one vector of fixed length, whatever the text's length. These 12 sentences come in six matched pairs — same meaning in different words, or the same words with a different meaning.`);
    const v0 = prep.mini[WORDS_SENTENCE];
    s(1, { kind: 'vector', norm: Math.sqrt(dot(v0, v0)) },
        `This is the whole of "${S[WORDS_SENTENCE]}" as all-MiniLM-L6-v2 sees it: 384 numbers, drawn as a 24 × 16 grid (blue positive, orange negative). The vector is scaled to length ${f4(Math.sqrt(dot(v0, v0)))}, so the dot product of two of them is their cosine. No single number means anything on its own.`);

    // Act 2 — average the words
    const words = textWords(S[WORDS_SENTENCE]);
    s(2, { kind: 'words', words, showMean: false },
        `Before trained encoders, the simplest sentence vector was the average of the word vectors. "${S[WORDS_SENTENCE]}" has ${words.length} words, and GloVe has 100 numbers for each — a [${words.length}, 100] matrix. Here are the first ${SHOW_DIMS} columns.`);
    const mean = prep.avg[WORDS_SENTENCE];
    s(2, { kind: 'words', words, showMean: true },
        `Add the ${words.length} rows and divide by ${words.length}: column 1 of the mean is ${f3(mean[0])}. The result has 100 numbers, like a single word. Notice what the recipe throws away: a sum is the same in any order, and "the" counts twice because it appears twice.`);

    // Act 3 — same words, same vector?
    PREDICT_PAIRS.forEach(([a, b], i) => {
        const bagA = bagOf(wv, a), bagB = bagOf(wv, b);
        const same = sameBag(bagA, bagB);
        const cos = cosine(wv.embedText(a).vector, wv.embedText(b).vector);
        const missing = [...chipsOf(wv, a), ...chipsOf(wv, b)].filter(c => !c.known).map(c => c.word);
        const data = { kind: 'pair', pair: i, a, b, same, cos, bagA: bagText(bagA), bagB: bagText(bagB), missing };
        s(3, { ...data, reveal: false },
            `Pair ${i + 1} of ${PREDICT_PAIRS.length}. Compare the words of the two sentences, crossed-out ones included, and decide whether their averages can differ.`);
        const why = same
            ? (missing.length
                ? `"${missing[0]}" is not in GloVe's vocabulary, so averaging drops it, and the words left over are identical.`
                : 'Both use exactly the same words the same number of times, so the sums are equal and so are the averages.')
            : (bagA.size === bagB.size && [...bagA.keys()].every(w => bagB.has(w))
                ? 'The same words appear, but not the same number of times, and the average weighs each occurrence.'
                : 'At least one word differs, so the sums differ.');
        s(3, { ...data, reveal: true },
            `${same ? 'Identical' : 'Different'}: cosine ${f4(cos)}. ${why}`);
    });

    // Act 4 — everything looks alike
    s(4, { kind: 'bars', showMini: false },
        `Averaged vectors score every pair high. The matched pairs average ${f3(spreadAvg.matched)}, but the mismatched ones average ${f3(spreadAvg.other)}: "${S[0]}" and "${S[8]}" share no meaning and score ${f3(simAvg[0][8])}.`);
    s(4, { kind: 'bars', showMini: true },
        `MiniLM spreads them apart: matched pairs ${f3(spreadMini.matched)} on average, mismatched ones ${f3(spreadMini.other)}, and no mismatched pair above ${f3(spreadMini.otherMax)}. A score only means something next to the scores of other pairs from the same model.`);
    s(4, { kind: 'nearestWords' },
        `Why averages crowd together: the words nearest the averaged "${S[WORDS_SENTENCE]}" are ${prep.meanNearest.slice(0, 4).map(x => `"${x.word}"`).join(', ')}. Frequent words dominate the average, and every sentence contains them. SIF weighting, which shrinks frequent words, brings "${prep.sifNearest[0].word}" and "${prep.sifNearest[1].word}" to the top — better, but it still cannot see order.`);

    // Act 5 — a trained encoder
    s(5, { kind: 'matrix', which: 'avg' },
        `All 66 pairs at once, averaged GloVe. Each sentence's nearest other sentence is its intended partner for ${prep.partnersAvg} of 12. The grid is bright almost everywhere.`);
    s(5, { kind: 'matrix', which: 'mini' },
        `The same grid from MiniLM: a transformer reads the whole sentence (6 layers, attention lets each word see the others), averages its output, and was trained on about a billion pairs of related texts to pull them together and push others apart. Partner is nearest for ${prep.partnersMini} of 12, and the six pairs stand out on the diagonal.`);
    s(5, { kind: 'order' },
        `Honest limits: MiniLM gives "${S[0]}" and "${S[1]}" a cosine of ${f3(simMini[0][1])}. It does see order — the vectors are not identical — but barely. One vector per text squeezes out who did what to whom; the Reranking page shows a model that reads the question and the passage together.`);

    // Act 6 — search the site
    const q = rag.queries[SEARCH_QUERY];
    s(6, { kind: 'search', qi: SEARCH_QUERY },
        `Search: embed the question, then rank this site's ${rag.docs.length} page descriptions by cosine. For "${q.text}", averaging puts ${prep.searches[SEARCH_QUERY].avg.filter(r => (q.relevant[rag.docs[r.id].route] ?? 0) > 0).length} relevant pages in its top 5; MiniLM puts ${prep.searches[SEARCH_QUERY].mini.filter(r => (q.relevant[rag.docs[r.id].route] ?? 0) > 0).length}, though the question shares almost no words with them.`);
    s(6, { kind: 'tally' },
        `Over all ${n} graded questions: averaging puts a relevant page first ${tallyAvg.top1} times and somewhere in the top 5 ${tallyAvg.top5} times; MiniLM ${tallyMini.top1} and ${tallyMini.top5}. That gap is why RAG systems use trained encoders.`);

    // Act 7 — recap
    s(7, { kind: 'recap' },
        'A sentence embedding is one fixed-length vector per text, compared by cosine. Averaging word vectors is order-blind and dominated by frequent words; a trained encoder separates meanings far better, though one vector still blurs fine detail. Next: how to measure closeness between vectors.');
    return steps;
}

/** Explore's break: the same words in a random order (seeded, so it can be replayed). */
function shuffleWords(text, seed) {
    const words = createRng(seed).shuffle(textWords(text));
    const out = words.join(' ');
    return out.charAt(0).toUpperCase() + out.slice(1) + '.';
}

function predictFor(step, next) {
    if (step.kind !== 'pair' || step.reveal || !next || next.kind !== 'pair' || next.pair !== step.pair) return null;
    return {
        question: 'Will averaging give these two sentences exactly the same vector?',
        options: ['Yes, the same vector', 'No, different vectors'],
        correct: step.same ? 0 : 1,
        because: step.same
            ? 'The average depends only on which known words appear and how often, never on their order.'
            : 'The known words, or how often they appear, differ between the two sentences, so their sums differ.',
    };
}

function formulaFor(step, prep) {
    if (!step || !prep) return '';
    if (step.kind === 'list' || step.kind === 'vector') {
        const v = prep.mini[WORDS_SENTENCE];
        return String.raw`e(\text{text}) \in \mathbb{R}^{384}, \qquad \lVert e \rVert = \sqrt{\textstyle\sum_{i=1}^{384} e_i^2} = ${f4(Math.sqrt(dot(v, v)))}`;
    }
    if (step.kind === 'words') {
        const terms = step.words.map(w => String.raw`v_{\text{${w}}}`).join(' + ');
        if (!step.showMean) return String.raw`\bar v = \frac{1}{n}\sum_{i=1}^{n} v_{w_i} = \frac{1}{${step.words.length}}\left(${terms}\right)`;
        const nums = step.words.map(w => f2(prep.wordVec(w)[0])).join(' + ').replace(/\+ -/g, '- ');
        return String.raw`\bar v_1 = \frac{${nums}}{${step.words.length}} = ${f3(prep.avg[WORDS_SENTENCE][0])}`;
    }
    if (step.kind === 'pair') {
        if (!step.reveal) return String.raw`\bar v = \frac{1}{n}\sum_{i=1}^{n} v_{w_i} \quad \text{(unknown words are skipped)}`;
        return String.raw`\cos(\bar a, \bar b) = \frac{\bar a \cdot \bar b}{\lVert \bar a \rVert\,\lVert \bar b \rVert} = ${f4(step.cos)}`;
    }
    if (step.kind === 'bars' || step.kind === 'nearestWords') {
        const sm = prep.spreadMini, sa = prep.spreadAvg;
        return String.raw`\text{matched} - \text{mismatched:}\quad \text{avg } ${f3(sa.matched)} - ${f3(sa.other)} = ${f3(sa.matched - sa.other)}, \quad \text{MiniLM } ${f3(sm.matched)} - ${f3(sm.other)} = ${f3(sm.matched - sm.other)}`;
    }
    if (step.kind === 'matrix' || step.kind === 'order') {
        return String.raw`S_{ij} = \cos(e_i, e_j) = e_i \cdot e_j \;(\lVert e \rVert = 1), \qquad S_{1,2}^{\text{MiniLM}} = ${f3(prep.simMini[0][1])}, \quad S_{1,2}^{\text{avg}} = ${f4(prep.simAvg[0][1])}`;
    }
    if (step.kind === 'search') {
        const top = prep.searches[step.qi].mini[0];
        return String.raw`\text{score}(q, d) = e_q \cdot e_d, \qquad \max_d \; e_q \cdot e_d = ${f3(top.score)}`;
    }
    return String.raw`\text{top-1 hits: avg } ${prep.tallyAvg.top1}/28, \;\; \text{MiniLM } ${prep.tallyMini.top1}/28 \qquad \text{top-5: } ${prep.tallyAvg.top5}/28 \;\text{vs}\; ${prep.tallyMini.top5}/28`;
}

const quizQuestions = [
    {
        question: 'Averaged word vectors give "The dog bit the man." and "The man bit the dog." a cosine of exactly 1. Why?',
        options: [
            'An average is a sum divided by n, and a sum is the same in any order',
            'GloVe has no vector for "bit", so both sentences are just "dog" and "man"',
            'Cosine similarity ignores the sign of each number',
            'Both sentences are about dogs, so their meanings are equal',
        ],
        correct: 0,
        explanation: 'Averaging keeps only which words appear and how often. Swapping two words changes the meaning but not the sum, so the vectors are identical.',
    },
    {
        question: 'Averaged GloVe scores two unrelated demo sentences about 0.74 on average, close to the 0.89 of matched pairs. What pulls them together?',
        options: [
            'Both sentences have the same number of words, so their averages line up',
            'GloVe vectors all have unit length, so their averages must too',
            'Cosine similarity is always above 0.5 for English text',
            'Frequent words such as "the" and "a" dominate every average',
        ],
        correct: 3,
        explanation: 'The words nearest an averaged sentence are generic ones like "one", "the" and "another". SIF weighting shrinks frequent words and helps, but cannot restore word order.',
    },
    {
        question: 'MiniLM vectors are stored at length 1. What does the dot product of two of them equal?',
        options: [
            'Their Euclidean distance',
            'The number of words they share',
            'Always 1',
            'Their cosine similarity',
        ],
        correct: 3,
        explanation: 'cos θ = a · b / (‖a‖ ‖b‖), and with ‖a‖ = ‖b‖ = 1 the denominator is 1. That is why vector databases often store normalised vectors and rank by dot product.',
    },
];

const codeExample = `import numpy as np
from sentence_transformers import SentenceTransformer

# Averaging cannot see word order: a sum is the same in any order.
rng = np.random.default_rng(0)
vec = {w: rng.normal(size=100) for w in "the dog bit man".split()}
avg = lambda s: np.mean([vec[w] for w in s.split()], axis=0)
print(np.allclose(avg("the dog bit the man"), avg("the man bit the dog")))  # True

# A trained sentence encoder reads the whole sentence.
model = SentenceTransformer("all-MiniLM-L6-v2")
e = model.encode(["The dog bit the man.", "The man bit the dog.", "A cat sat on the mat."],
                 normalize_embeddings=True)
print(e.shape)                                                     # (3, 384)
print(round(float(e[0] @ e[1]), 3), round(float(e[0] @ e[2]), 3))  # 0.978 0.245`;

/* ── scenes ─────────────────────────────────────────────── */

function Chips({ chips }) {
    return (
        <div className="flex flex-wrap gap-1.5">
            {chips.map((c, i) => (
                <span key={i} title={c.known ? undefined : 'Not in the vocabulary: averaging skips it'}
                    className={`font-mono text-xs px-2 py-1 rounded-md border ${c.known ? 'bg-slate-800 border-slate-600 text-slate-100' : 'border-dashed border-slate-600 text-slate-500 line-through'}`}>
                    {c.word}
                </span>
            ))}
        </div>
    );
}

function SentenceList({ S, highlight, compact = false }) {
    return (
        <ol className={compact ? 'grid grid-cols-1 gap-1 text-xs' : 'grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-sm'}>
            {S.map((s, i) => (
                <li key={i} className={`flex gap-2 ${compact ? 'px-2 py-0.5' : 'px-3 py-1.5'} rounded-lg border ${i === highlight ? 'border-pink-400 bg-pink-500/10 text-pink-100' : 'border-slate-700/60 text-slate-300'}`}>
                    <span className="text-slate-500 font-mono text-xs mt-0.5 w-5 flex-shrink-0">{i + 1}</span>{s}
                </li>
            ))}
        </ol>
    );
}

function VectorGrid({ vec }) {
    const grid = Array.from({ length: 24 }, (_, r) => Array.from(vec.slice(r * 16, r * 16 + 16)));
    return (
        <div className="flex flex-col items-center gap-2">
            <ShapeTag names={['d']} shape={[vec.length]} />
            <div className="max-w-[260px] w-full">
                <Heatmap data={grid} scale="diverging" cellSize={14} showValues={false} ariaLabel="The 384 numbers of the sentence vector" />
            </div>
        </div>
    );
}

function WordsTable({ words, wordVec, mean, showMean }) {
    const rows = words.map(w => Array.from(wordVec(w).slice(0, SHOW_DIMS)));
    const data = showMean ? [...rows, Array.from(mean.slice(0, SHOW_DIMS))] : rows;
    const labels = showMean ? [...words, 'mean'] : words;
    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <ShapeTag names={['words', 'd']} shape={[words.length, 100]} />
                {showMean && <><span>→</span><ShapeTag names={['d']} shape={[100]} /></>}
                <span>first {SHOW_DIMS} of 100 numbers shown</span>
            </div>
            <Heatmap data={data} rowLabels={labels} colLabels={Array.from({ length: SHOW_DIMS }, (_, j) => String(j + 1))}
                scale="diverging" cellSize={40} showValues format={f2} highlightRow={showMean ? words.length : null}
                ariaLabel="Word vectors and their mean" />
        </div>
    );
}

function PairCard({ step, wv }) {
    return (
        <div className="space-y-3">
            {[step.a, step.b].map((t, k) => (
                <div key={k} className="bg-slate-800/40 rounded-lg p-3 border border-slate-700/50">
                    <p className="text-sm text-slate-200 mb-2"><span className="text-slate-500 mr-2">{k ? 'B' : 'A'}</span>{t}</p>
                    <Chips chips={chipsOf(wv, t)} />
                </div>
            ))}
            {step.reveal ? (
                <div className={`rounded-lg border p-3 text-sm ${step.same ? 'border-pink-500/40 bg-pink-500/10 text-pink-100' : 'border-slate-600 bg-slate-800/50 text-slate-200'}`}>
                    <p className="font-semibold mb-1">{step.same ? 'The same vector' : 'Different vectors'} · cosine {f4(step.cos)}</p>
                    <p className="text-xs text-slate-400">A counts: {step.bagA}</p>
                    <p className="text-xs text-slate-400">B counts: {step.bagB}</p>
                </div>
            ) : (
                <p className="text-xs text-slate-500">Crossed-out words are not in GloVe&apos;s vocabulary.</p>
            )}
        </div>
    );
}

function PairBars({ prep, showMini }) {
    const { S } = prep;
    return (
        <div className="space-y-2.5">
            <div className="flex gap-4 text-xs text-slate-400">
                <span className="flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm bg-slate-400" />averaged GloVe</span>
                {showMini && <span className="flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm bg-pink-500" />MiniLM</span>}
            </div>
            {BAR_PAIRS.map(([i, j]) => {
                const matched = (i ^ 1) === j;
                return (
                    <div key={`${i}-${j}`} className="text-xs">
                        <p className={`${matched ? 'text-slate-300' : 'text-slate-500'} mb-1 leading-snug`}>
                            {S[i]} <span className="text-slate-600">↔</span> {S[j]} {!matched && <span className="text-amber-400/80">(unrelated)</span>}
                        </p>
                        {[[prep.simAvg[i][j], 'bg-slate-400'], ...(showMini ? [[prep.simMini[i][j], 'bg-pink-500']] : [])].map(([v, tone], k) => (
                            <div key={k} className="flex items-center gap-2 mb-0.5">
                                <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">
                                    <div className={`h-full ${tone} transition-all`} style={{ width: `${Math.max(0, v) * 100}%` }} />
                                </div>
                                <span className="font-mono w-11 text-right text-slate-300">{f3(v)}</span>
                            </div>
                        ))}
                    </div>
                );
            })}
        </div>
    );
}

function NearestWords({ prep }) {
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {[['Plain average', prep.meanNearest], ['SIF-weighted average', prep.sifNearest]].map(([label, list]) => (
                <div key={label} className="bg-slate-800/40 rounded-lg p-3 border border-slate-700/50">
                    <p className="text-xs text-slate-400 mb-2">{label} of &ldquo;{prep.S[WORDS_SENTENCE]}&rdquo; is nearest to</p>
                    <ol className="space-y-1">
                        {list.map((x, k) => (
                            <li key={x.word} className="flex justify-between font-mono text-sm text-slate-200">
                                <span><span className="text-slate-500 mr-2">{k + 1}</span>{x.word}</span><span className="text-slate-400">{f2(x.sim)}</span>
                            </li>
                        ))}
                    </ol>
                </div>
            ))}
        </div>
    );
}

function SimMatrix({ prep, which }) {
    const sim = which === 'mini' ? prep.simMini : prep.simAvg;
    const labels = prep.S.map((_, i) => String(i + 1));
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
            <div>
                <div className="flex items-center gap-2 mb-2 text-xs text-slate-400">
                    <ShapeTag names={['n', 'n']} shape={[12, 12]} />{which === 'mini' ? 'MiniLM' : 'averaged GloVe'}
                </div>
                <Heatmap data={sim} rowLabels={labels} colLabels={labels} scale="sequential" domain={[0, 1]} cellSize={20} showValues={false}
                    ariaLabel={`Cosine similarity of the 12 sentences, ${which === 'mini' ? 'MiniLM' : 'averaged GloVe'}`} />
                <p className="text-xs text-slate-500 mt-2">Partner is nearest for {which === 'mini' ? prep.partnersMini : prep.partnersAvg} of 12</p>
            </div>
            <SentenceList S={prep.S} highlight={-1} compact />
        </div>
    );
}

function ResultList({ title, results, rag, qi, scoreLabel }) {
    const q = rag.queries[qi];
    return (
        <div className="bg-slate-800/40 rounded-lg p-3 border border-slate-700/50 min-w-0">
            <p className="text-xs text-slate-400 mb-2">{title}</p>
            <ol className="space-y-1.5">
                {results.map((r, k) => {
                    const grade = q ? (q.relevant[rag.docs[r.id].route] ?? 0) : 0;
                    return (
                        <li key={r.id} className="flex items-start gap-2 text-sm">
                            <span className="text-slate-500 font-mono text-xs w-4 mt-0.5">{k + 1}</span>
                            <span className={`flex-1 min-w-0 ${grade ? 'text-pink-100' : 'text-slate-300'}`}>
                                {rag.docs[r.id].title}
                                {grade > 0 && <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-pink-500/20 text-pink-300">{grade === 2 ? 'relevant' : 'partly relevant'}</span>}
                            </span>
                            <span className="font-mono text-xs text-slate-400 mt-0.5">{scoreLabel(r.score)}</span>
                        </li>
                    );
                })}
            </ol>
        </div>
    );
}

function Tally({ prep, n }) {
    return (
        <div className="grid grid-cols-2 gap-4 text-center">
            {[['Averaged GloVe', prep.tallyAvg, 'text-slate-200'], ['MiniLM', prep.tallyMini, 'text-pink-200']].map(([label, t, tone]) => (
                <div key={label} className="bg-slate-800/40 rounded-xl p-4 border border-slate-700/50">
                    <p className="text-xs text-slate-400 mb-2">{label}</p>
                    <p className={`text-3xl font-bold ${tone}`}>{t.top1}<span className="text-base text-slate-500">/{n}</span></p>
                    <p className="text-xs text-slate-500">relevant page ranked first</p>
                    <p className={`text-xl font-semibold mt-3 ${tone}`}>{t.top5}<span className="text-sm text-slate-500">/{n}</span></p>
                    <p className="text-xs text-slate-500">relevant page in the top 5</p>
                </div>
            ))}
        </div>
    );
}

function Recap() {
    const cards = [
        ['One vector per text', 'Any length of text becomes a fixed-length vector, so a search is a ranking by cosine.'],
        ['Averaging is order-blind', 'Same words, same counts, same vector — and frequent words drag every average the same way.'],
        ['Trained encoders separate meanings', 'MiniLM reads the sentence with attention and was trained on related pairs. It still blurs who did what to whom.'],
        ['Scores are relative', 'Compare a cosine with other cosines from the same model, never with a fixed threshold from another one.'],
    ];
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {cards.map(([t, b]) => (
                <div key={t} className="bg-slate-800/40 rounded-lg p-4 border border-slate-700/50">
                    <p className="text-sm font-semibold text-pink-300 mb-1">{t}</p>
                    <p className="text-xs text-slate-400 leading-relaxed">{b}</p>
                </div>
            ))}
        </div>
    );
}

function VisualizationPanel({ step, wv, rag, prep }) {
    if (!step) return null;
    if (step.kind === 'list') return <SentenceList S={prep.S} highlight={WORDS_SENTENCE} />;
    if (step.kind === 'vector') return <VectorGrid vec={prep.mini[WORDS_SENTENCE]} />;
    if (step.kind === 'words') return <WordsTable words={step.words} wordVec={prep.wordVec} mean={prep.avg[WORDS_SENTENCE]} showMean={step.showMean} />;
    if (step.kind === 'pair') return <PairCard step={step} wv={wv} />;
    if (step.kind === 'bars') return <PairBars prep={prep} showMini={step.showMini} />;
    if (step.kind === 'nearestWords') return <NearestWords prep={prep} />;
    if (step.kind === 'matrix') return <SimMatrix prep={prep} which={step.which} />;
    if (step.kind === 'order') {
        return (
            <div className="space-y-3">
                {[0, 1].map(i => (
                    <div key={i} className="bg-slate-800/40 rounded-lg p-3 border border-slate-700/50">
                        <p className="text-sm text-slate-200 mb-2">{prep.S[i]}</p>
                        <VectorStrip vec={prep.mini[i]} />
                    </div>
                ))}
                <p className="text-sm text-slate-300">MiniLM cosine <span className="font-mono text-pink-300">{f3(prep.simMini[0][1])}</span> · averaged GloVe <span className="font-mono text-slate-200">{f4(prep.simAvg[0][1])}</span></p>
            </div>
        );
    }
    if (step.kind === 'search') {
        return (
            <div className="space-y-3">
                <p className="text-sm text-slate-200">Question: <span className="text-pink-200">&ldquo;{rag.queries[step.qi].text}&rdquo;</span></p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <ResultList title="Averaged GloVe, top 5" results={prep.searches[step.qi].avg} rag={rag} qi={step.qi} scoreLabel={f3} />
                    <ResultList title="MiniLM, top 5" results={prep.searches[step.qi].mini} rag={rag} qi={step.qi} scoreLabel={f3} />
                </div>
            </div>
        );
    }
    if (step.kind === 'tally') return <Tally prep={prep} n={rag.queries.length} />;
    return <Recap />;
}

function VectorStrip({ vec }) {
    return <Heatmap data={[Array.from(vec.slice(0, 48))]} scale="diverging" domain={[-0.2, 0.2]} cellSize={14} showValues={false} ariaLabel="The first 48 of 384 numbers" />;
}

/* ── explore ────────────────────────────────────────────── */


function SentenceInput({ label, value, onChange, S }) {
    return (
        <div className="space-y-1.5 min-w-0">
            <label className="text-xs text-slate-400">{label}</label>
            <input value={value} onChange={e => onChange(e.target.value.slice(0, 140))}
                className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-pink-500" />
            <select value={S.includes(value) ? value : ''} onChange={e => e.target.value && onChange(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-300">
                <option value="">Pick a demo sentence…</option>
                {S.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
        </div>
    );
}

function Explore({ wv, rag, prep }) {
    const S = rag.demoSentences;
    const [a, setA] = useState(S[0]);
    const [b, setB] = useState(S[8]);
    const [weighting, setWeighting] = useState('mean');
    const [broken, setBroken] = useState(null);   // { original, seed } while A is shuffled
    const [qi, setQi] = useState(SEARCH_QUERY);
    const [own, setOwn] = useState('');

    const va = wv.embedText(a, { weighting }), vb = wv.embedText(b, { weighting });
    const cosAvg = cosine(va.vector, vb.vector);
    const ia = S.indexOf(a.trim()), ib = S.indexOf(b.trim());
    const cosMini = ia >= 0 && ib >= 0 ? prep.simMini[ia][ib] : null;
    const cosOriginal = broken ? cosine(wv.embedText(broken.original, { weighting }).vector, va.vector) : null;

    const breakIt = () => {
        const seed = randomSeed();
        setBroken({ original: a, seed });
        setA(shuffleWords(a, seed));
    };
    const repair = () => { if (broken) setA(broken.original); setBroken(null); };

    const ownText = own.trim();
    const results = ownText
        ? { avg: rankDocs(prep.docAvg.map(v => cosine(v, wv.embedText(ownText).vector))), mini: null }
        : prep.searches[qi];

    return (
        <div className="space-y-4">
            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 space-y-4">
                <h2 className="text-sm font-semibold text-white">Compare two sentences</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <SentenceInput label="Sentence A" value={a} onChange={(v) => { setA(v); setBroken(null); }} S={S} />
                    <SentenceInput label="Sentence B" value={b} onChange={setB} S={S} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Chips chips={chipsOf(wv, a)} />
                    <Chips chips={chipsOf(wv, b)} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <ModeTabs modes={[['mean', 'Plain average'], ['sif', 'SIF weights']]} mode={weighting} setMode={setWeighting} accent="pink" />
                    {broken ? (
                        <button onClick={repair} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700">
                            <RotateCcw className="h-4 w-4" />Repair
                        </button>
                    ) : (
                        <button onClick={breakIt} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-200 border border-amber-500/30 hover:bg-amber-500/25">
                            <Shuffle className="h-4 w-4" />Shuffle A&apos;s words
                        </button>
                    )}
                </div>
                <div className="grid grid-cols-2 gap-3 text-center">
                    <div className="bg-slate-800/50 rounded-lg p-3">
                        <p className="text-xs text-slate-400">Averaged GloVe ({weighting === 'sif' ? 'SIF' : 'plain'})</p>
                        <p className="text-2xl font-mono text-slate-100">{va.used.length && vb.used.length ? f4(cosAvg) : '—'}</p>
                    </div>
                    <div className="bg-slate-800/50 rounded-lg p-3">
                        <p className="text-xs text-slate-400">MiniLM</p>
                        <p className="text-2xl font-mono text-pink-200">{cosMini === null ? '—' : f3(cosMini)}</p>
                    </div>
                </div>
                {cosMini === null && (
                    <p className="text-xs text-slate-500">MiniLM ran offline on the 12 demo sentences only, so it scores a pair when both are picked from the list. Anything you type is embedded live by averaging.</p>
                )}
                {broken && (
                    <BreakNote>
                        Sentence A&apos;s words are shuffled. Its average against the original &ldquo;{broken.original}&rdquo; has cosine <span className="font-mono">{f4(cosOriginal)}</span>: the same vector, because a sum does not depend on order. A model that cannot see order cannot tell these apart.
                    </BreakNote>
                )}
            </div>

            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 space-y-4">
                <h2 className="text-sm font-semibold text-white">Search this site&apos;s pages</h2>
                <select value={qi} onChange={e => { setQi(Number(e.target.value)); setOwn(''); }}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-2 text-sm text-slate-200">
                    {rag.queries.map((q, i) => <option key={q.id ?? i} value={i}>{q.text}</option>)}
                </select>
                <input value={own} onChange={e => setOwn(e.target.value.slice(0, 120))} placeholder="…or type your own question (averaged GloVe only)"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-pink-500" />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <ResultList title="Averaged GloVe, top 5" results={results.avg} rag={rag} qi={ownText ? -1 : qi} scoreLabel={f3} />
                    {results.mini
                        ? <ResultList title="MiniLM, top 5" results={results.mini} rag={rag} qi={qi} scoreLabel={f3} />
                        : <div className="bg-slate-800/40 rounded-lg p-3 border border-slate-700/50 text-xs text-slate-500">MiniLM vectors exist only for the 28 stored questions; it cannot run in the browser here.</div>}
                </div>
            </div>
        </div>
    );
}

export default function SentenceEmbeddingsPage() {
    const { data, error, retry } = useLoaded(loadAll);
    const [mode, setMode] = useState('guided');
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const prep = useMemo(() => (data ? prepare(data.wv, data.rag) : null), [data]);
    const stepHistory = useMemo(() => (data && prep ? generateSteps(data.wv, data.rag, prep) : []), [data, prep]);
    const play = useStepPlayback(stepHistory, 1700);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="RAG and Vector Search" sectionHref="/rag-and-vector-search" title="Sentence Embeddings" accent="pink"
                buildsOn={[['Word Embeddings', '/language-models/word-embeddings'], ['Self-Attention', '/transformers/self-attention']]}>
                Search needs one vector per sentence. Average the word vectors and word order vanishes; a trained encoder keeps meanings apart. Compare both on real sentence pairs and on this site&apos;s own pages.
            </PageHeader>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} accent="pink" />
                        <SourceChip kind="real">MiniLM-L6-v2 vectors · GloVe 6B averages</SourceChip>
                    </div>

                    {error ? <LoadError what="The sentence and word vectors" error={error} onRetry={retry} accent="pink" /> : !data || !step ? (
                        <LoadingCard text="Loading MiniLM sentence vectors and GloVe word vectors (1.3 MB)…" />
                    ) : mode === 'explore' ? <Explore wv={data.wv} rag={data.rag} prep={prep} /> : (
                        <>
                            <GuidedPlayer acts={ACTS} steps={stepHistory} play={play} predict={predict} accent="pink" minHeight="min-h-[380px]">
                                <VisualizationPanel step={step} wv={data.wv} rag={data.rag} prep={prep} />
                            </GuidedPlayer>
                            {predict.prompt && <PredictPrompt predict={predict} accent="pink" />}
                            <ExplanationBox text={step.explanation} predict={predict} accent="pink" />
                            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 text-slate-100 text-sm sm:text-base overflow-x-auto">
                                <Tex block>{formulaFor(step, prep)}</Tex>
                            </div>
                        </>
                    )}

                    <InCode title="Averaging vs a sentence encoder in Python" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">Where the numbers come from</h2>
                        <p className="text-sm text-slate-400 leading-relaxed">
                            all-MiniLM-L6-v2 is a 22-million-parameter transformer (6 layers, 384 dimensions) trained to place related texts close together. It was run once, offline, on the 12 demo sentences, the 202 page descriptions and the 28 graded questions.
                        </p>
                        <p className="text-xs text-slate-500 mt-3">Its vectors are stored to 8 bits per number, which moves a cosine by about 0.001 (0.244 here, 0.245 in full precision). Averaged GloVe vectors are computed live, so you can type anything.</p>
                    </div>

                    <Misconception claim="A sentence embedding is just the average of its word vectors.">
                        <p>Averaging is where sentence vectors started, and it is measurably worse. On this site&apos;s 28 graded questions, averaged GloVe ranks a relevant page first {prep ? prep.tallyAvg.top1 : 6} times; MiniLM {prep ? prep.tallyMini.top1 : 19} times.</p>
                        <p>Averages also crowd together: unrelated demo sentences score {prep ? f3(prep.spreadAvg.other) : '0.738'} on average against {prep ? f3(prep.spreadAvg.matched) : '0.886'} for matched pairs. MiniLM: {prep ? f3(prep.spreadMini.other) : '0.048'} against {prep ? f3(prep.spreadMini.matched) : '0.635'}.</p>
                    </Misconception>

                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">Check yourself</h2>
                        <QuizCard questions={quizQuestions} quizState={quizState} setQuizState={setQuizState} accent="pink" />
                    </div>
                </aside>
            </div>
        </div>
    );
}
