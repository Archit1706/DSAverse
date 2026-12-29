"use client";

import React, { useState, useMemo, useId } from 'react';
import {
    Compass, MousePointer2, Ruler, Scissors, MoveRight, EyeOff, ScanSearch, Grid3x3, TrendingUp, ListChecks, Wrench, AlertTriangle,
} from 'lucide-react';
import { loadTinyGpt, forward, nextToken, rankTokens } from '@/lib/ml/tinyGpt';
import { sequential } from '@/components/ml/colors';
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

/* ── the window ──────────────────────────────────────────
   The tiny GPT has 64 position vectors, so it reads at most 64 tokens.
   Three held-out stories (generateStories(30, 99), numbers 17, 5 and 16 —
   none of them is in the training set) carry the tour. Kai's story is
   exactly 64 tokens with its leading newline. */

const NEWLINE = 10;
const CTX = 64;
const KAI = 'One day, Kai lost his old hat. He was scared. He looked in the garden, but the hat was not there. Kai asked Ben for help. Ben and Kai looked everywhere. At last, Ben found the hat next to a bench. Kai hugged Ben. He was happy again.';
const ELLA = 'Early one day, Ella and Omar went to the kitchen. Ella was tired. Omar asked Ella, "Why are you tired?" Ella said, "I do not know." Omar gave her a tiny map. Ella smiled at Omar. They played in the kitchen until it was dark. The end.';
const MAP = 'After lunch, Ella lost her soft map. She was sad. She looked in the school, but the map was not there. Ella asked Iris for help. Iris and Ella looked everywhere. At last, Iris found the map by the water. Ella hugged Iris. She was happy again.';
const LONG_TAIL = 47;                 // tokens of Ella's story in the long text: up to "Ella smiled at"
const SLIDE_STEPS = 3;
/* Forgetting prompts: [index of the repeated word in Kai's story, window size].
   Five repeated words, each asked once with the window one token short of
   the earlier copy (W = d − 1) and once just reaching it (W = d), in an order
   where neither the answer sequence nor the window size gives it away. */
const RECALL_PLAN = [[22, 13], [33, 4], [55, 20], [35, 7], [45, 22], [22, 14], [33, 3], [35, 8], [45, 23], [55, 19]];
const PLACE_Q = 53;                   // "They played in the" → kitchen, 42 tokens after "went to the kitchen"
const GRID = { layer: 0, head: 3, sizes: [8, 16, 32, 64] };
/* Measured over 300 held-out stories (seed 99): every word that repeats one
   said earlier and that the model cannot guess once that mention is cut
   (P < 0.2 without it). */
const RECALL_STATS = { near: { n: 904, dMax: 27, p: 0.964, top1: 96.3, cut: 0.080 }, far: { n: 59, dMin: 41, dMax: 50, p: 0.083, top1: 8.5, cut: 0.083, places: 12 } };

const ACTS = [
    { id: 1, label: '64 positions', icon: Ruler },
    { id: 2, label: 'Too long', icon: Scissors },
    { id: 3, label: 'Sliding', icon: MoveRight },
    { id: 4, label: 'Forgetting', icon: EyeOff },
    { id: 5, label: 'Inside, unused', icon: ScanSearch },
    { id: 6, label: 'The n² grid', icon: Grid3x3 },
    { id: 7, label: 'Scaling', icon: TrendingUp },
    { id: 8, label: 'Recap', icon: ListChecks },
];

const f3 = (x) => x.toFixed(3);
const num = (n) => n.toLocaleString('en-US');
const idsOf = (tok, text) => [NEWLINE, ...tok.encode(text)];
const q = (tok, id) => JSON.stringify(tok.decode([id]));

/** Next-token probabilities when the model may read only the last W tokens. */
const probsFor = (model, ids, W = CTX) => nextToken(model, ids.slice(-Math.min(W, CTX))).probs;
const topOf = (probs, k = 5) => rankTokens(probs).slice(0, k).map(id => ({ id, p: probs[id] }));
const lastMention = (ids, i) => { for (let j = i - 1; j >= 0; j--) if (ids[j] === ids[i]) return j; return -1; };

/** One head's attention weights for the given tokens, as rows. */
function attentionRows(model, ids, layer, head) {
    const { blocks } = forward(model, ids, { capture: true });
    const w = blocks[layer].heads[head].weights;
    return Array.from({ length: w.rows }, (_, i) => Array.from(w.data.subarray(i * w.cols, (i + 1) * w.cols)));
}

const scoresPerHead = (T) => T * T;
const causalUsed = (T) => (T * (T + 1)) / 2;
const HEADS_X_LAYERS = 12;            // 4 heads × 3 layers

function generateSteps(model) {
    const steps = [];
    const s = (act, actName, data, explanation) => steps.push({ act, actName, ...data, explanation });
    const tok = model.tokenizer;
    const kai = idsOf(tok, KAI), ella = idsOf(tok, ELLA), map = idsOf(tok, MAP);
    const long = [...kai, ...ella.slice(0, LONG_TAIL)];
    const N = long.length, cut = N - CTX;

    // Act 1 — 64 positions.
    s(1, '64 positions', { kind: 'positions', ids: kai },
        `The tiny GPT adds a position vector to every token, taken from a table with exactly ${CTX} rows: token 0 gets row 0, token 63 gets row 63. This held-out story is ${kai.length} tokens long (the first is the newline that starts every story), so it fills the window to the last row.`);
    let error = '';
    try { forward(model, long, { capture: false }); } catch (e) { error = e.message; }
    s(1, '64 positions', { kind: 'overflow', ids: long, error },
        `Add the start of a second story and the text is ${N} tokens. There is no ${CTX + 1}th row in the position table, so the network cannot run on it at all — the forward pass stops with the error shown. Something has to be cut.`);

    // Act 2 — too long: keep the last 64.
    const pLong = probsFor(model, long);
    const topLong = topOf(pLong);
    s(2, 'Too long', { kind: 'long', ids: long, start: cut, top: topLong },
        `The usual fix: keep the last ${CTX} tokens. The first ${cut} — Kai losing his hat and most of the search — are never read. From what is left the model continues "Ella smiled at" with ${q(tok, topLong[0].id)} (${f3(topLong[0].p)}).`);
    const swapped = [...map.slice(0, cut), ...long.slice(cut)];
    const pSwap = probsFor(model, swapped);
    let maxDiff = 0;
    for (let i = 0; i < pLong.length; i++) maxDiff = Math.max(maxDiff, Math.abs(pLong[i] - pSwap[i]));
    s(2, 'Too long', { kind: 'swap', ids: swapped, start: cut, top: topOf(pSwap), maxDiff },
        `Does a faint memory of the dropped text remain? Replace all ${cut} dropped tokens with the start of a different story. All 640 probabilities come out identical — the largest difference is ${maxDiff}. What leaves the window leaves no trace.`);

    // Act 3 — sliding during generation.
    let ids = [...long];
    for (let k = 0; k < SLIDE_STEPS; k++) {
        const top = topOf(probsFor(model, ids));
        const dropped = ids[ids.length - CTX];
        ids = [...ids, top[0].id];
        s(3, 'Sliding', { kind: 'slide', ids, start: ids.length - CTX, top, added: top[0].id, dropped, k },
            `Generation appends ${q(tok, top[0].id)} (${f3(top[0].p)}). The text is now ${ids.length} tokens, so the window slides one place: ${q(tok, dropped)}, token ${ids.length - CTX} of the text, falls out. During generation the oldest token is lost at every step.`);
    }

    // Act 4 — forgetting, inside vs outside the window.
    const q0 = RECALL_PLAN[0][0];
    const pFull = probsFor(model, kai.slice(0, q0));
    s(4, 'Forgetting', { kind: 'recall', ids: kai.slice(0, q0), start: 0, mention: lastMention(kai, q0), top: topOf(pFull), target: kai[q0], intro: true },
        `Back to Kai's story, stopped just before the second ${q(tok, kai[q0])}. With the whole story in view the model is certain: ${q(tok, kai[q0])} ${f3(pFull[kai[q0]])}. It copies the word from ${q0 - lastMention(kai, q0)} tokens back. Now shrink the window.`);
    const recalls = [];
    RECALL_PLAN.forEach(([qi, W], k) => {
        const target = kai[qi], mention = lastMention(kai, qi), d = qi - mention;
        const probs = probsFor(model, kai.slice(0, qi), W);
        const top = topOf(probs);
        const base = { kind: 'recall', ids: kai.slice(0, qi), start: qi - W, mention, W, d, target, k };
        s(4, 'Forgetting', { ...base, reveal: false },
            `The model now reads only the last ${W} tokens (tinted). The nearest earlier ${q(tok, target)} is ${d} tokens back.`);
        const inside = d <= W;
        recalls.push({ qi, W, d, p: probs[target] });
        s(4, 'Forgetting', { ...base, reveal: true, top, p: probs[target], recalled: top[0].id === target },
            inside
                ? `${d} ≤ ${W}: the earlier ${q(tok, target)} is inside the window, and the model copies it — P(${q(tok, target)}) = ${f3(probs[target])}.`
                : `${W} < ${d}: the earlier ${q(tok, target)} is ${d - W === 1 ? 'one token' : `${d - W} tokens`} outside the window. P(${q(tok, target)}) falls to ${f3(probs[target])}; the top guess is ${q(tok, top[0].id)} (${f3(top[0].p)}) — with no ${q(tok, target)} in view, any ${/^ [A-Z]/.test(tok.decode([target])) ? 'name' : 'object'} will do.`);
    });

    const hatIn = recalls.find(r => r.qi === q0 && r.W >= r.d);

    // Act 5 — inside the window, yet unused.
    const pPlace = probsFor(model, ella.slice(0, PLACE_Q));
    const place = ella[PLACE_Q], placeAt = lastMention(ella, PLACE_Q);
    const rankPlace = rankTokens(pPlace).indexOf(place) + 1;
    s(5, 'Inside, unused', { kind: 'unused', ids: ella.slice(0, PLACE_Q), start: 0, mention: placeAt, top: topOf(pPlace, 6), target: place, p: pPlace[place], rank: rankPlace },
        `A window is a limit, not a promise. Ella's story fits easily, and ${q(tok, place)} is ${PLACE_Q - placeAt} tokens back — well inside. Yet at "They played in the" the model gives ${q(tok, place)} only ${f3(pPlace[place])} (rank ${rankPlace}): it spreads its bets over every place it knows.`);
    s(5, 'Inside, unused', { kind: 'stats' },
        `This is not one unlucky story. Over 300 held-out stories, words repeated 1–${RECALL_STATS.near.dMax} tokens after their first mention were recalled with P = ${RECALL_STATS.near.p} on average. Places repeated ${RECALL_STATS.far.dMin}–${RECALL_STATS.far.dMax} tokens later got ${RECALL_STATS.far.p} — the same as when that mention is removed (${RECALL_STATS.far.cut}), and 1 in ${RECALL_STATS.far.places}, chance among the places. The tiny GPT never learned to reach that far back.`);

    // Act 6 — the n² grid.
    const rows = attentionRows(model, kai, GRID.layer, GRID.head);
    GRID.sizes.forEach((T) => {
        const block = rows.slice(0, T).map(r => r.slice(0, T));
        s(6, 'The n² grid', { kind: 'grid', T, w: block, ids: kai.slice(0, T) },
            `Every token scores every token before it. For the first ${T} tokens that is ${T === 8 ? 'an' : 'a'} ${T} × ${T} grid per head: ${num(scoresPerHead(T))} scores, of which the causal mask keeps ${num(causalUsed(T))}. With 4 heads in each of 3 layers: ${num(scoresPerHead(T) * HEADS_X_LAYERS)}.${T > GRID.sizes[0] ? ` Doubling the length quadrupled the grid.` : ' (Layer 1, head 4, as on the Self-Attention page.)'}`);
    });

    // Act 7 — scaling.
    s(7, 'Scaling', { kind: 'scale' },
        `The grid grows with the square of the length. At this model's 64 tokens it is 4,096 scores per head; at 8,192 tokens it is 67 million; at 131,072 it is 17 billion — per head, per layer. Long-context models compute it in tiles so the whole grid is never stored at once, but the arithmetic still grows as n².`);

    s(8, 'Recap', { kind: 'recap', facts: [
        ['A fixed number of positions', `This model has ${CTX}; a ${CTX + 1}th token has no position vector and the network cannot run.`],
        ['Too long? Keep the end', `Text beyond the window is cut before the model sees it, and leaves no trace: 640 of 640 probabilities identical.`],
        ['Out of the window, out of mind', `${q(tok, kai[q0])}, ${recalls[0].d} tokens back, is copied with a window of ${hatIn.W} (${f3(hatIn.p)}) and lost at ${recalls[0].W} (${f3(recalls[0].p)}).`],
        ['Inside is not the same as used', `Words 1–27 tokens back: P = ${RECALL_STATS.near.p}. Places 41–50 back: ${RECALL_STATS.far.p}, chance.`],
        ['Attention costs n²', '4 × the scores for 2 × the tokens — the reason windows are limited at all.'],
    ] }, 'The context window is all the model knows at a step. Next: the KV cache, which stops each step from recomputing the whole window.');
    return steps;
}

function predictFor(step, next) {
    if (!next || step.kind !== 'recall' || step.reveal !== false || !next.reveal || next.k !== step.k) return null;
    return {
        question: `The model reads only the last ${step.W} tokens, and the nearest earlier copy of this word is ${step.d} tokens back. Will the model's top guess be that word?`,
        options: ['Yes, it copies the word', 'No, it guesses another'],
        correct: next.recalled ? 0 : 1,
        because: next.recalled
            ? `${step.d} ≤ ${step.W}, so the earlier copy is inside the window and the model copies it (P = ${f3(next.p)}).`
            : `${step.W} < ${step.d}, so the earlier copy has been cut. The model can only guess from what is left (P of the right word ${f3(next.p)}).`,
    };
}

function formulaFor(step) {
    switch (step.kind) {
        case 'positions': return String.raw`h_i = E[x_i] + P[i], \quad P \in \mathbb{R}^{64 \times 64}, \quad i = 0, \dots, 63`;
        case 'overflow': return String.raw`N = ${step.ids.length} > 64 \;\Rightarrow\; P[${step.ids.length - 1}] \text{ does not exist}`;
        case 'long':
        case 'swap':
        case 'slide': return String.raw`\text{read } x_{N-63}, \dots, x_{N} = x_{${step.start + 1}}, \dots, x_{${step.ids.length}} \quad (N = ${step.ids.length})`;
        case 'recall':
            if (step.intro) return String.raw`P(\text{next} \mid \text{all } ${step.ids.length} \text{ tokens})`;
            return step.reveal
                ? String.raw`d = ${step.d},\; W = ${step.W}: \quad d ${step.d <= step.W ? String.raw`\le` : '>'} W \;\Rightarrow\; P = ${f3(step.p)}`
                : String.raw`d = ${step.d},\; W = ${step.W}: \quad d \le W\ ?`;
        case 'unused': return String.raw`d = ${step.ids.length - step.mention} \le 64, \quad P = ${f3(step.p)}`;
        case 'stats': return String.raw`\bar P = ${RECALL_STATS.near.p}\ (d \le ${RECALL_STATS.near.dMax}), \qquad \bar P = ${RECALL_STATS.far.p} \approx \tfrac{1}{${RECALL_STATS.far.places}}\ (${RECALL_STATS.far.dMin} \le d \le ${RECALL_STATS.far.dMax})`;
        case 'grid': return String.raw`T^2 = ${step.T}^2 = ${num(scoresPerHead(step.T))} \text{ per head}, \qquad \times\, 4 \times 3 = ${num(scoresPerHead(step.T) * HEADS_X_LAYERS)}`;
        case 'scale': return String.raw`\text{scores} \propto T^2: \quad 2T \;\Rightarrow\; 4 \times`;
        default: return String.raw`\text{context} = \text{the last } 64 \text{ tokens}`;
    }
}

const quizQuestions = [
    {
        question: 'A model with a 64-token window is given a 100-token prompt and truncates it the usual way. What does it read?',
        options: [
            'The first 64 tokens',
            'The last 64 tokens; the first 36 are dropped',
            'All 100, with the oldest ones blurred',
            'A summary of the 100 tokens',
        ],
        correct: 1,
        explanation: 'Truncation keeps the end, because that is where the next token is predicted. The first 36 tokens are not read at all.',
    },
    {
        question: 'A context grows from 1,000 to 4,000 tokens. How many more attention scores does each head compute?',
        options: ['4 times as many', '8 times as many', '16 times as many', 'The same number'],
        correct: 2,
        explanation: 'Each head scores every pair of tokens, so the count grows as T². Four times the tokens is 4² = 16 times the scores.',
    },
    {
        question: 'Two 100-token prompts differ only in their first 30 tokens. A 64-token model reads both. What happens?',
        options: [
            'Its predictions differ slightly, since the early tokens leave a trace',
            'Its predictions are identical',
            'It refuses the longer prompt',
            'It predicts from the first 64 tokens of each',
        ],
        correct: 1,
        explanation: 'Both are cut to their last 64 tokens, which are the same. Text outside the window has no effect at all.',
    },
];

const codeExample = `import numpy as np

ctx = 64
tokens = list(range(111))                 # a 111-token text, as positions
window = tokens[-ctx:]                    # what the model actually reads
print(len(window), window[0], window[-1])  # 64 47 110

for T in [8, 16, 32, 64]:
    scores = np.zeros((T, T))             # one head: every token scored against every token
    used = np.tril(np.ones((T, T))).sum() # the causal mask keeps the lower triangle
    print(T, scores.size, int(used), scores.size * 4 * 3)
# 8 64 36 768
# 16 256 136 3072
# 32 1024 528 12288
# 64 4096 2080 49152`;

/* ── scenes ─────────────────────────────────────────────── */

function WindowStrip({ tok, ids, start = 0, mark = [], showPositions = false }) {
    const tokens = ids.map((id, i) => ({ id: showPositions ? i : id, text: tok.decode([id]) }));
    const weights = ids.map((_, i) => (i < start ? null : mark.includes(i) ? 0.9 : 0.3));
    return (
        <div className="space-y-1.5">
            <TokenStrip tokens={tokens} weights={weights} showIds={showPositions} size="sm" ariaLabel="Text and window" />
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                {start > 0 && <span>faded: dropped ({start})</span>}
                <span>window <ShapeTag names={['T']} shape={[ids.length - start]} /></span>
                {mark.length > 0 && <span>bright: the earlier mention</span>}
                {showPositions && <span>numbers are positions 0–{ids.length - 1}</span>}
            </div>
        </div>
    );
}

const bars = (tok, top) => top.map(t => ({ label: tok.decode([t.id]), p: t.p }));

function AttentionGrid({ w, size = 320 }) {
    const id = useId().replace(/:/g, '');
    const T = w.length, c = size / T;
    return (
        <svg viewBox={`0 0 ${size} ${size}`} width="100%" style={{ maxWidth: size }} role="img" aria-label={`Attention weights, ${T} by ${T}`}>
            <defs>
                <pattern id={`hatch-${id}`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                    <rect width="5" height="5" fill="#0b1120" />
                    <line x1="0" y1="0" x2="0" y2="5" stroke="#1e293b" strokeWidth="2" />
                </pattern>
            </defs>
            <rect width={size} height={size} fill={`url(#hatch-${id})`} />
            {w.map((row, i) => row.slice(0, i + 1).map((v, j) => (
                <rect key={`${i}-${j}`} x={j * c} y={i * c} width={c} height={c} fill={sequential(v)} stroke={T <= 16 ? '#0f172a' : 'none'} strokeWidth="0.5" />
            )))}
        </svg>
    );
}

function GridPanel({ step, tok }) {
    return (
        <div className="flex flex-col sm:flex-row gap-4 items-start w-full">
            <div className="w-full sm:w-[320px] shrink-0"><AttentionGrid w={step.w} /></div>
            <div className="space-y-2 text-sm text-slate-300 min-w-0">
                <div className="flex items-center gap-2 text-xs text-slate-400">weights <ShapeTag names={['T', 'T']} shape={[step.T, step.T]} /></div>
                <table className="text-xs"><tbody>
                    {[['tokens T', num(step.T)], ['scores per head T²', num(scoresPerHead(step.T))], ['kept by the mask', num(causalUsed(step.T))], ['× 4 heads × 3 layers', num(scoresPerHead(step.T) * HEADS_X_LAYERS)]].map(([k, v]) => (
                        <tr key={k}><td className="pr-3 py-0.5 text-slate-400">{k}</td><td className="font-mono text-cyan-200 text-right">{v}</td></tr>
                    ))}
                </tbody></table>
                <p className="text-[11px] text-slate-500">row = the token attending, column = the token attended to; hatched = masked future. Last token: {JSON.stringify(tok.decode([step.ids[step.ids.length - 1]]))}</p>
            </div>
        </div>
    );
}

const SCALE_ROWS = [64, 1024, 8192, 131072];

function ScaleTable() {
    return (
        <table className="w-full text-sm">
            <thead><tr className="text-xs text-slate-400"><th className="text-left font-normal py-1">tokens T</th><th className="text-right font-normal">scores per head T²</th><th className="text-right font-normal hidden sm:table-cell">vs 64 tokens</th></tr></thead>
            <tbody>
                {SCALE_ROWS.map(T => (
                    <tr key={T} className="border-t border-slate-800">
                        <td className="py-1.5 font-mono text-slate-200">{num(T)}</td>
                        <td className="text-right font-mono text-cyan-200">{num(T * T)}</td>
                        <td className="text-right font-mono text-slate-400 hidden sm:table-cell">× {num((T * T) / 4096)}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

function StatsTable() {
    const { near, far } = RECALL_STATS;
    const rows = [
        [`1–${near.dMax} tokens back`, num(near.n), f3(near.p), `${near.top1}%`, f3(near.cut)],
        [`${far.dMin}–${far.dMax} tokens back (places)`, num(far.n), f3(far.p), `${far.top1}%`, f3(far.cut)],
    ];
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[22rem]">
                <thead><tr className="text-xs text-slate-400"><th className="text-left font-normal py-1">earlier mention</th><th className="text-right font-normal">cases</th><th className="text-right font-normal">P(word)</th><th className="text-right font-normal">top-1</th><th className="text-right font-normal">mention cut</th></tr></thead>
                <tbody>
                    {rows.map(r => (
                        <tr key={r[0]} className="border-t border-slate-800">
                            <td className="py-1.5 text-slate-200">{r[0]}</td>
                            {r.slice(1).map((v, i) => <td key={i} className="text-right font-mono text-cyan-200">{v}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
            <p className="text-[11px] text-slate-500 mt-2">300 held-out stories; a case is a word that repeats one said earlier and that the model cannot guess once that mention is removed.</p>
        </div>
    );
}

function VisualizationPanel({ step, tok }) {
    switch (step.kind) {
        case 'positions':
            return (
                <div className="space-y-3 w-full">
                    <div className="flex items-center gap-2 text-xs text-slate-400">position table <ShapeTag names={['positions', 'd']} shape={[64, 64]} /></div>
                    <WindowStrip tok={tok} ids={step.ids} showPositions />
                </div>
            );
        case 'overflow':
            return (
                <div className="space-y-3 w-full">
                    <WindowStrip tok={tok} ids={step.ids} />
                    <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-200">
                        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" /><code className="break-all">{step.error}</code>
                    </div>
                </div>
            );
        case 'long':
        case 'swap':
        case 'slide':
            return (
                <div className="space-y-3 w-full">
                    <WindowStrip tok={tok} ids={step.ids} start={step.start} mark={step.kind === 'slide' ? [step.ids.length - 1] : []} />
                    {step.kind === 'swap' && <p className="text-xs text-slate-400">largest change in any of the 640 probabilities: <span className="font-mono text-cyan-200">{step.maxDiff}</span></p>}
                    <ProbBars items={bars(tok, step.top)} chosen={step.kind === 'slide' ? 0 : null} accent="#22d3ee" />
                </div>
            );
        case 'recall':
        case 'unused':
            return (
                <div className="space-y-3 w-full">
                    <WindowStrip tok={tok} ids={step.ids} start={step.start} mark={step.reveal !== false && step.mention >= step.start ? [step.mention] : []} />
                    {step.top && (step.reveal !== false) && (
                        <div className="space-y-1">
                            <div className="text-xs text-slate-400">next token, reading {step.ids.length - step.start} tokens</div>
                            <ProbBars items={bars(tok, step.top)} chosen={step.top.findIndex(t => t.id === step.target)} accent="#22d3ee" />
                            {!step.top.some(t => t.id === step.target) && <p className="text-xs text-slate-400">{JSON.stringify(tok.decode([step.target]))}: {f3(step.p)}</p>}
                        </div>
                    )}
                </div>
            );
        case 'stats': return <div className="w-full"><StatsTable /></div>;
        case 'grid': return <GridPanel step={step} tok={tok} />;
        case 'scale': return <div className="w-full"><ScaleTable /></div>;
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

const PRESETS = [
    ['Kai (64 tokens)', 'kai'],
    ['Two stories (111)', 'long'],
    ['Ella, cut at "played in the"', 'place'],
];

function Explore({ model }) {
    const tok = model.tokenizer;
    const texts = useMemo(() => {
        const kai = idsOf(tok, KAI), ella = idsOf(tok, ELLA);
        return { kai, long: [...kai, ...ella.slice(0, LONG_TAIL)], place: ella.slice(0, PLACE_Q) };
    }, [tok]);
    const [preset, setPreset] = useState('long');
    const [own, setOwn] = useState('');
    const [W, setW] = useState(CTX);
    const [truncate, setTruncate] = useState(true);
    const [layer, setLayer] = useState(GRID.layer);
    const [head, setHead] = useState(GRID.head);

    const ids = useMemo(() => (preset === 'own' ? idsOf(tok, own) : texts[preset]), [preset, own, texts, tok]);
    const read = useMemo(() => (truncate ? ids.slice(-Math.min(W, CTX)) : ids), [ids, truncate, W]);
    const start = ids.length - read.length;
    const result = useMemo(() => {
        try {
            const { blocks, logits } = forward(model, read, { capture: true });
            const z = Array.from(logits.data.subarray((logits.rows - 1) * logits.cols, logits.rows * logits.cols));
            const m = Math.max(...z), e = z.map(v => Math.exp(v - m)), t = e.reduce((a, b) => a + b, 0);
            const probs = e.map(v => v / t);
            const w = blocks[layer].heads[head].weights;
            const rows = Array.from({ length: w.rows }, (_, i) => Array.from(w.data.subarray(i * w.cols, (i + 1) * w.cols)));
            return { probs, rows };
        } catch (err) {
            return { error: err.message };
        }
    }, [model, read, layer, head]);

    const T = read.length;
    const notes = [];
    if (!truncate) notes.push(ids.length > CTX ? `Without truncation the model is handed all ${ids.length} tokens and cannot run: its position table stops at row ${CTX - 1}.` : `Truncation is off, but this text is only ${ids.length} tokens, so it fits anyway. Try the two-story preset.`);
    if (truncate && W <= 4) notes.push(`With only ${W} tokens in view the model has almost nothing to go on: it predicts what usually follows "${tok.decode(read).trim()}", whatever the story was about.`);

    return (
        <div className="space-y-4">
            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap gap-1.5">
                    {PRESETS.map(([label, key]) => (
                        <button key={key} onClick={() => setPreset(key)} className={`text-xs px-2.5 py-1 rounded-lg border ${preset === key ? 'border-cyan-500 text-cyan-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>{label}</button>
                    ))}
                    <button onClick={() => setPreset('own')} className={`text-xs px-2.5 py-1 rounded-lg border ${preset === 'own' ? 'border-cyan-500 text-cyan-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>Your own text</button>
                </div>
                {preset === 'own' && (
                    <textarea value={own} onChange={e => setOwn(e.target.value.slice(0, 600))} rows={3} aria-label="Your text" placeholder="Type or paste a story…"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-500" />
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
                    <ParamSlider label="Window W" value={W} min={1} max={CTX} step={1} accent="cyan" onChange={setW} hint="tokens the model may read" />
                    <label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={truncate} onChange={e => setTruncate(e.target.checked)} className="accent-cyan-500" />Truncate to the window</label>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-400 mr-1">Break it:</span>
                    <button onClick={() => { setPreset('long'); setTruncate(false); }} className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">Turn off truncation</button>
                    <button onClick={() => { setTruncate(true); setW(3); }} className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">Window of 3 tokens</button>
                    <button onClick={() => { setTruncate(true); setW(CTX); }}
                        className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-emerald-700/60 text-emerald-300 hover:border-emerald-500">
                        <Wrench className="h-3.5 w-3.5" />Repair
                    </button>
                </div>
                {notes.map(n => <BreakNote key={n}>{n}</BreakNote>)}
            </div>

            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <WindowStrip tok={tok} ids={ids} start={start} />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    {[['text', `${ids.length} tokens`], ['read', `${T} tokens`], ['scores per head', num(T * T)], ['all 12 heads', num(T * T * HEADS_X_LAYERS)]].map(([k, v]) => (
                        <div key={k} className="rounded-lg bg-slate-800/60 px-2 py-1.5"><div className="text-slate-500">{k}</div><div className="font-mono text-slate-100">{v}</div></div>
                    ))}
                </div>
                {result.error ? (
                    <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-200">
                        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" /><code className="break-all">{result.error}</code>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-1 min-w-0">
                            <div className="text-xs text-slate-400">next token</div>
                            <ProbBars items={bars(tok, topOf(result.probs, 6))} accent="#22d3ee" />
                        </div>
                        <div className="space-y-2 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                                layer {[0, 1, 2].map(l => <button key={l} onClick={() => setLayer(l)} className={`px-2 py-0.5 rounded border ${layer === l ? 'border-cyan-500 text-cyan-200' : 'border-slate-700 text-slate-400'}`}>{l + 1}</button>)}
                                <span className="ml-2">head</span> {[0, 1, 2, 3].map(h => <button key={h} onClick={() => setHead(h)} className={`px-2 py-0.5 rounded border ${head === h ? 'border-cyan-500 text-cyan-200' : 'border-slate-700 text-slate-400'}`}>{h + 1}</button>)}
                            </div>
                            <div className="max-w-[280px]"><AttentionGrid w={result.rows} size={280} /></div>
                            <div className="flex items-center gap-2 text-xs text-slate-400">weights <ShapeTag names={['T', 'T']} shape={[T, T]} /></div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

/* ── page ──────────────────────────────────────────────── */

export default function ContextWindowPage() {
    const { data: model, error, retry } = useLoaded(loadTinyGpt);
    const [mode, setMode] = useState('guided');
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const stepHistory = useMemo(() => (model ? generateSteps(model) : []), [model]);
    const play = useStepPlayback(stepHistory, 1500);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="Language Models" sectionHref="/language-models" title="The Context Window"
                buildsOn={[['Self-Attention', '/transformers/self-attention'], ['Autoregressive Generation', '/language-models/autoregressive-generation']]}>
                A language model reads a fixed number of tokens. Anything older is cut away, and the attention that reads the window costs the square of its length.
            </PageHeader>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} />
                        <SourceChip kind="toy">Tiny GPT · held-out stories, computed in your browser</SourceChip>
                    </div>

                    {error ? <LoadError what="The tiny GPT" error={error} onRetry={retry} /> : !model || !step ? (
                        <LoadingCard text="Loading the tiny GPT (390 KB)…" />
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

                    <InCode title="Truncation and the n² count" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">This model&apos;s window</h2>
                        <table className="w-full text-sm"><tbody>
                            {[['context', '64 tokens'], ['position table', '[64, 64]'], ['scores per head, full window', '4,096'], ['4 heads × 3 layers', '49,152']].map(([k, v]) => (
                                <tr key={k} className="border-t border-slate-800 first:border-0"><td className="py-1.5 text-slate-400">{k}</td><td className="py-1.5 text-right font-mono text-slate-200">{v}</td></tr>
                            ))}
                        </tbody></table>
                    </div>

                    <Misconception claim="Everything inside the context window gets used.">
                        <p>The window is an upper limit. Over 300 held-out stories, a word repeated within 27 tokens of its first mention got P = {RECALL_STATS.near.p} (top guess {RECALL_STATS.near.top1}% of the time).</p>
                        <p>Places repeated 41–50 tokens later — still well inside the 64 — got {RECALL_STATS.far.p}, the same as with the first mention deleted: chance among {RECALL_STATS.far.places} places.</p>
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
