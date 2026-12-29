"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    Compass, MousePointer2, FileText, Scissors, Layers, AlignLeft, Pilcrow, Search, LineChart, ListChecks,
    Check, X, RotateCcw, Minimize2, ExternalLink,
} from 'lucide-react';
import {
    parseArticle, chunkArticle, fixedCount, covers, rangeText, terms, buildBM25, bm25Search, bm25Score,
} from '@/lib/ml/retrieval';
import { rankedChoices } from '@/lib/ml/predictChoices';
import ShapeTag from '@/components/ml/ShapeTag';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import LossChart from '@/components/ml/LossChart';
import Tex from '@/components/math/Tex';
import ParamSlider from '@/components/math/ParamSlider';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* ── the article ──────────────────────────────────────────
   Written for this page; the island, the lighthouse and the people are
   fictional. Every count below — chunks, whole answers, BM25 hits — is
   computed from this text when the page loads. */

const ARTICLE = [
    'Halvard Point sits at the northern tip of Halvard Island, where the Skarr reef runs a mile out to sea just under the surface. For most of the nineteenth century the point had no light of any kind. Boats coming home after dark steered by the glow of cottage windows and by memory. In the winter of 1886 a sudden gale drove four herring boats onto the reef in a single night. Nineteen fishermen drowned, and the island lost nearly a tenth of its men.',
    'The island council asked the Coastal Light Authority for a lighthouse the following spring. The Authority agreed to pay for the lamp but not for the building, so the council raised the rest with a tax on every barrel of herring landed on the island. Work on the tower began in May 1889. Granite came by boat from the quarry at Vessel Bay, and the tower was finished two years later.',
    'The lighthouse was designed by Mara Okonkwo, the first woman to qualify as an engineer with the Authority. She chose a tapered granite tower 22 metres tall, with walls nearly two metres thick at the base. Its great lens floated on a bath of mercury and was turned by a clockwork weight that hung down the centre of the stairs. Through the night the keeper had to wind the clockwork weight back up every four hours.',
    'For thirty-one years the light was kept by Ivo Brandt, who had survived the wreck of 1886 as a boy of twelve. He lived in the keeper’s house at the foot of the tower with his wife Sanna and their three daughters. Brandt never missed a night, even in the storm of 1903 that tore the roof off the oil store. He also kept a log of the weather, the passing ships and the birds that struck the glass, and it filled fourteen volumes by the time he retired.',
    'Brandt’s family lived in that house for years before anyone agreed who owned it. The council said the house belonged to the light, so the Authority should pay for it. The Authority said a house was a building, and buildings were the council’s affair. The cost of the keeper’s house was disputed for twelve years.',
    'The settlement, signed in 1904, divided it equally between the council and the Authority. Each side paid half of the original bill, without interest. The council’s half came, once again, from the herring tax.',
    'In 1958 the clockwork was replaced by an electric motor, and the light was connected to the island’s new power line. In 1967 a schoolteacher named Petra Lind found Brandt’s logbooks in the oil store and gave them to the island museum. They remain the longest unbroken weather record in the region. The last keeper left Halvard Point in 1971, when the light became fully automatic.',
];

/* Ten questions, each with the sentences a reader needs to answer it:
   [paragraph, sentence] of the first and last, counted from 0. */
const QUESTIONS = [
    { text: 'How many fishermen drowned when the herring boats hit the reef?', from: [0, 3], to: [0, 4] },
    { text: 'Who designed the lighthouse?', from: [2, 0], to: [2, 0] },
    { text: 'How tall is the granite tower?', from: [2, 1], to: [2, 1] },
    { text: 'How often did the keeper wind the clockwork?', from: [2, 3], to: [2, 3] },
    { text: 'How many volumes did Brandt’s weather log fill?', from: [3, 3], to: [3, 3] },
    { text: 'How was the cost of the keeper’s house split?', from: [4, 3], to: [5, 0] },
    { text: 'When did the light switch to electric power?', from: [6, 0], to: [6, 0] },
    { text: 'Which tax paid for building the tower?', from: [1, 1], to: [1, 1] },
    { text: 'Who found Brandt’s logbooks?', from: [6, 1], to: [6, 1] },
    { text: 'When did work on the tower begin?', from: [1, 2], to: [1, 2] },
];

/* Word pieces per word under MiniLM's tokenizer (all-MiniLM-L6-v2), measured
   offline with the model's own WordPiece vocabulary. MiniLM reads at most 256
   pieces, two of which are its [CLS] and [SEP] markers. */
const PIECES = '21111111221121111111111211111111111112111111111111112111111111111111111211211111111121111111111111211111111111121111111111111111121111111211111111121111111211111151111111111211121111211111111211111111111111211111111211111111121111121311111112111111111112111131111111111211121111211111111111112111111121111111112111111111231111111111112111111112111111211111112111132111131111121211211111111211111112121312121112111211111211111113112111211213211111111112111111111211112112111112';
const MAX_PIECES = 256;
const DIMS = 384;

const DOC = parseArticle(ARTICLE);
const N = DOC.words.length;
const Q = QUESTIONS.length;
const sentenceAt = ([p, s]) => DOC.sentences.filter(x => x.para === p)[s];
const SPANS = QUESTIONS.map(q => ({ start: sentenceAt(q.from).start, end: sentenceAt(q.to).end }));
const spanWords = (i) => SPANS[i].end - SPANS[i].start;
const paraOf = (w) => DOC.sentences.find(s => s.start <= w && w < s.end).para;

const PIECE_PREFIX = (() => {
    const a = [0];
    for (const c of PIECES) a.push(a[a.length - 1] + Number(c));
    return a;
})();
const PIECES_TOTAL = PIECE_PREFIX[PIECE_PREFIX.length - 1];
/** Word pieces MiniLM would see for a range of words, [CLS] and [SEP] included. */
const piecesOf = ({ start, end }) => PIECE_PREFIX[end] - PIECE_PREFIX[start] + 2;
/** How many whole words fit before MiniLM stops reading. */
const KEPT_WORDS = (() => {
    let i = 0;
    while (i < N && PIECE_PREFIX[i + 1] + 2 <= MAX_PIECES) i++;
    return i;
})();

const STRATEGY_NAMES = { fixed: 'Fixed size', sentences: 'Sentences', paragraphs: 'Paragraphs' };

const ACTS = [
    { id: 1, label: 'One block', icon: FileText },
    { id: 2, label: 'Fixed size', icon: Scissors },
    { id: 3, label: 'Overlap', icon: Layers },
    { id: 4, label: 'Sentences', icon: AlignLeft },
    { id: 5, label: 'Paragraphs', icon: Pilcrow },
    { id: 6, label: 'Retrieve', icon: Search },
    { id: 7, label: 'Size sweep', icon: LineChart },
    { id: 8, label: 'Recap', icon: ListChecks },
];

/* Eight fixed-size settings, each asked before it is shown. `slot` is the
   rank the right count takes among the four options: each rank twice. */
const FIXED_ASKS = [
    { act: 2, size: 50, overlap: 0, slot: 2 },
    { act: 2, size: 30, overlap: 0, slot: 0 },
    { act: 2, size: 100, overlap: 0, slot: 3 },
    { act: 3, size: 60, overlap: 0, slot: 1 },
    { act: 3, size: 60, overlap: 15, slot: 1 },
    { act: 3, size: 60, overlap: 30, slot: 3 },
    { act: 3, size: 40, overlap: 10, slot: 0 },
    { act: 3, size: 100, overlap: 25, slot: 2 },
];

const TALLY = [
    ['fixed', 30, 0], ['fixed', 60, 0], ['fixed', 60, 15], ['sentences', 40, 0], ['sentences', 40, 20], ['paragraphs', 100, 0], ['fixed', N, 0],
];
const SWEEP_SIZES = Array.from({ length: 59 }, (_, i) => 10 + 5 * i);   // 10 … 300 words

const f1 = (x) => x.toFixed(1);
const f2 = (x) => x.toFixed(2);
const pct = (x) => `${Math.round(100 * x)}%`;
const settingLabel = ({ strategy, size, overlap }) => (strategy === 'fixed' && size >= N
    ? 'Whole article'
    : `${STRATEGY_NAMES[strategy]} · ${size} words${overlap ? ` · overlap ${overlap}` : ''}`);

const proseLabel = ({ strategy, size, overlap }) => {
    const ov = overlap ? ` with ${overlap} words of overlap` : '';
    if (strategy === 'fixed') return `Fixed ${size}-word chunks${ov}`;
    if (strategy === 'sentences') return `Sentence chunks of up to ${size} words${ov}`;
    return `Paragraph chunks of up to ${size} words`;
};

/** Chunk the article, index the chunks with BM25, and ask all ten questions. */
function evaluate(strategy, size, overlap) {
    const chunks = chunkArticle(DOC, strategy, size, overlap);
    const texts = chunks.map(c => rangeText(DOC, c));
    const index = buildBM25(texts.map(t => terms(t)));
    const rows = QUESTIONS.map((q, i) => {
        const span = SPANS[i];
        const home = chunks.findIndex(c => covers(c, span));
        const touched = [];
        chunks.forEach((c, k) => { if (c.start < span.end && c.end > span.start) touched.push(k); });
        const ranked = bm25Search(index, terms(q.text), 3);
        const top = ranked[0].id;
        return { home, touched, ranked, top, answered: covers(chunks[top], span) };
    });
    return {
        strategy, size, overlap, chunks, index, rows,
        covered: rows.filter(r => r.home >= 0).length,
        answered: rows.filter(r => r.answered).length,
        topWords: rows.reduce((a, r) => a + chunks[r.top].end - chunks[r.top].start, 0) / rows.length,
        stored: chunks.reduce((a, c) => a + c.end - c.start, 0),
        overLimit: chunks.filter(c => piecesOf(c) > MAX_PIECES).length,
        maxPieces: Math.max(...chunks.map(piecesOf)),
    };
}

/** Answered questions against chunk size, overlap a quarter of the size. */
function sweep() {
    return ['fixed', 'sentences', 'paragraphs'].map(strategy => ({
        strategy,
        points: SWEEP_SIZES.map(size => {
            const e = evaluate(strategy, size, Math.floor(size / 4));
            return { size, covered: e.covered, answered: e.answered, topWords: e.topWords, overLimit: e.overLimit };
        }),
    }));
}

const MEAN_ANSWER = SPANS.reduce((a, _, i) => a + spanWords(i), 0) / Q;

function generateSteps() {
    const steps = [];
    const s = (act, data, explanation) => steps.push({ act, actName: ACTS[act - 1].label, ...data, explanation });
    const memo = new Map();
    const ev = (strategy, size, overlap) => {
        const key = `${strategy}:${size}:${overlap}`;
        if (!memo.has(key)) memo.set(key, evaluate(strategy, size, overlap));
        return memo.get(key);
    };
    const firstSplit = (e) => e.rows.findIndex(r => r.home < 0);

    // Act 1 — one block
    const lost = SPANS.map((_, i) => i).filter(i => SPANS[i].start >= KEPT_WORDS);
    const cutInside = SPANS.findIndex(sp => sp.start < KEPT_WORDS && sp.end > KEPT_WORDS);
    s(1, { kind: 'block', part: 'whole' },
        `This article was written for this page: ${N} words in ${DOC.sentences.length} sentences and ${DOC.paragraphs.length} paragraphs, with ${Q} questions a reader might ask. Embed it whole and the index holds one vector for all of it. Whatever the question, the retriever can only hand back all ${N} words — even for "${QUESTIONS[1].text}", whose answer is one ${spanWords(1)}-word sentence.`);
    s(1, { kind: 'block', part: 'limit', lost },
        `Worse, an encoder reads a limited number of word pieces. MiniLM stops at ${MAX_PIECES}, two of them its [CLS] and [SEP] markers, and this article is ${PIECES_TOTAL} pieces. It embeds the first ${KEPT_WORDS} words and silently ignores the other ${N - KEPT_WORDS}${cutInside >= 0 ? `, stopping mid-sentence inside the answer to "${QUESTIONS[cutInside].text}"` : ''}. The answers to ${lost.length} of the ${Q} questions lie entirely in the part it never reads.`);

    // Acts 2 and 3 — fixed size, then overlap
    FIXED_ASKS.forEach((a, i) => {
        const e = ev('fixed', a.size, a.overlap);
        const stride = a.size - a.overlap;
        const setting = { strategy: 'fixed', size: a.size, overlap: a.overlap };
        const n = e.chunks.length;
        const lastStart = e.chunks[n - 1].start;
        const ask = a.overlap
            ? `Chunks of ${a.size} words again, but each starts ${a.overlap} words before the previous one ended, so the stride is ${a.size} − ${a.overlap} = ${stride}. With N = ${N}, how many chunks?`
            : a.act === 2
                ? `Cut the article every ${a.size} words, wherever that falls — mid-sentence or not. With N = ${N} words, how many chunks?`
                : `Chunks of ${a.size} words with no overlap yet. With N = ${N} words, how many chunks?`;
        s(a.act, { kind: 'chunks', reveal: false, setting, slot: a.slot, ask: i, ev: e }, ask);
        const ex = firstSplit(e);
        let reveal;
        if (!a.overlap) {
            reveal = `${n} chunks. They start every ${stride} words, and the last holds the ${N - lastStart} words left over. ${e.covered} of ${Q} answers sit whole inside one chunk; ${Q - e.covered} are cut in two${ex >= 0 ? `, among them "${QUESTIONS[ex].text}"` : ''}.`;
        } else {
            const base = ev('fixed', a.size, 0);
            reveal = `${n} chunks of up to ${a.size} words, starting every ${stride}. ${e.covered} of ${Q} answers are now whole in some chunk, against ${base.covered} with no overlap: an answer cut at one boundary turns up complete in the next chunk. The price is storage — words in an overlap are stored twice, so the index holds ${e.stored} words for a ${N}-word article.`;
        }
        s(a.act, { kind: 'chunks', reveal: true, setting, ask: i, ev: e, focus: ex }, reveal);
    });

    // Act 4 — sentences
    const sA = ev('sentences', 40, 0), sB = ev('sentences', 40, 20);
    const missA = firstSplit(sA);
    const missNote = missA >= 0
        ? ` "${QUESTIONS[missA].text}" still fails: it needs two sentences (${DOC.sentences.filter(x => x.start >= SPANS[missA].start && x.end <= SPANS[missA].end).map(x => x.end - x.start).join(' + ')} words) that landed in different chunks.`
        : '';
    s(4, { kind: 'chunks', reveal: true, setting: { strategy: 'sentences', size: 40, overlap: 0 }, ev: sA, focus: missA },
        `Pack whole sentences instead: keep adding the next sentence while the chunk stays within 40 words, then start a new chunk. ${sA.chunks.length} chunks, none of them cutting a sentence, and ${sA.covered} of ${Q} answers are whole.${missNote}`);
    s(4, { kind: 'chunks', reveal: true, setting: { strategy: 'sentences', size: 40, overlap: 20 }, ev: sB, focus: firstSplit(sB) },
        `Overlap in whole sentences: when a chunk closes, its last sentences — up to 20 words of them — also start the next one. ${sB.chunks.length} chunks, and ${sB.covered} of ${Q} answers are whole.`);

    // Act 5 — paragraphs
    const pA = ev('paragraphs', 100, 0), pB = ev('paragraphs', 40, 0);
    const lens = DOC.paragraphs.map(p => p.end - p.start);
    const crossing = SPANS.findIndex(sp => paraOf(sp.start) !== paraOf(sp.end - 1));
    const crossNote = crossing >= 0
        ? ` The one that fails, "${QUESTIONS[crossing].text}", starts in the last sentence of paragraph ${paraOf(SPANS[crossing].start) + 1} and ends in the first of paragraph ${paraOf(SPANS[crossing].end - 1) + 1}. No paragraph chunk can hold it.`
        : '';
    s(5, { kind: 'chunks', reveal: true, setting: { strategy: 'paragraphs', size: 100, overlap: 0 }, ev: pA, focus: crossing },
        `Or use the author's own boundaries: one chunk per paragraph. The paragraphs run ${Math.min(...lens)} to ${Math.max(...lens)} words, all within a 100-word limit, so there are ${pA.chunks.length} chunks and ${pA.covered} of ${Q} answers are whole.${crossNote}`);
    s(5, { kind: 'chunks', reveal: true, setting: { strategy: 'paragraphs', size: 40, overlap: 0 }, ev: pB, focus: crossing },
        `With a 40-word limit, a paragraph longer than that is packed by sentences, inside the paragraph only. ${pB.chunks.length} chunks; ${pB.covered} of ${Q} answers whole. Whatever the limit, a chunk never crosses a paragraph break, so the answer that does is never whole.`);

    // Act 6 — retrieve
    const r1 = sB, q1 = 1;
    const top1 = r1.rows[q1];
    s(6, { kind: 'retrieve', ev: r1, q: q1 },
        `Now retrieve. BM25 scores every chunk on the question's keywords, stop words dropped and plurals folded, and rewards rare words more than common ones. For "${QUESTIONS[q1].text}" the top chunk is chunk ${top1.top + 1}, scoring ${f2(top1.ranked[0].score)}${top1.answered ? ', and it holds the whole answer' : ', but it does not hold the answer'}.`);
    const r2 = ev('fixed', 60, 15);
    const missIdx = r2.rows.findIndex(r => r.home >= 0 && !r.answered);
    const qTerms = missIdx >= 0 ? terms(QUESTIONS[missIdx].text) : [];
    const tfs = (id) => bm25Score(r2.index, qTerms, id).parts;
    const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] ?? 'nothing');
    if (missIdx >= 0) {
        const r = r2.rows[missIdx];
        const a = tfs(r.top), b = tfs(r.home);
        const ma = a.filter(p => p.tf > 0).map(p => p.term), mb = b.filter(p => p.tf > 0).map(p => p.term);
        let why;
        if (ma.join() !== mb.join()) why = `it matches ${list(ma)}, the answer's chunk ${list(mb)}`;
        else {
            const gap = a.map((p, k) => ({ term: p.term, top: p.tf, home: b[k].tf })).sort((x, y) => (y.top - y.home) - (x.top - x.home))[0];
            why = gap.top > gap.home
                ? `both contain ${list(ma)}, but chunk ${r.top + 1} says "${gap.term}" ${gap.top} times to chunk ${r.home + 1}'s ${gap.home}`
                : `both contain ${list(ma)}, but chunk ${r.top + 1} is shorter, and BM25 favours short chunks`;
        }
        s(6, { kind: 'retrieve', ev: r2, q: missIdx },
            `A chunk that holds the answer still has to win. At 60 words with 15 of overlap, chunk ${r.home + 1} holds the whole answer to "${QUESTIONS[missIdx].text}", but BM25 ranks chunk ${r.top + 1} first: ${why}. Where the cuts fall decides which words share a chunk, and so what the scorer sees.`);
    }
    const tally = TALLY.map(([strategy, size, overlap]) => ({ setting: { strategy, size, overlap }, ev: ev(strategy, size, overlap) }));
    const best = tally.filter(t => t.setting.size < N).reduce((a, t) => (t.ev.answered > a.ev.answered || (t.ev.answered === a.ev.answered && t.ev.topWords < a.ev.topWords) ? t : a));
    const whole = tally[tally.length - 1].ev;
    s(6, { kind: 'tally', rows: tally },
        `All ten questions against each split. ${proseLabel(best.setting)} do best: ${best.ev.answered} of ${Q} answered by the top chunk, which averages ${f1(best.ev.topWords)} words. The whole article as one chunk answers ${whole.answered} — by handing over all ${N} words every time.`);

    // Act 7 — size sweep
    const sw = sweep();
    const at = (strategy, size) => sw.find(x => x.strategy === strategy).points.find(p => p.size === size);
    const firstFull = sw.find(x => x.strategy === 'sentences').points.find(p => p.answered === Q);
    const firstOver = sw.find(x => x.strategy === 'fixed').points.find(p => p.overLimit > 0);
    s(7, { kind: 'sweep', sweep: sw, part: 'small' },
        `Sweep the chunk size from ${SWEEP_SIZES[0]} to ${SWEEP_SIZES[SWEEP_SIZES.length - 1]} words, overlap a quarter of the size. Small chunks fail first: at 15 words, fixed chunks answer ${at('fixed', 15).answered} of ${Q} and sentence chunks ${at('sentences', 15).answered}, because most answers are longer than a chunk. ${firstFull ? `Sentence packing first answers all ${Q} at ${firstFull.size} words.` : ''}`);
    const w100 = at('fixed', 100).topWords, w300 = at('fixed', 300).topWords;
    s(7, { kind: 'sweep', sweep: sw, part: 'big' },
        `Large chunks answer nearly everything, but each answer arrives wrapped in more text: the retrieved fixed-size chunk averages ${f1(w100)} words at size 100 and ${f1(w300)} at 300, for answers that average ${f1(MEAN_ANSWER)} words.${firstOver ? ` From ${firstOver.size} words some chunks exceed MiniLM's ${MAX_PIECES} pieces and would be cut off when embedded.` : ''}`);

    // Act 8 — recap
    s(8, { kind: 'recap' },
        'Chunk before you embed: the encoder only reads so much, and the retriever can only return what a chunk holds. Too small and answers are cut in two; too large and the answer is a sliver of what is sent. Overlap rescues answers at the cut points, sentence and paragraph boundaries avoid cutting mid-thought, and the only way to choose a size is to measure it on your own questions. Next: finding the nearest chunks fast.');
    return steps;
}

function predictFor(step, next) {
    if (step.kind !== 'chunks' || step.reveal || !next || next.kind !== 'chunks' || !next.reveal || next.ask !== step.ask) return null;
    const { size, overlap } = step.setting;
    const stride = size - overlap;
    const count = fixedCount(N, size, overlap);
    const slips = [Math.ceil(N / size), Math.floor((N - size) / stride) + 1, Math.ceil(N / stride), count + 1, count - 1];
    const { options, correct } = rankedChoices(count, slips, { slot: step.slot, step: 1, fmt: v => `${v} chunks` });
    return {
        question: `How many chunks of ${size} words${overlap ? `, overlapping by ${overlap},` : ''} does the ${N}-word article make?`,
        options,
        correct,
        because: `The first chunk covers ${size} words and each later one ${stride} new words (stride = ${size} − ${overlap}), so 1 + ⌈(${N} − ${size}) / ${stride}⌉ = 1 + ⌈${f2((N - size) / stride)}⌉ = ${count}.`,
    };
}

function formulaFor(step) {
    if (!step) return '';
    if (step.kind === 'block') {
        if (step.part === 'whole') return String.raw`e(\text{article}) \in \mathbb{R}^{${DIMS}}: \quad ${N} \text{ words} \to 1 \text{ vector}`;
        return String.raw`${PIECES_TOTAL} + 2 > ${MAX_PIECES} \;\Rightarrow\; \text{MiniLM reads words } 1 \text{ to } ${KEPT_WORDS} \;(${piecesOf({ start: 0, end: KEPT_WORDS })} \text{ pieces})`;
    }
    if (step.kind === 'chunks') {
        const { strategy, size, overlap } = step.setting;
        if (strategy === 'fixed') {
            const head = String.raw`\text{chunks} = 1 + \left\lceil \frac{N - S}{S - O} \right\rceil = 1 + \left\lceil \frac{${N} - ${size}}{${size} - ${overlap}} \right\rceil`;
            return step.reveal ? String.raw`${head} = 1 + \lceil ${f2((N - size) / (size - overlap))} \rceil = ${fixedCount(N, size, overlap)}` : String.raw`${head} = \;?`;
        }
        if (strategy === 'sentences') {
            const c = step.ev.chunks[0];
            const inFirst = DOC.sentences.filter(x => x.start >= c.start && x.end <= c.end).map(x => x.end - x.start);
            const nextLen = (() => { const nx = DOC.sentences.find(x => x.start >= c.end); return nx ? nx.end - nx.start : 0; })();
            const sum = inFirst.reduce((a, x) => a + x, 0);
            return String.raw`\text{chunk 1: } ${inFirst.join(' + ')} = ${sum} \le ${size}, \qquad ${sum} + ${nextLen} = ${sum + nextLen} > ${size} \;\Rightarrow\; \text{new chunk}`;
        }
        const lens = DOC.paragraphs.map(p => p.end - p.start);
        return String.raw`|p_1|, \ldots, |p_{${lens.length}}| = ${lens.join(', ')} \qquad \text{split by sentences if } |p| > ${size}`;
    }
    if (step.kind === 'retrieve') {
        const r = step.ev.rows[step.q];
        const { parts, score } = bm25Score(step.ev.index, terms(QUESTIONS[step.q].text), r.top);
        const shown = parts.map(p => String.raw`\underbrace{${f2(p.score)}}_{\text{${p.term}}}`).join(' + ');
        return String.raw`\text{BM25}(c_{${r.top + 1}}) = \sum_t \text{idf}(t)\,\frac{f_t\,(k_1 + 1)}{f_t + k_1\!\left(1 - b + b\,\frac{|c|}{\overline{|c|}}\right)} = ${shown} = ${f2(score)}`;
    }
    if (step.kind === 'tally') return String.raw`\text{answered} = \#\{\,q : \text{top chunk} \supseteq \text{answer}(q)\,\}`;
    if (step.kind === 'sweep') {
        const p = step.sweep.find(x => x.strategy === 'fixed').points.find(x => x.size === (step.part === 'small' ? 15 : 300));
        return step.part === 'small'
            ? String.raw`S = 15 < \overline{|\text{answer}|} = ${f1(MEAN_ANSWER)} \;\Rightarrow\; ${p.covered} \text{ of } ${Q} \text{ answers fit in one chunk}`
            : String.raw`\frac{\overline{|\text{answer}|}}{\overline{|\text{retrieved chunk}|}} = \frac{${f1(MEAN_ANSWER)}}{${f1(p.topWords)}} = ${pct(MEAN_ANSWER / p.topWords).replace('%', String.raw`\%`)} \text{ at } S = 300`;
    }
    return String.raw`\text{stride} = S - O, \qquad \text{chunks} = 1 + \left\lceil \frac{N - S}{S - O} \right\rceil`;
}

const quizQuestions = [
    {
        question: 'A 1,000-word document is cut into fixed chunks of 200 words with 50 words of overlap. How many chunks does it make?',
        options: ['5', '6', '8', '7'],
        correct: 3,
        explanation: 'The stride is 200 − 50 = 150. The first chunk covers 200 words and each later one 150 new words: 1 + ⌈(1000 − 200) / 150⌉ = 1 + ⌈5.33⌉ = 7.',
    },
    {
        question: 'MiniLM reads at most 256 word pieces. What happens when it embeds this page\'s 554-piece article as one text?',
        options: [
            'It raises an error, because the text is longer than the limit',
            'It averages the vectors of three windows of 256 pieces',
            'It compresses the article to fit',
            'It embeds the first 254 pieces and ignores the rest',
        ],
        correct: 3,
        explanation: 'Sentence encoders truncate. Two of the 256 positions go to [CLS] and [SEP], the first 254 pieces are embedded and the rest never touch the vector. Here that drops the last 249 words, and four of the ten answers with them.',
    },
    {
        question: 'On this page one question can never be answered from a single paragraph chunk, whatever the size limit. Why?',
        options: [
            'Its answer is longer than any paragraph',
            'BM25 cannot match its keywords',
            'Its answer starts at the end of one paragraph and finishes in the next',
            'Paragraph chunks drop the first sentence of each paragraph',
        ],
        correct: 2,
        explanation: '"How was the cost of the keeper’s house split?" needs the last sentence of paragraph 5 (what was disputed) and the first of paragraph 6 (how it was settled). Paragraph chunks never cross a paragraph break; fixed-size chunks with overlap can.',
    },
];

const codeExample = `article = open("halvard_point.txt").read()          # the article on this page
answers = open("answers.txt").read().splitlines()    # the 10 answer passages
words = article.split()
print(len(words))                                    # 476

def fixed_chunks(words, size, overlap):
    stride = size - overlap
    return [" ".join(words[i:i + size]) for i in range(0, len(words) - overlap, stride)]

for size, overlap in [(60, 0), (60, 15)]:
    chunks = fixed_chunks(words, size, overlap)
    whole = sum(any(a in c for c in chunks) for a in answers)
    print(size, overlap, len(chunks), whole)         # 60 0 8 5, then 60 15 11 10`;

/* ── scenes ─────────────────────────────────────────────── */

const TINTS = ['bg-sky-500/20', 'bg-emerald-500/20', 'bg-violet-500/20'];
const OVERLAP_TINT = 'bg-amber-400/30 text-amber-50';
const SWEEP_COLORS = { fixed: '#38bdf8', sentences: '#34d399', paragraphs: '#a78bfa' };

/** The article with chunks tinted, overlaps in amber, and one answer underlined.
    It scrolls inside its own box, opening at `scrollTo` (a word index). */
function ArticleView({ chunks, span = null, cut = null, top = -1, scrollTo = null }) {
    const boxRef = useRef(null);
    useEffect(() => {
        const box = boxRef.current;
        if (!box) return;
        const el = scrollTo === null ? null : box.querySelector('[data-target]');
        box.scrollTop = el ? Math.max(0, el.offsetTop - 56) : 0;
    }, [scrollTo]);
    const { count, first, starts } = useMemo(() => {
        const cnt = new Array(N).fill(0), fst = new Array(N).fill(-1), st = new Map();
        chunks.forEach((c, k) => {
            if (!st.has(c.start)) st.set(c.start, k);
            for (let i = c.start; i < c.end; i++) { cnt[i]++; if (fst[i] < 0) fst[i] = k; }
        });
        return { count: cnt, first: fst, starts: st };
    }, [chunks]);
    return (
        <div ref={boxRef} className="relative max-h-[22rem] overflow-y-auto pr-2 space-y-3 text-xs leading-5 sm:text-[13px] sm:leading-6 text-slate-300 break-words rounded-lg border border-slate-800 bg-slate-950/40 p-3">
            {DOC.paragraphs.map((p, pi) => (
                <p key={pi}>
                    {Array.from({ length: p.end - p.start }, (_, j) => {
                        const i = p.start + j;
                        const k = starts.get(i);
                        let cls = count[i] > 1 ? OVERLAP_TINT : count[i] === 1 ? TINTS[first[i] % 3] : '';
                        if (cut !== null && i >= cut) cls = 'text-slate-600';
                        if (span && i >= span.start && i < span.end) cls += ' underline decoration-pink-400 decoration-2 underline-offset-4';
                        return (
                            <React.Fragment key={i}>
                                {k !== undefined && chunks.length > 1 && (
                                    <sup className={`font-mono text-[9px] mr-0.5 ${k === top ? 'text-pink-300 font-bold' : 'text-slate-500'}`}>{k + 1}</sup>
                                )}
                                <span className={cls} data-target={i === scrollTo ? '' : undefined}>{DOC.words[i]} </span>
                            </React.Fragment>
                        );
                    })}
                </p>
            ))}
        </div>
    );
}

/** The ten questions, each with an icon and a one-line status. */
function QuestionList({ status, selected = -1, onSelect }) {
    const ICONS = {
        pending: <span className="h-3.5 w-3.5 rounded-full border border-slate-600 mt-0.5 flex-shrink-0" />,
        ok: <Check className="h-3.5 w-3.5 text-emerald-400 mt-0.5 flex-shrink-0" />,
        split: <Scissors className="h-3.5 w-3.5 text-amber-400 mt-0.5 flex-shrink-0" />,
        lost: <X className="h-3.5 w-3.5 text-rose-400 mt-0.5 flex-shrink-0" />,
    };
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {QUESTIONS.map((q, i) => {
                const { icon, note } = status(i);
                const cls = `flex items-start gap-2 text-left text-xs rounded-lg px-2.5 py-1.5 border ${selected === i ? 'border-pink-500/60 bg-pink-500/10' : 'border-slate-700/50 bg-slate-800/40'}`;
                const body = (<>{ICONS[icon]}<span className="text-slate-300 min-w-0">{q.text}<span className="block text-slate-500">{note}</span></span></>);
                return onSelect
                    ? <button key={i} onClick={() => onSelect(i)} className={`${cls} hover:border-pink-500/40`}>{body}</button>
                    : <div key={i} className={cls}>{body}</div>;
            })}
        </div>
    );
}

const coverageStatus = (e) => (i) => {
    const r = e.rows[i];
    return r.home >= 0
        ? { icon: 'ok', note: `whole in chunk ${r.home + 1}` }
        : { icon: 'split', note: `split across chunks ${r.touched.map(k => k + 1).join(', ')}` };
};

function BlockScene({ step }) {
    const limit = step.part === 'limit';
    const chunks = useMemo(() => [{ start: 0, end: limit ? KEPT_WORDS : N }], [limit]);
    const status = (i) => {
        if (!limit) return { icon: 'ok', note: `answer: ${spanWords(i)} of the ${N} words sent` };
        if (SPANS[i].start >= KEPT_WORDS) return { icon: 'lost', note: 'answer in the part MiniLM never reads' };
        if (SPANS[i].end > KEPT_WORDS) return { icon: 'split', note: 'answer cut off mid-sentence' };
        return { icon: 'ok', note: 'inside the part MiniLM reads' };
    };
    return (
        <div className="space-y-4 w-full">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <ShapeTag names={['chunks', 'd']} shape={[1, DIMS]} />
                <span>{N} words · {DOC.sentences.length} sentences · {DOC.paragraphs.length} paragraphs{limit ? ` · ${PIECES_TOTAL} word pieces, MiniLM reads ${MAX_PIECES - 2}` : ''}</span>
            </div>
            <ArticleView chunks={chunks} cut={limit ? KEPT_WORDS : null} scrollTo={limit ? KEPT_WORDS : null} />
            <QuestionList status={status} />
        </div>
    );
}

function ChunkScene({ step, onOpen }) {
    const { ev, reveal, setting } = step;
    const [focus, setFocus] = useState(step.focus ?? -1);
    const none = useMemo(() => [], []);
    return (
        <div className="space-y-4 w-full">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-slate-400">
                <span className="text-sm font-semibold text-pink-200">{settingLabel(setting)}</span>
                {reveal ? (
                    <>
                        <ShapeTag names={['chunks', 'd']} shape={[ev.chunks.length, DIMS]} />
                        <span><span className="text-slate-200 font-semibold">{ev.covered}/{Q}</span> answers whole</span>
                        {setting.overlap > 0 && <span className="inline-flex items-center gap-1"><span className={`inline-block w-3 h-3 rounded-sm ${OVERLAP_TINT}`} />stored twice</span>}
                        <button onClick={() => onOpen(setting)} className="ml-auto inline-flex items-center gap-1 text-pink-300 hover:text-pink-200">
                            <ExternalLink className="h-3.5 w-3.5" />Try it in Explore
                        </button>
                    </>
                ) : <span>N = {N} words · chunks hidden until you answer</span>}
            </div>
            <ArticleView chunks={reveal ? ev.chunks : none} span={focus >= 0 ? SPANS[focus] : null} scrollTo={focus >= 0 ? SPANS[focus].start : null} />
            <QuestionList
                status={reveal ? coverageStatus(ev) : (i) => ({ icon: 'pending', note: `answer: ${spanWords(i)} words` })}
                selected={focus} onSelect={reveal ? setFocus : undefined} />
        </div>
    );
}

/** One retrieved chunk: its BM25 score, whether it holds the answer, its words with matches lit. */
function ChunkCard({ rank, id, score, chunk, qTerms, span }) {
    const has = covers(chunk, span);
    const words = DOC.words.slice(chunk.start, chunk.end);
    return (
        <div className={`rounded-lg border p-3 ${rank === 0 ? 'border-pink-500/40 bg-pink-500/5' : 'border-slate-700/50 bg-slate-800/30'}`}>
            <div className="flex flex-wrap items-center gap-2 text-xs mb-1.5">
                <span className="font-mono text-slate-500">#{rank + 1}</span>
                <span className="text-slate-200 font-semibold">chunk {id + 1}</span>
                <span className="font-mono text-pink-200">BM25 {f2(score)}</span>
                <span className="text-slate-500">{chunk.end - chunk.start} words</span>
                {span.start >= 0 && (
                    <span className={`ml-auto inline-flex items-center gap-1 ${has ? 'text-emerald-300' : 'text-slate-500'}`}>
                        {has ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}{has ? 'holds the whole answer' : 'no whole answer'}
                    </span>
                )}
            </div>
            <p className="text-xs leading-5 text-slate-400 max-h-32 overflow-y-auto break-words">
                {words.map((w, j) => {
                    const i = chunk.start + j;
                    const hit = terms(w).some(t => qTerms.has(t));
                    const inSpan = i >= span.start && i < span.end;
                    return <span key={i} className={`${hit ? 'text-pink-200 font-semibold' : ''} ${inSpan ? 'underline decoration-pink-400/70 underline-offset-2' : ''}`}>{w} </span>;
                })}
            </p>
        </div>
    );
}

function RetrievalScene({ ev, q }) {
    const qTerms = new Set(terms(QUESTIONS[q].text));
    const r = ev.rows[q];
    return (
        <div className="space-y-3 w-full">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span className="text-sm font-semibold text-pink-200">{settingLabel(ev)}</span>
                <span>BM25 over {ev.chunks.length} chunks · the answer is whole in chunk {r.home + 1}</span>
            </div>
            <p className="text-sm text-slate-200">&ldquo;{QUESTIONS[q].text}&rdquo;</p>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-slate-500">keywords</span>
                {[...qTerms].map(t => <span key={t} className="font-mono px-1.5 py-0.5 rounded bg-pink-500/15 text-pink-200">{t}</span>)}
            </div>
            <div className="space-y-2">
                {r.ranked.map((h, rank) => <ChunkCard key={h.id} rank={rank} id={h.id} score={h.score} chunk={ev.chunks[h.id]} qTerms={qTerms} span={SPANS[q]} />)}
            </div>
        </div>
    );
}

function TallyTable({ rows }) {
    return (
        <div className="w-full overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
                <thead>
                    <tr className="text-left text-slate-500 border-b border-slate-700/50">
                        <th className="py-2 pr-3 font-medium">Split</th>
                        <th className="py-2 px-2 font-medium text-right">Chunks</th>
                        <th className="py-2 px-2 font-medium text-right">Whole</th>
                        <th className="py-2 px-2 font-medium text-right">Top chunk answers</th>
                        <th className="py-2 pl-2 font-medium text-right">Words sent</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map(({ setting, ev }) => (
                        <tr key={settingLabel(setting)} className="border-b border-slate-800/80">
                            <td className="py-2 pr-3 text-slate-300">{settingLabel(setting)}</td>
                            <td className="py-2 px-2 text-right font-mono text-slate-300">{ev.chunks.length}</td>
                            <td className="py-2 px-2 text-right font-mono text-slate-300">{ev.covered}/{Q}</td>
                            <td className={`py-2 px-2 text-right font-mono font-semibold ${ev.answered === Q ? 'text-emerald-300' : 'text-slate-200'}`}>{ev.answered}/{Q}</td>
                            <td className="py-2 pl-2 text-right font-mono text-slate-300">{f1(ev.topWords)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <p className="text-xs text-slate-500 mt-2">&ldquo;Words sent&rdquo; is the average length of the top chunk — what a prompt would carry for one question.</p>
        </div>
    );
}

function SweepCharts({ sweep: sw, part }) {
    const series = (y) => sw.map(x => ({ name: STRATEGY_NAMES[x.strategy], color: SWEEP_COLORS[x.strategy], points: x.points.map(p => ({ x: p.size, y: y(p) })) }));
    const box = (on) => `rounded-xl border p-3 ${on ? 'border-pink-500/40 bg-pink-500/5' : 'border-slate-700/50 bg-slate-800/30'}`;
    return (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 w-full">
            <div className={box(part === 'small')}>
                <p className="text-xs text-slate-400 mb-2">Questions whose top chunk holds the whole answer (of {Q})</p>
                <LossChart series={series(p => p.answered)} yMin={0} yMax={Q} xLabel="chunk size (words)" format={v => `${v}`} ariaLabel="Answered questions against chunk size" />
            </div>
            <div className={box(part === 'big')}>
                <p className="text-xs text-slate-400 mb-2">Average words in the top chunk</p>
                <LossChart series={series(p => p.topWords)} yMin={0} xLabel="chunk size (words)" format={v => v.toFixed(0)} ariaLabel="Words in the retrieved chunk against chunk size" />
            </div>
        </div>
    );
}

function Recap() {
    const cards = [
        ['Encoders truncate', `MiniLM reads ${MAX_PIECES} word pieces. Anything longer loses its end without an error — here ${N - KEPT_WORDS} of ${N} words.`],
        ['Too small splits answers', 'A chunk shorter than the answer can only hold part of it. Below about 20 words almost nothing is answerable.'],
        ['Too large dilutes', 'Every answer is found, but it arrives inside hundreds of other words that the prompt has to carry.'],
        ['Overlap and boundaries', 'Overlap repairs answers at the cut points; sentence and paragraph splits avoid cutting mid-thought, but cannot join paragraphs.'],
    ];
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
            {cards.map(([t, b]) => (
                <div key={t} className="bg-slate-800/40 rounded-lg p-4 border border-slate-700/50">
                    <p className="text-sm font-semibold text-pink-300 mb-1">{t}</p>
                    <p className="text-xs text-slate-400 leading-relaxed">{b}</p>
                </div>
            ))}
        </div>
    );
}

function VisualizationPanel({ step, onOpen }) {
    if (!step) return null;
    if (step.kind === 'block') return <BlockScene step={step} />;
    if (step.kind === 'chunks') return <ChunkScene step={step} onOpen={onOpen} />;
    if (step.kind === 'retrieve') return <RetrievalScene ev={step.ev} q={step.q} />;
    if (step.kind === 'tally') return <TallyTable rows={step.rows} />;
    if (step.kind === 'sweep') return <SweepCharts sweep={step.sweep} part={step.part} />;
    return <Recap />;
}

/* ── explore ────────────────────────────────────────────── */

function Explore({ state, setState }) {
    const [broken, setBroken] = useState(null);   // the settings before "Shrink to 12 words"
    const { strategy, size, overlap, q, own } = state;
    const ev = useMemo(() => evaluate(strategy, size, overlap), [strategy, size, overlap]);
    const query = q < 0 ? own : QUESTIONS[q].text;
    const qTermList = useMemo(() => terms(query), [query]);
    const qTerms = useMemo(() => new Set(qTermList), [qTermList]);
    const ranked = useMemo(() => (qTermList.length ? bm25Search(ev.index, qTermList, 3) : []), [ev, qTermList]);
    const set = (patch) => setState(s => {
        const n = { ...s, ...patch };
        return { ...n, overlap: Math.min(n.overlap, Math.floor(n.size / 2)) };
    });
    const shrink = () => { setBroken({ strategy, size, overlap }); set({ size: 12, overlap: 0 }); };
    const repair = () => { if (broken) set(broken); setBroken(null); };
    const span = q >= 0 ? SPANS[q] : { start: -1, end: -1 };
    const stride = size - overlap;

    return (
        <div className="space-y-4">
            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                    <ModeTabs modes={[['fixed', 'Fixed size'], ['sentences', 'Sentences'], ['paragraphs', 'Paragraphs']]} mode={strategy} setMode={(m) => set({ strategy: m })} accent="pink" />
                    {broken ? (
                        <button onClick={repair} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700">
                            <RotateCcw className="h-4 w-4" />Repair
                        </button>
                    ) : (
                        <button onClick={shrink} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-200 border border-amber-500/30 hover:bg-amber-500/25">
                            <Minimize2 className="h-4 w-4" />Shrink to 12 words
                        </button>
                    )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <ParamSlider label="Chunk size S (words)" value={size} onChange={(v) => set({ size: v })} min={10} max={300} step={1} accent="pink" />
                    <ParamSlider label="Overlap O (words)" value={overlap} onChange={(v) => set({ overlap: v })} min={0} max={Math.floor(size / 2)} step={1} accent="pink" />
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1.5"><ShapeTag names={['chunks', 'd']} shape={[ev.chunks.length, DIMS]} /></span>
                    <span><span className="text-slate-200 font-semibold">{ev.covered}/{Q}</span> answers whole</span>
                    <span><span className="text-slate-200 font-semibold">{ev.answered}/{Q}</span> found by the top chunk</span>
                    <span>{ev.stored} words stored for {N}</span>
                    <span className={ev.overLimit ? 'text-rose-300' : ''}>longest chunk {ev.maxPieces} of {MAX_PIECES} pieces{ev.overLimit ? ` · ${ev.overLimit} cut off by MiniLM` : ''}</span>
                </div>
                <div className="text-slate-100 text-sm overflow-x-auto">
                    {strategy === 'fixed' ? (
                        <Tex block>{String.raw`\text{chunks} = ${size >= N ? '1' : String.raw`1 + \left\lceil \frac{${N} - ${size}}{${size} - ${overlap}} \right\rceil = 1 + \lceil ${f2((N - size) / stride)} \rceil`} = ${ev.chunks.length}`}</Tex>
                    ) : (
                        <Tex block>{String.raw`\text{${strategy === 'sentences' ? 'whole sentences' : 'paragraphs, then sentences'}}, \le ${size} \text{ words each} \;\Rightarrow\; ${ev.chunks.length} \text{ chunks}`}</Tex>
                    )}
                </div>
                {broken && (
                    <BreakNote>
                        At 12 words with no overlap only {ev.covered} of {Q} answers fit whole in a chunk — the answers average {f1(MEAN_ANSWER)} words — and the top chunk holds a whole answer for {ev.answered}. Each retrieved piece is precise, and precisely half an answer.
                    </BreakNote>
                )}
                <ArticleView chunks={ev.chunks} span={q >= 0 ? span : null} top={ranked.length ? ranked[0].id : -1} scrollTo={q >= 0 ? span.start : null} />
            </div>

            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                    <label className="text-xs text-slate-400" htmlFor="chunk-question">Question</label>
                    <select id="chunk-question" value={q} onChange={e => setState(s => ({ ...s, q: Number(e.target.value) }))}
                        className="min-w-0 max-w-full flex-1 bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-xs text-slate-100">
                        {QUESTIONS.map((x, i) => <option key={i} value={i}>{x.text}</option>)}
                        <option value={-1}>Your own question…</option>
                    </select>
                </div>
                {q < 0 && (
                    <input value={own} onChange={e => setState(s => ({ ...s, own: e.target.value.slice(0, 120) }))} placeholder="Ask something about the lighthouse"
                        className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-sm text-slate-100" />
                )}
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="text-slate-500">keywords</span>
                    {qTermList.length ? [...qTerms].map(t => <span key={t} className="font-mono px-1.5 py-0.5 rounded bg-pink-500/15 text-pink-200">{t}</span>) : <span className="text-slate-500">none yet — stop words are dropped</span>}
                </div>
                <div className="space-y-2">
                    {ranked.map((h, rank) => <ChunkCard key={h.id} rank={rank} id={h.id} score={h.score} chunk={ev.chunks[h.id]} qTerms={qTerms} span={span} />)}
                </div>
                <QuestionList status={coverageStatus(ev)} selected={q} onSelect={(i) => setState(s => ({ ...s, q: i }))} />
            </div>
        </div>
    );
}

export default function ChunkingPage() {
    const [mode, setMode] = useState('guided');
    const [explore, setExplore] = useState({ strategy: 'fixed', size: 60, overlap: 15, q: 5, own: '' });
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const stepHistory = useMemo(() => generateSteps(), []);
    const facts = useMemo(() => ({ small: evaluate('fixed', 15, 3), big: evaluate('fixed', 100, 25), whole: evaluate('fixed', N, 0) }), []);
    const play = useStepPlayback(stepHistory, 1900);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;
    const onOpen = (setting) => { setExplore(s => ({ ...s, ...setting })); setMode('explore'); play.setIsPlaying(false); };

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="RAG and Vector Search" sectionHref="/rag-and-vector-search" title="Chunking" accent="pink"
                buildsOn={[['Sentence Embeddings', '/rag-and-vector-search/sentence-embeddings'], ['Tokenization', '/language-models/tokenization']]}>
                Before anything is embedded, documents are cut into chunks. Cut an article by size, by sentence and by paragraph, with and without overlap, and count which questions each split can still answer.
            </PageHeader>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} accent="pink" />
                        <SourceChip kind="illustrative">Article written for this page · chunks and BM25 computed live</SourceChip>
                    </div>

                    {mode === 'explore' ? <Explore state={explore} setState={setExplore} /> : step && (
                        <>
                            <GuidedPlayer acts={ACTS} steps={stepHistory} play={play} predict={predict} accent="pink" minHeight="min-h-[460px]">
                                <VisualizationPanel key={play.current} step={step} onOpen={onOpen} />
                            </GuidedPlayer>
                            {predict.prompt && <PredictPrompt predict={predict} accent="pink" />}
                            <ExplanationBox text={step.explanation} predict={predict} accent="pink" />
                            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 text-slate-100 text-sm sm:text-base overflow-x-auto">
                                <Tex block>{formulaFor(step)}</Tex>
                            </div>
                        </>
                    )}

                    <InCode title="Fixed-size chunks with overlap, in Python" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">Three ways to cut</h2>
                        <div className="space-y-2 text-sm">
                            {[
                                ['Fixed size', 'Every S words, stride S − O. Simple and predictable; cuts mid-sentence.', [2, 3]],
                                ['Sentences', 'Whole sentences up to S words. No sentence is cut; overlap carries the last sentences over.', [4]],
                                ['Paragraphs', 'The author\'s own units, split by sentences when too long. Never crosses a paragraph break.', [5]],
                            ].map(([name, body, acts]) => {
                                const on = mode === 'guided' && step && acts.includes(step.act);
                                return (
                                    <div key={name} className={`rounded-lg border px-3 py-2 transition-colors ${on ? 'border-pink-500/50 bg-pink-500/10' : 'border-slate-700/50 bg-slate-800/30'}`}>
                                        <p className={`font-semibold ${on ? 'text-pink-200' : 'text-slate-200'}`}>{name}</p>
                                        <p className="text-xs text-slate-400 leading-relaxed">{body}</p>
                                    </div>
                                );
                            })}
                        </div>
                        <p className="text-xs text-slate-500 mt-3">Real systems usually count tokens rather than words and use a few hundred per chunk. The right size depends on the encoder&apos;s limit and on how long the answers in your documents are — measure it on your own questions, as the sweep does here.</p>
                    </div>

                    <Misconception claim="Smaller chunks are more precise, so they always retrieve better.">
                        <p>Measured on this article with a quarter-size overlap: 15-word chunks hold {facts.small.covered} of the {Q} answers whole, and the top chunk answers {facts.small.answered}. At 100 words, {facts.big.covered} and {facts.big.answered}. A chunk smaller than the answer is precise about half of it.</p>
                        <p>Too large costs something too: the whole article as one chunk answers all {facts.whole.answered}, but the answer is about {pct(MEAN_ANSWER / N)} of the {N} words it sends.</p>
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
