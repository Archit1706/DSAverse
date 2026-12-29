"use client";

import React from 'react';
import StepPage, { Panel } from '@/components/StepPage';
import { GROWTH, duration, generateSteps, readable } from '@/lib/visualizers/bigO';

const STEPS = generateSteps();

const quizQuestions = [
    {
        question: 'An O(n²) algorithm takes 1 second on 10,000 items. Roughly how long will it take on 20,000?',
        options: ['About 1 second', 'About 2 seconds', 'About 4 seconds', 'About 20 seconds'],
        correct: 2,
        explanation: 'Doubling n multiplies n² by four. That is the practical use of Big-O: predicting what happens when the input grows.',
    },
    {
        question: 'Why is 3n + 50 written as O(n)?',
        options: ['Constants stop mattering as n grows', 'The constants are too hard to measure', 'Big-O only counts loops, not single steps', 'Computers run the constant part for free'],
        correct: 0,
        explanation: 'For large n the shape of the curve comes from the fastest-growing term. The 50 is fixed, and the 3 depends on the machine, so neither changes how the work scales.',
    },
    {
        question: 'Can an O(n²) algorithm ever beat an O(n log n) one?',
        options: ['No, the smaller class always runs faster', 'Only when both are written in the same language', 'Only if the input contains no duplicates', 'Yes, on small inputs with low overhead'],
        correct: 3,
        explanation: 'Big-O drops constants, and on a few dozen items constants decide. That is why real sort libraries switch to insertion sort for short runs.',
    },
];

const codeExample = `def constant(items):            # O(1)
    return items[0]

def logarithmic(items, target):  # O(log n), items sorted
    lo, hi = 0, len(items) - 1
    while lo <= hi:
        mid = (lo + hi) // 2     # half of what is left disappears
        if items[mid] == target:
            return mid
        if items[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1

def linear(items, target):       # O(n)
    return any(x == target for x in items)

def quadratic(items):            # O(n^2): a loop inside a loop
    return [(a, b) for i, a in enumerate(items) for b in items[i + 1:]]

def exponential(items):          # O(2^n): each item is in or out
    if not items:
        return [[]]
    rest = exponential(items[1:])
    return rest + [[items[0]] + s for s in rest]`;

/* Bars on a log scale: the counts run from 1 to 10^19. */
function Bars({ step }) {
    const top = Math.log10(2 ** 64);
    return (
        <div>
            <p className="text-slate-200 mb-4">Operations for <strong className="font-mono text-xl text-white">n = {step.n}</strong></p>
            <div className="space-y-3">
                {GROWTH.map((g) => {
                    const v = step.counts[g.id];
                    return (
                        <div key={g.id} className="grid grid-cols-[5.5rem_1fr] sm:grid-cols-[6rem_1fr_9rem] items-center gap-x-3 gap-y-1">
                            <span className="font-mono text-sm" style={{ color: g.color }}>{g.label}</span>
                            <div className="h-6 rounded bg-slate-800 overflow-hidden">
                                <div className="h-full rounded transition-all duration-500" style={{ background: g.color, width: `${Math.max(1, (100 * Math.log10(Math.max(1, v))) / top)}%` }} />
                            </div>
                            <span className="col-start-2 sm:col-start-3 font-mono text-sm text-slate-200 sm:text-right">{readable(v)}</span>
                        </div>
                    );
                })}
            </div>
            <p className="mt-4 text-xs text-slate-400">Each step along a bar multiplies the count: the scale is logarithmic. On an ordinary scale the red bar would hide all the others.</p>
        </div>
    );
}

export default function BigONotationPage() {
    return (
        <StepPage
            accent="blue"
            back={{ href: '/basics', label: 'Basics' }}
            title="Big-O Notation Visualizer"
            intro="Big-O notation describes how the work an algorithm does grows as its input grows. Double n and watch six real algorithms respond: some barely notice, one becomes impossible."
            facts={['Counts from real runs', 'O(1) to O(2ⁿ)', 'n from 1 to 64']}
            steps={STEPS}
            stage={(step) => <Bars step={step} />}
            code={codeExample}
            quiz={quizQuestions}
            aside={(step) => (
                <Panel title="What is being counted">
                    <table className="w-full text-sm">
                        <thead><tr className="text-left text-slate-400"><th className="font-normal pb-2">Algorithm</th><th className="font-normal pb-2 text-right">At 1 billion/s</th></tr></thead>
                        <tbody>
                            {GROWTH.map((g) => (
                                <tr key={g.id} className="border-t border-slate-800">
                                    <td className="py-1.5 text-slate-200"><span className="font-mono mr-2" style={{ color: g.color }}>{g.label}</span>{g.name}</td>
                                    <td className="py-1.5 text-right font-mono text-slate-300 whitespace-nowrap">{duration(step.counts[g.id])}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </Panel>
            )}
            notes={(
                <Panel title="How to read Big-O from code">
                    <ul className="space-y-2 text-sm text-slate-300 leading-relaxed list-disc pl-5">
                        <li>One loop over the input is O(n). A loop inside a loop over the same input is O(n²).</li>
                        <li>Halving the remaining input each time is O(log n), as in binary search.</li>
                        <li>Steps that follow each other add up, and only the largest term is kept: O(n) then O(n²) is O(n²).</li>
                        <li>Big-O is an upper bound on growth, not a synonym for the worst case. Quick sort is O(n log n) on average and O(n²) at worst, and both statements use Big-O.</li>
                    </ul>
                </Panel>
            )}
        />
    );
}
