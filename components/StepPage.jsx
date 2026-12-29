"use client";

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Pause, Play, RotateCcw, Shuffle, SkipBack, SkipForward, Info, Code2, CheckCircle } from 'lucide-react';
import CodeBlock from '@/components/CodeBlock';

/* The frame of a step-based visualizer: header, playback, explanation, code and
   quiz. A page supplies its steps and draws the stage; everything around the
   stage is the same on every page. Accents are whole class strings because
   Tailwind only emits classes it can see. */
const ACCENTS = {
    blue: {
        header: 'from-blue-600 to-indigo-700', soft: 'text-blue-100', button: 'bg-blue-600 hover:bg-blue-500', bar: 'from-blue-500 to-indigo-500',
        box: 'bg-blue-500/10 border-blue-500/20', icon: 'text-blue-400', text: 'text-blue-200', option: 'hover:border-blue-500', range: 'accent-blue-500',
    },
    cyan: {
        header: 'from-cyan-600 to-sky-700', soft: 'text-cyan-100', button: 'bg-cyan-600 hover:bg-cyan-500', bar: 'from-cyan-500 to-sky-500',
        box: 'bg-cyan-500/10 border-cyan-500/20', icon: 'text-cyan-400', text: 'text-cyan-200', option: 'hover:border-cyan-500', range: 'accent-cyan-500',
    },
    teal: {
        header: 'from-blue-500 to-teal-600', soft: 'text-blue-50', button: 'bg-blue-600 hover:bg-blue-500', bar: 'from-blue-500 to-teal-500',
        box: 'bg-blue-500/10 border-blue-500/20', icon: 'text-blue-400', text: 'text-blue-200', option: 'hover:border-blue-500', range: 'accent-blue-500',
    },
};

function Quiz({ questions, accent }) {
    const [quiz, setQuiz] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const q = questions[quiz.current];
    if (quiz.complete) {
        return (
            <div className="text-center py-4">
                <CheckCircle className="h-8 w-8 text-green-400 mx-auto mb-2" />
                <p className="text-slate-100 font-medium">You got {quiz.score} of {questions.length}</p>
                <button onClick={() => setQuiz({ current: 0, selected: null, answered: false, score: 0, complete: false })}
                    className={`mt-3 px-4 py-2 rounded-lg text-sm text-white ${accent.button}`}>Try again</button>
            </div>
        );
    }
    const answer = (i) => !quiz.answered && setQuiz((s) => ({ ...s, selected: i, answered: true, score: s.score + (i === q.correct ? 1 : 0) }));
    const next = () => setQuiz((s) => (s.current + 1 >= questions.length ? { ...s, complete: true } : { ...s, current: s.current + 1, selected: null, answered: false }));
    const tone = (i) => {
        if (!quiz.answered) return `border-slate-700 text-slate-200 ${accent.option}`;
        if (i === q.correct) return 'border-green-500 bg-green-500/10 text-green-300';
        return i === quiz.selected ? 'border-red-500 bg-red-500/10 text-red-300' : 'border-slate-800 text-slate-500';
    };
    return (
        <div>
            <p className="text-xs text-slate-400 mb-2">Question {quiz.current + 1} of {questions.length}</p>
            <p className="text-sm text-slate-100 mb-3">{q.question}</p>
            <div className="space-y-2">
                {q.options.map((o, i) => (
                    <button key={o} onClick={() => answer(i)} disabled={quiz.answered}
                        className={`w-full text-left text-sm px-3 py-2 rounded-lg border transition-colors ${tone(i)}`}>{o}</button>
                ))}
            </div>
            {quiz.answered && (
                <>
                    <p className="mt-3 text-sm text-slate-300 leading-relaxed">{q.explanation}</p>
                    <button onClick={next} className={`mt-3 px-4 py-2 rounded-lg text-sm text-white ${accent.button}`}>
                        {quiz.current + 1 >= questions.length ? 'See score' : 'Next question'}
                    </button>
                </>
            )}
        </div>
    );
}

export default function StepPage({ accent: accentName, back, title, intro, facts, steps, stage, options, onShuffle, code, language = 'python', aside, notes, quiz }) {
    const accent = ACCENTS[accentName];
    const [at, setAt] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [speed, setSpeed] = useState(1100);
    const last = steps.length - 1;

    // New input, new run: start it from the beginning.
    useEffect(() => { setAt(0); setPlaying(false); }, [steps]);
    useEffect(() => {
        if (!playing) return;
        if (at >= last) { setPlaying(false); return; }
        const t = setTimeout(() => setAt((s) => s + 1), speed);
        return () => clearTimeout(t);
    }, [playing, at, last, speed]);

    // `steps` can shrink a render before the effect above resets `at`.
    const index = Math.min(at, last);
    const step = steps[index];
    const go = (i) => { setPlaying(false); setAt(Math.max(0, Math.min(last, i))); };
    const control = 'p-2.5 rounded-lg bg-slate-800 text-slate-200 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors';

    return (
        <div className="min-h-screen bg-slate-950">
            <div className={`bg-gradient-to-r ${accent.header} text-white`}>
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
                    <Link href={back.href} className={`inline-flex items-center gap-1.5 text-sm hover:text-white ${accent.soft}`}><ArrowLeft className="h-4 w-4" />Back to {back.label}</Link>
                    <h1 className="text-3xl sm:text-4xl font-bold mt-3">{title}</h1>
                    <p className={`mt-2 max-w-3xl leading-relaxed ${accent.soft}`}>{intro}</p>
                    <div className="mt-4 flex flex-wrap gap-2">
                        {facts.map((f) => <span key={f} className="px-3 py-1 rounded-full bg-white/15 text-sm">{f}</span>)}
                    </div>
                </div>
            </div>
            <div className="h-0.5 bg-slate-800"><div className={`h-full bg-gradient-to-r transition-all duration-300 ${accent.bar}`} style={{ width: `${last ? (100 * index) / last : 100}%` }} /></div>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-6 min-w-0">
                    <div className="bg-slate-900/70 rounded-2xl border border-slate-700/50 p-5">
                        {options && <div className="mb-5">{options}</div>}
                        {stage(step)}
                        <div className="mt-5 flex flex-wrap items-center gap-2">
                            <button aria-label="Reset" title="Reset" className={control} onClick={() => go(0)}><RotateCcw className="h-4 w-4" /></button>
                            <button aria-label="Step back" title="Step back" className={control} disabled={index === 0} onClick={() => go(index - 1)}><SkipBack className="h-4 w-4" /></button>
                            <button onClick={() => { if (index >= last) setAt(0); setPlaying((p) => !p); }}
                                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-white text-sm font-medium transition-colors ${accent.button}`}>
                                {playing ? <><Pause className="h-4 w-4" />Pause</> : <><Play className="h-4 w-4" />Play</>}
                            </button>
                            <button aria-label="Step forward" title="Step forward" className={control} disabled={index === last} onClick={() => go(index + 1)}><SkipForward className="h-4 w-4" /></button>
                            {onShuffle && <button aria-label="Shuffle" title="New random input" className={control} onClick={onShuffle}><Shuffle className="h-4 w-4" /></button>}
                            <span className="text-sm text-slate-400 ml-1">Step {index + 1} of {steps.length}</span>
                            <label className="flex items-center gap-2 text-sm text-slate-400 sm:ml-auto">Delay
                                <input type="range" min="200" max="2000" step="100" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className={`w-28 ${accent.range}`} />
                            </label>
                        </div>
                    </div>
                    {notes}
                    <div className="bg-slate-900/70 rounded-2xl border border-slate-700/50 p-5">
                        <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-100 mb-3"><Code2 className={`h-5 w-5 ${accent.icon}`} />Code</h2>
                        <CodeBlock code={code} language={language} />
                    </div>
                </div>
                <div className="space-y-6 min-w-0">
                    <div className={`border rounded-lg p-4 ${accent.box}`} aria-live="polite">
                        <div className="flex items-start gap-2">
                            <Info className={`h-4 w-4 mt-0.5 flex-shrink-0 ${accent.icon}`} />
                            <p className={`text-sm leading-relaxed ${accent.text}`}>{step.explanation}</p>
                        </div>
                    </div>
                    {aside && aside(step)}
                    <div className="bg-slate-900/70 rounded-2xl border border-slate-700/50 p-5">
                        <h2 className="text-lg font-semibold text-slate-100 mb-3">Test yourself</h2>
                        <Quiz questions={quiz} accent={accent} />
                    </div>
                </div>
            </div>
        </div>
    );
}

/** A titled card for a page's own sidebar tables and notes. */
export function Panel({ title, children }) {
    return (
        <div className="bg-slate-900/70 rounded-2xl border border-slate-700/50 p-5">
            <h2 className="text-lg font-semibold text-slate-100 mb-3">{title}</h2>
            {children}
        </div>
    );
}

/** A row of mutually exclusive choices. */
export function Choices({ label, items, value, onChange }) {
    return (
        <div role="group" aria-label={label} className="flex flex-wrap gap-2">
            {items.map((i) => (
                <button key={i.id} onClick={() => onChange(i.id)} aria-pressed={value === i.id}
                    className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${value === i.id ? 'bg-slate-100 border-slate-100 text-slate-900 font-medium' : 'border-slate-700 text-slate-300 hover:border-slate-500 hover:text-white'}`}>
                    {i.name}
                </button>
            ))}
        </div>
    );
}
