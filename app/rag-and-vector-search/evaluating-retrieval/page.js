"use client";

import React, { useMemo, useState } from 'react';
import { ClipboardCheck, Percent, Medal, TrendingDown, Trophy, Dices, ListChecks, Users, RotateCcw, ArrowUp, ArrowDown, Shuffle } from 'lucide-react';
import { loadRagData } from '@/lib/ml/embeddings';
import useLoaded from '@/lib/ml/useLoaded';
import { searchRuns, precisionAt, recallAt, reciprocalRank, dcgAt, ndcgAt } from '@/lib/ml/retrieval';
import { rankedChoices } from '@/lib/ml/predictChoices';
import { createRng, randomSeed } from '@/lib/random';
import ParamSlider from '@/components/math/ParamSlider';
import RagPage, {
    SideCard, FormulaCard, ExploreCard, RankedList, GradeKey, StatTiles, RecapCards, NumberTable, QuestionSelect, BreakButton,
} from '@/components/ml/RagKit';
import { ModeTabs, Misconception, BreakNote } from '@/components/ml/GuidedPlayer';

/* ── what the page computes ───────────────────────────────
   The corpus ships 28 questions with graded answers: 2 answers the
   question, 1 is related, anything else counts 0. The metrics are
   lib/ml/retrieval's; nDCG uses linear gain, grade / log₂(rank + 1). The
   bootstrap resamples the 28 questions with a seeded generator. */

const TOUR_Q = 8;                // "area under a curve": four relevant pages
const K = 5;
const SYSTEMS = [['keyword', 'Keyword (BM25)'], ['semantic', 'Semantic (MiniLM)'], ['hybrid', 'Hybrid (RRF)'], ['reranked', 'Reranked']];
const METRICS = [['precision', 'Precision'], ['recall', 'Recall'], ['mrr', 'MRR'], ['ndcg', 'nDCG']];
const BOOT_SEED = 7;
const BOOT_N = 10000;
const SMALL = 5;                 // questions in the "judge on a handful" break
/* The tour asks each metric for one ranking of the tour question; `slot` is
   the button the answer takes. */
const ASKS = [
    { metric: 'precision', system: 'semantic', slot: 1 },
    { metric: 'recall', system: 'semantic', slot: 3 },
    { metric: 'rr', system: 'semantic', slot: 0 },
    { metric: 'rr', system: 'hybrid', slot: 2 },
    { metric: 'dcg', system: 'semantic', slot: 3 },
    { metric: 'dcg', system: 'keyword', slot: 1 },
];

const ACTS = [
    { id: 1, label: 'Judgements', icon: ClipboardCheck },
    { id: 2, label: 'Precision and recall', icon: Percent },
    { id: 3, label: 'MRR', icon: Medal },
    { id: 4, label: 'nDCG', icon: TrendingDown },
    { id: 5, label: 'Four systems', icon: Trophy },
    { id: 6, label: 'Is it real?', icon: Dices },
    { id: 7, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
const signed = (x) => `${x < 0 ? '−' : '+'}${f3(Math.abs(x))}`;
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const nameOf = (key) => SYSTEMS.find(([k]) => k === key)[1];
const pct = (x) => `${Math.round(100 * x)}%`;

/** Every metric of one ranking. */
const metricsOf = (ids, grades, k) => ({ precision: precisionAt(ids, grades, k), recall: recallAt(ids, grades, k), mrr: reciprocalRank(ids, grades), ndcg: ndcgAt(ids, grades, k) });

/** Per-question metrics for each system at one k. */
const perQuestion = (runs, k) => Object.fromEntries(SYSTEMS.map(([key]) => [key, runs[key].map((ids, i) => metricsOf(ids, runs.grades[i], k))]));
const averages = (per, subset) => Object.fromEntries(SYSTEMS.map(([key]) => [key, Object.fromEntries(METRICS.map(([m]) => [m, mean((subset ? subset.map(i => per[key][i]) : per[key]).map(r => r[m]))]))]));

/** Resample the questions with replacement; returns the sorted mean differences a − b. */
function bootstrap(diffs, seed, n = BOOT_N) {
    const rng = createRng(seed);
    const out = [];
    for (let r = 0; r < n; r++) {
        let s = 0;
        for (let i = 0; i < diffs.length; i++) s += diffs[rng.int(0, diffs.length - 1)];
        out.push(s / diffs.length);
    }
    out.sort((a, b) => a - b);
    return { values: out, lo: out[Math.floor(0.025 * n)], hi: out[Math.ceil(0.975 * n) - 1], above: out.filter(x => x > 0).length / n };
}

const diffsOf = (per, a, b, metric = 'ndcg') => per[a].map((r, i) => r[metric] - per[b][i][metric]);
const pickSmall = (seed, n = SMALL) => createRng(seed).shuffle(Array.from({ length: 28 }, (_, i) => i)).slice(0, n).sort((a, b) => a - b);
const bestBy = (avg, metric) => SYSTEMS.map(([k]) => k).reduce((a, b) => (avg[b][metric] > avg[a][metric] + 1e-12 ? b : a));

function prepare(rag) {
    const runs = searchRuns(rag);
    const per = perQuestion(runs, K);
    const avg = averages(per);
    const boot = {
        rerank: { ...bootstrap(diffsOf(per, 'reranked', 'semantic'), BOOT_SEED), mean: mean(diffsOf(per, 'reranked', 'semantic')) },
        keyword: { ...bootstrap(diffsOf(per, 'semantic', 'keyword'), BOOT_SEED), mean: mean(diffsOf(per, 'semantic', 'keyword')) },
    };
    // How often would five random questions crown a different system than all 28?
    const winner = bestBy(avg, 'ndcg');
    let differ = 0;
    const trials = 1000;
    for (let t = 1; t <= trials; t++) if (bestBy(averages(per, pickSmall(t)), 'ndcg') !== winner) differ++;
    return { runs, per, avg, boot, winner, flip: differ / trials, relevant: runs.grades.reduce((n, g) => n + g.size, 0) };
}

function gradesOfTop(runs, qi, system, k = K) {
    return runs[system][qi].slice(0, k).map(d => runs.grades[qi].get(d) ?? 0);
}

function generateSteps(rag, prep) {
    const steps = [];
    const s = (act, data, explanation) => steps.push({ act, actName: ACTS[act - 1].label, ...data, explanation: explanation.trim() });
    const { runs, avg, boot } = prep;
    const g = runs.grades[TOUR_Q];
    const all = [...g.values()];
    const ideal = [...all].sort((a, b) => b - a);
    const top = (sys) => gradesOfTop(runs, TOUR_Q, sys);
    const view = (sys) => ({ system: sys, grades: top(sys), total: g.size, ideal });

    s(1, { kind: 'grades' },
        `To score a search you need to know the right answers first. Each of the 28 test questions comes with grades: 2 if a page answers it, 1 if it is related. For “${rag.queries[TOUR_Q].text}” ${g.size} pages count: ${all.filter(x => x === 2).length} with grade 2 and ${all.filter(x => x === 1).length} with grade 1. All other pages count as 0.`);

    const values = {
        precision: (sys) => precisionAt(runs[sys][TOUR_Q], g, K),
        recall: (sys) => recallAt(runs[sys][TOUR_Q], g, K),
        rr: (sys) => reciprocalRank(runs[sys][TOUR_Q], g),
        dcg: (sys) => dcgAt(runs[sys][TOUR_Q], g, K),
    };
    const ask = (act, i, text) => {
        const a = ASKS[i];
        s(act, { kind: 'metric', metric: a.metric, ask: true, slot: a.slot, value: values[a.metric](a.system), ...view(a.system) }, text);
    };
    const hits = (sys) => top(sys).filter(x => x > 0).length;
    ask(2, 0, `Look at the top ${K} of semantic search. Precision@${K} asks how much of what you showed is relevant: relevant pages in the top ${K}, divided by ${K}.`);
    ask(2, 1, `Precision@${K} is ${hits('semantic')}/${K} = ${f2(values.precision('semantic'))}. Recall@${K} turns it round: of the ${g.size} relevant pages that exist, what share is in the top ${K}?`);
    s(2, { kind: 'metric', metric: 'recall', ask: false, value: values.recall('semantic'), ...view('semantic') },
        `Recall@${K} is ${hits('semantic')}/${g.size} = ${f2(values.recall('semantic'))}. Both metrics ignore order: shuffle the top ${K} and nothing changes. For RAG, recall@k is the first number to check, because a page that is not in the top k never reaches the model.`);

    const rrPos = 1 / values.rr('semantic');
    ask(3, 2, `When one good page is enough, what counts is how far down it is. The reciprocal rank is 1 divided by the rank of the first relevant page.`);
    ask(3, 3, `The first relevant page is at rank ${rrPos}, so the reciprocal rank is 1/${rrPos} = ${f3(values.rr('semantic'))}. Now the hybrid ranking of the same question.`);
    const hyPos = 1 / values.rr('hybrid');
    s(3, { kind: 'metric', metric: 'rr', ask: false, value: values.rr('hybrid'), ...view('hybrid') },
        `Rank ${hyPos} gives 1/${hyPos} = ${f3(values.rr('hybrid'))}. The mean over all questions is MRR: ${f3(avg.semantic.mrr)} for semantic search and ${f3(avg.hybrid.mrr)} for the hybrid. It treats a related page like a perfect one and sees nothing after the first hit.`);

    ask(4, 4, `DCG looks at every position and at the grades. Each page adds its grade divided by log₂(rank + 1), so a page lower down adds less: the divisors are 1, 1.585, 2, 2.322 and 2.585.`);
    ask(4, 5, `Semantic search gets DCG@${K} = ${f3(values.dcg('semantic'))}. Next, the top ${K} of keyword search for the same question.`);
    const idcg = ideal.slice(0, K).reduce((a, x, i) => a + x / Math.log2(i + 2), 0);
    s(4, { kind: 'metric', metric: 'dcg', ask: false, value: values.dcg('keyword'), ...view('keyword') },
        `Keyword search gets ${f3(values.dcg('keyword'))}: the grade-2 page in first place alone adds ${f3(top('keyword')[0])}, more than everything semantic search found. But is ${f3(values.dcg('keyword'))} good? That depends on how many relevant pages exist.`);
    s(4, { kind: 'metric', metric: 'ndcg', ask: false, value: values.dcg('keyword') / idcg, idcg, ...view('keyword') },
        `So divide by the best possible DCG, with the pages in the order ${ideal.join(', ')}: ${f3(idcg)}. nDCG@${K} is ${f3(values.dcg('keyword'))}/${f3(idcg)} = ${f3(values.dcg('keyword') / idcg)} for keyword search and ${f3(values.dcg('semantic') / idcg)} for semantic search. It runs from 0 to 1 and can be averaged over questions.`);

    const w = (m) => bestBy(avg, m);
    s(5, { kind: 'systems' },
        `All four systems over all 28 questions. The metrics disagree: ${nameOf(w('recall'))} has the best recall@${K} (${f3(avg[w('recall')].recall)}), ${nameOf(w('mrr'))} the best MRR (${f3(avg[w('mrr')].mrr)}) and the best nDCG@${K} (${f3(avg[w('ndcg')].ndcg)}). Choose the metric that matches the use before looking at the results.`);
    s(5, { kind: 'pmax' },
        `Precision@${K} looks poor everywhere, at most ${f3(avg[w('precision')].precision)}. The 28 questions have ${prep.relevant} relevant pages between them, about ${(prep.relevant / 28).toFixed(1)} each, so a perfect search would average only ${f3(mean(runs.grades.map(gr => Math.min(gr.size, K) / K)))}. Judge a metric against its ceiling, not against 1.`);

    const b1 = boot.rerank, b2 = boot.keyword;
    s(6, { kind: 'boot', pair: 'rerank' },
        `Reranking beats semantic search by ${f3(b1.mean)} nDCG. Would 28 other questions agree? The bootstrap draws 28 questions with replacement, ${BOOT_N.toLocaleString('en-US')} times, and recomputes the gap. The middle 95% runs from ${signed(b1.lo)} to ${signed(b1.hi)} and reranking wins only ${pct(b1.above)} of the draws. That is close to a coin toss.`);
    s(6, { kind: 'boot', pair: 'keyword' },
        `Semantic over keyword search is a larger gap, ${f3(b2.mean)}, and wins ${pct(b2.above)} of the draws, yet its interval, ${signed(b2.lo)} to ${signed(b2.hi)}, ${b2.lo < 0 ? 'still includes zero' : 'stays above zero'}. Differences this size need more questions. Judging on only ${SMALL}, chosen at random, crowns a different winner ${pct(prep.flip)} of the time.`);
    s(7, { kind: 'recap' },
        'Grade some questions, choose the metric that fits the use, compare systems on the same questions, and ask whether the gap would survive a different sample. Recall@k tells you whether the evidence reached the model; MRR and nDCG tell you how well it was ordered.');
    return steps;
}

function predictFor(step, next) {
    if (!next || step.kind !== 'metric' || !step.ask) return null;
    const { metric, grades, total, value } = step;
    const hits = grades.filter(x => x > 0).length;
    const first = grades.findIndex(x => x > 0) + 1;
    const div = (i) => Math.log2(i + 2);
    const dcg = grades.reduce((a, x, i) => a + x / div(i), 0);
    const spec = {
        precision: { q: `What is precision@${K}?`, slips: [hits / total, 1 / K, (hits + 1) / K, (hits - 1) / K, total / K], step: 0.2, why: `${hits} of the ${K} pages shown are relevant: ${hits}/${K} = ${f2(value)}.` },
        recall: { q: `What is recall@${K}?`, slips: [hits / K, (hits - 1) / total, (hits + 1) / total, 1 / total, 1], step: 0.1, why: `${hits} of the ${total} relevant pages are in the top ${K}: ${hits}/${total} = ${f2(value)}.` },
        rr: { q: 'What is the reciprocal rank?', slips: [1 / (first + 1), 1 / (first - 1), hits / K, hits / total, 1], step: 0.17, why: `The first relevant page is at rank ${first}: 1/${first} = ${f2(value)}.` },
        dcg: {
            q: `What is DCG@${K}?`,
            slips: [grades.reduce((a, x) => a + x, 0), grades.reduce((a, x, i) => a + x / (i + 1), 0), grades.reduce((a, x, i) => a + (x > 0 ? 1 : 0) / div(i), 0), dcg + 0.5, dcg - 0.5],
            step: 0.6, why: `${grades.map((x, i) => (x ? `${x}/${div(i).toFixed(3)}` : null)).filter(Boolean).join(' + ')} = ${f2(value)}.`,
        },
    }[metric];
    const { options, correct } = rankedChoices(value, spec.slips.filter(v => v > 0), { slot: step.slot, step: spec.step, fmt: f2 });
    return { question: spec.q, options, correct, because: spec.why };
}

function formulaFor(step) {
    if (step.kind !== 'metric') {
        if (step.kind === 'boot') return String.raw`\Delta = \tfrac{1}{28} \sum_{q} \big(\text{nDCG}_A(q) - \text{nDCG}_B(q)\big), \quad \text{resampled } ${BOOT_N.toLocaleString('en-US').replace(',', '{,}')} \text{ times}`;
        return '';
    }
    const { metric, grades, total, value, ask } = step;
    const hits = grades.filter(x => x > 0).length;
    const terms = grades.map((x, i) => `\\frac{${x}}{${i === 0 ? '1' : Math.log2(i + 2).toFixed(3)}}`).join(' + ');
    if (metric === 'precision') return String.raw`P@${K} = \frac{\#\text{relevant in top } ${K}}{${K}}${ask ? '' : ` = \\frac{${hits}}{${K}} = ${f2(value)}`}`;
    if (metric === 'recall') return String.raw`R@${K} = \frac{\#\text{relevant in top } ${K}}{\#\text{relevant}}${ask ? '' : ` = \\frac{${hits}}{${total}} = ${f2(value)}`}`;
    if (metric === 'rr') return String.raw`RR = \frac{1}{\text{rank of first relevant}}${ask ? '' : ` = ${f3(value)}`}`;
    if (metric === 'dcg') return ask ? String.raw`DCG@${K} = \sum_{i=1}^{${K}} \frac{\text{grade}_i}{\log_2(i + 1)}` : String.raw`DCG@${K} = ${terms} = ${f3(value)}`;
    return String.raw`nDCG@${K} = \frac{DCG@${K}}{IDCG@${K}} = \frac{${f3(value * step.idcg)}}{${f3(step.idcg)}} = ${f3(value)}`;
}

const quizQuestions = [
    {
        question: 'A question has 4 relevant pages. The top 5 contains 2 of them. What are precision@5 and recall@5?',
        options: ['0.4 and 0.5', '0.5 and 0.4', '0.4 and 0.4', '0.5 and 0.5'],
        correct: 0,
        explanation: 'Precision divides by what was shown: 2/5 = 0.4. Recall divides by what exists: 2/4 = 0.5.',
    },
    {
        question: 'Two systems return the same 5 pages in a different order. Which metric can tell them apart?',
        options: ['Recall@5', 'Precision@5', 'nDCG@5', 'None of them'],
        correct: 2,
        explanation: 'Precision@5 and recall@5 count the pages in the top 5 and ignore order. nDCG divides each grade by log₂(rank + 1), so moving a relevant page up raises the score.',
    },
    {
        question: 'System A beats system B by 0.009 nDCG on 28 questions, and A wins 56% of bootstrap resamples. What should you conclude?',
        options: [
            'A is better, because its average over the questions is higher',
            'B is better, because 56% is well below the 95% needed for A',
            'The difference is too small to call on this evidence',
            'nDCG is the wrong metric for comparing two retrieval systems',
        ],
        correct: 2,
        explanation: 'If redrawing the questions flips the winner almost half the time, the average says little about future questions. More graded questions narrow the interval.',
    },
];

const codeExample = `import math

def precision(ranked, grades, k):
    return sum(grades.get(d, 0) > 0 for d in ranked[:k]) / k

def recall(ranked, grades, k):
    return sum(grades.get(d, 0) > 0 for d in ranked[:k]) / sum(g > 0 for g in grades.values())

def reciprocal_rank(ranked, grades):
    return next((1 / i for i, d in enumerate(ranked, 1) if grades.get(d, 0) > 0), 0)

def dcg(gains):
    return sum(g / math.log2(i + 1) for i, g in enumerate(gains, 1))

def ndcg(ranked, grades, k):
    ideal = sorted(grades.values(), reverse=True)
    return dcg([grades.get(d, 0) for d in ranked[:k]]) / dcg(ideal[:k])

grades = {"riemann": 2, "definite": 2, "numerical": 1, "ftc": 1}      # four relevant pages
ranked = ["between-curves", "substitution", "ftc", "riemann", "by-parts"]
print(precision(ranked, grades, 5))                 # 0.4
print(recall(ranked, grades, 5))                    # 0.5
print(round(reciprocal_rank(ranked, grades), 3))    # 0.333
print(round(ndcg(ranked, grades, 5), 3))            # 0.325
# Some libraries use the gain 2**grade - 1 instead of grade; say which when you report nDCG.`;

/* ── scenes ─────────────────────────────────────────────── */

const topItems = (rag, runs, qi, system, n) => runs[system][qi].slice(0, n).map(d => ({ id: d, title: rag.docs[d].title, grade: runs.grades[qi].get(d) }));

function MetricScene({ rag, prep, step }) {
    const { runs } = prep;
    const showDcg = step.metric === 'dcg' || step.metric === 'ndcg';
    return (
        <div className="w-full space-y-4">
            <p className="text-sm text-slate-200">“{rag.queries[TOUR_Q].text}” · {nameOf(step.system)}</p>
            <div className={`grid grid-cols-1 gap-4 ${showDcg ? 'md:grid-cols-2' : ''}`}>
                <RankedList title={`Top ${K}`} items={topItems(rag, runs, TOUR_Q, step.system, K).map((it, i) => ({ ...it, score: `grade ${step.grades[i]}`, tone: step.grades[i] ? 'on' : null }))} />
                {showDcg && (
                    <NumberTable head={['Rank', 'Grade', 'log₂(rank + 1)', 'Adds']} rows={step.grades.map((x, i) => ({ key: i, cells: [i + 1, x, Math.log2(i + 2).toFixed(3), step.ask && x ? '?' : f3(x / Math.log2(i + 2))] }))} />
                )}
            </div>
            <p className="text-xs text-slate-400">{step.total} relevant pages exist for this question.</p>
            {!step.ask && <StatTiles tiles={[[f3(step.value), { precision: `precision@${K}`, recall: `recall@${K}`, rr: 'reciprocal rank', dcg: `DCG@${K}`, ndcg: `nDCG@${K}` }[step.metric]], [step.grades.filter(x => x > 0).length, `relevant in the top ${K}`]]} />}
            <GradeKey />
        </div>
    );
}

function SystemTable({ avg, k, highlight }) {
    return (
        <div className="space-y-4">
            <NumberTable head={['System', `P@${k}`, `R@${k}`, 'MRR', `nDCG@${k}`]}
                rows={SYSTEMS.map(([key, name]) => ({
                    key, on: key === highlight,
                    cells: [name, ...METRICS.map(([m]) => {
                        const best = Math.max(...SYSTEMS.map(([s]) => avg[s][m]));
                        return <span key={m} className={avg[key][m] >= best - 1e-12 ? 'text-emerald-300 font-semibold' : ''}>{f3(avg[key][m])}</span>;
                    })],
                }))} />
            <p className="text-[11px] text-slate-500">Green: best in the column.</p>
        </div>
    );
}

/** Histogram of the resampled differences, with zero and the 95% interval marked. */
function BootChart({ boot, label }) {
    const W = 420, H = 150, bins = 40, base = H - 24;
    const lo = Math.min(boot.values[0], -0.01), hi = Math.max(boot.values[boot.values.length - 1], 0.01);
    const x = (v) => Math.round(((v - lo) / (hi - lo)) * W * 100) / 100;
    const counts = new Array(bins).fill(0);
    boot.values.forEach(v => { counts[Math.min(bins - 1, Math.floor(((v - lo) / (hi - lo)) * bins))]++; });
    const top = Math.max(...counts);
    return (
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${label}: 95% of resampled differences lie between ${f3(boot.lo)} and ${f3(boot.hi)}`}>
            {counts.map((c, i) => {
                const mid = lo + ((i + 0.5) / bins) * (hi - lo), h = Math.round((c / top) * (base - 14) * 100) / 100;
                return <rect key={i} x={(i * W) / bins + 0.5} y={base - h} width={W / bins - 1} height={h} fill={mid > 0 ? '#f472b6' : '#64748b'} opacity={mid < boot.lo || mid > boot.hi ? 0.4 : 1} />;
            })}
            <line x1={x(0)} x2={x(0)} y1={4} y2={base} stroke="#f8fafc" strokeWidth={1.5} strokeDasharray="4 3" />
            <text x={x(0) + 4} y={12} fill="#f8fafc" fontSize={10}>no difference</text>
            <line x1={x(boot.lo)} x2={x(boot.hi)} y1={base + 5} y2={base + 5} stroke="#fbbf24" strokeWidth={3} />
            <text x={x(boot.lo)} y={H - 4} fill="#fbbf24" fontSize={10}>{signed(boot.lo)}</text>
            <text x={x(boot.hi)} y={H - 4} fill="#fbbf24" fontSize={10} textAnchor="end">{signed(boot.hi)}</text>
        </svg>
    );
}

const BOOT_LABEL = { rerank: 'Reranked minus semantic, nDCG@5', keyword: 'Semantic minus keyword, nDCG@5' };

function Scene({ step, rag, prep }) {
    if (step.kind === 'grades') {
        const g = prep.runs.grades[TOUR_Q];
        return (
            <div className="w-full space-y-4">
                <p className="text-sm text-slate-200">“{rag.queries[TOUR_Q].text}”</p>
                <NumberTable head={['Relevant page', 'Grade']} rows={[...g].sort((a, b) => b[1] - a[1]).map(([d, x]) => ({ key: d, cells: [rag.docs[d].title, x] }))} />
                <StatTiles tiles={[[28, 'graded questions'], [prep.relevant, 'relevant pages in all'], [rag.docs.length, 'pages to search']]} />
                <GradeKey />
            </div>
        );
    }
    if (step.kind === 'metric') return <MetricScene rag={rag} prep={prep} step={step} />;
    if (step.kind === 'systems' || step.kind === 'pmax') return <div className="w-full"><SystemTable avg={prep.avg} k={K} /></div>;
    if (step.kind === 'boot') {
        const b = prep.boot[step.pair];
        return (
            <div className="w-full space-y-3">
                <p className="text-xs text-slate-400">{BOOT_LABEL[step.pair]}, {BOOT_N.toLocaleString('en-US')} resamples of 28 questions</p>
                <BootChart boot={b} label={BOOT_LABEL[step.pair]} />
                <StatTiles tiles={[[signed(b.mean), 'measured difference'], [`${signed(b.lo)} to ${signed(b.hi)}`, '95% interval'], [pct(b.above), 'of resamples above zero']]} />
            </div>
        );
    }
    return <RecapCards cards={[
        ['Recall@k', 'Share of the relevant pages that made the top k. For RAG, the ceiling on everything after it.'],
        ['Precision@k', 'Share of the top k that is relevant. Its best possible value depends on how many relevant pages exist.'],
        ['MRR and nDCG', 'MRR looks at the first hit only. nDCG weighs every position and grade, scaled so that 1 is the ideal order.'],
        ['Check the noise', `Here a ${f3(prep.boot.rerank.mean)} lead won ${pct(prep.boot.rerank.above)} of resamples. Compare systems on the same questions, and on enough of them.`],
    ]} />;
}

/* ── explore ────────────────────────────────────────────── */

function BuildRanking({ rag, prep, state, setState }) {
    const { qi, k, system, order } = state;
    const set = (patch) => setState(s => ({ ...s, ...patch }));
    const g = prep.runs.grades[qi];
    const ids = order ?? prep.runs[system][qi].slice(0, 10);
    const m = metricsOf(ids, g, k);
    const was = metricsOf(prep.runs[system][qi].slice(0, 10), g, k);
    const move = (i, d) => {
        const j = i + d;
        if (j < 0 || j >= ids.length) return;
        const next = [...ids];
        [next[i], next[j]] = [next[j], next[i]];
        set({ order: next });
    };
    const gr = ids.slice(0, k).map(d => g.get(d) ?? 0);
    const dcg = dcgAt(ids, g, k), idcg = m.ndcg ? dcg / m.ndcg : dcgAt([...g].sort((a, b) => b[1] - a[1]).map(([d]) => d), g, k);
    const parts = gr.map((x, i) => (x ? `\\frac{${x}}{${i === 0 ? '1' : Math.log2(i + 2).toFixed(3)}}` : null)).filter(Boolean);
    return (
        <>
            <ExploreCard>
                <QuestionSelect rag={rag} value={qi} onChange={(v) => set({ qi: v, order: null })} id="ev-question" />
                <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-xs text-slate-400">Start from
                        <select value={system} onChange={e => set({ system: e.target.value, order: null })} className="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-100">{SYSTEMS.map(([key, n]) => <option key={key} value={key}>{n}</option>)}</select>
                    </label>
                    <button onClick={() => set({ order: null })} disabled={!order} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700 disabled:opacity-40"><RotateCcw className="h-4 w-4" />Original order</button>
                </div>
                <ParamSlider label="k" value={k} onChange={(v) => set({ k: v })} min={1} max={10} accent="pink" />
                <p className="text-xs text-slate-400">Move pages up and down and watch which metrics react. The line marks the cut at k.</p>
                <ol className="space-y-1" aria-label="Your ranking">
                    {ids.map((d, i) => (
                        <li key={d} className={`flex items-center gap-2 text-xs px-2 py-1 rounded border ${i < k ? (g.has(d) ? 'bg-pink-500/15 border-pink-500/40' : 'bg-slate-800/40 border-slate-700/50') : 'border-slate-800 opacity-50'} ${i === k ? 'mt-3 relative before:absolute before:-top-2 before:left-0 before:right-0 before:border-t before:border-amber-400/60' : ''}`}>
                            <span className="w-5 text-right font-mono text-slate-500">{i + 1}</span>
                            <span className="truncate min-w-0 flex-1 text-slate-200">{rag.docs[d].title}</span>
                            <span className="font-mono text-slate-400">grade {g.get(d) ?? 0}</span>
                            <button onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${rag.docs[d].title} up`} className="p-1 rounded bg-slate-800 text-slate-300 hover:bg-slate-700 disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                            <button onClick={() => move(i, 1)} disabled={i === ids.length - 1} aria-label={`Move ${rag.docs[d].title} down`} className="p-1 rounded bg-slate-800 text-slate-300 hover:bg-slate-700 disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
                        </li>
                    ))}
                </ol>
                {ids.length === 0 && <p className="text-xs text-slate-500">This search returned no pages for this question.</p>}
                <StatTiles tiles={METRICS.map(([key, n]) => [f3(m[key]), `${n}${key === 'mrr' ? ' (this question)' : `@${k}`}${order && Math.abs(m[key] - was[key]) > 1e-9 ? ` · was ${f3(was[key])}` : ''}`])} />
                <p className="text-[11px] text-slate-500">{g.size} relevant pages exist; {ids.filter(d => g.has(d)).length} of them are in this list.</p>
            </ExploreCard>
            <FormulaCard>{String.raw`nDCG@${k} = \frac{${parts.length ? parts.join(' + ') : '0'}}{${f3(idcg)}} = \frac{${f3(dcg)}}{${f3(idcg)}} = ${f3(m.ndcg)}`}</FormulaCard>
        </>
    );
}

function CompareSystems({ rag, prep, state, setState }) {
    const { k, a, b, metric, seed, small } = state;
    const set = (patch) => setState(s => ({ ...s, ...patch }));
    const per = useMemo(() => perQuestion(prep.runs, k), [prep, k]);
    const subset = small ? pickSmall(seed) : null;
    const avg = averages(per, subset);
    const full = averages(per);
    const diffs = diffsOf(per, a, b, metric);
    const used = subset ? subset.map(i => diffs[i]) : diffs;
    const boot = useMemo(() => bootstrap(used, BOOT_SEED), [per, a, b, metric, seed, small]); // eslint-disable-line react-hooks/exhaustive-deps
    const win = bestBy(avg, metric), fullWin = bestBy(full, metric);
    const label = METRICS.find(([m]) => m === metric)[1];
    const sel = (text, value, options, onChange) => (
        <label className="flex items-center gap-2 text-xs text-slate-400">{text}
            <select value={value} onChange={e => onChange(e.target.value)} className="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-100">{options.map(([key, n]) => <option key={key} value={key}>{n}</option>)}</select>
        </label>
    );
    return (
        <ExploreCard>
            <div className="flex flex-wrap items-center gap-3">
                {sel('Metric', metric, METRICS, (v) => set({ metric: v }))}
                <BreakButton broken={small} onBreak={() => set({ small: true })} onRepair={() => set({ small: false })} icon={Users} repairIcon={RotateCcw}>Judge on {SMALL} questions</BreakButton>
                {small && <button onClick={() => set({ seed: randomSeed() })} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700"><Shuffle className="h-4 w-4" />Another {SMALL}</button>}
            </div>
            <ParamSlider label="k" value={k} onChange={(v) => set({ k: v })} min={1} max={20} accent="pink" />
            {small && (
                <BreakNote>On these {SMALL} questions {nameOf(win)} has the best {label}{win === fullWin ? ', the same as on all 28.' : `; on all 28 it is ${nameOf(fullWin)}.`} At k = {K}, {SMALL} random questions pick a different nDCG winner {pct(prep.flip)} of the time.</BreakNote>
            )}
            <SystemTable avg={avg} k={k} highlight={win} />
            {small && <ul className="text-xs text-slate-400 list-disc pl-5">{subset.map(i => <li key={i}>{rag.queries[i].text}</li>)}</ul>}
            <div className="flex flex-wrap items-center gap-3">{sel('Compare', a, SYSTEMS, (v) => set({ a: v }))}{sel('with', b, SYSTEMS, (v) => set({ b: v }))}</div>
            {a === b ? <p className="text-xs text-slate-500">Pick two different systems.</p> : (
                <>
                    <BootChart boot={boot} label={`${nameOf(a)} minus ${nameOf(b)}`} />
                    <StatTiles tiles={[[signed(mean(used)), `${label}: ${nameOf(a)} minus ${nameOf(b)}`], [`${signed(boot.lo)} to ${signed(boot.hi)}`, '95% interval'], [pct(boot.above), 'of resamples above zero']]} />
                </>
            )}
        </ExploreCard>
    );
}

export default function EvaluatingRetrievalPage() {
    const { data, error, retry } = useLoaded(loadRagData);
    const [tab, setTab] = useState('build');
    const [build, setBuild] = useState({ qi: TOUR_Q, k: K, system: 'semantic', order: null });
    const [compare, setCompare] = useState({ k: K, a: 'reranked', b: 'semantic', metric: 'ndcg', seed: 3, small: false });
    const prep = useMemo(() => (data ? prepare(data) : null), [data]);
    const steps = useMemo(() => (data && prep ? generateSteps(data, prep) : []), [data, prep]);
    return (
        <RagPage
            title="Evaluating Retrieval"
            lede="Grade the answers for a set of questions, then score any search with recall@k, precision@k, MRR and nDCG. Work each metric by hand, and check whether a win is more than luck."
            buildsOn={[['Reranking', '/rag-and-vector-search/reranking'], ['Classification Metrics', '/machine-learning/classification-metrics']]}
            source="28 graded questions · four real rankings · every metric computed here"
            acts={ACTS} steps={steps} predictFor={predictFor} formulaFor={formulaFor}
            renderStep={(step) => <Scene step={step} rag={data} prep={prep} />}
            explore={prep && (
                <div className="space-y-4">
                    <ModeTabs modes={[['build', 'Build a ranking'], ['compare', 'Compare systems']]} mode={tab} setMode={setTab} accent="pink" />
                    {tab === 'build' ? <BuildRanking rag={data} prep={prep} state={build} setState={setBuild} /> : <CompareSystems rag={data} prep={prep} state={compare} setState={setCompare} />}
                </div>
            )}
            load={{ ready: !!prep, error, retry }}
            code={{ title: 'The four metrics, in Python', source: codeExample }}
            quizQuestions={quizQuestions}
            sidebar={(
                <>
                    <SideCard title="Which metric for which job?">
                        <ul className="text-sm text-slate-400 space-y-2 leading-relaxed">
                            <li><span className="text-pink-300">Recall@k:</span> the k passages go to a model. Did the evidence get in?</li>
                            <li><span className="text-pink-300">MRR:</span> a person wants one good result, quickly.</li>
                            <li><span className="text-pink-300">nDCG@k:</span> several results matter, and some are better than others.</li>
                        </ul>
                        <p className="text-xs text-slate-500 mt-3">These judge the retrieval only. Whether the final answer is faithful to its sources needs its own evaluation.</p>
                    </SideCard>
                    <Misconception claim="The system with the higher score is the better system.">
                        <p>Reranking scores {prep ? f3(prep.avg.reranked.ndcg) : '0.704'} nDCG@5 and semantic search {prep ? f3(prep.avg.semantic.ndcg) : '0.695'}. Resample the 28 questions and reranking wins only {prep ? pct(prep.boot.rerank.above) : '56%'} of the time.</p>
                        <p>A gap means something once it survives a change of questions. Report the interval next to the average.</p>
                    </Misconception>
                </>
            )}
        />
    );
}
