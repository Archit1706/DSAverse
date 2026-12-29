"use client";

import React, { useMemo, useState } from 'react';
import { Blend, SearchX, Calculator, Scale, BarChart3, ListChecks, Unplug, RotateCcw } from 'lucide-react';
import { loadRagData } from '@/lib/ml/embeddings';
import useLoaded from '@/lib/ml/useLoaded';
import {
    searchRuns, terms, buildBM25, bm25Search, bm25Score, rrf, recallAt, reciprocalRank, ndcgAt, DEPTH,
} from '@/lib/ml/retrieval';
import { rankedChoices } from '@/lib/ml/predictChoices';
import ShapeTag from '@/components/ml/ShapeTag';
import ParamSlider from '@/components/math/ParamSlider';
import RagPage, {
    SideCard, FormulaCard, ExploreCard, RankedList, GradeKey, StatTiles, RecapCards, NumberTable, QuestionSelect, BreakButton,
} from '@/components/ml/RagKit';
import { ModeTabs, Misconception, BreakNote } from '@/components/ml/GuidedPlayer';

/* ── what the page computes ───────────────────────────────
   Keyword search is BM25 (k1 = 1.2, b = 0.75) over the 202 page descriptions,
   with stop words dropped and plurals stemmed; semantic search is the dot
   product of MiniLM vectors; the hybrid is reciprocal rank fusion of the top
   30 of each. All three run here (lib/ml/retrieval's searchRuns), and the
   metrics average over the 28 graded questions. */

const RRF_K = 60;
const MISS_Q = 13;       // "threads waiting on each other forever": shares no matching word with the answer
const LUCKY_Q = 1;       // "cheapest way to connect every city with roads": one shared word is enough
const BM25_Q = 8;        // "area under a curve"
const ASK_TERM = 'curve';
const TERM_SLOTS = [1, 2, 3, 0];
/* Three pages found by both searches, with the winner in a different button
   from one question to the next. In the first and last the winner is
   neither the best keyword rank nor the best semantic rank of the three. */
const FUSE_ASKS = [
    { qi: 9, ids: [44, 149, 71] },
    { qi: 8, ids: [88, 93, 89] },
    { qi: 3, ids: [143, 145, 146] },
];

const ACTS = [
    { id: 1, label: 'Two blind spots', icon: SearchX },
    { id: 2, label: 'BM25 by hand', icon: Calculator },
    { id: 3, label: 'Head to head', icon: Scale },
    { id: 4, label: 'Fusion', icon: Blend },
    { id: 5, label: 'Measured', icon: BarChart3 },
    { id: 6, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
const f4 = (x) => x.toFixed(4);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const firstHit = (ids, grades) => { const i = ids.findIndex(d => grades.has(d)); return i < 0 ? null : i + 1; };
const rankText = (r) => (r === null || r === undefined ? '—' : `#${r}`);

/** One term's BM25 share, from the numbers shown on screen. */
const termScore = (idf, tf, len, avgdl, k1 = 1.2, b = 0.75) => (tf ? (idf * tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * len) / avgdl)) : 0);

/** Raw-score "fusion": BM25 plus cosine over each search's top 30. The deliberate break. */
function addRawScores(keyword, semantic) {
    const acc = new Map();
    keyword.slice(0, DEPTH).forEach(r => acc.set(r.id, r.score));
    semantic.slice(0, DEPTH).forEach(r => acc.set(r.id, (acc.get(r.id) ?? 0) + r.score));
    return [...acc].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score || a.id - b.id);
}

function score(rankings, grades) {
    return {
        recall: mean(rankings.map((r, i) => recallAt(r, grades[i], 5))),
        mrr: mean(rankings.map((r, i) => reciprocalRank(r, grades[i]))),
        ndcg: mean(rankings.map((r, i) => ndcgAt(r, grades[i], 5))),
    };
}

/** Wins, losses and ties of one system over another, by nDCG@5 per question. */
function compare(a, b, grades) {
    const out = { win: 0, loss: 0, tie: 0 };
    grades.forEach((g, i) => {
        const d = ndcgAt(a[i], g, 5) - ndcgAt(b[i], g, 5);
        if (d > 1e-9) out.win++; else if (d < -1e-9) out.loss++; else out.tie++;
    });
    return out;
}

function prepare(rag) {
    const runs = searchRuns(rag);
    const { grades } = runs;
    const raw = runs.keywordScored.map((k, i) => addRawScores(k, runs.semanticScored[i]));
    const rawIds = raw.map(l => l.map(r => r.id));
    return {
        runs,
        metrics: { keyword: score(runs.keyword, grades), semantic: score(runs.semantic, grades), hybrid: score(runs.hybrid, grades), raw: score(rawIds, grades) },
        semVsKey: compare(runs.semantic, runs.keyword, grades),
        hybVsSem: compare(runs.hybrid, runs.semantic, grades),
        hybVsKey: compare(runs.hybrid, runs.keyword, grades),
        firsts: rag.queries.map((q, i) => ({ qi: i, keyword: firstHit(runs.keyword[i], grades[i]), semantic: firstHit(runs.semantic[i], grades[i]), hybrid: firstHit(runs.hybrid[i], grades[i]) })),
        maxKeyword: Math.max(...runs.keywordScored.flat().map(r => r.score)),
        rawKeepsTop3: rawIds.filter((l, i) => l.slice(0, 3).join() === runs.keyword[i].slice(0, 3).join()).length,
    };
}

function generateSteps(rag, prep) {
    const steps = [];
    const s = (act, data, explanation) => steps.push({ act, actName: ACTS[act - 1].label, ...data, explanation: explanation.trim() });
    const { runs } = prep;
    const title = (id) => rag.docs[id].title;
    const q = (i) => `“${rag.queries[i].text}”`;
    const first = (i) => prep.firsts[i];
    const { bm25 } = runs;

    // Act 1
    const miss = first(MISS_Q), missTop = runs.keyword[MISS_Q][0];
    s(1, { kind: 'pair', qi: MISS_Q },
        `Ask for ${q(MISS_Q)}. The answer is ${title(runs.semantic[MISS_Q][miss.semantic - 1])}, whose description says neither thread nor forever, and has “wait” where the question has “waiting”: to this index, which only trims plurals, a different word. Keyword search returns only pages that share a word, ${title(missTop)} first, and ${miss.keyword === null ? 'never finds it' : `finds it at rank ${miss.keyword}`}. The embeddings put it at rank ${miss.semantic}.`);
    const lucky = first(LUCKY_Q), luckyTop = runs.keywordScored[LUCKY_Q][0];
    const luckyParts = bm25Score(bm25, runs.queryTerms[LUCKY_Q], luckyTop.id).parts.filter(p => p.tf);
    s(1, { kind: 'pair', qi: LUCKY_Q },
        `Now ${q(LUCKY_Q)}. Keyword search has ${title(luckyTop.id)} at rank ${lucky.keyword}, on the strength of ${luckyParts.length === 1 ? `one shared word, “${luckyParts[0].term}”` : `${luckyParts.length} shared words`}. The embeddings drift to shortest paths and network routing, and the first right page is at rank ${lucky.semantic}. Each method is blind where the other sees.`);

    // Act 2
    const table = runs.keywordScored[BM25_Q].slice(0, 5).map(r => r.id);
    const qt = runs.queryTerms[BM25_Q];
    s(2, { kind: 'bm25', docs: table, reveal: [], totals: false },
        `BM25 scores ${q(BM25_Q)} one word at a time. Stop words go, leaving ${qt.map(t => `“${t}”`).join(', ')}. A word's weight is its inverse document frequency: “under” appears in ${bm25.df.get('under')} of ${bm25.N} pages and weighs ${f2(bm25.idf('under'))}, “area” appears in ${bm25.df.get('area')} and weighs ${f2(bm25.idf('area'))}. Rare words decide.`);
    const asks = [table[0], table[1], table[2], table[4]];
    const done = [];
    const reveal = (id) => {
        const p = bm25Score(bm25, [ASK_TERM], id).parts[0];
        return `In ${title(id)}, “${ASK_TERM}” appears ${p.tf === 1 ? 'once' : `${p.tf} times`} in ${bm25.lens[id]} words and adds ${f2(p.score)}. `;
    };
    asks.forEach((id, i) => {
        const p = bm25Score(bm25, [ASK_TERM], id).parts[0];
        s(2, { kind: 'bm25', docs: table, reveal: [...done], ask: id, idf: p.idf, tf: p.tf, len: bm25.lens[id], avgdl: bm25.avgdl, slot: TERM_SLOTS[i], totals: false },
            `${i ? reveal(done[i - 1]) : ''}Next, ${title(id)}: “${ASK_TERM}” appears ${p.tf === 1 ? 'once' : `${p.tf} times`} in a description of ${bm25.lens[id]} words, against an average of ${f2(bm25.avgdl)}.`);
        done.push(id);
    });
    const three = bm25Score(bm25, [ASK_TERM], asks[2]).parts[0], one = bm25Score(bm25, [ASK_TERM], asks[0]).parts[0];
    s(2, { kind: 'bm25', docs: table, reveal: table, totals: true },
        `${reveal(asks[3])}Adding the words gives each page's score, and ${title(table[0])} wins because it has all three. Repeats saturate: “${ASK_TERM}” ${three.tf} times in ${title(asks[2])} earns ${f2(three.score)}, not ${three.tf} × ${f2(one.score)} = ${f2(three.tf * one.score)}.`);

    // Act 3
    const v = prep.semVsKey;
    s(3, { kind: 'firsts' },
        `All 28 questions, with the rank of the first relevant page in each list. By nDCG@5 the embeddings rank ${v.win} questions better, keyword search ${v.loss}, and ${v.tie} are level. Keyword search does not win on codes and acronyms here, but on plain phrasings such as ${q(LUCKY_Q)} and ${q(BM25_Q)}.`);
    s(3, { kind: 'pair', qi: 11 },
        `A common rule says embeddings fail on acronyms. Here both searches put the right page first for ${q(10)} and for ${q(11)}: MiniLM splits an unknown word into pieces and can still match them. What keyword search adds is certainty: every page it returns contains the term, while the embeddings always return all ${rag.docs.length} pages in some order.`);

    // Act 4
    s(4, { kind: 'scales' },
        `To combine the lists, adding the two scores is tempting and wrong. BM25 has no upper limit and reaches ${f2(prep.maxKeyword)} here; a cosine never passes 1. In the sum BM25 drowns the embeddings: the top 3 is exactly keyword search's top 3 on ${prep.rawKeepsTop3} of 28 questions.`);
    let prevFuse = null;
    const fuseText = (a) => {
        const items = a.ids.map(id => runs.fused[a.qi].find(r => r.id === id));
        const best = [...items].sort((x, y) => y.score - x.score)[0];
        return `${title(best.id)} came first of the three with 1/(60 + ${best.ranks[0]}) + 1/(60 + ${best.ranks[1]}) = ${f4(best.score)}. `;
    };
    FUSE_ASKS.forEach((a) => {
        const items = a.ids.map(id => { const r = runs.fused[a.qi].find(x => x.id === id); return { id, title: title(id), ranks: r.ranks, score: r.score }; });
        s(4, { kind: 'fuse', qi: a.qi, items, ask: true },
            `${prevFuse ? fuseText(prevFuse) : 'Reciprocal rank fusion throws the scores away and keeps the ranks: a page earns 1/(60 + rank) from each list that has it. '}Three pages found by both searches for ${q(a.qi)}: which does fusion rank highest?`);
        prevFuse = a;
    });
    s(4, { kind: 'fuse', qi: prevFuse.qi, items: steps[steps.length - 1].items, ask: false },
        `${fuseText(prevFuse)}With k = 60 the curve is so flat that agreement beats a single first place: last in both lists earns 2/90 = ${f4(2 / 90)}, more than the ${f4(1 / 61)} of a page that is first in one list and missing from the other's top ${DEPTH}.`);

    // Act 5
    const m = prep.metrics, h = prep.hybVsSem, hk = prep.hybVsKey;
    s(5, { kind: 'metrics' },
        `Averaged over the 28 questions, the hybrid clearly improves on keyword search (${hk.win} better, ${hk.loss} worse) but not on the embeddings: nDCG@5 is ${f3(m.hybrid.ndcg)} against ${f3(m.semantic.ndcg)}, with ${h.win} questions better and ${h.loss} worse. Its mean reciprocal rank is slightly higher, ${f3(m.hybrid.mrr)} against ${f3(m.semantic.mrr)}. Fusion averages two opinions, so a weak list pulls a strong one down.`);
    s(6, { kind: 'recap' },
        'Keyword search matches words and weighs rare ones; embeddings match meaning; reciprocal rank fusion combines any rankings without comparing their scores. None of the three wins every question. Next: reranking, where a slower model reads the best candidates properly.');
    return steps;
}

function predictFor(step, next) {
    if (!next) return null;
    if (step.kind === 'bm25' && step.ask !== undefined) {
        const answer = termScore(step.idf, step.tf, step.len, step.avgdl);
        const slips = [
            step.idf,                                                    // no tf at all
            step.tf * step.idf,                                          // no saturation
            (step.idf * step.tf) / (step.tf + 1.2 * (0.25 + (0.75 * step.len) / step.avgdl)),   // forgot k1 + 1
            termScore(step.idf, step.tf, step.avgdl, step.avgdl),        // no length correction
            termScore(step.idf, step.tf + 1, step.len, step.avgdl),
        ];
        const { options, correct } = rankedChoices(answer, slips, { slot: step.slot, step: 0.6, fmt: f2 });
        return {
            question: `“${ASK_TERM}” weighs ${f2(step.idf)}. How much does it add to this page's score, with tf = ${step.tf} and ${step.len} words?`,
            options, correct,
            because: `${f2(step.idf)} × ${step.tf} × 2.2 / (${step.tf} + 1.2 × (0.25 + 0.75 × ${step.len}/${f2(step.avgdl)})) = ${f2(answer)}.`,
        };
    }
    if (step.kind === 'fuse' && step.ask) {
        const fused = step.items.map(it => it.ranks.reduce((a, r) => a + 1 / (RRF_K + r), 0));
        const correct = fused.indexOf(Math.max(...fused));
        return {
            question: 'Which page has the highest fused score, Σ 1/(60 + rank)?',
            options: step.items.map(it => it.title),
            correct,
            because: step.items.map((it, i) => `${it.title}: 1/${60 + it.ranks[0]} + 1/${60 + it.ranks[1]} = ${f4(fused[i])}`).join('; ') + '. With k = 60 the smallest sum of ranks nearly always wins.',
        };
    }
    return null;
}

function formulaFor(step) {
    if (step.kind === 'bm25') {
        const last = step.reveal[step.reveal.length - 1];
        if (step.ask === undefined || last === undefined) return String.raw`\text{BM25}(q, d) = \sum_{t \in q} \text{idf}(t) \cdot \frac{\text{tf}\,(k_1 + 1)}{\text{tf} + k_1 (1 - b + b \cdot |d| / \text{avgdl})}, \quad k_1 = 1.2,\ b = 0.75`;
        return String.raw`\text{share} = ${f2(step.idf)} \cdot \frac{\text{tf} \cdot 2.2}{\text{tf} + 1.2\,(0.25 + 0.75 \cdot |d| / ${f2(step.avgdl)})}`;
    }
    if (step.kind === 'scales') return String.raw`\text{BM25} \in [0, \infty), \qquad \cos \in [-1, 1]`;
    if (step.kind === 'fuse') {
        if (step.ask) return String.raw`\text{RRF}(d) = \sum_{\text{lists}} \frac{1}{60 + \text{rank}(d)}`;
        const best = [...step.items].sort((a, b) => b.score - a.score)[0];
        return String.raw`\text{RRF} = \frac{1}{60 + ${best.ranks[0]}} + \frac{1}{60 + ${best.ranks[1]}} = ${f4(best.score)}`;
    }
    if (step.kind === 'pair') return String.raw`\text{keyword: } \sum_{t \in q \cap d} \text{idf}(t) \cdot \text{sat}(\text{tf}) \qquad \text{semantic: } q \cdot d = \cos\theta`;
    return '';
}

const quizQuestions = [
    {
        question: 'A page is 1st in the keyword list and missing from the semantic top 30. Another is 20th in both. With RRF and k = 60, which ranks higher?',
        options: ['The first page, because rank 1 dominates', 'They tie', 'It depends on the BM25 and cosine scores', 'The page that is 20th in both lists'],
        correct: 3,
        explanation: '1/61 = 0.0164 for the first page; 1/80 + 1/80 = 0.0250 for the second. With k = 60 agreement between lists beats one first place. The scores themselves are never used.',
    },
    {
        question: 'Why does BM25 give a rare word more weight than a common one?',
        options: [
            'Rare words are usually longer, and longer words carry more meaning',
            'Rare words are repeated more often inside the pages that use them',
            'It does not; every query word counts the same',
            'A word found in few pages tells those pages apart',
        ],
        correct: 3,
        explanation: 'idf(t) = ln(1 + (N − df + 0.5)/(df + 0.5)) grows as the number of pages containing t falls. Matching a rare word narrows the search; matching a common one barely does.',
    },
    {
        question: 'Why not simply add the BM25 score and the cosine similarity?',
        options: [
            'Addition is slower than taking reciprocals of the ranks',
            'Cosine similarity can be negative, which would cancel a BM25 score',
            'BM25 is unbounded, so it would swamp the cosine',
            'BM25 scores are integers',
        ],
        correct: 2,
        explanation: 'BM25 reaches over 21 on these pages while cosines stay below 1. The sum keeps keyword search\'s top 3 unchanged on 19 of 28 questions. Rank fusion avoids comparing the scales at all.',
    },
];

const codeExample = `import math
from collections import Counter
docs = {
    "Riemann Sums":   "area under a curve as a sum of thin rectangles".split(),
    "The Derivative": "slope of a curve at one point".split(),
    "Deadlock":       "processes that block each other and never finish".split(),
}
query = "area under curve".split()
N, avgdl = len(docs), sum(map(len, docs.values())) / len(docs)
df = Counter(t for d in docs.values() for t in set(d))
idf = lambda t: math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5))

def bm25(q, d, k1=1.2, b=0.75):
    tf = Counter(d)
    norm = k1 * (1 - b + b * len(d) / avgdl)
    return sum(idf(t) * tf[t] * (k1 + 1) / (tf[t] + norm) for t in q)

for name, d in docs.items():
    print(f"{name:15s} {bm25(query, d):.3f}")   # 2.248, 0.503, 0.000

def rrf(rankings, k=60):
    score = Counter()
    for ranking in rankings:
        for rank, doc in enumerate(ranking, start=1):
            score[doc] += 1 / (k + rank)
    return score.most_common()

print(rrf([["A", "B", "C"], ["C", "B", "D"]]))
# C 1/63 + 1/61 = 0.03227, B 2/62 = 0.03226, A 0.0164, D 0.0159`;

/* ── scenes ─────────────────────────────────────────────── */

const items = (rag, list, grades, fmt) => list.map(r => ({ id: r.id, title: rag.docs[r.id].title, score: fmt(r.score), grade: grades.get(r.id) }));

function PairScene({ rag, prep, qi }) {
    const { runs } = prep;
    return (
        <div className="space-y-3 w-full">
            <p className="text-sm text-slate-200">“{rag.queries[qi].text}”</p>
            <p className="text-xs text-slate-400">Keyword terms: {runs.queryTerms[qi].map(t => <code key={t} className="mx-0.5 px-1.5 py-0.5 rounded bg-slate-800 text-pink-200">{t}</code>)}</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <RankedList title={`Keyword (BM25), ${plural(runs.keyword[qi].length, 'page')} matched`} items={items(rag, runs.keywordScored[qi].slice(0, 7), runs.grades[qi], f2)} />
                <RankedList title="Semantic (cosine), all pages ranked" items={items(rag, runs.semanticScored[qi].slice(0, 7), runs.grades[qi], f3)} />
            </div>
            <GradeKey />
        </div>
    );
}

function Bm25Scene({ rag, prep, step }) {
    const { bm25, queryTerms } = prep.runs;
    const qt = queryTerms[BM25_Q];
    return (
        <div className="space-y-3 w-full">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <ShapeTag names={['pages', 'terms']} shape={[step.docs.length, qt.length]} /><span>tf and score share per word; average length {f2(bm25.avgdl)} words</span>
            </div>
            <NumberTable
                head={['Page', 'Words', ...qt.map(t => `${t} · idf ${f2(bm25.idf(t))}`), 'Score']}
                rows={step.docs.map(id => {
                    const { score: total, parts } = bm25Score(bm25, qt, id);
                    return {
                        key: id, on: id === step.ask,
                        cells: [rag.docs[id].title, bm25.lens[id],
                            ...parts.map(p => {
                                const show = p.term !== ASK_TERM || step.reveal.includes(id) || step.totals;
                                return <span key={p.term}><span className="text-slate-500">tf {p.tf} · </span>{show ? f2(p.score) : '?'}</span>;
                            }),
                            step.totals ? f2(total) : '…'],
                    };
                })} />
            <p className="text-[11px] text-slate-500">Each page is the title plus description this site publishes for it.</p>
        </div>
    );
}

function FirstsScene({ rag, prep }) {
    const better = (r) => {
        const a = r.keyword ?? Infinity, b = r.semantic ?? Infinity;
        return a < b ? 'keyword' : b < a ? 'semantic' : 'tie';
    };
    return (
        <div className="w-full space-y-2">
            <div className="max-h-[420px] overflow-y-auto pr-1">
                <NumberTable head={['Question', 'Keyword', 'Semantic', 'Hybrid']}
                    rows={prep.firsts.map(r => {
                        const w = better(r);
                        return {
                            key: r.qi,
                            cells: [rag.queries[r.qi].text,
                                <span key="k" className={w === 'keyword' ? 'text-emerald-300 font-semibold' : ''}>{rankText(r.keyword)}</span>,
                                <span key="s" className={w === 'semantic' ? 'text-emerald-300 font-semibold' : ''}>{rankText(r.semantic)}</span>,
                                rankText(r.hybrid)],
                        };
                    })} />
            </div>
            <p className="text-[11px] text-slate-500">Rank of the first relevant page; green marks the better of keyword and semantic; — means never found.</p>
        </div>
    );
}

function ScalesScene({ prep }) {
    const top = prep.maxKeyword;
    return (
        <div className="w-full space-y-4">
            {[['Largest BM25 score', top, 'bg-pink-400'], ['Largest possible cosine', 1, 'bg-sky-400']].map(([l, v, c]) => (
                <div key={l}>
                    <div className="flex justify-between text-xs text-slate-400 mb-1"><span>{l}</span><span className="font-mono">{f2(v)}</span></div>
                    <div className="h-4 bg-slate-800 rounded overflow-hidden"><div className={`h-full ${c}`} style={{ width: `${(100 * v) / top}%` }} /></div>
                </div>
            ))}
            <StatTiles tiles={[[`${prep.rawKeepsTop3}/28`, 'questions where the sum keeps keyword’s top 3'], [f3(prep.metrics.raw.ndcg), 'nDCG@5 adding raw scores'], [f3(prep.metrics.hybrid.ndcg), 'nDCG@5 fusing ranks']]} />
        </div>
    );
}

function FuseScene({ rag, step }) {
    return (
        <div className="w-full space-y-3">
            <p className="text-sm text-slate-200">“{rag.queries[step.qi].text}”</p>
            <NumberTable head={['Page', 'Keyword rank', 'Semantic rank', '1/(60 + r) + 1/(60 + r)']}
                rows={step.items.map(it => ({ key: it.id, cells: [it.title, it.ranks[0], it.ranks[1], step.ask ? '?' : f4(it.score)] }))} />
            <p className="text-[11px] text-slate-500">Three pages from the fused list; other pages lie between them.</p>
        </div>
    );
}

function MetricsScene({ prep }) {
    const rows = [['Keyword (BM25)', 'keyword'], ['Semantic (MiniLM)', 'semantic'], ['Hybrid (RRF, k = 60)', 'hybrid'], ['Raw scores added', 'raw']];
    const best = Math.max(...rows.map(([, k]) => prep.metrics[k].ndcg));
    return (
        <div className="w-full space-y-4">
            <NumberTable head={['Search', 'Recall@5', 'MRR', 'nDCG@5']}
                rows={rows.map(([l, k]) => ({ key: k, on: prep.metrics[k].ndcg === best, cells: [l, f3(prep.metrics[k].recall), f3(prep.metrics[k].mrr), f3(prep.metrics[k].ndcg)] }))} />
            <div className="space-y-1.5">
                {rows.map(([l, k]) => (
                    <div key={k} className="flex items-center gap-2 text-[11px] text-slate-400">
                        <span className="w-28 truncate">{l}</span>
                        <div className="flex-1 h-3 bg-slate-800 rounded overflow-hidden"><div className="h-full bg-pink-400" style={{ width: `${100 * prep.metrics[k].ndcg}%` }} /></div>
                    </div>
                ))}
            </div>
            <p className="text-[11px] text-slate-500">Bars: nDCG@5. The metrics are worked by hand in Evaluating Retrieval.</p>
        </div>
    );
}

function Recap({ prep }) {
    const m = prep.metrics;
    return <RecapCards cards={[
        ['Keyword search matches words', 'BM25 adds up idf × a saturating term count, corrected for length. A page with none of the words is invisible to it.'],
        ['Embeddings match meaning', `They rank every page, even when nothing fits, and won ${prep.semVsKey.win} of the 28 questions to keyword's ${prep.semVsKey.loss}.`],
        ['Fuse ranks, not scores', 'RRF adds 1/(60 + rank) from each list. Agreement between lists outweighs one first place.'],
        ['Hybrid is a hedge', `nDCG@5: keyword ${f3(m.keyword.ndcg)}, semantic ${f3(m.semantic.ndcg)}, hybrid ${f3(m.hybrid.ndcg)}. It rescues the weaker search; it need not beat the stronger one.`],
    ]} />;
}

function Scene({ step, rag, prep }) {
    if (step.kind === 'pair') return <PairScene rag={rag} prep={prep} qi={step.qi} />;
    if (step.kind === 'bm25') return <Bm25Scene rag={rag} prep={prep} step={step} />;
    if (step.kind === 'firsts') return <FirstsScene rag={rag} prep={prep} />;
    if (step.kind === 'scales') return <ScalesScene prep={prep} />;
    if (step.kind === 'fuse') return <FuseScene rag={rag} step={step} />;
    if (step.kind === 'metrics') return <MetricsScene prep={prep} />;
    return <Recap prep={prep} />;
}

/* ── explore ────────────────────────────────────────────── */

function Explore({ rag, prep, state, setState }) {
    const { tab, qi, text, k1, b, k, raw, picked } = state;
    const set = (patch) => setState(s => ({ ...s, ...patch }));
    const index = useMemo(() => buildBM25(prep.runs.docTerms, { k1, b }), [prep, k1, b]);
    const custom = tab === 'type';
    const qt = custom ? terms(text) : prep.runs.queryTerms[qi];
    const grades = custom ? new Map() : prep.runs.grades[qi];
    const keyword = bm25Search(index, qt).filter(r => r.score > 0);
    const semantic = prep.runs.semanticScored[qi];
    const hybrid = raw ? addRawScores(keyword, semantic) : rrf([keyword.slice(0, DEPTH).map(r => r.id), semantic.slice(0, DEPTH).map(r => r.id)], { k });
    const all = useMemo(() => {
        const kw = prep.runs.queryTerms.map(t => bm25Search(index, t).filter(r => r.score > 0));
        const hy = kw.map((l, i) => (raw ? addRawScores(l, prep.runs.semanticScored[i]) : rrf([l.slice(0, DEPTH).map(r => r.id), prep.runs.semantic[i].slice(0, DEPTH)], { k })).map(r => r.id));
        return { keyword: score(kw.map(l => l.map(r => r.id)), prep.runs.grades), hybrid: score(hy, prep.runs.grades) };
    }, [prep, index, raw, k]);
    const shown = picked !== null ? bm25Score(index, qt, picked) : null;
    const select = (id) => set({ picked: id });
    const topRow = hybrid[0];
    const fusedFormula = !custom && topRow && !raw
        ? String.raw`\text{RRF} = ${topRow.ranks.filter(r => r !== null).map(r => `\\frac{1}{${k} + ${r}}`).join(' + ')} = ${f4(topRow.score)}`
        : null;
    return (
        <div className="space-y-4">
            <ModeTabs modes={[['graded', 'Graded questions'], ['type', 'Type your own']]} mode={tab} setMode={(t) => set({ tab: t, picked: null })} accent="pink" />
            <ExploreCard>
                {custom ? (
                    <div className="space-y-2">
                        <label className="text-xs text-slate-400" htmlFor="kw-text">Search the 202 pages by keyword</label>
                        <input id="kw-text" value={text} maxLength={80} onChange={e => set({ text: e.target.value, picked: null })}
                            className="w-full bg-slate-800 border border-slate-700 rounded px-3 py-2 text-sm text-slate-100 focus:border-pink-500 outline-none" />
                        <p className="text-[11px] text-slate-500">Keyword search runs on anything you type. Semantic search needs the question&apos;s MiniLM vector, which was computed offline for the 28 graded questions only.</p>
                    </div>
                ) : (
                    <div className="flex flex-wrap items-center gap-3">
                        <div className="flex-1 min-w-[14rem]"><QuestionSelect rag={rag} value={qi} onChange={(v) => set({ qi: v, picked: null })} id="kw-question" /></div>
                        <BreakButton broken={raw} onBreak={() => set({ raw: true })} onRepair={() => set({ raw: false })} icon={Unplug} repairIcon={RotateCcw}>Add raw scores</BreakButton>
                    </div>
                )}
                <p className="text-xs text-slate-400">Terms: {qt.length ? [...new Set(qt)].map(t => <code key={t} className="mx-0.5 px-1.5 py-0.5 rounded bg-slate-800 text-pink-200">{t} · idf {f2(index.idf(t))}</code>) : 'none left after dropping stop words'}</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <ParamSlider label="k1, saturation" value={k1} onChange={(v) => set({ k1: v })} min={0} max={3} step={0.1} accent="pink" />
                    <ParamSlider label="b, length correction" value={b} onChange={(v) => set({ b: v })} min={0} max={1} step={0.05} accent="pink" />
                    {!custom && <ParamSlider label="RRF k" value={k} onChange={(v) => set({ k: v })} min={0} max={100} accent="pink" />}
                </div>
                {raw && !custom && (
                    <BreakNote>BM25 plus cosine, unscaled. nDCG@5 over the 28 questions is {f3(all.hybrid.ndcg)}; fusing ranks at the default settings gives {f3(prep.metrics.hybrid.ndcg)}. The combined list mostly repeats the keyword list.</BreakNote>
                )}
                <div className={`grid grid-cols-1 gap-4 ${custom ? '' : 'md:grid-cols-3'}`}>
                    <RankedList title="Keyword" items={items(rag, keyword.slice(0, custom ? 10 : 8), grades, f2)} onSelect={select} selected={picked} empty="No page contains any of these words." />
                    {!custom && <RankedList title="Semantic" items={items(rag, semantic.slice(0, 8), grades, f3)} onSelect={select} selected={picked} />}
                    {!custom && <RankedList title={raw ? 'Scores added' : 'Hybrid (RRF)'} items={items(rag, hybrid.slice(0, 8), grades, raw ? f2 : f4)} onSelect={select} selected={picked} />}
                </div>
                {!custom && <GradeKey />}
                {shown ? (
                    <div className="bg-slate-800/40 border border-slate-700/50 rounded-lg p-3 space-y-2">
                        <p className="text-xs text-slate-300">{rag.docs[picked].text}</p>
                        <NumberTable head={['Term', 'tf', 'idf', 'Adds']} rows={[...shown.parts.map(p => ({ key: p.term, cells: [p.term, p.tf, f2(p.idf), f2(p.score)] })), { key: 'total', on: true, cells: [`Total, ${index.lens[picked]} words`, '', '', f2(shown.score)] }]} />
                    </div>
                ) : <p className="text-xs text-slate-500">Click a page to see its keyword score word by word.</p>}
                {!custom && (
                    <StatTiles tiles={[[f3(all.keyword.ndcg), 'keyword nDCG@5, all 28'], [f3(prep.metrics.semantic.ndcg), 'semantic nDCG@5'], [f3(all.hybrid.ndcg), `${raw ? 'added' : 'hybrid'} nDCG@5`]]} />
                )}
            </ExploreCard>
            {fusedFormula && <FormulaCard>{fusedFormula}</FormulaCard>}
        </div>
    );
}

export default function KeywordVsSemanticSearchPage() {
    const { data, error, retry } = useLoaded(loadRagData);
    const [explore, setExplore] = useState({ tab: 'graded', qi: BM25_Q, text: 'sorted array search', k1: 1.2, b: 0.75, k: RRF_K, raw: false, picked: null });
    const prep = useMemo(() => (data ? prepare(data) : null), [data]);
    const steps = useMemo(() => (data && prep ? generateSteps(data, prep) : []), [data, prep]);
    const m = prep?.metrics;
    return (
        <RagPage
            title="Keyword vs Semantic Search"
            lede="BM25 matches the words you typed; embeddings match what you meant. Score a page by hand, see which questions each search answers, and fuse the two rankings into one."
            buildsOn={[['Sentence Embeddings', '/rag-and-vector-search/sentence-embeddings'], ['Similarity Metrics', '/rag-and-vector-search/similarity-metrics']]}
            source="202 real pages · 28 graded questions · every score computed here"
            acts={ACTS} steps={steps} predictFor={predictFor} formulaFor={formulaFor}
            renderStep={(step) => <Scene step={step} rag={data} prep={prep} />}
            explore={prep && <Explore rag={data} prep={prep} state={explore} setState={setExplore} />}
            load={{ ready: !!prep, error, retry }}
            code={{ title: 'BM25 and reciprocal rank fusion, in Python', source: codeExample }}
            quizQuestions={quizQuestions}
            sidebar={(
                <>
                    <SideCard title="Which search for which question?">
                        <ul className="text-sm text-slate-400 space-y-2 leading-relaxed">
                            <li><span className="text-pink-300">Keyword:</span> error codes, part numbers, names, quoted phrases. It needs no model and explains itself.</li>
                            <li><span className="text-pink-300">Semantic:</span> questions in the asker&apos;s own words, synonyms, other languages with a multilingual model.</li>
                            <li><span className="text-pink-300">Hybrid:</span> when you cannot tell which kind will arrive.</li>
                        </ul>
                    </SideCard>
                    <Misconception claim="Hybrid search always beats either search alone.">
                        <p>Measured on these 28 questions, it beats keyword search but not the embeddings: nDCG@5 is {m ? f3(m.hybrid.ndcg) : '0.678'} for the hybrid, {m ? f3(m.semantic.ndcg) : '0.695'} for embeddings alone and {m ? f3(m.keyword.ndcg) : '0.610'} for keywords alone.</p>
                        <p>Against the embeddings it improved {prep ? prep.hybVsSem.win : 3} questions and hurt {prep ? prep.hybVsSem.loss : 8}. Fusion protects you from one search failing; whether it raises the average depends on how good the weaker list is, so measure it on your data.</p>
                    </Misconception>
                </>
            )}
        />
    );
}
