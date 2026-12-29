"use client";

import React, { useState, useMemo } from 'react';
import {
    Compass, MousePointer2, RefreshCw, ListOrdered, BookOpen, OctagonX, Calculator, Shuffle, ListChecks, Wrench, StepForward, FastForward, RotateCcw,
} from 'lucide-react';
import { loadTinyGpt, nextToken, rankTokens, filterTopP, sampleToken } from '@/lib/ml/tinyGpt';
import { softmax } from '@/lib/ml/tensor';
import { createRng } from '@/lib/random';
import useLoaded from '@/lib/ml/useLoaded';
import TokenStrip from '@/components/ml/TokenStrip';
import ProbBars from '@/components/ml/ProbBars';
import ShapeTag from '@/components/ml/ShapeTag';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import Tex from '@/components/math/Tex';
import ParamSlider from '@/components/math/ParamSlider';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, LoadingCard, LoadError, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* ── the loop ────────────────────────────────────────────
   predict → sample → append → repeat, on the real tiny GPT. The tour's
   story is seed 6 with top-p 0.9 at temperature 1; the newline (token 10)
   is the stop token, because the model was trained on one story per line. */

const NEWLINE = 10;
const PROMPT = 'One day,';
const STORY = { seed: 6, T: 1, topP: 0.9 };
const LOOP_STEPS = 8;                                    // tokens shown one by one in act 2
/* Re-reading prompts: [step index, answer slot]. Slots used twice each. */
const COST_PLAN = [[2, 1], [6, 3], [11, 0], [17, 2], [24, 2], [32, 0], [41, 3], [50, 1]];
const MAX_TOKENS = 120;

const ACTS = [
    { id: 1, label: 'The loop', icon: RefreshCw },
    { id: 2, label: 'Token by token', icon: ListOrdered },
    { id: 3, label: 'The story', icon: BookOpen },
    { id: 4, label: 'Stop token', icon: OctagonX },
    { id: 5, label: 'Re-reading', icon: Calculator },
    { id: 6, label: 'One token', icon: Shuffle },
    { id: 7, label: 'Recap', icon: ListChecks },
];

const f3 = (x) => x.toFixed(3);
const num = (n) => n.toLocaleString('en-US');
function sci(x) {
    if (x >= 0.001) return f3(x);
    if (x === 0) return '0';
    const k = Math.floor(Math.log10(x));
    return `${(x / 10 ** k).toFixed(1)} × 10${String(k).replace('-', '⁻').replace(/\d/g, d => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d])}`;
}
const idsFor = (tok, text) => [NEWLINE, ...tok.encode(text)];

function makeLogits(model) {
    const cache = new Map();
    return (ids) => {
        const key = ids.join(',');
        let z = cache.get(key);
        if (!z) { z = nextToken(model, ids).logits; cache.set(key, z); }
        return z;
    };
}

/** One turn of the loop. `draws` is how many random numbers earlier steps
    used, so a run can be extended one token at a time and still replay. */
function loopStep(logitsOf, ids, cfg, draws, ctx = 64) {
    const { T = 1, topP = 1, greedy = false, banStop = false, window = 0, seed = 1 } = cfg;
    const input = window ? ids.slice(-window) : ids.slice(-ctx);
    let probs = softmax(logitsOf(input), T);
    const pStop = probs[NEWLINE];                         // what the model wants, before any ban
    if (banStop) {
        const keep = 1 - probs[NEWLINE];
        probs = probs.map((p, i) => (i === NEWLINE ? 0 : p / keep));
    }
    const filtered = filterTopP(probs, topP);
    let chosen;
    if (greedy) chosen = rankTokens(probs)[0];
    else {
        const rng = createRng(seed);
        for (let k = 0; k < draws; k++) rng.next();
        chosen = sampleToken(filtered, rng);
    }
    const top = rankTokens(probs).slice(0, 6).filter(id => probs[id] >= 0.0005).map(id => ({ id, p: probs[id], kept: filtered[id] > 0 }));
    if (!top.some(t => t.id === chosen)) top.push({ id: chosen, p: probs[chosen], kept: true });
    return { len: input.length, top, chosen, p: probs[chosen], pStop, kept: filtered.filter(x => x > 0).length };
}

/** Run the loop to the stop token (or a limit). `force` swaps one step's choice. */
function runLoop(logitsOf, prompt, cfg, { maxTokens = MAX_TOKENS, force = null } = {}) {
    const ids = [...prompt];
    const steps = [];
    for (let n = 0; n < maxTokens; n++) {
        const st = loopStep(logitsOf, ids, cfg, cfg.greedy ? 0 : n);
        if (force && n === force.at) st.chosen = force.id;
        steps.push(st);
        ids.push(st.chosen);
        if (st.chosen === NEWLINE && !cfg.banStop) break;
    }
    return { ids, steps, prompt: prompt.length };
}

const positionsBefore = (steps, n) => steps.slice(0, n).reduce((a, s) => a + s.len, 0);

function generateSteps(model) {
    const steps = [];
    const s = (act, actName, data, explanation) => steps.push({ act, actName, ...data, explanation });
    const tok = model.tokenizer;
    const logitsOf = makeLogits(model);
    const word = (id) => JSON.stringify(tok.decode([id]));
    const chips = (ids) => ids.map(id => ({ id, text: tok.decode([id]) }));
    const prompt = idsFor(tok, PROMPT);
    const run = runLoop(logitsOf, prompt, STORY);
    const st = run.steps;
    const textUpTo = (n) => run.ids.slice(0, run.prompt + n);

    // Act 1 — one turn of the loop, in four moves.
    const a = st[0];
    s(1, 'The loop', { kind: 'loop', phase: 'predict', input: chips(prompt), top: a.top },
        `1. Predict. The model reads the ${prompt.length} tokens of "${PROMPT}" (the first is the newline that starts every story) and returns a probability for each of its 640 tokens.`);
    s(1, 'The loop', { kind: 'loop', phase: 'sample', input: chips(prompt), top: a.top, chosen: a.chosen },
        `2. Sample. Top-p 0.9 keeps ${a.kept} tokens; a seeded draw picks ${word(a.chosen)} (${f3(a.p)}).`);
    s(1, 'The loop', { kind: 'loop', phase: 'append', input: chips(textUpTo(1)), fresh: 1 },
        `3. Append. ${word(a.chosen)} is now part of the text, exactly as if it had been in the prompt. Nothing marks it as the model's own.`);
    const b = st[1];
    s(1, 'The loop', { kind: 'loop', phase: 'repeat', input: chips(textUpTo(1)), top: b.top },
        `4. Repeat. The model runs again on all ${b.len} tokens. After ${word(a.chosen)} it now expects ${word(b.top[0].id)} (${f3(b.top[0].p)}) or ${word(b.top[1].id)} (${f3(b.top[1].p)}).`);

    // Act 2 — the next tokens, one at a time.
    for (let n = 1; n <= LOOP_STEPS; n++) {
        const x = st[n];
        s(2, 'Token by token', { kind: 'tick', n, input: chips(textUpTo(n)), top: x.top, chosen: x.chosen, len: x.len },
            `Step ${n + 1}: read ${x.len} tokens, predict, and draw ${word(x.chosen)} (${f3(x.p)})${x.kept === 1 ? ' — the only token top-p keeps here' : `, one of ${x.kept} tokens top-p keeps`}. Append, and go again.`);
    }

    // Act 3 — the whole story.
    const gen = st.length;
    const unsure = st.filter(x => x.p < 0.5).length;
    s(3, 'The whole story', { kind: 'story', ids: run.ids, prompt: run.prompt, ps: st.map(x => x.p) },
        `${gen} turns of the loop later: "${tok.decode(run.ids.slice(1, -1))}" Each chip is tinted by the probability of the token that was drawn. Only ${unsure} of the ${gen} were below 0.5: most of a story in this world is forced; a few choices — names, places, objects — decide what it is about.`);

    // Act 4 — the stop token.
    const last = st[gen - 1];
    const quiet = st.slice(0, -1).filter(x => x.pStop < 0.001).length;
    const sentences = (tok.decode(run.ids.slice(1, -1)).match(/[.!?]"?(?= |$)/g) || []).length;
    const peak = Math.max(...st.slice(0, -1).map(x => x.pStop));
    s(4, 'The stop token', { kind: 'stop', pStop: st.map(x => x.pStop), labels: st.map(x => tok.decode([x.chosen])) },
        `When does it end? The newline is just another token, with a probability at every step. ${quiet === gen - 1 ? `It stayed below 0.001 at all ${gen - 1} earlier steps` : `It stayed below 0.001 at ${quiet} of the ${gen - 1} earlier steps (its highest before the end was ${f3(peak)})`}, although ${sentences - 1} sentences had already ended. Only after the last one did the newline get a real share.`);
    s(4, 'The stop token', { kind: 'loop', phase: 'stop', input: chips(run.ids.slice(-14, -1)), top: last.top, chosen: last.chosen },
        `The last turn: after "…${tok.decode(run.ids.slice(-6, -1))}" the newline had ${f3(last.pStop)}, competing with another sentence. The draw picked it, so the story ends here — another seed might have added a closing line. A loop without a stop token runs until a length limit cuts it off.`);

    // Act 5 — every turn re-reads everything.
    const total = positionsBefore(st, gen);
    s(5, 'Re-reading', { kind: 'cost', lens: st.map(x => x.len), upto: gen, total },
        `Every turn runs the network over the whole text so far: ${prompt.length} positions for the first token, ${st[1].len} for the second, …, ${last.len} for the last. Writing ${gen} tokens cost ${num(total)} positions — a triangle, not a line. (A KV cache, two pages on, removes the repeated work.)`);
    COST_PLAN.forEach(([n, slot], k) => {
        const before = positionsBefore(st, n);
        const base = { kind: 'cost', lens: st.map(x => x.len), upto: n, n, k, slot, len: st[n].len, before };
        s(5, 'Re-reading', { ...base, reveal: false },
            `Before step ${n + 1} the loop has processed ${num(before)} positions in total. The text is now ${st[n].len} tokens long.`);
        s(5, 'Re-reading', { ...base, upto: n + 1, reveal: true, total: before + st[n].len },
            `Step ${n + 1} re-reads all ${st[n].len} tokens: ${num(before)} + ${st[n].len} = ${num(before + st[n].len)}.`);
    });

    // Act 6 — one changed token changes the rest.
    const at = st.findIndex(x => /[a-z]{4,}/.test(tok.decode([x.chosen])) && x.p < 0.5 && x.top.filter(t => t.kept).length > 1);
    const alt = st[at].top.find(t => t.id !== st[at].chosen).id;
    const swapped = runLoop(logitsOf, prompt, STORY, { force: { at, id: alt } });
    const after = (r) => r.ids.slice(r.prompt + at + 1);
    const A = after(run), B = after(swapped);
    let differ = 0;
    for (let i = 0; i < Math.max(A.length, B.length); i++) if (A[i] !== B[i]) differ++;
    s(6, 'One token changes the rest', { kind: 'swap', at, original: run, swapped, alt, was: st[at].chosen },
        `Same model, same seed, one change: at step ${at + 1} put ${word(alt)} where the draw chose ${word(st[at].chosen)}. Everything after it is generated again from the new text, and ${differ} of the ${Math.max(A.length, B.length)} later positions come out different. The model has no plan to return to — only the page.`);

    s(7, 'Recap', { kind: 'recap', facts: [
        ['Predict', 'The model turns the text so far into 640 probabilities.'],
        ['Sample, append', `A strategy picks one token (here top-p 0.9, seed ${STORY.seed}) and it joins the text.`],
        ['Repeat until the stop token', `The newline ended this story after ${gen} tokens, when it had ${f3(last.pStop)}.`],
        ['Every turn re-reads everything', `${gen} tokens cost ${num(total)} positions without a cache.`],
    ] }, 'That is all generation is: one next-token classifier, run in a loop on its own output. Next: what happens when the text grows past the 64 tokens the model can see.');
    return steps;
}

function predictFor(step, next) {
    if (!next || step.kind !== 'cost' || step.reveal !== false || next.kind !== 'cost' || !next.reveal || next.k !== step.k) return null;
    const answer = step.before + step.len;
    // Four consecutive totals with the answer at a planned rank: no option is
    // an outlier, so only the arithmetic (add the whole length) picks it out.
    const options = [0, 1, 2, 3].map(r => num(answer - step.slot + r));
    return {
        question: `${num(step.before)} positions so far, and the text is ${step.len} tokens long. What is the total after this step?`,
        options,
        correct: step.slot,
        because: `Without a cache every step runs the network over the whole text: ${num(step.before)} + ${step.len} = ${num(answer)}. Only the newest token is new, but all ${step.len} are processed.`,
    };
}

function formulaFor(step) {
    switch (step.kind) {
        case 'loop':
        case 'tick': return String.raw`x_t \sim P(\,\cdot \mid x_1, \dots, x_{t-1}), \qquad \text{append } x_t, \qquad t \to t + 1`;
        case 'story': return String.raw`P(x_1, \dots, x_n) = \prod_{t=1}^{n} P(x_t \mid x_{<t})`;
        case 'stop': return String.raw`\text{stop when } x_t = \texttt{\textbackslash n} \quad \text{(or } t = t_{\max}\text{)}`;
        case 'cost': return step.reveal === undefined
            ? String.raw`\sum_{t} L_t = ${num(step.total)} \quad \text{positions}, \qquad L_t = \text{length of the text at step } t`
            : step.reveal ? String.raw`${num(step.before)} + ${step.len} = ${num(step.total)}` : String.raw`\text{total} = ${num(step.before)} + L, \quad L = ?`;
        case 'swap': return String.raw`x_{${step.at + 1}} \ne x'_{${step.at + 1}} \;\Rightarrow\; P(x_t \mid x_{<t}) \ne P(x'_t \mid x'_{<t}) \text{ for every later } t`;
        default: return String.raw`\text{predict} \to \text{sample} \to \text{append} \to \text{repeat}`;
    }
}

const quizQuestions = [
    {
        question: 'To produce the 20th token of a story, what does a GPT read?',
        options: [
            'Only the 19th token',
            'Only the prompt the user typed',
            'All 19 tokens so far — the prompt and everything it has generated',
            'The whole story, including the tokens it has not written yet',
        ],
        correct: 2,
        explanation: 'Generated tokens are appended to the text and read back like any other. That is what autoregressive means: each output becomes part of the next input.',
    },
    {
        question: 'How does the generation loop know when to stop?',
        options: [
            'It samples a stop token or reaches a length limit',
            'The model decides on a length first and counts down to zero',
            'It stops once the probabilities of the next token sum to 1',
            'It never stops on its own; the user has to interrupt it',
        ],
        correct: 0,
        explanation: 'The stop token is an ordinary token with a probability at every step. Training on one story per line taught the tiny GPT to give the newline a real share only after a story is complete.',
    },
    {
        question: 'Without any caching, generating 60 tokens from an empty start processes how many positions in total?',
        options: ['60', '1,830', '120', '3,600'],
        correct: 1,
        explanation: 'Step t reads t tokens, so the total is 1 + 2 + … + 60 = 60 × 61 / 2 = 1,830. A KV cache keeps each position\'s keys and values so that only the new token is processed.',
    },
];

const codeExample = `import numpy as np

vocab = ["\\n", "the", "cat", "dog", "sat", "ran", "."]
# A stand-in model: probabilities for the next token given the text so far.
# (This one only looks at the last token; the tiny GPT reads all of them.)
table = np.array([
    [0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0],   # after "\\n"
    [0.0, 0.0, 0.5, 0.5, 0.0, 0.0, 0.0],   # after "the"
    [0.0, 0.0, 0.0, 0.0, 0.6, 0.4, 0.0],   # after "cat"
    [0.0, 0.0, 0.0, 0.0, 0.3, 0.7, 0.0],   # after "dog"
    [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0],   # after "sat"
    [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0],   # after "ran"
    [0.6, 0.4, 0.0, 0.0, 0.0, 0.0, 0.0],   # after "."  (stop, or another sentence)
])
def model(ids):
    return table[ids[-1]]

rng = np.random.default_rng(6)
ids = [0]                                   # start of a story
work = 0
while True:
    probs = model(ids)                      # 1. predict
    work += len(ids)                        #    a transformer re-reads every token
    nxt = rng.choice(len(vocab), p=probs)   # 2. sample
    ids.append(int(nxt))                    # 3. append
    if nxt == 0 or len(ids) > 30:           # 4. stop token, or a length limit
        break
print(" ".join(vocab[i] for i in ids[1:-1]))   # the cat sat . the dog ran . the cat sat .
print(len(ids) - 1, "tokens,", work, "positions processed")   # 13 tokens, 91 positions processed`;

/* ── scenes ─────────────────────────────────────────────── */

const bars = (tok, list) => list.map(x => ({ label: tok.decode([x.id]), p: x.p, kept: x.kept }));

function PhaseChips({ phase }) {
    const all = [['predict', '1 Predict'], ['sample', '2 Sample'], ['append', '3 Append'], ['repeat', '4 Repeat']];
    return (
        <div className="flex flex-wrap gap-1.5">
            {all.map(([id, label]) => (
                <span key={id} className={`text-[11px] px-2 py-0.5 rounded-full border ${phase === id ? 'border-cyan-400 bg-cyan-500/20 text-cyan-100' : 'border-slate-700 text-slate-500'}`}>{label}</span>
            ))}
        </div>
    );
}

function StopChart({ step }) {
    const W = 600, H = 150, n = step.pStop.length, bw = W / n;
    return (
        <div className="space-y-2">
            <svg viewBox={`0 0 ${W} ${H + 20}`} width="100%" role="img" aria-label="Probability of the stop token at every step">
                {[0, 0.5, 1].map(v => (
                    <g key={v}>
                        <line x1="0" x2={W} y1={H - v * H} y2={H - v * H} stroke="#334155" strokeDasharray="3 4" />
                        <text x="2" y={H - v * H - 3} fontSize="12" fill="#64748b">{v}</text>
                    </g>
                ))}
                {step.pStop.map((p, i) => (
                    <rect key={i} x={i * bw + 1} y={H - p * H} width={Math.max(1, bw - 2)} height={Math.max(0.5, p * H)} fill={i === n - 1 ? '#facc15' : '#22d3ee'} />
                ))}
                <text x={W - 2} y={H + 16} textAnchor="end" fontSize="12" fill="#94a3b8">step {n}</text>
                <text x="2" y={H + 16} fontSize="12" fill="#94a3b8">step 1</text>
            </svg>
            <p className="text-[11px] text-slate-500">P(newline) at each turn of the loop; yellow is the turn that drew it.</p>
        </div>
    );
}

function CostChart({ step }) {
    const W = 600, H = 140, n = step.lens.length, max = Math.max(...step.lens), bw = W / n;
    const done = positionsBefore(step.lens.map(len => ({ len })), step.upto);
    return (
        <div className="space-y-2">
            <svg viewBox={`0 0 ${W} ${H + 4}`} width="100%" role="img" aria-label="Tokens re-read at every step">
                {step.lens.map((len, i) => (
                    <rect key={i} x={i * bw + 1} y={H - (len / max) * H} width={Math.max(1, bw - 2)} height={(len / max) * H}
                        fill={i < step.upto ? (step.n === i ? '#facc15' : '#0891b2') : (step.n === i ? '#facc15' : '#1e293b')} />
                ))}
            </svg>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                positions processed so far: <span className="font-mono text-cyan-200">{step.reveal === false ? `${num(step.before)} + ?` : num(done)}</span>
                {step.len && <span>· text length now <ShapeTag names={['T']} shape={[step.len]} /></span>}
            </div>
        </div>
    );
}

function VisualizationPanel({ step, tok }) {
    switch (step.kind) {
        case 'loop':
            return (
                <div className="space-y-3 w-full">
                    {step.phase !== 'stop' && <PhaseChips phase={step.phase} />}
                    <TokenStrip tokens={step.input} weights={step.input.map((_, i) => (step.fresh && i >= step.input.length - step.fresh ? 0.8 : 0.25))} size="sm" />
                    <div className="flex items-center gap-2 text-xs text-slate-400">input <ShapeTag names={['T']} shape={[step.input.length]} /> → probabilities <ShapeTag names={['V']} shape={[640]} /></div>
                    {step.top && <ProbBars items={bars(tok, step.top)} chosen={step.chosen !== undefined ? step.top.findIndex(t => t.id === step.chosen) : null} accent="#22d3ee" />}
                </div>
            );
        case 'tick':
            return (
                <div className="space-y-3 w-full">
                    <TokenStrip tokens={step.input} weights={step.input.map((_, i) => (i === step.input.length - 1 ? 0.8 : 0.25))} size="sm" />
                    <div className="flex items-center gap-2 text-xs text-slate-400">reads <ShapeTag names={['T']} shape={[step.len]} /></div>
                    <ProbBars items={bars(tok, step.top)} chosen={step.top.findIndex(t => t.id === step.chosen)} accent="#22d3ee" />
                </div>
            );
        case 'story':
            return (
                <div className="space-y-2 w-full">
                    <TokenStrip tokens={step.ids.slice(1).map(id => ({ id, text: tok.decode([id]) }))} weights={step.ids.slice(1).map((_, i) => (i < step.prompt - 1 ? null : Math.max(0.12, step.ps[i - step.prompt + 1])))} size="sm" />
                    <p className="text-[11px] text-slate-500">prompt faded · brighter = the drawn token had a higher probability</p>
                </div>
            );
        case 'stop': return <div className="w-full"><StopChart step={step} /></div>;
        case 'cost': return <div className="w-full"><CostChart step={step} /></div>;
        case 'swap': {
            const show = (r, label) => {
                const ids = r.ids.slice(1);
                const at = r.prompt - 1 + step.at;
                const other = (r === step.original ? step.swapped : step.original).ids.slice(1);
                return (
                    <div className="space-y-1 min-w-0">
                        <div className="text-xs text-slate-400">{label}</div>
                        <TokenStrip tokens={ids.map(id => ({ id, text: tok.decode([id]) }))} weights={ids.map((id, i) => (i < at ? 0.15 : i === at ? 0.95 : other[i] === id ? 0.15 : 0.6))} showIds={false} size="sm" />
                    </div>
                );
            };
            return (
                <div className="space-y-4 w-full">
                    {show(step.original, `original (seed ${STORY.seed})`)}
                    {show(step.swapped, `step ${step.at + 1} swapped to ${JSON.stringify(tok.decode([step.alt]))}, same seed`)}
                    <p className="text-[11px] text-slate-500">yellow: the swapped token · pink: positions where the two stories differ · dark: positions where they agree</p>
                </div>
            );
        }
        default:
            return (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                    {step.facts.map(([title, body]) => (
                        <div key={title} className="rounded-lg border border-slate-700/60 bg-slate-800/50 p-3">
                            <div className="text-sm font-semibold text-cyan-300 mb-1">{title}</div>
                            <p className="text-xs text-slate-300 leading-relaxed">{body}</p>
                        </div>
                    ))}
                </div>
            );
    }
}

/* ── explore ────────────────────────────────────────────── */

const PRESETS = [['One day,', PROMPT], ['After lunch, Ella', 'After lunch, Ella'], ['Mia and Sam', 'Last week, Mia and Sam went to the beach.'], ['empty', '']];
const DEFAULT_CFG = { greedy: false, T: 1, topP: 0.9, seed: 6, banStop: false, window: 0 };

function Explore({ model }) {
    const tok = model.tokenizer;
    const logitsOf = useMemo(() => makeLogits(model), [model]);
    const [text, setText] = useState(PROMPT);
    const [cfg, setCfg] = useState(DEFAULT_CFG);
    const [run, setRun] = useState(() => ({ ids: idsFor(tok, PROMPT), steps: [], prompt: idsFor(tok, PROMPT).length, cfg: DEFAULT_CFG }));
    const set = (patch) => setCfg(c => ({ ...c, ...patch }));
    const fresh = (t = text, c = cfg) => ({ ids: idsFor(tok, t), steps: [], prompt: idsFor(tok, t).length, cfg: c });
    const done = run.steps.length > 0 && run.steps[run.steps.length - 1].chosen === NEWLINE && !run.cfg.banStop;

    const advance = (r, count) => {
        const ids = [...r.ids], steps = [...r.steps];
        for (let k = 0; k < count && steps.length < MAX_TOKENS; k++) {
            const st = loopStep(logitsOf, ids, r.cfg, r.cfg.greedy ? 0 : steps.length);
            steps.push(st);
            ids.push(st.chosen);
            if (st.chosen === NEWLINE && !r.cfg.banStop) break;
        }
        return { ...r, ids, steps };
    };
    const base = () => (JSON.stringify(run.cfg) === JSON.stringify(cfg) && tok.decode(run.ids.slice(1, run.prompt)) === text ? run : fresh());
    const nextOne = () => { if (!done) setRun(advance(base(), 1)); };
    const finish = () => setRun(advance(base(), MAX_TOKENS));
    const reset = () => setRun(fresh());
    const breakWith = (patch) => { const c = { ...DEFAULT_CFG, ...patch }; setCfg(c); setText(PROMPT); setRun(advance(fresh(PROMPT, c), MAX_TOKENS)); };

    const last = run.steps[run.steps.length - 1];
    const processed = run.steps.reduce((a, s) => a + s.len, 0);
    const notes = [];
    if (run.cfg.banStop && run.steps.length) {
        const wanted = run.steps.findIndex(s => s.pStop > 0.2);
        notes.push(`With the newline banned the loop only stops at the ${MAX_TOKENS}-token limit.${wanted >= 0 ? ` The model wanted to stop at step ${wanted + 1}, where the newline had ${f3(run.steps[wanted].pStop)}.` : ''} Past 64 tokens it can no longer see the start of its own story.`);
    }
    if (run.cfg.window && run.steps.length) {
        const mean = run.steps.reduce((a, s) => a + s.p, 0) / run.steps.length;
        notes.push(`Each turn now sees only the last ${run.cfg.window} tokens. Each short phrase still reads well (mean p of the drawn token ${f3(mean)}), but names, objects and the plot drift, because everything earlier is gone.`);
    }

    return (
        <div className="space-y-4">
            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <textarea value={text} onChange={e => setText(e.target.value.slice(0, 200))} rows={2} aria-label="Prompt"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-500" />
                <div className="flex flex-wrap gap-1.5">
                    {PRESETS.map(([label, t]) => (
                        <button key={label} onClick={() => { setText(t); setRun(fresh(t)); }} className={`text-xs px-2.5 py-1 rounded-lg border ${text === t ? 'border-cyan-500 text-cyan-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>{label}</button>
                    ))}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-3">
                    <label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={cfg.greedy} onChange={e => set({ greedy: e.target.checked })} className="accent-cyan-500" />Greedy</label>
                    {!cfg.greedy && <ParamSlider label="Temperature" value={cfg.T} min={0.1} max={2} step={0.05} accent="cyan" format={(v) => v.toFixed(2)} onChange={(v) => set({ T: v })} />}
                    {!cfg.greedy && <ParamSlider label="Top-p" value={cfg.topP} min={0.1} max={1} step={0.05} accent="cyan" format={(v) => v.toFixed(2)} onChange={(v) => set({ topP: v })} />}
                    {!cfg.greedy && <ParamSlider label="Seed" value={cfg.seed} min={1} max={50} step={1} accent="cyan" onChange={(v) => set({ seed: v })} />}
                </div>
                <div className="flex flex-wrap gap-2">
                    <button onClick={nextOne} disabled={done} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white"><StepForward className="h-4 w-4" />Next token</button>
                    <button onClick={finish} disabled={done} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg border border-cyan-700 text-cyan-200 hover:border-cyan-500 disabled:opacity-40"><FastForward className="h-4 w-4" />Finish the story</button>
                    <button onClick={reset} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500"><RotateCcw className="h-4 w-4" />Reset</button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-400 mr-1">Break it:</span>
                    <button onClick={() => breakWith({ banStop: true })} className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">Ban the stop token</button>
                    <button onClick={() => breakWith({ window: 2 })} className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">Read only the last 2 tokens</button>
                    <button onClick={() => { setCfg(DEFAULT_CFG); setText(PROMPT); setRun(fresh(PROMPT, DEFAULT_CFG)); }}
                        className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-emerald-700/60 text-emerald-300 hover:border-emerald-500">
                        <Wrench className="h-3.5 w-3.5" />Repair
                    </button>
                </div>
                {notes.map(n => <BreakNote key={n}>{n}</BreakNote>)}
            </div>

            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <TokenStrip tokens={run.ids.slice(1).map(id => ({ id, text: tok.decode([id]) }))} weights={run.ids.slice(1).map((_, i) => (i < run.prompt - 1 ? null : 0.35))} showIds={false} size="sm" />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    {[['generated', run.steps.length], ['text length', run.ids.length], ['positions processed', num(processed)], ['P(newline) last turn', last ? sci(last.pStop) : '—']].map(([k, v]) => (
                        <div key={k} className="rounded-lg bg-slate-800/60 px-2 py-1.5"><div className="text-slate-500">{k}</div><div className="font-mono text-slate-100">{v}</div></div>
                    ))}
                </div>
                {last && (
                    <div className="space-y-1">
                        <div className="text-xs text-slate-400">last turn: read {last.len} tokens, drew {JSON.stringify(tok.decode([last.chosen]))}{done ? ' — the stop token' : ''}</div>
                        <ProbBars items={bars(tok, last.top)} chosen={last.top.findIndex(t => t.id === last.chosen)} accent="#22d3ee" />
                    </div>
                )}
            </div>
        </div>
    );
}

/* ── page ──────────────────────────────────────────────── */

export default function AutoregressiveGenerationPage() {
    const { data: model, error, retry } = useLoaded(loadTinyGpt);
    const [mode, setMode] = useState('guided');
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const stepHistory = useMemo(() => (model ? generateSteps(model) : []), [model]);
    const play = useStepPlayback(stepHistory, 1500);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="Language Models" sectionHref="/language-models" title="Autoregressive Generation"
                buildsOn={[['Next-Token Prediction', '/language-models/next-token-prediction'], ['Decoding Strategies', '/language-models/decoding-strategies']]}>
                A language model only ever predicts one token. Generation is that prediction in a loop — predict, sample, append, repeat — until the model emits its stop token.
            </PageHeader>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} />
                        <SourceChip kind="toy">Tiny GPT · story written live, seed {STORY.seed}</SourceChip>
                    </div>

                    {error ? <LoadError what="The tiny GPT" error={error} onRetry={retry} /> : !model || !step ? (
                        <LoadingCard text="Loading the tiny GPT (390 KB) and writing a story…" />
                    ) : mode === 'explore' ? <Explore model={model} /> : (
                        <>
                            <GuidedPlayer acts={ACTS} steps={stepHistory} play={play} predict={predict} accent="cyan">
                                <VisualizationPanel step={step} tok={model.tokenizer} />
                            </GuidedPlayer>
                            {predict.prompt && <PredictPrompt predict={predict} accent="cyan" />}
                            <ExplanationBox text={step.explanation} predict={predict} accent="cyan" />
                            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 text-slate-100 text-sm sm:text-base overflow-x-auto">
                                <Tex block>{formulaFor(step)}</Tex>
                            </div>
                        </>
                    )}

                    <InCode title="The generation loop" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">The loop</h2>
                        <ol className="space-y-2 text-sm text-slate-400 list-decimal list-inside">
                            <li><span className="text-slate-200">Predict</span> — run the model on the text so far.</li>
                            <li><span className="text-slate-200">Sample</span> — pick one token with a decoding strategy.</li>
                            <li><span className="text-slate-200">Append</span> — add it to the text.</li>
                            <li><span className="text-slate-200">Repeat</span> — until the stop token or a length limit.</li>
                        </ol>
                    </div>

                    <Misconception claim="Each token is a separate pick, so changing one token changes one word.">
                        <p>Every later token is predicted from the text that includes it. Over 112 greedy stories (7 openings × 16 names), replacing the 5th generated token with the model&apos;s second choice changed the rest of every one of them.</p>
                        <p>On average 55% of the later positions came out different.</p>
                    </Misconception>

                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">Check yourself</h2>
                        <QuizCard questions={quizQuestions} quizState={quizState} setQuizState={setQuizState} accent="cyan" />
                    </div>
                </aside>
            </div>
        </div>
    );
}
