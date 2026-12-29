"use client";

import React, { useMemo, useState } from 'react';
import { Wallet, Copy, PackageOpen, ArrowLeftRight, BarChart3, ListChecks, Scissors, RotateCcw } from 'lucide-react';
import { loadRagData } from '@/lib/ml/embeddings';
import useLoaded from '@/lib/ml/useLoaded';
import { searchRuns, packPassages } from '@/lib/ml/retrieval';
import { DOC_TOKENS, QUERY_TOKENS, LABEL_TOKENS } from '@/lib/ml/ragTokens';
import { rankedChoices } from '@/lib/ml/predictChoices';
import Heatmap from '@/components/ml/Heatmap';
import ShapeTag from '@/components/ml/ShapeTag';
import ParamSlider from '@/components/math/ParamSlider';
import RagPage, {
    SideCard, FormulaCard, ExploreCard, RankedList, GradeKey, StatTiles, RecapCards, NumberTable, QuestionSelect, BreakButton,
} from '@/components/ml/RagKit';
import { ModeTabs, Misconception, BreakNote } from '@/components/ml/GuidedPlayer';

/* ── what the page computes ───────────────────────────────
   Passages are the hybrid search results from the previous pages. Token
   counts are real WordPiece counts (lib/ml/ragTokens). A page is skipped if
   its vector's cosine with a page already kept reaches the threshold, or if
   it does not fit in what is left of the budget; packing then moves on to
   the next one. The sweeps repeat this for all 28 graded questions. */

const TOUR_Q = 3;                // "sort numbers by repeatedly swapping neighbours"
const BUDGET = 200;
const THRESHOLD = 0.7;
const HARSH = 0.5;
const POOL = 20;                 // candidates offered to the packer
const TOUR_POOL = 8;
const INSTRUCTION = 'Answer the question using only the sources below. Cite them as [1], [2]. If they do not contain the answer, say so.';
const INSTRUCTION_TOKENS = 31;   // same tokenizer
const BUDGETS = [50, 100, 150, 200, 300, 400, 600];
const THRESHOLDS = [1.01, 0.75, 0.7, 0.6, 0.5, 0.45];
/* Which packing steps ask for the tokens left, and the button the answer
   takes. They cover a page that fits, the near-duplicate (nothing is spent)
   and two later pages. */
const ASKS = { 1: 1, 3: 2, 5: 3, 7: 0 };

const ACTS = [
    { id: 1, label: 'The budget', icon: Wallet },
    { id: 2, label: 'Near-duplicates', icon: Copy },
    { id: 3, label: 'Packing', icon: PackageOpen },
    { id: 4, label: 'Order', icon: ArrowLeftRight },
    { id: 5, label: 'Measured', icon: BarChart3 },
    { id: 6, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const pct = (x) => `${Math.round(100 * x)}%`;
const listText = (l) => (l.length <= 1 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`);
const costOf = (id) => DOC_TOKENS[id] + LABEL_TOKENS;
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const pack = (ids, vectors, budget, threshold) => packPassages(ids, vectors, costOf, budget, threshold);

/** Best first and second best last, alternating inwards: ranks 1 3 5 … 6 4 2. */
const edgeOrder = (kept) => [...kept.filter((_, i) => i % 2 === 0), ...kept.filter((_, i) => i % 2 === 1).reverse()];
const ORDERS = { rank: (k) => k, edges: edgeOrder, reversed: (k) => [...k].reverse() };

/** Averages over all questions for one budget and threshold. */
function measure(rag, runs, budget, threshold) {
    const rows = runs.grades.map((g, qi) => {
        const { kept, used } = pack(runs.hybrid[qi].slice(0, POOL), rag.docVectors, budget, threshold);
        const hits = kept.filter(d => g.has(d));
        const edge = (order) => hits.filter(d => { const o = order(kept); return o[0] === d || o[o.length - 1] === d; }).length;
        return {
            recall: hits.length / g.size, share: used ? hits.reduce((s, d) => s + costOf(d), 0) / used : 0, count: kept.length, hits: hits.length,
            edgeRank: edge(ORDERS.rank), edgeEdges: edge(ORDERS.edges),
        };
    });
    const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
    return { budget, threshold, recall: mean(rows.map(r => r.recall)), share: mean(rows.map(r => r.share)), count: mean(rows.map(r => r.count)), edgeRank: sum('edgeRank'), edgeEdges: sum('edgeEdges'), hits: sum('hits') };
}

function prepare(rag) {
    const runs = searchRuns(rag);
    const pool = runs.hybrid[TOUR_Q].slice(0, TOUR_POOL);
    return {
        runs, pool,
        tour: pack(pool, rag.docVectors, BUDGET, THRESHOLD),
        without: pack(pool, rag.docVectors, BUDGET, 2),
        sims: pool.map(a => pool.map(b => dot(rag.docVectors[a], rag.docVectors[b]))),
        budgets: BUDGETS.map(b => measure(rag, runs, b, THRESHOLD)),
        thresholds: THRESHOLDS.map(t => measure(rag, runs, BUDGET, t)),
    };
}

function generateSteps(rag, prep) {
    const steps = [];
    const s = (act, data, explanation) => steps.push({ act, actName: ACTS[act - 1].label, ...data, explanation: explanation.trim() });
    const title = (id) => rag.docs[id].title;
    const { pool, tour, without } = prep;
    const g = prep.runs.grades[TOUR_Q];
    const poolTokens = pool.reduce((a, d) => a + costOf(d), 0);
    s(1, { kind: 'budget' },
        `Retrieval returned a ranked list; the model needs one string. The instructions take ${INSTRUCTION_TOKENS} tokens, the question ${QUERY_TOKENS[TOUR_Q]}, and room must be kept for the answer. Say ${BUDGET} tokens are left for sources: the top ${TOUR_POOL} pages for “${rag.queries[TOUR_Q].text}” need ${poolTokens} with their labels, so some must go.`);
    let best = null;
    pool.forEach((a, i) => pool.forEach((b, j) => { if (j < i && (!best || prep.sims[i][j] > best.v)) best = { a: j, b: i, v: prep.sims[i][j] }; }));
    s(2, { kind: 'sims', pair: [best.b, best.a] },
        `Two passages that say the same thing cost twice and add nothing once. Their vectors give it away: ${title(pool[best.a])} and ${title(pool[best.b])} have cosine ${f3(best.v)}, the highest of the ${(TOUR_POOL * (TOUR_POOL - 1)) / 2} pairs. The rule here: skip a page whose cosine with one already kept is ${f2(THRESHOLD)} or more.`);

    const say = (e, i) => {
        if (e.action === 'add') return `${title(e.id)} fits: ${DOC_TOKENS[e.id]} tokens of text plus ${LABEL_TOKENS} for its label [n] leave ${e.left}. `;
        if (e.action === 'near') return `${title(e.id)} is skipped as a near-duplicate of ${title(e.nearest)} (cosine ${f3(e.cos)}), so ${e.left} tokens are still left. `;
        return `${title(e.id)} needs ${e.cost} tokens and only ${e.left} are left, so it is skipped and packing tries the next page. `;
    };
    tour.log.forEach((e, i) => {
        const before = i ? tour.log[i - 1].left : BUDGET;
        if (ASKS[i + 1] !== undefined) {
            s(3, { kind: 'pack', done: i, ask: i, slot: ASKS[i + 1], left: before, text: DOC_TOKENS[e.id], label: LABEL_TOKENS, cost: e.cost, cos: e.cos, threshold: THRESHOLD, after: e.left },
                `Next in rank order: ${title(e.id)}, ${DOC_TOKENS[e.id]} tokens. ${before} are left.`);
        }
        s(3, { kind: 'pack', done: i + 1, ask: null, left: e.left }, say(e, i));
    });
    const gained = tour.kept.filter(d => !without.kept.includes(d)), lost = without.kept.filter(d => !tour.kept.includes(d));
    s(3, { kind: 'compare' },
        `${tour.kept.length} pages in ${tour.used} tokens. Without the duplicate check, ${listText(lost.map(title))} would have taken the space now used by ${listText(gained.map(title))}${gained.some(d => g.has(d)) ? ', which is relevant to the question' : ''}.`);

    const order = edgeOrder(tour.kept);
    s(4, { kind: 'order', order: 'rank' },
        `Order matters too. Liu et al. (2023, “Lost in the Middle”) reported that language models used a passage best when it stood at the start or the end of a long context, and worst in the middle. In plain rank order the second-best page sits right next to the best and the weakest page gets the final spot.`);
    s(4, { kind: 'order', order: 'edges' },
        `One remedy alternates inwards: best first, second best last, the weakest in the middle. The ranks now read ${order.map(d => tour.kept.indexOf(d) + 1).join(', ')}. Labels are numbered after ordering, so [1] is always the first source the model reads and a citation can be traced back to its page.`);
    const at = prep.budgets.find(b => b.budget === BUDGET);
    s(4, { kind: 'edges' },
        `Over the 28 questions at ${BUDGET} tokens, ${at.hits} relevant pages were kept. In rank order ${at.edgeRank} of them stand first or last; alternating puts ${at.edgeEdges} there. How much that helps depends on the model and matters most for long contexts, so test it with yours.`);

    const small = prep.budgets[0], big = prep.budgets[prep.budgets.length - 1];
    s(5, { kind: 'budgets' },
        `A bigger budget finds more and wastes more. At ${small.budget} tokens the context holds ${pct(small.recall)} of the relevant pages and ${pct(small.share)} of its tokens are relevant; at ${big.budget} it holds ${pct(big.recall)}, but only ${pct(big.share)} of the tokens are. Everything else is paid for, read, and able to mislead.`);
    const none = prep.thresholds[0], mid = prep.thresholds.find(t => t.threshold === THRESHOLD), harsh = prep.thresholds.find(t => t.threshold === HARSH);
    s(5, { kind: 'thresholds' },
        `The duplicate threshold cuts both ways. At ${BUDGET} tokens, recall is ${f3(none.recall)} with no check and ${f3(mid.recall)} at ${f2(THRESHOLD)}. At ${f2(HARSH)} it falls to ${f3(harsh.recall)}: pages on the same topic are not copies of each other, and a harsh rule throws away the second right answer.`);
    s(6, { kind: 'recap' },
        'Assembly decides what the model sees: skip near-duplicates, pack in rank order until the budget is spent, number the sources, and keep the best away from the middle. More context is not automatically better. Next: the RAG pipeline, with every stage joined up.');
    return steps;
}

function predictFor(step, next) {
    if (!next || step.kind !== 'pack' || step.ask === null) return null;
    const near = step.cos !== null && step.cos >= step.threshold;
    const answer = near || step.cost > step.left ? step.left : step.left - step.cost;
    const slips = [step.left - step.text, step.left - step.cost, step.left, step.left - step.cost - step.label, step.left - 2 * step.label];
    const { options, correct } = rankedChoices(answer, slips, { slot: step.slot, step: 11, fmt: String });
    return {
        question: `How many tokens are left after this page? Skip it if its cosine with a kept page is ${f2(step.threshold)} or more, or if it does not fit.`,
        options, correct,
        because: near
            ? `Its cosine with a kept page is ${f3(step.cos)}, at or above ${f2(step.threshold)}, so it is skipped and nothing is spent: ${answer}.`
            : step.cost > step.left ? `It needs ${step.cost} tokens and ${step.left} are left, so it is skipped: ${answer}.`
                : `${step.left} − (${step.text} + ${step.label} for the label) = ${answer}.`,
    };
}

function formulaFor(step) {
    if (step.kind === 'budget') return String.raw`\sum_{i \in \text{kept}} (\text{tokens}_i + ${LABEL_TOKENS}) \le ${BUDGET}`;
    if (step.kind === 'sims') return String.raw`\text{skip } d \text{ if } \max_{k \in \text{kept}} \cos(d, k) \ge ${f2(THRESHOLD)}`;
    if (step.kind === 'pack') return step.ask === null ? String.raw`\text{used} = ${BUDGET} - ${step.left} = ${BUDGET - step.left} \le ${BUDGET}` : String.raw`\text{left} = ${step.left}, \qquad \text{cost} = ${step.text} + ${step.label} = ${step.cost}`;
    if (step.kind === 'budgets') return String.raw`\text{relevant share} = \frac{\text{tokens of relevant pages kept}}{\text{tokens used}}`;
    return '';
}

const quizQuestions = [
    {
        question: '60 tokens are left. The next page costs 72 tokens, and the one after it costs 45. What does greedy packing do?',
        options: ['Skips the 72-token page and adds the 45-token one', 'Stops, because the next page does not fit', 'Cuts the 72-token page to 60 tokens', 'Removes an earlier page to make room'],
        correct: 0,
        explanation: 'A page that does not fit is skipped and packing carries on down the ranking, so the 45-token page goes in and 15 tokens remain. Cutting a passage risks losing the sentence that holds the answer.',
    },
    {
        question: 'Why place the second-best passage last rather than second?',
        options: [
            'Models read only the first and last passages of a long prompt',
            'Models tend to use the end of a context better than its middle',
            'It uses fewer tokens, as no separator is needed',
            'Citations are easier to number when the sources run in reverse order',
        ],
        correct: 1,
        explanation: 'Liu et al. (2023) reported that accuracy was highest when the needed passage was at the beginning or the end of the context and dropped in the middle. Alternating inwards puts the two best passages at the two ends.',
    },
    {
        question: 'You triple the token budget for sources. What usually happens?',
        options: [
            'Both recall and the relevant share of the context rise together',
            'Recall falls, because the relevant pages are pushed out of the context',
            'More relevant pages fit, but their share of the context falls',
            'Nothing, once the best page is included',
        ],
        correct: 2,
        explanation: 'Lower-ranked pages are less often relevant. On the 28 questions here, going from 200 to 600 tokens raises recall from 0.667 to 0.880 while the relevant share of the tokens falls from 0.230 to 0.112.',
    },
];

const codeExample = `import numpy as np
# (title, tokens, unit vector) in rank order; vectors shortened to 3 numbers
pages = [
    ("Bubble Sort", 31, [1.00, 0.00, 0.00]),
    ("Merge Sort",  30, [0.60, 0.80, 0.00]),
    ("Quick Sort",  32, [0.52, 0.85, 0.08]),   # nearly the same direction as Merge Sort
    ("Heap Sort",   55, [0.60, 0.00, 0.80]),
    ("Insertion Sort", 28, [0.66, 0.10, 0.74]),
]
LABEL = 3                                       # "[1]" is three tokens

def assemble(pages, budget, threshold=0.95):
    kept, left = [], budget
    for title, tokens, v in pages:
        v = np.array(v) / np.linalg.norm(v)
        if any(v @ k >= threshold for _, k in kept):
            continue                            # near-duplicate
        if tokens + LABEL > left:
            continue                            # does not fit; try the next one
        kept.append((title, v))
        left -= tokens + LABEL
    return [t for t, _ in kept], left

def edges(kept):                                # 1 3 5 ... 6 4 2
    return kept[::2] + kept[1::2][::-1]

kept, left = assemble(pages, budget=100)
print(kept, left)      # ['Bubble Sort', 'Merge Sort', 'Insertion Sort'] 2
print(edges(kept))     # ['Bubble Sort', 'Insertion Sort', 'Merge Sort']`;

/* ── scenes ─────────────────────────────────────────────── */

const SEG = ['#f472b6', '#c084fc', '#818cf8', '#38bdf8', '#2dd4bf', '#a3e635', '#fbbf24', '#fb923c', '#94a3b8', '#e879f9'];

/** The budget as one bar, a segment per kept page. */
function BudgetBar({ rag, kept, budget }) {
    const used = kept.reduce((s, d) => s + costOf(d), 0);
    return (
        <div>
            <div className="flex justify-between text-xs text-slate-400 mb-1"><span>Sources</span><span className="font-mono">{used} of {budget} tokens, {budget - used} left</span></div>
            <div className="h-7 bg-slate-800 rounded overflow-hidden flex" role="img" aria-label={`${used} of ${budget} tokens used`}>
                {kept.map((d, i) => (
                    <div key={d} title={rag.docs[d].title} className="h-full flex items-center justify-center text-[10px] font-mono text-slate-900 border-r border-slate-900 overflow-hidden transition-all duration-300"
                        style={{ width: `${(100 * costOf(d)) / budget}%`, background: SEG[i % SEG.length] }}>{costOf(d)}</div>
                ))}
            </div>
        </div>
    );
}

const ACTION = { add: 'kept', near: 'near-duplicate', big: 'too long' };

function logItems(rag, log, grades) {
    return log.map(e => ({ id: e.id, title: rag.docs[e.id].title, score: `${e.cost}`, grade: grades.get(e.id), note: ACTION[e.action], tone: e.action === 'add' ? 'on' : 'dim' }));
}

/** The prompt, exactly as the model would receive it. */
function PromptText({ rag, qi, order }) {
    return (
        <div className="bg-slate-950 border border-slate-700/50 rounded-lg p-3 text-xs font-mono text-slate-300 whitespace-pre-wrap break-words max-h-80 overflow-y-auto">
            {`${INSTRUCTION}\n\nSources:\n${order.map((d, i) => `[${i + 1}] ${rag.docs[d].text}`).join('\n')}\n\nQuestion: ${rag.queries[qi].text}\nAnswer:`}
        </div>
    );
}

function PackScene({ rag, prep, step }) {
    const g = prep.runs.grades[TOUR_Q];
    const log = prep.tour.log.slice(0, step.done);
    const cur = step.ask !== null ? prep.tour.log[step.ask] : null;
    const rest = prep.pool.slice(cur ? step.ask + 1 : step.done);
    return (
        <div className="w-full space-y-4">
            <BudgetBar rag={rag} kept={log.filter(e => e.action === 'add').map(e => e.id)} budget={BUDGET} />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <RankedList title="Decided (cost in tokens, label included)" items={logItems(rag, log, g)} empty="Nothing packed yet." />
                <div className="space-y-3">
                    {cur && (
                        <div className="bg-yellow-400/10 border border-yellow-400/40 rounded-lg p-3 text-xs space-y-1">
                            <p className="text-yellow-200">Page {step.ask + 1}: {rag.docs[cur.id].title}</p>
                            <p className="text-slate-300 font-mono">{step.text} tokens + {step.label} for the label</p>
                            <p className="text-slate-300">{cur.nearest === null ? 'Nothing kept to compare with yet.' : <>Most similar kept page: {rag.docs[cur.nearest].title}, cosine <span className="font-mono">{f3(cur.cos)}</span></>}</p>
                        </div>
                    )}
                    {rest.length > 0 && <RankedList title="Waiting" start={prep.pool.length - rest.length + 1} items={rest.map(d => ({ id: d, title: rag.docs[d].title, tone: 'dim' }))} />}
                </div>
            </div>
        </div>
    );
}

function Scene({ step, rag, prep }) {
    const k = step.kind;
    const g = prep.runs.grades[TOUR_Q];
    if (k === 'budget') {
        return (
            <div className="w-full space-y-4">
                <StatTiles tiles={[[INSTRUCTION_TOKENS, 'tokens of instructions'], [QUERY_TOKENS[TOUR_Q], 'tokens of question'], [BUDGET, 'tokens for sources']]} />
                <RankedList title={`Hybrid search, top ${TOUR_POOL}, tokens with label`} items={prep.pool.map(d => ({ id: d, title: rag.docs[d].title, score: costOf(d), grade: g.get(d) }))} />
                <GradeKey />
            </div>
        );
    }
    if (k === 'sims') {
        const names = prep.pool.map((d, i) => `${i + 1}`);
        return (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full items-start">
                <div className="space-y-2">
                    <ShapeTag names={['pages', 'pages']} shape={[TOUR_POOL, TOUR_POOL]} label="cosine" />
                    <Heatmap data={prep.sims} rowLabels={names} colLabels={names} selected={{ i: step.pair[0], j: step.pair[1] }} domain={[0, 1]} cellSize={36} ariaLabel="Cosine between the candidate pages" />
                </div>
                <RankedList items={prep.pool.map((d, i) => ({ id: d, title: rag.docs[d].title, grade: g.get(d), tone: step.pair.includes(i) ? 'on' : null }))} />
            </div>
        );
    }
    if (k === 'pack') return <PackScene rag={rag} prep={prep} step={step} />;
    if (k === 'compare') {
        return (
            <div className="w-full space-y-4">
                {[['With the duplicate check', prep.tour], ['Without it', prep.without]].map(([t, r]) => (
                    <div key={t} className="space-y-2"><p className="text-xs font-semibold text-slate-300">{t}</p><BudgetBar rag={rag} kept={r.kept} budget={BUDGET} />
                        <p className="text-xs text-slate-400">{r.kept.map((d, i) => <span key={d} className={g.has(d) ? 'text-emerald-300' : ''}>{i ? ' · ' : ''}{rag.docs[d].title}</span>)}</p></div>
                ))}
                <p className="text-[11px] text-slate-500">Green: relevant to the question.</p>
            </div>
        );
    }
    if (k === 'order') {
        const order = ORDERS[step.order](prep.tour.kept);
        return (
            <div className="w-full space-y-3">
                <RankedList title={step.order === 'rank' ? 'In rank order' : 'Best at the edges'} items={order.map(d => ({ id: d, title: rag.docs[d].title, note: `rank ${prep.tour.kept.indexOf(d) + 1}`, grade: g.get(d), tone: prep.tour.kept.indexOf(d) < 2 ? 'on' : null }))} />
                <PromptText rag={rag} qi={TOUR_Q} order={order} />
            </div>
        );
    }
    if (k === 'edges') {
        const at = prep.budgets.find(b => b.budget === BUDGET);
        return <div className="w-full"><StatTiles tiles={[[at.hits, 'relevant pages kept, all 28 questions'], [at.edgeRank, 'first or last in rank order'], [at.edgeEdges, 'first or last when alternating']]} /></div>;
    }
    if (k === 'budgets') {
        return (
            <div className="w-full space-y-3">
                <NumberTable head={['Budget', 'Pages', 'Recall', 'Relevant share']} rows={prep.budgets.map(b => ({ key: b.budget, on: b.budget === BUDGET, cells: [`${b.budget} tokens`, b.count.toFixed(1), f3(b.recall), f3(b.share)] }))} />
                <div className="space-y-1.5">
                    {prep.budgets.map(b => (
                        <div key={b.budget} className="flex items-center gap-2 text-[11px]"><span className="w-8 text-right font-mono text-slate-500">{b.budget}</span>
                            <div className="flex-1 space-y-0.5"><div className="h-2 rounded bg-pink-400" style={{ width: `${100 * b.recall}%` }} /><div className="h-2 rounded bg-sky-400" style={{ width: `${100 * b.share}%` }} /></div></div>
                    ))}
                </div>
                <p className="text-[11px] text-slate-500">Pink: share of the relevant pages included. Blue: share of the context&apos;s tokens that belong to relevant pages. Averages over 28 questions.</p>
            </div>
        );
    }
    if (k === 'thresholds') {
        return <div className="w-full"><NumberTable head={['Skip when cosine reaches', 'Pages', 'Recall', 'Relevant share']} rows={prep.thresholds.map(t => ({ key: t.threshold, on: t.threshold === THRESHOLD, cells: [t.threshold > 1 ? 'never' : f2(t.threshold), t.count.toFixed(1), f3(t.recall), f3(t.share)] }))} /></div>;
    }
    return <RecapCards cards={[
        ['Skip repeats', `A page whose cosine with a kept page reaches ${f2(THRESHOLD)} is left out. Too strict a rule discards second right answers.`],
        ['Pack greedily', 'Walk down the ranking, add what fits with its label, skip what does not, keep going.'],
        ['Number and order', 'Label sources after ordering, so citations can be checked, and keep the best away from the middle.'],
        ['More is not better', `From ${BUDGETS[0]} to ${BUDGETS[BUDGETS.length - 1]} tokens the relevant share of the context fell from ${pct(prep.budgets[0].share)} to ${pct(prep.budgets[prep.budgets.length - 1].share)}.`],
    ]} />;
}

/* ── explore ────────────────────────────────────────────── */

function Explore({ rag, prep, state, setState }) {
    const { qi, budget, threshold, order, brokenFrom } = state;
    const set = (patch) => setState(s => ({ ...s, ...patch }));
    const g = prep.runs.grades[qi];
    const res = pack(prep.runs.hybrid[qi].slice(0, POOL), rag.docVectors, budget, threshold);
    const all = useMemo(() => measure(rag, prep.runs, budget, threshold), [rag, prep, budget, threshold]);
    const ordered = ORDERS[order](res.kept);
    const hits = res.kept.filter(d => g.has(d));
    const lost = res.log.filter(e => e.action === 'near' && g.has(e.id));
    return (
        <div className="space-y-4">
            <ExploreCard>
                <div className="flex flex-wrap items-center gap-3">
                    <div className="flex-1 min-w-[14rem]"><QuestionSelect rag={rag} value={qi} onChange={(v) => set({ qi: v })} id="ca-question" /></div>
                    <BreakButton broken={brokenFrom !== null} onBreak={() => set({ brokenFrom: threshold, threshold: HARSH })} onRepair={() => set({ threshold: brokenFrom, brokenFrom: null })} icon={Scissors} repairIcon={RotateCcw}>Deduplicate too hard</BreakButton>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <ParamSlider label="Token budget" value={budget} onChange={(v) => set({ budget: v })} min={40} max={600} step={10} accent="pink" />
                    <ParamSlider label="Duplicate threshold (cosine)" value={threshold} onChange={(v) => set({ threshold: v, brokenFrom: null })} min={0.4} max={1} step={0.05} format={f2} accent="pink" />
                </div>
                {brokenFrom !== null && (
                    <BreakNote>Any page with cosine {f2(HARSH)} or more to a kept one is now dropped. {lost.length ? `For this question that removes ${listText(lost.map(e => rag.docs[e.id].title))}, which is relevant.` : 'For this question no relevant page is lost, but others are not so lucky.'} Mean recall over the 28 questions at this budget: {f3(all.recall)}.</BreakNote>
                )}
                <BudgetBar rag={rag} kept={res.kept} budget={budget} />
                <StatTiles tiles={[[`${hits.length}/${g.size}`, 'relevant pages included'], [res.used ? pct(hits.reduce((s, d) => s + costOf(d), 0) / res.used) : '0%', 'of tokens relevant'], [f3(all.recall), 'mean recall, all 28'], [pct(all.share), 'mean relevant share']]} />
                <RankedList title={`Hybrid top ${POOL}, first 12 shown (cost in tokens)`} items={logItems(rag, res.log.slice(0, 12), g)} />
                <GradeKey />
                <div className="flex flex-wrap items-center gap-3"><span className="text-xs text-slate-400">Order</span>
                    <ModeTabs modes={[['rank', 'By rank'], ['edges', 'Best at edges'], ['reversed', 'Best last']]} mode={order} setMode={(o) => set({ order: o })} accent="pink" /></div>
                <PromptText rag={rag} qi={qi} order={ordered} />
            </ExploreCard>
            <FormulaCard>{res.kept.length ? String.raw`\text{used} = ${res.kept.length > 8 ? String.raw`\textstyle\sum_{i=1}^{${res.kept.length}} \text{cost}_i` : res.kept.map(costOf).join(' + ')} = ${res.used} \le ${budget}` : String.raw`\text{no page fits in } ${budget} \text{ tokens}`}</FormulaCard>
        </div>
    );
}

export default function ContextAssemblyPage() {
    const { data, error, retry } = useLoaded(loadRagData);
    const [explore, setExplore] = useState({ qi: TOUR_Q, budget: BUDGET, threshold: THRESHOLD, order: 'edges', brokenFrom: null });
    const prep = useMemo(() => (data ? prepare(data) : null), [data]);
    const steps = useMemo(() => (data && prep ? generateSteps(data, prep) : []), [data, prep]);
    return (
        <RagPage
            title="Context Assembly"
            lede="Search returns a ranked list; a language model reads one string. Choose what goes in, what is a repeat, what fits, and in which order."
            buildsOn={[['The Context Window', '/language-models/the-context-window'], ['Reranking', '/rag-and-vector-search/reranking']]}
            source="real token counts · real page vectors · every choice computed here"
            acts={ACTS} steps={steps} predictFor={predictFor} formulaFor={formulaFor}
            renderStep={(step) => <Scene step={step} rag={data} prep={prep} />}
            explore={prep && <Explore rag={data} prep={prep} state={explore} setState={setExplore} />}
            load={{ ready: !!prep, error, retry }}
            code={{ title: 'Deduplicate, pack and order, in Python', source: codeExample }}
            quizQuestions={quizQuestions}
            sidebar={(
                <>
                    <SideCard title="What a good prompt carries">
                        <ul className="text-sm text-slate-400 space-y-2 leading-relaxed">
                            <li>An instruction to use only the sources, and to say when they fall short.</li>
                            <li>A label on every source, so each claim can be checked.</li>
                            <li>Whole passages: a sentence cut in half can reverse its meaning.</li>
                        </ul>
                        <p className="text-xs text-slate-500 mt-3">Token counts come from MiniLM&apos;s WordPiece tokenizer. Another model&apos;s tokenizer will count differently.</p>
                    </SideCard>
                    <Misconception claim="The context window is huge now, so send everything.">
                        <p>Extra passages are mostly noise. At {BUDGET} tokens {prep ? pct(prep.budgets.find(b => b.budget === BUDGET).share) : '23%'} of the context came from relevant pages; at 600 tokens only {prep ? pct(prep.budgets[prep.budgets.length - 1].share) : '11%'}.</p>
                        <p>Recall does rise, from {prep ? f3(prep.budgets.find(b => b.budget === BUDGET).recall) : '0.667'} to {prep ? f3(prep.budgets[prep.budgets.length - 1].recall) : '0.880'}, so the right size is a trade you measure, not a maximum you fill.</p>
                    </Misconception>
                </>
            )}
        />
    );
}
