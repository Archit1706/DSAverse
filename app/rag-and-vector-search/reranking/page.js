"use client";

import React, { useMemo, useState } from 'react';
import { Columns2, ListFilter, ArrowDownWideNarrow, BarChart3, SearchX, ListChecks, Eraser, RotateCcw } from 'lucide-react';
import { loadRagData } from '@/lib/ml/embeddings';
import useLoaded from '@/lib/ml/useLoaded';
import { searchRuns, recallAt, reciprocalRank, ndcgAt } from '@/lib/ml/retrieval';
import { rankedChoices } from '@/lib/ml/predictChoices';
import ShapeTag from '@/components/ml/ShapeTag';
import ParamSlider from '@/components/math/ParamSlider';
import RagPage, {
    SideCard, FormulaCard, ExploreCard, RankedList, GradeKey, StatTiles, RecapCards, NumberTable, QuestionSelect, BreakButton,
} from '@/components/ml/RagKit';
import { Misconception, BreakNote } from '@/components/ml/GuidedPlayer';

/* ── what the page computes ───────────────────────────────
   The candidates are the top 30 pages by MiniLM cosine for each of the 28
   graded questions. The cross-encoder (ms-marco-MiniLM-L-6-v2) read all 840
   question-page pairs offline; its scores ship with the corpus, and every
   re-ordering, rank and metric is computed here from them. */

const TOUR_Q = 14;       // "vectors that keep their direction when a matrix stretches space"
const HARM_Q = 13;       // "threads waiting on each other forever"
const POOL = 30;
const N_DOCS = 202;
/* Candidates (by position in the cosine list) whose landing rank the tour
   asks for, and the button the answer takes. Their true ranks are 4, 1, 7
   and 4, so neither "always first" nor "same place as before" works. */
const ASKS = { 4: 3, 8: 0, 10: 2, 11: 1 };
const SHOWN = 11;        // candidates inserted one by one before the rest go in together
const DEPTHS = [1, 3, 5, 10, 15, 20, 30];

const ACTS = [
    { id: 1, label: 'Two encoders', icon: Columns2 },
    { id: 2, label: 'Candidates', icon: ListFilter },
    { id: 3, label: 'Re-sort', icon: ArrowDownWideNarrow },
    { id: 4, label: 'Measured', icon: BarChart3 },
    { id: 5, label: 'Its limits', icon: SearchX },
    { id: 6, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const commas = (n) => n.toLocaleString('en-US');
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const byCross = (a, b) => b.cross - a.cross || a.doc - b.doc;
const firstHit = (ids, grades) => { const i = ids.findIndex(d => grades.has(d)); return i < 0 ? null : i + 1; };

/** Re-sort only the first `depth` candidates; the rest keep their cosine order. */
const rerankTop = (list, depth) => [...list.slice(0, depth).sort(byCross), ...list.slice(depth)];

function score(rankings, grades) {
    return {
        recall: mean(rankings.map((r, i) => recallAt(r, grades[i], 5))),
        mrr: mean(rankings.map((r, i) => reciprocalRank(r, grades[i]))),
        ndcg: mean(rankings.map((r, i) => ndcgAt(r, grades[i], 5))),
        top1: rankings.filter((r, i) => grades[i].has(r[0])).length,
    };
}

function prepare(rag) {
    const runs = searchRuns(rag);
    const { grades, candidates } = runs;
    const sweep = DEPTHS.map(depth => ({ depth, ...score(candidates.map(c => rerankTop(c, depth).map(r => r.doc)), grades) }));
    const before = score(candidates.map(c => c.map(r => r.doc)), grades);
    const after = sweep[sweep.length - 1];
    const perQ = rag.queries.map((q, i) => ({
        qi: i,
        before: ndcgAt(candidates[i].map(r => r.doc), grades[i], 5),
        after: ndcgAt(runs.reranked[i], grades[i], 5),
        firstBefore: firstHit(candidates[i].map(r => r.doc), grades[i]),
        firstAfter: firstHit(runs.reranked[i], grades[i]),
    }));
    const outside = grades.flatMap((g, i) => [...g.keys()].filter(d => !candidates[i].some(c => c.doc === d)).map(d => ({ qi: i, id: d, rank: runs.semantic[i].indexOf(d) + 1 })));
    const relevant = grades.reduce((n, g) => n + g.size, 0);
    // Does the top cross-encoder score say whether the top page is any good?
    const tops = runs.rerankedScored.map((l, i) => ({ score: l[0].cross, good: grades[i].has(l[0].doc) }));
    const pos = tops.filter(t => t.score >= 0), neg = tops.filter(t => t.score < 0);
    return {
        runs, sweep, before, after, perQ, outside, relevant,
        better: perQ.filter(p => p.after > p.before + 1e-9).length,
        worse: perQ.filter(p => p.after < p.before - 1e-9).length,
        confident: [pos.filter(t => t.good).length, pos.length], unsure: [neg.filter(t => t.good).length, neg.length],
    };
}

function generateSteps(rag, prep) {
    const steps = [];
    const s = (act, data, explanation) => steps.push({ act, actName: ACTS[act - 1].label, ...data, explanation: explanation.trim() });
    const { runs } = prep;
    const title = (id) => rag.docs[id].title;
    const list = runs.candidates[TOUR_Q];
    const answer = [...runs.grades[TOUR_Q].keys()][0];
    const answerPos = list.findIndex(r => r.doc === answer) + 1;
    const qText = (i) => `“${rag.queries[i].text}”`;

    s(1, { kind: 'encoders', which: 'bi' },
        `Search so far used a bi-encoder: it reads the question alone and each page alone, and compares two vectors. The ${N_DOCS} page vectors are computed once and stored, so a new question costs one pass through the model. The price is that the page was compressed into 384 numbers before anyone knew what would be asked.`);
    s(1, { kind: 'encoders', which: 'cross' },
        `A cross-encoder reads the question and one page together, so every word of one can attend to every word of the other, and outputs a single relevance score. Nothing can be stored in advance: every question-page pair needs its own pass, ${N_DOCS} per question to score this whole site and a million for a million passages.`);

    s(2, { kind: 'candidates' },
        `So do both. For ${qText(TOUR_Q)}, the fast search returns ${POOL} candidates by cosine. The page that answers it, ${title(answer)}, is only ${ordinal(answerPos)}: the cosines of the first ten lie within ${f3(list[0].bi - list[9].bi)} of each other. The cross-encoder now reads just these ${POOL} pairs instead of ${N_DOCS}.`);

    const orderAfter = (n) => list.slice(0, n).sort(byCross);
    const rankOf = (n) => orderAfter(n).findIndex(r => r.doc === list[n - 1].doc) + 1;
    s(3, { kind: 'insert', placed: 3, next: null },
        `Its scores are raw logits: higher is better, and negative means probably not relevant. The first three candidates have been sorted by score, with ${title(orderAfter(3)[0].doc)} at ${f2(orderAfter(3)[0].cross)} on top.`);
    for (let n = 4; n <= SHOWN; n++) {
        const c = list[n - 1];
        if (ASKS[n] !== undefined) {
            s(3, { kind: 'insert', placed: n - 1, next: n, slot: ASKS[n] },
                `Candidate ${n}, ${title(c.doc)}, scores ${f2(c.cross)}.`);
            s(3, { kind: 'insert', placed: n, next: null, just: n },
                `${title(c.doc)} goes in at ${ordinal(rankOf(n))}: ${rankOf(n) === 1 ? 'nothing so far scores higher' : rankOf(n) === n ? `all ${n - 1} before it score higher` : `${rankOf(n) - 1} of the ${n - 1} before it score higher`}. Its cosine rank, ${n}, plays no part.`);
        } else if (c.doc === answer) {
            s(3, { kind: 'insert', placed: n, next: null, just: n },
                `Candidate ${n} is the answer. ${title(c.doc)} scores ${f2(c.cross)}, the only positive score, and jumps from ${ordinal(n)} to ${ordinal(rankOf(n))}. The cosine search had to compress this page before seeing the question; this model read it with the question in view.`);
        } else if (n === 7) {
            s(3, { kind: 'insert', placed: 7, next: null, just: 7 },
                `Candidates 5 to 7 score ${[5, 6, 7].map(i => f2(list[i - 1].cross)).join(', ')} and settle in the lower half.`);
        }
    }
    s(3, { kind: 'insert', placed: POOL, next: null },
        `The other ${POOL - SHOWN} candidates score below ${f2(Math.ceil(Math.max(...list.slice(SHOWN).map(r => r.cross)) * 10) / 10)} and none reaches the top. The top 5 now goes to the language model, with the right page first instead of missing: at ${ordinal(answerPos)} it would have been cut.`);

    const b = prep.before, a = prep.after;
    s(4, { kind: 'perq' },
        `Over all 28 questions reranking improves nDCG@5 on ${prep.better} and worsens it on ${prep.worse}. The first relevant page moves up on average (MRR ${f3(b.mrr)} to ${f3(a.mrr)}) and a relevant page comes first on ${a.top1} questions instead of ${b.top1}, but recall@5 falls from ${f3(b.recall)} to ${f3(a.recall)}.`);
    const harm = prep.perQ[HARM_Q];
    s(4, { kind: 'harm' },
        `One it gets wrong: for ${qText(HARM_Q)} the first relevant page drops from ${ordinal(harm.firstBefore)} to ${ordinal(harm.firstAfter)}, and the four pages now in front all mention threads. The right page describes the idea without the word, and this model, trained on web search questions, scored the shared word higher.`);
    const bestDepth = [...prep.sweep].sort((x, y) => y.ndcg - x.ndcg)[0];
    s(4, { kind: 'sweep' },
        `How many candidates to rerank? One changes nothing. nDCG@5 is highest at ${bestDepth.depth} (${f3(bestDepth.ndcg)}) and is ${f3(a.ndcg)} at ${POOL}: a longer list holds more right pages, and more wrong ones that can fool the model. With 28 questions these gaps are small, so treat the peak as a hint, not a rule.`);

    s(5, { kind: 'outside' },
        `A reranker only re-orders. Of the ${prep.relevant} relevant pages across the 28 questions, ${prep.outside.length} were outside the top ${POOL}, and no score can bring them back. Retrieval decides what can be found; reranking decides what comes first.`);
    s(5, { kind: 'confidence' },
        `The score also hints at when to stop. When the best score is 0 or more, the top page was relevant on ${prep.confident[0]} of ${prep.confident[1]} questions; when it is negative, on ${prep.unsure[0]} of ${prep.unsure[1]}. A pipeline can use that to say “I could not find this”.`);
    s(6, { kind: 'recap' },
        'A bi-encoder compares two stored vectors and scales to millions; a cross-encoder reads both texts together and is too slow for more than a short list. Retrieve wide with the first, rerank narrow with the second. Next: context assembly, which turns the top pages into a prompt.');
    return steps.map(st => ({ ...st, list: st.kind === 'insert' ? list : undefined }));
}

function predictFor(step, next) {
    if (!next || step.kind !== 'insert' || !step.next) return null;
    const c = step.list[step.next - 1];
    const placed = step.list.slice(0, step.placed);
    const rank = placed.filter(r => r.cross > c.cross).length + 1;
    const inRange = (r) => r >= 1 && r <= step.placed + 1;
    const pool = [step.next, rank - 1, rank + 1, rank - 2, rank + 2, rank + 3, rank - 3].filter(inRange);
    const { options, correct } = rankedChoices(rank, pool, { slot: step.slot, fmt: ordinal });
    return {
        question: `This candidate scores ${f2(c.cross)}. At what rank does it enter the list?`,
        options, correct,
        because: `${rank === 1 ? 'No placed candidate scores' : rank === 2 ? 'One placed candidate scores' : `${rank - 1} placed candidates score`} higher than ${f2(c.cross)}, so it enters ${ordinal(rank)}.`,
    };
}

function formulaFor(step) {
    if (step.kind === 'encoders') {
        return step.which === 'bi'
            ? String.raw`s(q, d) = E(q) \cdot E(d), \qquad E(d) \in \mathbb{R}^{384} \text{ stored in advance}`
            : String.raw`s(q, d) = f\big([\text{CLS}]\ q\ [\text{SEP}]\ d\ [\text{SEP}]\big) \in \mathbb{R}`;
    }
    if (step.kind === 'candidates') return String.raw`\text{passes per question: } 1 + ${POOL} = ${1 + POOL} \quad \text{instead of} \quad ${N_DOCS}`;
    if (step.kind === 'insert' && step.next) {
        const c = step.list[step.next - 1];
        return String.raw`\text{rank} = 1 + \#\{\text{placed pages with score} > ${f2(c.cross)}\}`;
    }
    if (step.kind === 'insert') {
        const top = step.list.slice(0, step.placed).sort(byCross)[0];
        return String.raw`\max_{d \in \text{placed}} f(q, d) = ${f2(top.cross)}`;
    }
    return '';
}

const quizQuestions = [
    {
        question: 'Why not run the cross-encoder over every passage?',
        options: [
            'It needs a full model pass for every question-passage pair',
            'It cannot read texts as long as a passage in the corpus',
            'Its scores for different passages cannot be compared with each other',
            'It is less accurate than cosine similarity',
        ],
        correct: 0,
        explanation: 'A bi-encoder stores one vector per passage and embeds only the question. A cross-encoder\'s input includes the question, so a million passages mean a million passes for every new question. Reading 30 candidates means 30.',
    },
    {
        question: 'The right passage was not among the 30 candidates. What can the reranker do?',
        options: [
            'Find it by lowering its score threshold',
            'Nothing: it only re-orders what retrieval returned',
            'Search the index again with the cross-encoder',
            'Rebuild it from the other candidates',
        ],
        correct: 1,
        explanation: 'Reranking changes the order of the candidate list, never its contents. Missing passages have to be fixed in retrieval: more candidates, hybrid search or better chunks.',
    },
    {
        question: 'You retrieve 5 passages, rerank those 5 and send all 5 to the model. What happens to recall@5?',
        options: ['It rises', 'It falls', 'It stays the same', 'It depends on the scores'],
        correct: 2,
        explanation: 'The same 5 passages are in the top 5 whatever their order, so recall@5 cannot change; only rank-sensitive metrics such as MRR and nDCG can. To raise recall@5, rerank more candidates than you keep.',
    },
];

const codeExample = `# Two stages with sentence-transformers.
from sentence_transformers import CrossEncoder, SentenceTransformer

pages = [
    "Matrix as a Transformation. Drag the basis vectors and watch the grid follow.",
    "Eigenvectors and Eigenvalues. Find the directions a matrix only stretches.",
    "Bubble Sort. Swap neighbours until the array is sorted.",
]
query = "vectors that keep their direction when a matrix stretches space"

bi = SentenceTransformer("all-MiniLM-L6-v2")
page_vecs = bi.encode(pages, normalize_embeddings=True)      # once, offline
q = bi.encode(query, normalize_embeddings=True)              # one pass per question
candidates = (page_vecs @ q).argsort()[::-1][:30]

cross = CrossEncoder("cross-encoder/ms-marco-MiniLM-L-6-v2")
scores = cross.predict([(query, pages[i]) for i in candidates])   # one pass per pair
best = [candidates[j] for j in scores.argsort()[::-1]][:5]
for i in best:
    print(pages[i].split(".")[0])
# Eigenvectors and Eigenvalues   score  2.70
# Matrix as a Transformation             -2.45
# Bubble Sort                           -11.23`;

/* ── scenes ─────────────────────────────────────────────── */

const Box = ({ children, tone = 'slate' }) => (
    <div className={`rounded-lg border px-3 py-2 text-xs text-center ${tone === 'pink' ? 'bg-pink-500/15 border-pink-500/40 text-pink-100' : 'bg-slate-800/60 border-slate-700 text-slate-300'}`}>{children}</div>
);

function EncoderScene({ which }) {
    const bi = which === 'bi';
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
            <div className={`rounded-xl border p-4 space-y-2 transition-opacity ${bi ? 'border-pink-500/40' : 'border-slate-800 opacity-50'}`}>
                <p className="text-sm font-semibold text-slate-200">Bi-encoder</p>
                <div className="grid grid-cols-2 gap-2">
                    <Box>question</Box><Box>page</Box>
                    <Box tone="pink">encoder</Box><Box tone="pink">same encoder</Box>
                    <div className="text-center"><ShapeTag names={['d']} shape={[384]} /></div><div className="text-center"><ShapeTag names={['d']} shape={[384]} /></div>
                </div>
                <Box>dot product → cosine</Box>
                <p className="text-[11px] text-slate-500">Page vectors stored in advance. One pass per question.</p>
            </div>
            <div className={`rounded-xl border p-4 space-y-2 transition-opacity ${bi ? 'border-slate-800 opacity-50' : 'border-pink-500/40'}`}>
                <p className="text-sm font-semibold text-slate-200">Cross-encoder</p>
                <Box>[CLS] question [SEP] page [SEP]</Box>
                <Box tone="pink">one encoder: every token attends to every other, across both texts</Box>
                <div className="text-center"><ShapeTag shape={[1]} label="score" /></div>
                <p className="text-[11px] text-slate-500">One pass per question-page pair. Nothing to store.</p>
            </div>
        </div>
    );
}

function CandidateScene({ rag, prep }) {
    const list = prep.runs.candidates[TOUR_Q], g = prep.runs.grades[TOUR_Q];
    return (
        <div className="w-full space-y-3">
            <p className="text-sm text-slate-200">“{rag.queries[TOUR_Q].text}”</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <RankedList title={`Top ${POOL} by cosine, 1 to 10`} items={list.slice(0, 10).map(r => ({ id: r.doc, title: rag.docs[r.doc].title, score: f3(r.bi), grade: g.get(r.doc), tone: g.has(r.doc) ? 'on' : null }))} />
                <RankedList title="11 to 20 (10 more below)" start={11} items={list.slice(10, 20).map(r => ({ id: r.doc, title: rag.docs[r.doc].title, score: f3(r.bi), grade: g.get(r.doc) }))} />
            </div>
            <GradeKey />
        </div>
    );
}

function InsertScene({ rag, prep, step }) {
    const g = prep.runs.grades[TOUR_Q];
    const placed = step.list.slice(0, step.placed).map((r, i) => ({ ...r, from: i + 1 })).sort(byCross);
    const nxt = step.next ? step.list[step.next - 1] : null;
    const waiting = step.list.slice(step.next ?? step.placed, (step.next ?? step.placed) + 4);
    return (
        <div className="grid grid-cols-1 md:grid-cols-5 gap-4 w-full items-start">
            <div className="md:col-span-3">
                <RankedList title="Sorted by cross-encoder score" items={placed.slice(0, 11).map(r => ({
                    id: r.doc, title: rag.docs[r.doc].title, score: f2(r.cross), grade: g.get(r.doc), note: `was ${r.from}`, tone: step.just === r.from ? 'on' : null,
                }))} />
                {placed.length > 11 && <p className="text-[11px] text-slate-500 mt-1">…and {placed.length - 11} more below.</p>}
            </div>
            <div className="md:col-span-2 space-y-3">
                {nxt && (
                    <div className="bg-yellow-400/10 border border-yellow-400/40 rounded-lg p-3 text-xs">
                        <p className="text-yellow-200 mb-1">Candidate {step.next}</p>
                        <p className="text-slate-200">{rag.docs[nxt.doc].title}</p>
                        <p className="font-mono text-lg text-yellow-200">{f2(nxt.cross)}</p>
                    </div>
                )}
                {waiting.length > 0 && <RankedList title="Waiting, in cosine order" start={(step.next ?? step.placed) + 1} items={waiting.map(r => ({ id: r.doc, title: rag.docs[r.doc].title, score: '?', tone: 'dim' }))} />}
            </div>
        </div>
    );
}

function PerQuestionScene({ rag, prep }) {
    const rows = [...prep.perQ].filter(p => Math.abs(p.after - p.before) > 1e-9).sort((a, b) => (b.after - b.before) - (a.after - a.before));
    return (
        <div className="w-full space-y-3">
            <StatTiles tiles={[[prep.better, 'questions better'], [prep.worse, 'worse'], [28 - prep.better - prep.worse, 'unchanged'], [`${prep.before.top1} → ${prep.after.top1}`, 'right page first']]} />
            <NumberTable head={['Question', 'Before', 'After', 'Change']} rows={rows.map(p => ({
                key: p.qi,
                cells: [rag.queries[p.qi].text, f3(p.before), f3(p.after), <span key="d" className={p.after > p.before ? 'text-emerald-300' : 'text-rose-300'}>{p.after > p.before ? '+' : '−'}{f3(Math.abs(p.after - p.before))}</span>],
            }))} />
            <p className="text-[11px] text-slate-500">nDCG@5 for the questions whose score changed.</p>
        </div>
    );
}

function BeforeAfter({ rag, prep, qi, list, order, n = 8 }) {
    const g = prep.runs.grades[qi];
    const pos = new Map(list.map((r, i) => [r.doc, i + 1]));
    return (
        <div className="space-y-2">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <RankedList title="By cosine" items={list.slice(0, n).map(r => ({ id: r.doc, title: rag.docs[r.doc].title, score: f3(r.bi), grade: g.get(r.doc) }))} />
                <RankedList title="After reranking" items={order.slice(0, n).map((r, i) => {
                    const d = pos.get(r.doc) - (i + 1);
                    return { id: r.doc, title: rag.docs[r.doc].title, score: f2(r.cross), grade: g.get(r.doc), note: d === 0 ? '=' : d > 0 ? `↑${d}` : `↓${-d}` };
                })} />
            </div>
            <GradeKey />
        </div>
    );
}

function SweepScene({ prep }) {
    const best = Math.max(...prep.sweep.map(r => r.ndcg));
    return (
        <div className="w-full space-y-3">
            <NumberTable head={['Candidates reranked', 'Model passes', 'Recall@5', 'MRR', 'nDCG@5']}
                rows={prep.sweep.map(r => ({ key: r.depth, on: r.ndcg === best, cells: [r.depth, r.depth, f3(r.recall), f3(r.mrr), f3(r.ndcg)] }))} />
            <div className="space-y-1">
                {prep.sweep.map(r => (
                    <div key={r.depth} className="flex items-center gap-2 text-[11px]"><span className="w-6 text-right font-mono text-slate-500">{r.depth}</span>
                        <div className="flex-1 h-3 bg-slate-800 rounded overflow-hidden"><div className="h-full bg-pink-400" style={{ width: `${100 * r.ndcg}%` }} /></div></div>
                ))}
            </div>
            <p className="text-[11px] text-slate-500">Averages over 28 questions. Bars: nDCG@5. Pages past the reranked ones keep their cosine order.</p>
        </div>
    );
}

function Scene({ step, rag, prep }) {
    const k = step.kind;
    if (k === 'encoders') return <EncoderScene which={step.which} />;
    if (k === 'candidates') return <CandidateScene rag={rag} prep={prep} />;
    if (k === 'insert') return <InsertScene rag={rag} prep={prep} step={step} />;
    if (k === 'perq') return <PerQuestionScene rag={rag} prep={prep} />;
    if (k === 'harm') return <div className="w-full space-y-3"><p className="text-sm text-slate-200">“{rag.queries[HARM_Q].text}”</p><BeforeAfter rag={rag} prep={prep} qi={HARM_Q} list={prep.runs.candidates[HARM_Q]} order={prep.runs.rerankedScored[HARM_Q]} n={10} /></div>;
    if (k === 'sweep') return <SweepScene prep={prep} />;
    if (k === 'outside') {
        return (
            <div className="w-full space-y-3">
                <StatTiles tiles={[[prep.relevant, 'relevant pages over 28 questions'], [prep.relevant - prep.outside.length, `inside the top ${POOL}`], [prep.outside.length, 'out of reach']]} />
                <NumberTable head={['Relevant page out of reach', 'Cosine rank']} rows={prep.outside.map(o => ({ key: `${o.qi}-${o.id}`, cells: [<span key="t">{rag.docs[o.id].title} <span className="text-slate-500">for “{rag.queries[o.qi].text}”</span></span>, o.rank] }))} />
            </div>
        );
    }
    if (k === 'confidence') {
        return <div className="w-full"><StatTiles tiles={[[`${prep.confident[0]}/${prep.confident[1]}`, 'top page relevant when its score is 0 or more'], [`${prep.unsure[0]}/${prep.unsure[1]}`, 'top page relevant when its score is negative']]} /></div>;
    }
    return <RecapCards cards={[
        ['Two readings', 'A bi-encoder reads the texts apart and stores the page side. A cross-encoder reads them together and stores nothing.'],
        ['Wide, then narrow', `Retrieve ${POOL} candidates cheaply, spend ${POOL} model passes on them, keep the top 5.`],
        ['Better on average, not always', `MRR rose from ${f3(prep.before.mrr)} to ${f3(prep.after.mrr)} here; ${prep.better} questions improved and ${prep.worse} got worse.`],
        ['It cannot add pages', `${prep.outside.length} of ${prep.relevant} relevant pages never reached it. Fix those in retrieval.`],
    ]} />;
}

/* ── explore ────────────────────────────────────────────── */

function Explore({ rag, prep, state, setState }) {
    const { qi, depth, removed } = state;
    const set = (patch) => setState(s => ({ ...s, ...patch }));
    const g = prep.runs.grades[qi];
    const full = prep.runs.candidates[qi];
    const list = removed ? full.filter(r => !g.has(r.doc)) : full;
    const order = rerankTop(list, depth);
    const all = useMemo(() => score(prep.runs.candidates.map(c => rerankTop(c, depth).map(r => r.doc)), prep.runs.grades), [prep, depth]);
    const ids = order.map(r => r.doc);
    const top = order[0];
    return (
        <div className="space-y-4">
            <ExploreCard>
                <div className="flex flex-wrap items-center gap-3">
                    <div className="flex-1 min-w-[14rem]"><QuestionSelect rag={rag} value={qi} onChange={(v) => set({ qi: v })} id="rr-question" /></div>
                    <BreakButton broken={removed} onBreak={() => set({ removed: true })} onRepair={() => set({ removed: false })} icon={Eraser} repairIcon={RotateCcw}>Lose the right pages</BreakButton>
                </div>
                <ParamSlider label="Candidates to rerank" value={depth} onChange={(v) => set({ depth: v })} min={1} max={POOL} accent="pink" />
                {removed && (
                    <BreakNote>Retrieval missed every relevant page, so {list.length} wrong candidates are left. The reranker still puts one first: {rag.docs[top.doc].title}, at {f2(top.cross)}{top.cross < 0 ? '. The negative score is the only sign that something is wrong.' : ', a positive score for a page graded not relevant.'}</BreakNote>
                )}
                <BeforeAfter rag={rag} prep={prep} qi={qi} list={list} order={order} n={10} />
                <StatTiles tiles={[[f3(ndcgAt(ids, g, 5)), 'nDCG@5, this question'], [firstHit(ids, g) ?? '—', 'rank of first relevant page'], [f3(all.ndcg), `mean nDCG@5 at ${depth}, all 28`], [commas(depth * 28), 'model passes, all 28']]} />
            </ExploreCard>
            <FormulaCard>{String.raw`\text{order: } \underbrace{\text{top } ${Math.min(depth, list.length)} \text{ by } f(q, d)}_{${Math.min(depth, list.length)} \text{ passes}} \text{ then the rest by cosine}, \qquad f(q, d_1) = ${f2(top.cross)}`}</FormulaCard>
        </div>
    );
}

export default function RerankingPage() {
    const { data, error, retry } = useLoaded(loadRagData);
    const [explore, setExplore] = useState({ qi: TOUR_Q, depth: POOL, removed: false });
    const prep = useMemo(() => (data ? prepare(data) : null), [data]);
    const steps = useMemo(() => (data && prep ? generateSteps(data, prep) : []), [data, prep]);
    return (
        <RagPage
            title="Reranking"
            lede="Fast search finds 30 plausible pages. A cross-encoder then reads the question and each page together and sorts them again, so the best ones reach the top 5."
            buildsOn={[['Keyword vs Semantic Search', '/rag-and-vector-search/keyword-vs-semantic-search'], ['Self-Attention', '/transformers/self-attention']]}
            source="real MiniLM and cross-encoder scores for 840 pairs · every order computed here"
            acts={ACTS} steps={steps} predictFor={predictFor} formulaFor={formulaFor}
            renderStep={(step) => <Scene step={step} rag={data} prep={prep} />}
            explore={prep && <Explore rag={data} prep={prep} state={explore} setState={setExplore} />}
            load={{ ready: !!prep, error, retry }}
            code={{ title: 'Retrieve, then rerank, in Python', source: codeExample }}
            quizQuestions={quizQuestions}
            sidebar={(
                <>
                    <SideCard title="The two models here">
                        <ul className="text-sm text-slate-400 space-y-2 leading-relaxed">
                            <li><code className="text-pink-300">all-MiniLM-L6-v2</code> gives each text a 384-number vector.</li>
                            <li><code className="text-pink-300">ms-marco-MiniLM-L-6-v2</code> has the same number of layers but was trained to score question-passage pairs from web search.</li>
                        </ul>
                        <p className="text-xs text-slate-500 mt-3">Both ran offline; the browser downloads their outputs, not the models.</p>
                    </SideCard>
                    <Misconception claim="A reranker fixes bad retrieval.">
                        <p>It can only re-order what it is given. {prep ? prep.outside.length : 5} of the {prep ? prep.relevant : 60} relevant pages were outside the top {POOL}, so no reranker could return them.</p>
                        <p>Nor is it always right about the rest: nDCG@5 rose on {prep ? prep.better : 6} questions and fell on {prep ? prep.worse : 8}, for a mean of {prep ? f3(prep.before.ndcg) : '0.695'} before and {prep ? f3(prep.after.ndcg) : '0.704'} after.</p>
                    </Misconception>
                </>
            )}
        />
    );
}
