"use client";

import React, { useState } from 'react';
import { Compass, MousePointer2, Check, CircleDot } from 'lucide-react';
import Tex from '@/components/math/Tex';
import InCode from '@/components/ml/InCode';
import SourceChip from '@/components/ml/SourceChip';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, LoadingCard, LoadError, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* The page shell and small pieces the retrieval pages of RAG and Vector
   Search share: keyword vs semantic search, reranking, context assembly, the
   pipeline and evaluation all list ranked pages of the same 202-page corpus.
   Each page keeps its own steps, scenes, predict rules and quiz. */

/**
 * Header, Guided/Explore tabs, player, prompt, explanation, formula, code
 * panel, sidebar and quiz.
 *
 *   load     { ready, error, retry }   from useLoaded
 *   renderStep(step)                   the scene
 *   explore                            the Explore panel (the page owns its state)
 *   formulaFor(step)                   LaTeX for the step on screen, or ''
 */
export default function RagPage({
    title, lede, buildsOn, source, acts, steps, predictFor, formulaFor, renderStep, explore, load, code, sidebar, quizQuestions, minHeight = 'min-h-[400px]',
}) {
    const [mode, setMode] = useState('guided');
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const play = useStepPlayback(steps, 1700);
    const predict = usePredict(steps, play.current, predictFor, play.pause);
    const step = play.step;
    const formula = step ? formulaFor(step) : '';
    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="RAG and Vector Search" sectionHref="/rag-and-vector-search" title={title} accent="pink" buildsOn={buildsOn}>{lede}</PageHeader>
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} accent="pink" />
                        <SourceChip kind="real">{source}</SourceChip>
                    </div>
                    {load.error ? (
                        <LoadError what="The page corpus and its vectors" error={load.error} onRetry={load.retry} accent="pink" />
                    ) : !load.ready ? (
                        <LoadingCard text="Loading 202 page descriptions and their vectors…" />
                    ) : mode === 'explore' ? explore : step && (
                        <>
                            <GuidedPlayer acts={acts} steps={steps} play={play} predict={predict} accent="pink" minHeight={minHeight}>{renderStep(step)}</GuidedPlayer>
                            {predict.prompt && <PredictPrompt predict={predict} accent="pink" />}
                            <ExplanationBox text={step.explanation} predict={predict} accent="pink" />
                            {formula && <FormulaCard>{formula}</FormulaCard>}
                        </>
                    )}
                    <InCode title={code.title} code={code.source} />
                </div>
                <aside className="space-y-4">
                    {sidebar}
                    <SideCard title="Check yourself">
                        <QuizCard questions={quizQuestions} quizState={quizState} setQuizState={setQuizState} accent="pink" />
                    </SideCard>
                </aside>
            </div>
        </div>
    );
}

export function SideCard({ title, children }) {
    return (
        <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
            <h2 className="text-sm font-semibold text-white mb-3">{title}</h2>
            {children}
        </div>
    );
}

export function FormulaCard({ children }) {
    return (
        <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 text-slate-100 text-sm sm:text-base overflow-x-auto">
            <Tex block>{children}</Tex>
        </div>
    );
}

/** The Explore panel's card. */
export function ExploreCard({ children }) {
    return <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 space-y-4">{children}</div>;
}

/**
 * Pages in rank order. Each item is { id, title, score, grade, tone, note }:
 * grade 2 shows a green tick, 1 a green dot; tone 'on' highlights the row and
 * 'dim' fades it.
 */
export function RankedList({ title, items, empty = 'No results.', onSelect, selected = null, start = 1 }) {
    return (
        <div className="min-w-0 space-y-1">
            {title && <p className="text-xs font-semibold text-slate-300">{title}</p>}
            {items.length === 0 && <p className="text-xs text-slate-500">{empty}</p>}
            <ol className="space-y-1" aria-label={typeof title === 'string' ? title : 'Ranked pages'}>
                {items.map((it, i) => {
                    const cls = it.tone === 'on' || selected === it.id ? 'bg-pink-500/15 border-pink-500/40' : it.tone === 'dim' ? 'bg-slate-900 border-slate-800 opacity-50' : 'bg-slate-800/40 border-slate-700/50';
                    const body = (
                        <>
                            <span className="w-5 text-right font-mono text-slate-500 flex-shrink-0">{it.rank ?? start + i}</span>
                            <span className="w-3.5 flex-shrink-0">
                                {it.grade === 2 && <Check className="h-3.5 w-3.5 text-emerald-400" aria-label="grade 2, answers the question" />}
                                {it.grade === 1 && <CircleDot className="h-3.5 w-3.5 text-emerald-600" aria-label="grade 1, related" />}
                            </span>
                            <span className="truncate min-w-0 flex-1 text-left text-slate-200" title={it.title}>{it.title}</span>
                            {it.note && <span className="text-[11px] text-slate-500 flex-shrink-0">{it.note}</span>}
                            {it.score !== undefined && <span className="font-mono tabular-nums text-pink-200 flex-shrink-0">{it.score}</span>}
                        </>
                    );
                    return (
                        <li key={it.id}>
                            {onSelect
                                ? <button onClick={() => onSelect(it.id)} aria-pressed={selected === it.id} className={`w-full flex items-center gap-2 text-xs px-2 py-1 rounded border hover:border-pink-500/60 ${cls}`}>{body}</button>
                                : <div className={`flex items-center gap-2 text-xs px-2 py-1 rounded border transition-colors ${cls}`}>{body}</div>}
                        </li>
                    );
                })}
            </ol>
        </div>
    );
}

export const GradeKey = () => (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
        <span className="flex items-center gap-1"><Check className="h-3 w-3 text-emerald-400" />grade 2: answers the question</span>
        <span className="flex items-center gap-1"><CircleDot className="h-3 w-3 text-emerald-600" />grade 1: related</span>
        <span>no mark: not relevant</span>
    </p>
);

/** Big numbers with captions: [[value, caption], …]. */
export function StatTiles({ tiles }) {
    return (
        <div className={`grid grid-cols-2 gap-2 text-center ${tiles.length === 3 ? 'sm:grid-cols-3' : tiles.length > 3 ? 'sm:grid-cols-4' : ''}`}>
            {tiles.map(([v, l]) => (
                <div key={l} className="bg-slate-800/40 rounded-lg p-2 border border-slate-700/50">
                    <p className="text-xl font-bold text-pink-200 font-mono">{v}</p>
                    <p className="text-[11px] text-slate-500">{l}</p>
                </div>
            ))}
        </div>
    );
}

/** The recap grid: [[heading, sentence], …]. */
export function RecapCards({ cards }) {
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

/** A table of numbers; each row is { key, cells, on }. The first column is text, the rest right-aligned. */
export function NumberTable({ head, rows }) {
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-xs">
                <thead>
                    <tr className="text-slate-500 border-b border-slate-700/50">
                        {head.map((h, i) => <th key={i} className={`py-1 font-medium ${i ? 'text-right pl-2' : 'text-left'}`}>{h}</th>)}
                    </tr>
                </thead>
                <tbody>
                    {rows.map(r => (
                        <tr key={r.key} className={`border-b border-slate-800/80 ${r.on ? 'bg-pink-500/10 text-pink-100' : 'text-slate-300'}`}>
                            {r.cells.map((c, i) => <td key={i} className={`py-1.5 ${i ? 'text-right font-mono pl-2' : 'pr-2'}`}>{c}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

/** The 28 graded questions as a select. */
export function QuestionSelect({ rag, value, onChange, id = 'rag-question' }) {
    return (
        <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs text-slate-400" htmlFor={id}>Question</label>
            <select id={id} value={value} onChange={e => onChange(Number(e.target.value))}
                className="min-w-0 max-w-full flex-1 bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-xs text-slate-100">
                {rag.queries.map((x, i) => <option key={x.id} value={i}>{x.text}</option>)}
            </select>
        </div>
    );
}

/** An amber "break it" button that turns into Repair. */
export function BreakButton({ broken, onBreak, onRepair, icon: Icon, repairIcon: RepairIcon, children }) {
    return broken ? (
        <button onClick={onRepair} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700"><RepairIcon className="h-4 w-4" />Repair</button>
    ) : (
        <button onClick={onBreak} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-200 border border-amber-500/30 hover:bg-amber-500/25"><Icon className="h-4 w-4" />{children}</button>
    );
}
