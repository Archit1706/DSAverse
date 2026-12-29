"use client";

import React, { useMemo, useState } from 'react';
import { MessageCircleQuestion, Search, Blend, ArrowDownWideNarrow, FileStack, Quote, BarChart3, ListChecks, Unplug, RotateCcw, ChevronRight } from 'lucide-react';
import { loadRagData } from '@/lib/ml/embeddings';
import useLoaded from '@/lib/ml/useLoaded';
import { searchRuns, packPassages, splitSentences, terms } from '@/lib/ml/retrieval';
import { DOC_TOKENS, QUERY_TOKENS, LABEL_TOKENS } from '@/lib/ml/ragTokens';
import { rankedChoices } from '@/lib/ml/predictChoices';
import ShapeTag from '@/components/ml/ShapeTag';
import ParamSlider from '@/components/math/ParamSlider';
import RagPage, {
    SideCard, FormulaCard, ExploreCard, RankedList, GradeKey, StatTiles, RecapCards, NumberTable, QuestionSelect, BreakButton,
} from '@/components/ml/RagKit';
import { ModeTabs, Misconception, BreakNote } from '@/components/ml/GuidedPlayer';

/* ── what the page computes ───────────────────────────────
   One pipeline over the site's 202 page descriptions: BM25 and MiniLM
   search, reciprocal rank fusion, cross-encoder reranking, packing into a
   token budget, and an extractive answer: the sentence of the top source that
   shares the most weight of words with the question, quoted with its label.
   There is no language model here. The prompt shown is the one a language
   model would be sent. Embeddings and cross-encoder scores were computed
   offline for the 28 graded questions; everything else runs in the browser. */

const BUDGET = 160;
const DEDUPE = 0.7;
const THRESHOLD = 0;             // decline when the best cross-encoder score is below this
const INSTRUCTION = 'Answer the question using only the sources below. Cite them as [1], [2]. If they do not contain the answer, say so.';
const INSTRUCTION_TOKENS = 31;
/* The tour's questions. Reranking rescues the first; the second works all
   the way; the third is declined, rightly; the fourth is declined although the
   right page came first. `budget` varies so that the number of sources that
   fit, and the button that says so, differ from one question to the next. */
const PRESETS = [
    { qi: 14, budget: 160, slot: 2 },
    { qi: 8, budget: 120, slot: 1 },
    { qi: 13, budget: 200, slot: 3 },
    { qi: 20, budget: 90, slot: 0 },
];

const ACTS = [
    { id: 1, label: 'Question', icon: MessageCircleQuestion },
    { id: 2, label: 'Search', icon: Search },
    { id: 3, label: 'Fuse', icon: Blend },
    { id: 4, label: 'Rerank', icon: ArrowDownWideNarrow },
    { id: 5, label: 'Assemble', icon: FileStack },
    { id: 6, label: 'Answer', icon: Quote },
    { id: 7, label: 'Measured', icon: BarChart3 },
    { id: 8, label: 'Recap', icon: ListChecks },
];
const STAGES = ['Question', 'Search', 'Fuse', 'Rerank', 'Assemble', 'Answer'];

const f2 = (x) => x.toFixed(2);
const minus = (x) => f2(x).replace('-', '−');
const f3 = (x) => x.toFixed(3);
const f4 = (x) => x.toFixed(4);
const costOf = (id) => DOC_TOKENS[id] + LABEL_TOKENS;
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const listText = (l) => (l.length <= 1 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`);
const firstHit = (ids, grades) => { const i = ids.findIndex(d => grades.has(d)); return i < 0 ? null : i + 1; };

/** The description without its leading title sentence, split into sentences. */
function bodySentences(doc) {
    const body = doc.text.startsWith(`${doc.title}. `) ? doc.text.slice(doc.title.length + 2) : doc.text;
    return splitSentences(body);
}

/** Each sentence of a page with the question words it shares, weighed by idf. The best one is quoted; ties go to the first. */
function scoreSentences(runs, doc, queryTerms) {
    const q = new Set(queryTerms);
    const list = bodySentences(doc).map(text => {
        const matched = [...new Set(terms(text))].filter(t => q.has(t)).map(t => ({ term: t, idf: runs.bm25.idf(t) }));
        return { text, matched, score: matched.reduce((s, m) => s + m.idf, 0) };
    });
    let best = 0;
    list.forEach((s, i) => { if (s.score > list[best].score) best = i; });
    return { list, best };
}

/**
 * Run every stage for one question.
 * config: { retriever: 'keyword' | 'semantic' | 'hybrid', rerank, budget, threshold, removeRelevant }
 * Pages found only by keyword have no cross-encoder score (they were outside
 * the 30 candidates scored offline), so reranking leaves them behind the
 * scored ones, in their fused order.
 */
function runPipeline(rag, runs, qi, config) {
    const { retriever = 'hybrid', rerank = true, budget = BUDGET, threshold = THRESHOLD, removeRelevant = false } = config;
    const g = runs.grades[qi];
    const keep = (id) => !removeRelevant || !g.has(id);
    const found = (retriever === 'keyword' ? runs.keyword[qi] : retriever === 'semantic' ? runs.semantic[qi].slice(0, 30) : runs.hybrid[qi]).filter(keep);
    const cross = new Map(runs.candidates[qi].map(r => [r.doc, r.cross]));
    const ranked = rerank
        ? [...found.filter(d => cross.has(d)).sort((a, b) => cross.get(b) - cross.get(a) || a - b), ...found.filter(d => !cross.has(d))]
        : found;
    const packed = packPassages(ranked.slice(0, 20), rag.docVectors, costOf, budget, DEDUPE);
    const sources = packed.kept;
    const top = sources[0] ?? null;
    const topScore = rerank && top !== null && cross.has(top) ? cross.get(top) : null;
    const sentences = top === null ? null : scoreSentences(runs, rag.docs[top], runs.queryTerms[qi]);
    const declined = top === null || (rerank && (topScore === null || topScore < threshold));
    return {
        found, ranked, cross, packed, sources, top, topScore, sentences, declined,
        right: top !== null && g.has(top),
        answer: top === null ? null : sentences.list[sentences.best].text,
    };
}

function promptText(rag, qi, sources) {
    const block = sources.length ? `Sources:\n${sources.map((d, i) => `[${i + 1}] ${rag.docs[d].text}`).join('\n')}\n\n` : '';
    return `${INSTRUCTION}\n\n${block}Question: ${rag.queries[qi].text}\nAnswer:`;
}

/** Counts over the 28 questions: answered, answered from a relevant page, declined, and declined although it would have been right. */
function tally(rag, runs, config) {
    const rows = rag.queries.map((_, qi) => runPipeline(rag, runs, qi, config));
    const answered = rows.filter(r => !r.declined);
    return {
        answered: answered.length, right: answered.filter(r => r.right).length,
        declined: rows.length - answered.length, missedRight: rows.filter(r => r.declined && r.right).length,
        topRight: rows.filter(r => r.right).length,
    };
}

const CONFIGS = [
    ['Keyword only', { retriever: 'keyword', rerank: false }],
    ['Semantic only', { retriever: 'semantic', rerank: false }],
    ['Hybrid', { retriever: 'hybrid', rerank: false }],
    ['Hybrid + rerank', { retriever: 'hybrid', rerank: true, threshold: -Infinity }],
];
const CUTOFFS = [-12, -8, -4, -2, 0, 2, 4, 6];

function prepare(rag) {
    const runs = searchRuns(rag);
    return {
        runs,
        configs: CONFIGS.map(([name, c]) => ({ name, ...tally(rag, runs, c) })),
        cutoffs: CUTOFFS.map(t => ({ threshold: t, ...tally(rag, runs, { threshold: t }) })),
    };
}

function generateSteps(rag, prep, preset) {
    const { qi, budget, slot } = preset;
    const steps = [];
    const { runs } = prep;
    const run = runPipeline(rag, runs, qi, { budget });
    const s = (act, data, explanation) => steps.push({ act, actName: ACTS[act - 1].label, stage: Math.min(act, 6), qi, budget, run, ...data, explanation: explanation.trim() });
    const title = (id) => rag.docs[id].title;
    const g = runs.grades[qi];
    const at = { kw: firstHit(runs.keyword[qi], g), sem: firstHit(runs.semantic[qi], g), hy: firstHit(runs.hybrid[qi], g), rr: firstHit(run.ranked, g) };
    const where = (r) => (r === null ? 'not in the list at all' : `at rank ${r}`);

    s(1, { kind: 'question' },
        `The question is “${rag.queries[qi].text}”. It is used in two forms: as ${runs.queryTerms[qi].length} keyword terms and as one MiniLM vector of 384 numbers. The knowledge base is this site's ${rag.docs.length} page descriptions, embedded once in advance.`);
    s(2, { kind: 'search' },
        `Both searches run at once. The first relevant page is ${where(at.kw)} for keyword search, and ${where(at.sem)} for the embeddings.`);
    const top = runs.fused[qi][0];
    s(3, { kind: 'fuse' },
        `Reciprocal rank fusion merges the two top-30 lists into ${runs.fused[qi].length} pages. ${title(top.id)} leads with ${f4(top.score)}, ${top.ranks.every(r => r !== null) ? `from rank ${top.ranks[0]} by keyword and ${top.ranks[1]} by meaning` : 'from one list only'}. The first relevant page is now ${where(at.hy)}.`);
    const move = at.rr < at.hy ? `lifts the first relevant page from ${ordinal(at.hy)} to ${ordinal(at.rr)}` : at.rr > at.hy ? `drops the first relevant page from ${ordinal(at.hy)} to ${ordinal(at.rr)}` : `leaves the first relevant page ${ordinal(at.rr)}`;
    s(4, { kind: 'rerank' },
        `The cross-encoder reads the question with each of 30 candidates and ${move}. ${title(run.ranked[0])} is on top with a score of ${minus(run.cross.get(run.ranked[0]))}.`);
    const offered = run.packed.log.slice(0, 6).map(e => ({ id: e.id, title: title(e.id), text: DOC_TOKENS[e.id], cost: e.cost }));
    // The prompt is about plain packing in rank order: how many of the leading pages fit before one does not.
    let fit = 0, total = 0;
    for (const o of offered) { if (total + o.cost > budget) break; total += o.cost; fit++; }
    s(5, { kind: 'fit', offered, fit, slot },
        `Sources may take ${budget} tokens. Each page costs its text plus ${LABEL_TOKENS} tokens for its label.`);
    const skipped = run.packed.log.filter(e => e.action === 'near').map(e => title(e.id));
    s(5, { kind: 'prompt' },
        `${fit === 1 ? 'One leading page fits' : `The first ${fit} pages fit`} in ${total} tokens${run.sources.length > fit ? `, and packing then skips ahead and also fits ${listText(run.sources.slice(fit).map(title))}` : ''}. The prompt holds ${run.sources.length} ${run.sources.length === 1 ? 'source' : 'sources'} and ${run.packed.used} tokens of them.${skipped.length ? ` ${listText(skipped)} ${skipped.length === 1 ? 'was' : 'were'} left out as near-duplicates.` : ''} This text is everything the language model would see.`);
    const sen = run.sentences, best = sen.list[sen.best];
    s(6, { kind: 'pick' },
        `With no language model on this page, the answer is extractive: quote the sentence of source [1], ${title(run.top)}, that shares the most idf weight with the question.`);
    s(6, { kind: 'answer' },
        `${sen.list.length > 1 ? `Sentence ${sen.best + 1} wins` : 'The page has a single sentence, which scores'}${sen.list.length > 1 ? ' with' : ''} ${f2(best.score)}${best.matched.length ? '' : ' (no sentence shares a word, so the first is used)'}. ${run.declined
            ? `But the top score, ${minus(run.topScore)}, is below the cut-off of ${THRESHOLD}, so the pipeline declines instead of quoting. ${run.right ? 'Here that costs a good answer: the top page was the right one.' : `Rightly: ${title(run.top)} does not answer the question.`}`
            : `The top score, ${minus(run.topScore)}, clears the cut-off of ${THRESHOLD}, so the pipeline answers and cites [1]${run.right ? ', a relevant page' : ', which is not a relevant page'}.`} ${run.declined ? 'The instruction in the prompt asks a language model to do the same.' : 'A language model given the same prompt would write the answer in its own words.'}`);

    const [kw, sem, hy, rr] = prep.configs;
    s(7, { kind: 'configs' },
        `Over the 28 questions, source [1] is a relevant page ${kw.topRight} times with keyword search, ${sem.topRight} with embeddings, ${hy.topRight} with the hybrid and ${rr.topRight} with reranking. In the other ${28 - rr.topRight} the best pipeline here still puts a wrong page first, looking just as confident to the reader.`);
    const zero = prep.cutoffs.find(c => c.threshold === THRESHOLD);
    s(7, { kind: 'cutoffs' },
        `Declining is the safety valve. With a cut-off of ${THRESHOLD} the pipeline answers ${zero.answered} questions, ${zero.right === zero.answered ? 'all' : zero.right} from a relevant page, and declines ${zero.declined}, ${zero.missedRight} of which it had right. A lower cut-off answers more and errs more. Which mistake is worse depends on who is asking.`);
    s(8, { kind: 'recap' },
        'Retrieve, fuse, rerank, assemble, answer with citations, and decline when the evidence is weak. Every stage can lose the right page and no later stage can bring it back, so the way to improve a pipeline is to measure each one. Next: evaluating retrieval.');
    return steps;
}

function predictFor(step, next) {
    if (!next) return null;
    if (step.kind === 'fit') {
        const slips = [step.fit - 1, step.fit + 1, step.fit - 2, step.fit + 2, step.fit + 3].filter(n => n >= 0);
        const { options, correct } = rankedChoices(step.fit, slips, { slot: step.slot, fmt: String });
        let sum = 0;
        const parts = step.offered.slice(0, step.fit + 1).map(o => { sum += o.cost; return sum; });
        return {
            question: `Adding pages from the top, how many fit in ${step.budget} tokens before one does not?`,
            options, correct,
            because: `The running total with labels goes ${parts.join(', ')}; ${step.fit === step.offered.length ? 'all of them fit' : `the last passes ${step.budget}`}, so ${step.fit} fit.`,
        };
    }
    return null;
}

function formulaFor(step) {
    const { run } = step;
    if (step.kind === 'question') return String.raw`q \mapsto \big(\{t_1, \dots\},\ E(q) \in \mathbb{R}^{384}\big)`;
    if (step.kind === 'search') return String.raw`\text{BM25}(q, d) \qquad\text{and}\qquad \cos(q, d) = E(q) \cdot E(d)`;
    if (step.kind === 'fuse') return String.raw`\text{RRF}(d) = \sum_{\text{lists}} \frac{1}{60 + \text{rank}(d)}`;
    if (step.kind === 'rerank') return String.raw`f(q, d_1) = ${f2(run.cross.get(run.ranked[0]))} \ge f(q, d_2) = ${f2(run.cross.get(run.ranked[1]))} \ge \dots`;
    if (step.kind === 'fit') return String.raw`\sum_i (\text{tokens}_i + ${LABEL_TOKENS}) \le ${step.budget}`;
    if (step.kind === 'prompt') return String.raw`\text{prompt} \approx ${INSTRUCTION_TOKENS} + ${QUERY_TOKENS[step.qi]} + ${run.packed.used} = ${INSTRUCTION_TOKENS + QUERY_TOKENS[step.qi] + run.packed.used} \text{ tokens, plus the section headings}`;
    if (step.kind === 'pick') return String.raw`\text{score}(s) = \sum_{t \in q \cap s} \text{idf}(t)`;
    if (step.kind === 'answer') return String.raw`\text{answer if } \max_d f(q, d) \ge ${THRESHOLD}: \quad ${f2(run.topScore)} ${run.declined ? '<' : '\\ge'} ${THRESHOLD}`;
    return '';
}

const quizQuestions = [
    {
        question: 'A RAG system gives a wrong answer with a real citation. What is the first thing to check?',
        options: [
            'Whether the retrieved sources contained the answer',
            'Whether the language model is large enough for the question',
            'Whether the temperature was set too high for a factual answer',
            'Whether the question was too long',
        ],
        correct: 0,
        explanation: 'The model can only ground its answer in the sources it was sent. If the right passage is missing from the prompt, no change to the model or its temperature will put it there. Look at the prompt first, then trace back to the stage that lost the page.',
    },
    {
        question: 'Raising the score below which the pipeline declines to answer…',
        options: [
            'improves both the coverage and the accuracy of the answers',
            'gives fewer wrong answers but declines more good questions',
            'changes which page is ranked first for the declined questions',
            'makes retrieval faster',
        ],
        correct: 1,
        explanation: 'The cut-off only chooses which results to act on. At 0 this pipeline answered 15 questions, all from a relevant page, and declined 13, of which it had 6 right. Higher cut-offs trade away more good answers for safety.',
    },
    {
        question: 'What does the language model itself add at the end of a RAG pipeline?',
        options: [
            'It searches the knowledge base again for anything that was missed',
            'It checks that every source is true before the answer is shown',
            'It re-ranks the sources by relevance',
            'It writes an answer from the question and the sources',
        ],
        correct: 3,
        explanation: 'Retrieval, reranking and assembly happen before the model runs. The model reads one prompt and generates text from it. It does not verify the sources, which is why they must be good and why citations matter.',
    },
];

const codeExample = `# The whole pipeline as one function. Each stage is a page of this section.
def answer(question, index, llm, budget=1500, threshold=0.0):
    by_words   = index.bm25(question, k=30)               # exact terms
    by_meaning = index.nearest(embed(question), k=30)     # MiniLM + HNSW
    candidates = rrf([by_words, by_meaning])[:30]

    scores = cross_encoder.predict([(question, d.text) for d in candidates])
    ranked = [d for _, d in sorted(zip(scores, candidates), key=lambda p: -p[0])]
    if max(scores) < threshold:
        return "I could not find this in the sources."

    sources = assemble(ranked, budget)                    # dedupe, pack, order
    prompt = (
        "Answer the question using only the sources below. Cite them as [1], [2]. "
        "If they do not contain the answer, say so.\\n\\nSources:\\n"
        + "\\n".join(f"[{i}] {d.text}" for i, d in enumerate(sources, 1))
        + f"\\n\\nQuestion: {question}\\nAnswer:"
    )
    return llm(prompt)                                    # the only generative step`;

/* ── scenes ─────────────────────────────────────────────── */

function StageBar({ stage, lost = null }) {
    return (
        <ol className="flex flex-wrap items-center gap-1 text-xs" aria-label="Pipeline stages">
            {STAGES.map((name, i) => {
                const n = i + 1;
                const cls = lost === name ? 'bg-amber-500/20 border-amber-500/50 text-amber-200' : n === stage ? 'bg-pink-500/20 border-pink-400/60 text-pink-100' : n < stage ? 'bg-slate-800 border-slate-700 text-slate-300' : 'border-slate-800 text-slate-600';
                return (
                    <li key={name} className="flex items-center gap-1">
                        <span className={`px-2 py-1 rounded-md border ${cls}`}>{name}</span>
                        {n < STAGES.length && <ChevronRight className="h-3 w-3 text-slate-600" />}
                    </li>
                );
            })}
        </ol>
    );
}

const PromptBox = ({ text }) => (
    <div className="bg-slate-950 border border-slate-700/50 rounded-lg p-3 text-xs font-mono text-slate-300 whitespace-pre-wrap break-words max-h-80 overflow-y-auto">{text}</div>
);

function SentenceTable({ rag, run, hideTotals = false }) {
    return (
        <div className="space-y-2">
            <p className="text-xs text-slate-400">Source [1]: {rag.docs[run.top].title}</p>
            {run.sentences.list.map((x, i) => (
                <div key={i} className={`rounded-lg border p-2 text-xs ${!hideTotals && i === run.sentences.best ? 'bg-pink-500/15 border-pink-500/40' : 'bg-slate-800/40 border-slate-700/50'}`}>
                    <p className="text-slate-200"><span className="text-slate-500 mr-1">{i + 1}.</span>{x.text}</p>
                    <p className="mt-1 text-slate-400 flex flex-wrap items-center gap-1">
                        {x.matched.length ? x.matched.map(m => <code key={m.term} className="px-1.5 py-0.5 rounded bg-slate-800 text-pink-200">{m.term} {f2(m.idf)}</code>) : 'no question words'}
                        {!hideTotals && <span className="font-mono ml-auto text-slate-300">{f2(x.score)}</span>}
                    </p>
                </div>
            ))}
        </div>
    );
}

function AnswerBox({ rag, run }) {
    if (run.declined) {
        return (
            <div className="bg-slate-800/60 border border-slate-600 rounded-lg p-4">
                <p className="text-sm text-slate-200">I could not find this in the sources.</p>
                <p className="text-xs text-slate-500 mt-1">{run.top === null ? 'No sources were retrieved.' : `Closest page: ${rag.docs[run.top].title}${run.topScore !== null ? `, score ${minus(run.topScore)}` : ''}`}</p>
            </div>
        );
    }
    return (
        <div className="bg-pink-500/10 border border-pink-500/40 rounded-lg p-4">
            <p className="text-sm text-slate-100">“{run.answer}” <span className="text-pink-300 font-mono">[1]</span></p>
            <p className="text-xs text-slate-400 mt-1">[1] <a href={rag.docs[run.top].route} className="text-pink-300 underline hover:text-pink-200">{rag.docs[run.top].title}</a></p>
        </div>
    );
}

function Scene({ step, rag, prep }) {
    const { kind, qi, run } = step;
    const { runs } = prep;
    const g = runs.grades[qi];
    const row = (id, extra) => ({ id, title: rag.docs[id].title, grade: g.get(id), ...extra });
    let body = null;
    if (kind === 'question') {
        body = (
            <div className="space-y-3">
                <p className="text-lg text-slate-100">“{rag.queries[qi].text}”</p>
                <p className="text-xs text-slate-400">Terms: {runs.queryTerms[qi].map((t, i) => <code key={i} className="mx-0.5 px-1.5 py-0.5 rounded bg-slate-800 text-pink-200">{t}</code>)}</p>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400"><ShapeTag names={['d']} shape={[384]} label="E(q)" /><ShapeTag names={['pages', 'd']} shape={[rag.docs.length, 384]} label="index" /></div>
                <p className="font-mono text-[11px] text-slate-500 break-words">E(q) = [{Array.from(rag.queryVectors[qi].slice(0, 8)).map(x => x.toFixed(3)).join(', ')}, …]</p>
            </div>
        );
    } else if (kind === 'search') {
        body = (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <RankedList title={`Keyword, ${runs.keyword[qi].length} matched`} items={runs.keywordScored[qi].slice(0, 7).map(r => row(r.id, { score: f2(r.score) }))} />
                <RankedList title="Semantic, top 7" items={runs.semanticScored[qi].slice(0, 7).map(r => row(r.id, { score: f3(r.score) }))} />
            </div>
        );
    } else if (kind === 'fuse') {
        body = <RankedList title="Fused, top 9" items={runs.fused[qi].slice(0, 9).map(r => row(r.id, { score: f4(r.score), note: `k ${r.ranks[0] ?? '—'} · s ${r.ranks[1] ?? '—'}` }))} />;
    } else if (kind === 'rerank') {
        const pos = new Map(runs.hybrid[qi].map((d, i) => [d, i + 1]));
        body = <RankedList title="Reranked, top 9" items={run.ranked.slice(0, 9).map(d => row(d, { score: f2(run.cross.get(d)), note: `was ${pos.get(d)}` }))} />;
    } else if (kind === 'fit') {
        body = <NumberTable head={['Page, best first', 'Text tokens', 'Label', 'Cost']} rows={step.offered.map(o => ({ key: o.id, cells: [o.title, o.text, `+${LABEL_TOKENS}`, o.cost] }))} />;
    } else if (kind === 'prompt') {
        body = <PromptBox text={promptText(rag, qi, run.sources)} />;
    } else if (kind === 'pick') {
        body = <SentenceTable rag={rag} run={run} hideTotals />;
    } else if (kind === 'answer') {
        body = <div className="space-y-3"><AnswerBox rag={rag} run={run} /><SentenceTable rag={rag} run={run} /></div>;
    } else if (kind === 'configs') {
        return (
            <div className="w-full space-y-4">
                <NumberTable head={['Pipeline', 'Source [1] is relevant']} rows={prep.configs.map(c => ({ key: c.name, on: c.topRight === Math.max(...prep.configs.map(x => x.topRight)), cells: [c.name, `${c.topRight} of 28`] }))} />
                <div className="space-y-1.5">{prep.configs.map(c => <div key={c.name} className="flex items-center gap-2 text-[11px] text-slate-400"><span className="w-28 truncate">{c.name}</span><div className="flex-1 h-3 bg-slate-800 rounded overflow-hidden"><div className="h-full bg-pink-400" style={{ width: `${(100 * c.topRight) / 28}%` }} /></div></div>)}</div>
            </div>
        );
    } else if (kind === 'cutoffs') {
        return (
            <div className="w-full space-y-3">
                <NumberTable head={['Cut-off', 'Answered', 'From a relevant page', 'From a wrong page', 'Declined although right']}
                    rows={prep.cutoffs.map(c => ({ key: c.threshold, on: c.threshold === THRESHOLD, cells: [c.threshold, c.answered, c.right, c.answered - c.right, c.missedRight] }))} />
                <p className="text-[11px] text-slate-500">Hybrid + rerank, all 28 questions. The cut-off applies to the top cross-encoder score.</p>
            </div>
        );
    } else {
        const rr = prep.configs[3], zero = prep.cutoffs.find(c => c.threshold === THRESHOLD);
        return <RecapCards cards={[
            ['Retrieval picks the evidence', 'Two searches, fused by rank, then a cross-encoder on a short list. A page lost here is lost for good.'],
            ['Assembly writes the prompt', 'Instruction, numbered sources within a budget, question. It is plain text; read it when an answer looks wrong.'],
            ['The model only writes', 'It turns the prompt into prose. This page quotes a sentence instead, so nothing on it is generated.'],
            ['Decline when unsure', `Source [1] was right on ${rr.topRight} of 28. Declining below ${THRESHOLD} left ${zero.answered} answers, ${zero.right} of them right.`],
        ]} />;
    }
    return <div className="w-full space-y-4"><StageBar stage={step.stage} />{body}{['search', 'fuse', 'rerank'].includes(kind) && <GradeKey />}</div>;
}

/* ── explore ────────────────────────────────────────────── */

const BREAKS = {
    search: 'Search returned nothing',
    rerank: 'Reranking skipped',
    missing: 'The right pages are missing',
};

function Explore({ rag, prep, state, setState }) {
    const { tab, qi, text, retriever, budget, threshold, broken } = state;
    const set = (patch) => setState(s => ({ ...s, ...patch }));
    const { runs } = prep;
    const config = { retriever, budget, threshold, rerank: broken !== 'rerank', removeRelevant: broken === 'missing' };
    const run = broken === 'search'
        ? { sources: [], top: null, topScore: null, declined: true, right: false, packed: { used: 0 }, ranked: [], cross: new Map() }
        : runPipeline(rag, runs, qi, config);
    const good = runPipeline(rag, runs, qi, { retriever, budget, threshold });
    const all = useMemo(() => tally(rag, runs, { retriever, budget, threshold }), [rag, runs, retriever, budget, threshold]);
    const g = runs.grades[qi];

    // Free text: keyword search only, because the browser has no embedding model.
    const typed = useMemo(() => {
        const qt = terms(text);
        const hits = qt.length ? runs.docTerms.map((_, i) => i).map(i => ({ id: i, score: qt.length ? [...new Set(qt)].reduce((s, t) => {
            const tf = runs.bm25.tf[i].get(t) ?? 0;
            return s + (tf ? (runs.bm25.idf(t) * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * runs.bm25.lens[i]) / runs.bm25.avgdl)) : 0);
        }, 0) : 0 })).filter(r => r.score > 0).sort((a, b) => b.score - a.score || a.id - b.id) : [];
        const packed = packPassages(hits.slice(0, 20).map(r => r.id), rag.docVectors, costOf, budget, DEDUPE);
        const top = packed.kept[0] ?? null;
        const sentences = top === null ? null : scoreSentences(runs, rag.docs[top], qt);
        return { hits, sources: packed.kept, top, topScore: null, declined: top === null, sentences, answer: top === null ? null : sentences.list[sentences.best].text };
    }, [text, runs, rag, budget]);

    return (
        <div className="space-y-4">
            <ModeTabs modes={[['graded', 'Graded questions'], ['type', 'Ask your own']]} mode={tab} setMode={(t) => set({ tab: t })} accent="pink" />
            {tab === 'type' ? (
                <ExploreCard>
                    <label className="text-xs text-slate-400" htmlFor="rag-text">Ask about a topic on this site</label>
                    <input id="rag-text" value={text} maxLength={100} onChange={e => set({ text: e.target.value })}
                        className="w-full bg-slate-800 border border-slate-700 rounded px-3 py-2 text-sm text-slate-100 focus:border-pink-500 outline-none" />
                    <p className="text-[11px] text-slate-500">This runs a shorter pipeline: keyword search, packing, quoting. Semantic search and reranking need models that are not in your browser, so there is no confidence score here either, and a page that shares one stray word will be quoted.</p>
                    <AnswerBox rag={rag} run={typed} />
                    <RankedList title="Keyword search" items={typed.hits.slice(0, 6).map(r => ({ id: r.id, title: rag.docs[r.id].title, score: f2(r.score), tone: typed.sources.includes(r.id) ? 'on' : 'dim' }))} empty="No page contains any of these words." />
                </ExploreCard>
            ) : (
                <>
                    <ExploreCard>
                        <QuestionSelect rag={rag} value={qi} onChange={(v) => set({ qi: v })} id="pl-question" />
                        <div className="flex flex-wrap items-center gap-3"><span className="text-xs text-slate-400">Search with</span>
                            <ModeTabs modes={[['keyword', 'Keyword'], ['semantic', 'Semantic'], ['hybrid', 'Hybrid']]} mode={retriever} setMode={(r) => set({ retriever: r })} accent="pink" /></div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <ParamSlider label="Token budget for sources" value={budget} onChange={(v) => set({ budget: v })} min={60} max={400} step={10} accent="pink" />
                            <ParamSlider label="Decline below this score" value={threshold} onChange={(v) => set({ threshold: v })} min={-12} max={9} step={0.5} accent="pink" />
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {Object.entries({ search: 'Skip the search', rerank: 'Skip reranking', missing: 'Remove the right pages' }).filter(([k]) => broken === null || broken === k).map(([k, label]) => (
                                <BreakButton key={k} broken={broken === k} onBreak={() => set({ broken: k })} onRepair={() => set({ broken: null })} icon={Unplug} repairIcon={RotateCcw}>{label}</BreakButton>
                            ))}
                        </div>
                        {broken && (
                            <BreakNote>
                                <span className="font-semibold">{BREAKS[broken]}.</span>{' '}
                                {broken === 'search' && 'The prompt below holds a question and no evidence. A language model would have to answer from memory, with nothing to cite and nothing for a reader to check.'}
                                {broken === 'rerank' && `Source [1] is now ${run.top === null ? 'missing' : rag.docs[run.top].title}${run.right ? ', still a relevant page' : ', not a relevant page'}, and with no cross-encoder score the pipeline has lost its reason to decline.`}
                                {broken === 'missing' && `The knowledge base no longer contains the answer. Closest page: ${run.top === null ? 'none' : `${rag.docs[run.top].title}${run.topScore === null ? '' : ` at ${minus(run.topScore)}`}`}. ${run.declined ? 'The cut-off catches it.' : 'The score clears the cut-off, so a wrong page is quoted with a citation.'}`}
                            </BreakNote>
                        )}
                        <StageBar stage={6} lost={broken === 'search' ? 'Search' : broken === 'rerank' ? 'Rerank' : broken === 'missing' ? 'Search' : null} />
                        <AnswerBox rag={rag} run={run} />
                        {run.ranked.length > 0 && <RankedList title={broken === 'rerank' ? 'Top pages, search order' : 'Top pages, reranked'} items={run.ranked.slice(0, 6).map(d => ({ id: d, title: rag.docs[d].title, grade: g.get(d), score: broken !== 'rerank' && run.cross.has(d) ? f2(run.cross.get(d)) : undefined, tone: run.sources.includes(d) ? 'on' : 'dim' }))} />}
                        <GradeKey />
                        <StatTiles tiles={[[all.answered, 'of 28 answered'], [all.right, 'from a relevant page'], [all.answered - all.right, 'from a wrong page'], [all.missedRight, 'declined although right']]} />
                        <p className="text-[11px] text-slate-500">Counts use the unbroken pipeline with your settings.{!broken && good.declined ? ' This question is one it declines.' : ''}</p>
                        <p className="text-xs font-semibold text-slate-300">The prompt a language model would receive</p>
                        <PromptBox text={promptText(rag, qi, run.sources)} />
                    </ExploreCard>
                    <FormulaCard>{String.raw`\text{answer} = \text{LLM}\big(\text{instruction} + \underbrace{${run.sources.length} \text{ sources}}_{${run.packed.used} \text{ tokens}} + \text{question}\big)`}</FormulaCard>
                </>
            )}
        </div>
    );
}

export default function RagPipelinePage() {
    const { data, error, retry } = useLoaded(loadRagData);
    const [presetIdx, setPresetIdx] = useState(0);
    const [explore, setExplore] = useState({ tab: 'graded', qi: 14, text: 'how do hash tables handle collisions', retriever: 'hybrid', budget: BUDGET, threshold: THRESHOLD, broken: null });
    const prep = useMemo(() => (data ? prepare(data) : null), [data]);
    const steps = useMemo(() => (data && prep ? generateSteps(data, prep, PRESETS[presetIdx]) : []), [data, prep, presetIdx]);
    const zero = prep?.cutoffs.find(c => c.threshold === THRESHOLD);
    return (
        <RagPage
            title="The RAG Pipeline"
            lede="Ask a question about this site and follow it through every stage, from two searches to a cited answer and the exact prompt a language model would receive."
            buildsOn={[['Context Assembly', '/rag-and-vector-search/context-assembly'], ['Why LLMs Hallucinate', '/language-models/why-llms-hallucinate']]}
            source="202 real pages · real scores · the answer is quoted, not generated"
            acts={ACTS} steps={steps} predictFor={predictFor} formulaFor={formulaFor}
            renderStep={(step) => (
                <div className="space-y-4">
                    <label className="flex flex-wrap items-center gap-2 text-xs text-slate-400">Question
                        <select value={presetIdx} onChange={e => setPresetIdx(Number(e.target.value))} className="min-w-0 max-w-full flex-1 bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-xs text-slate-100">
                            {PRESETS.map((p, i) => <option key={p.qi} value={i}>{data.queries[p.qi].text}</option>)}
                        </select>
                    </label>
                    <Scene step={step} rag={data} prep={prep} />
                </div>
            )}
            explore={prep && <Explore rag={data} prep={prep} state={explore} setState={setExplore} />}
            load={{ ready: !!prep, error, retry }}
            code={{ title: 'The pipeline as one function (Python outline)', source: codeExample }}
            quizQuestions={quizQuestions}
            sidebar={(
                <>
                    <SideCard title="Where is the language model?">
                        <p className="text-sm text-slate-400 leading-relaxed">Not here. The last stage on this page quotes a sentence word for word. A real system sends the prompt you see to a language model, which would write a fluent answer from exactly that text.</p>
                        <p className="text-sm text-slate-400 leading-relaxed mt-2">Everything before that call is the same, and a page lost there cannot be put back by the model.</p>
                    </SideCard>
                    <Misconception claim="RAG stops a model from making things up.">
                        <p>It gives the model evidence, and the evidence can be wrong. On these 28 questions the best pipeline put a relevant page first {prep ? prep.configs[3].topRight : 21} times; in the other {prep ? 28 - prep.configs[3].topRight : 7} a faithful model would cite the wrong page.</p>
                        <p>Declining on a weak score removed all of those errors here, at the price of {zero ? zero.missedRight : 6} good answers. That is a result on 28 questions, not a guarantee.</p>
                    </Misconception>
                </>
            )}
        />
    );
}
