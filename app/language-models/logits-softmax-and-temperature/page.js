"use client";

import React, { useState, useMemo } from 'react';
import {
    Compass, MousePointer2, BarChart3, Sigma, MoveVertical, Thermometer, Target, Flame, ListChecks, Wrench,
} from 'lucide-react';
import { loadTinyGpt, nextToken } from '@/lib/ml/tinyGpt';
import useLoaded from '@/lib/ml/useLoaded';
import TokenStrip from '@/components/ml/TokenStrip';
import ShapeTag from '@/components/ml/ShapeTag';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import Tex from '@/components/math/Tex';
import ParamSlider from '@/components/math/ParamSlider';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, LoadingCard, LoadError, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* ── softmax, three ways ──────────────────────────────────
   Every number on this page comes from the tiny GPT's real logits for a
   handful of story prefixes, pushed through the functions below. The
   float32 version without the max subtraction is the deliberate break:
   Math.fround rounds each operation to float32, whose largest finite value
   is about 3.4 × 10³⁸ = e^88.72, so e^z overflows for any z above that. */

const NEWLINE = 10;
const PREFIXES = [
    { id: 'park', label: 'went to the park', text: 'On a sunny day, Ben and Ruby went to the park. They' },
    { id: 'fox', label: 'hungry fox', text: 'One day, Leo saw a fox in the forest. The fox was hungry. Leo gave the fox some' },
    { id: 'mia', label: 'Mia asked', text: 'Last week, Mia and Sam went to the beach. Sam was sad. Mia asked' },
    { id: 'hat', label: 'lost hat', text: 'One morning, Zoe lost her green hat. She was sad. She looked in the garden, but the' },
    { id: 'start', label: 'One day,', text: 'One day,' },
    { id: 'little', label: 'found a little', text: 'Early one morning, Kai found a little' },
    { id: 'ella', label: 'After lunch, Ella', text: 'After lunch, Ella' },
    { id: 'omar', label: 'could not sleep', text: 'That night, Omar could not sleep. He' },
];
/* The ratio prompts: [prefix, temperature]. Chosen so each answer bucket
   comes up twice, and reading only the gap, only T, or Δ × T instead of
   Δ / T each scores chance (2 of 8). */
const PROMPT_PLAN = [['park', 0.1], ['ella', 0.5], ['fox', 0.1], ['mia', 5], ['start', 0.5], ['park', 0.05], ['little', 0.05], ['omar', 2]];
const RATIO_EDGES = [Math.log(2), Math.log(10), Math.log(100)];
const RATIO_BUCKETS = ['under 2×', '2× to 10×', '10× to 100×', 'over 100×'];
const RATIO_MARGIN = 0.15;
const F32_LOG_MAX = Math.log(3.4028234663852886e38);   // 88.72
const T_MIN_EXP = -130, T_MAX_EXP = 70;                  // slider: T = 10^(s/100), 0.05 … 5

const ACTS = [
    { id: 1, label: 'Raw scores', icon: BarChart3 },
    { id: 2, label: 'Softmax', icon: Sigma },
    { id: 3, label: 'Shift', icon: MoveVertical },
    { id: 4, label: 'Temperature', icon: Thermometer },
    { id: 5, label: 'Predict', icon: Target },
    { id: 6, label: 'The limits', icon: Flame },
    { id: 7, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
const fT = (T) => (T >= 10 ? String(Math.round(T)) : String(Number(T.toFixed(2))));
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const sup = (n) => String(n).replace('-', '⁻').replace(/\d/g, d => SUP[d]);
function mantissa(x) {
    let k = Math.floor(Math.log10(Math.abs(x)));
    let m = x / 10 ** k;
    if (Math.abs(m) >= 9.995) { m /= 10; k += 1; }
    return [m, k];
}
/** 3 significant figures, switching to × 10ⁿ outside 0.01 … 9,999. */
function sci(x) {
    if (x === 0) return '0';
    if (!Number.isFinite(x)) return Number.isNaN(x) ? 'not a number' : '∞';
    const [m, k] = mantissa(x);
    if (k >= -2 && k < 4) return Number(x.toPrecision(3)).toLocaleString('en-US');
    return `${m.toFixed(2)} × 10${sup(k)}`;
}
function texSci(x) {
    if (!Number.isFinite(x)) return String.raw`\infty`;
    const [m, k] = mantissa(x);
    if (k >= -2 && k < 4) return String(Number(x.toPrecision(3)));
    return String.raw`${m.toFixed(2)} \times 10^{${k}}`;
}

/** Softmax at temperature T after adding c to every logit, computed stably. */
function softmaxT(z, T = 1, c = 0) {
    const s = z.map(v => (v + c) / T);
    let m = -Infinity;
    for (const v of s) if (v > m) m = v;
    const e = s.map(v => Math.exp(v - m));
    const sum = e.reduce((a, b) => a + b, 0);
    return { s, m, sum, p: e.map(v => v / sum) };
}
/** The textbook formula in float32, with no max subtraction: the break. */
function naiveSoftmax32(z, T = 1, c = 0) {
    const f = Math.fround;
    const e = z.map(v => f(Math.exp(f(f(v + c) / T))));
    let sum = f(0);
    for (const v of e) sum = f(sum + v);
    return e.map(v => f(v / sum));
}
const entropyBits = (p) => -p.reduce((acc, x) => acc + (x > 0 ? x * Math.log2(x) : 0), 0);
const topIds = (z, k) => z.map((_, i) => i).sort((a, b) => z[b] - z[a] || a - b).slice(0, k);
const ratioBucket = (x) => RATIO_EDGES.filter(e => x >= e).length;      // x = Δ / T = ln(p₁ / p₂)
const nearRatioEdge = (x) => RATIO_EDGES.some(e => Math.abs(x - e) < RATIO_MARGIN);
const idsFor = (model, text) => [NEWLINE, ...model.tokenizer.encode(text)];
const logitsFor = (model, text) => nextToken(model, idsFor(model, text)).logits;

/** Everything a table step shows: the top k rows and the other 640 − k as one. */
function tableOf(z, { T = 1, c = 0, k = 4, expFromMax = false } = {}) {
    const { s, m, p } = softmaxT(z, T, c);
    const ids = topIds(z, k);
    const ref = expFromMax ? m : 0;
    const e = s.map(v => Math.exp(v - ref));
    const sumE = e.reduce((a, b) => a + b, 0);
    const rows = ids.map(id => ({ id, z: z[id], s: s[id], e: e[id], p: p[id] }));
    const inTop = new Set(ids);
    const rest = { count: z.length - k, e: 0, p: 0 };
    z.forEach((_, i) => { if (!inTop.has(i)) { rest.e += e[i]; rest.p += p[i]; } });
    const H = entropyBits(p);
    return { T, c, rows, rest, sumE, H, eff: 2 ** H, gap: z[ids[0]] - z[ids[1]] };
}

function generateSteps(model) {
    const steps = [];
    const s = (act, actName, data, explanation) => steps.push({ act, actName, ...data, explanation });
    const tok = model.tokenizer;
    const word = (id) => JSON.stringify(tok.decode([id]));
    const strip = (text) => idsFor(model, text).slice(-12).map(id => ({ id, text: tok.decode([id]) }));
    const logits = Object.fromEntries(PREFIXES.map(p => [p.id, logitsFor(model, p.text)]));
    const pre = Object.fromEntries(PREFIXES.map(p => [p.id, p]));
    const table = (id, opts, cols, extra = {}) => ({ kind: 'table', prefix: id, tokens: strip(pre[id].text), cols, ...tableOf(logits[id], opts), ...extra });

    // Act 1 — raw scores.
    const z = logits.park;
    const t1 = table('park', {}, ['z']);
    const [w1, w2] = t1.rows.map(r => word(r.id));
    const sorted = [...z].sort((a, b) => b - a);
    const sum = z.reduce((a, b) => a + b, 0);
    s(1, 'Raw scores', t1,
        `The tiny GPT reads "…went to the park. They" and its last layer outputs 640 numbers, one per token: the logits. The top four are shown, led by ${w1} at ${f2(t1.rows[0].z)} and ${w2} at ${f2(t1.rows[1].z)}. They are scores, not probabilities: the lowest is ${f2(sorted[639])}, and nothing makes them add up to 1.`);
    s(1, 'Raw scores', { kind: 'spread', prefix: 'park', tokens: strip(pre.park.text), sorted, top: t1.rows, sum, median: (sorted[319] + sorted[320]) / 2 },
        `All 640 logits, sorted from largest to smallest. Half sit below ${f2((sorted[319] + sorted[320]) / 2)}; only a few stand clear at the top. Their sum, ${f2(sum)}, means nothing. What matters is how far each score sits above the others.`);

    // Act 2 — softmax, in two moves.
    const t2 = table('park', {}, ['z', 'exp']);
    s(2, 'Softmax', t2,
        `Move 1: exponentiate. e^${f2(t2.rows[0].z)} ≈ ${sci(t2.rows[0].e)} and e^${f2(t2.rows[1].z)} ≈ ${sci(t2.rows[1].e)}. Every value is now positive, and a gap of ${f2(t2.gap)} between two logits becomes a factor of e^${f2(t2.gap)} = ${f2(Math.exp(t2.gap))}.`);
    const t3 = table('park', {}, ['z', 'exp', 'p']);
    s(2, 'Softmax', t3,
        `Move 2: divide by the sum over all 640 tokens, ${sci(t3.sumE)}. Now they are probabilities — ${w1} ${f3(t3.rows[0].p)}, ${w2} ${f3(t3.rows[1].p)} — and the other ${t3.rest.count} tokens share ${f3(t3.rest.p)}. Together they sum to 1.`);

    // Act 3 — adding a constant changes nothing.
    const t4 = table('park', { c: 5 }, ['z', 'shift', 'exp', 'p']);
    s(3, 'Shift every logit', t4,
        `Add 5 to every logit. Each e^(z + 5) is e^5 ≈ 148 times bigger, and so is the sum, so the factor cancels. The probabilities do not move: ${f3(t4.rows[0].p)}, ${f3(t4.rows[1].p)}, … Only differences between logits matter.`);
    const top = t1.rows[0].z;
    const t5 = table('park', { c: -top }, ['z', 'shift', 'exp', 'p']);
    s(3, 'Shift every logit', t5,
        `That is why every library subtracts the largest logit first: the biggest term becomes e^0 = 1, so nothing can overflow, and the answer is the same. It matters at low temperature: at T = 0.1 the top score becomes ${f2(top / 0.1)}, and e^${f2(top / 0.1)} is too big for float32 (largest ≈ e^${f2(F32_LOG_MAX)}).`);

    // Act 4 — temperature.
    const t6 = table('park', { T: 1 }, ['z', 'scaled', 'p'], { showH: true });
    s(4, 'Temperature', t6,
        `Temperature divides every logit by T before the softmax. At T = 1 nothing changes: ${w1} ${f3(t6.rows[0].p)}, ${w2} ${f3(t6.rows[1].p)}. The entropy is ${f2(t6.H)} bits — as uncertain as a fair choice among ${f2(t6.eff)} tokens.`);
    const t7 = table('park', { T: 0.5 }, ['z', 'scaled', 'p'], { showH: true });
    s(4, 'Temperature', t7,
        `T = 0.5 doubles every gap. ${w1} is now e^(${f2(t7.gap)}/0.5) = ${f2(Math.exp(t7.gap / 0.5))} times as likely as ${w2}, up from ${f2(Math.exp(t7.gap))}: ${f3(t7.rows[0].p)} against ${f3(t7.rows[1].p)}. Entropy falls to ${f2(t7.H)} bits. The order of the tokens is unchanged.`);
    const t8 = table('park', { T: 2 }, ['z', 'scaled', 'p'], { showH: true });
    s(4, 'Temperature', t8,
        `T = 2 halves every gap, so the ratio drops to e^(${f2(t8.gap)}/2) = ${f2(Math.exp(t8.gap / 2))}. The tail gains: tokens outside the top four now get ${f3(t8.rest.p)}, against ${f3(t6.rest.p)} at T = 1. Entropy rises to ${f2(t8.H)} bits — and the order is still unchanged.`);

    // Act 5 — predict the ratio p₁ / p₂ = e^(Δ/T).
    PROMPT_PLAN.forEach(([id, T], n) => {
        const t = table(id, { T }, ['z', 'p'], { kind: 'ratio', n });
        const [a, b] = t.rows.map(r => word(r.id));
        const x = t.gap / T;
        s(5, 'Predict the ratio', { ...t, reveal: false },
            `"…${pre[id].text.slice(-24)}": the top two logits are ${f2(t.rows[0].z)} for ${a} and ${f2(t.rows[1].z)} for ${b}, a gap of Δ = ${f2(t.gap)}. At T = ${fT(T)} the ratio of their probabilities is e^(Δ/T).`);
        s(5, 'Predict the ratio', { ...t, reveal: true, x },
            `e^(${f2(t.gap)}/${fT(T)}) = e^${f2(x)} ≈ ${sci(Math.exp(x))}: ${a} is ${sci(Math.exp(x))} times as likely as ${b} (${f3(t.rows[0].p)} against ${f3(t.rows[1].p)}).`);
    });

    // Act 6 — the limits.
    const cold = table('park', { T: 0.05 }, ['z', 'scaled', 'p'], { showH: true });
    s(6, 'The limits', cold,
        `As T → 0 every gap is multiplied without limit. At T = 0.05 the top token takes ${f3(cold.rows[0].p)} and the rest almost nothing: in the limit this is greedy decoding, always the argmax. Entropy ${f2(cold.H)} bits.`);
    const hot = table('park', { T: 100 }, ['z', 'scaled', 'p'], { showH: true });
    s(6, 'The limits', hot,
        `As T grows every gap shrinks toward 0 and the distribution flattens toward uniform, 1/640 ≈ 0.0016 per token. At T = 100 the entropy is ${f2(hot.H)} bits, approaching log₂ 640 = ${f2(Math.log2(640))} — the most uncertain 640 options can be.`);
    const start = table('start', { T: 1, k: 6 }, ['z', 'p'], { showH: true });
    const top16 = tableOf(logits.start, { T: 1, k: 16 }).rows.reduce((a, r) => a + r.p, 0);
    s(6, 'The limits', { ...start, top16 },
        `Entropy has a meaning you can read. After "One day," the model spreads its bet over the 16 names it knows, ${f3(top16)} in total. The entropy is ${f2(start.H)} bits, and 2^H = ${f2(start.eff)}: as uncertain as a fair choice among 16.`);

    s(7, 'Recap', { kind: 'recap', facts: [
        ['Logits are scores', `640 unbounded numbers; here from ${f2(sorted[639])} to ${f2(sorted[0])}.`],
        ['Softmax', 'Exponentiate, then divide by the sum: positive, and they add up to 1.'],
        ['Only gaps matter', 'Adding a constant changes nothing, so libraries subtract the max to avoid overflow.'],
        ['Temperature', `Divides every gap by T. Lower T: sharper (${f2(t7.H)} bits at 0.5); higher: flatter (${f2(t8.H)} at 2). The order never changes.`],
    ] }, 'Softmax turns scores into a distribution; temperature only reshapes it. Next: given a distribution, how do you actually pick a token? Greedy, beam search, top-k and top-p.');
    return steps;
}

function predictFor(step, next) {
    if (!next || step.kind !== 'ratio' || step.reveal || next.kind !== 'ratio' || !next.reveal || next.n !== step.n) return null;
    const x = step.gap / step.T;
    if (nearRatioEdge(x)) return null;
    return {
        question: `The top two logits differ by Δ = ${f2(step.gap)} and T = ${fT(step.T)}. How many times more likely is the top token than the second?`,
        options: RATIO_BUCKETS,
        correct: ratioBucket(x),
        because: `p₁ / p₂ = e^(Δ/T) = e^(${f2(step.gap)}/${fT(step.T)}) = e^${f2(x)} ≈ ${sci(Math.exp(x))}. For reference, e^0.69 = 2, e^2.30 = 10 and e^4.61 = 100.`,
    };
}

function formulaFor(step) {
    const r = step.rows?.[0];
    if (step.kind === 'spread') return String.raw`\mathbf{z} \in \mathbb{R}^{640}, \qquad z_{\max} = ${f2(step.sorted[0])}, \quad \textstyle\sum_i z_i = ${f2(step.sum)}`;
    if (step.kind === 'recap') return String.raw`p_i = \frac{e^{z_i/T}}{\sum_{j=1}^{640} e^{z_j/T}}`;
    if (step.kind === 'ratio') {
        return step.reveal
            ? String.raw`\frac{p_1}{p_2} = e^{\Delta/T} = e^{${f2(step.gap)}/${fT(step.T)}} = e^{${f2(step.x)}} \approx ${texSci(Math.exp(step.x))}`
            : String.raw`\frac{p_1}{p_2} = \frac{e^{z_1/T}}{e^{z_2/T}} = e^{(z_1 - z_2)/T} = e^{\Delta/T}`;
    }
    if (step.cols.length === 1) return String.raw`z_1 = ${f2(r.z)}, \quad z_2 = ${f2(step.rows[1].z)}, \quad \dots \quad (640 \text{ logits})`;
    if (step.cols.includes('exp') && !step.cols.includes('p')) return String.raw`e^{z_1} = e^{${f2(r.z)}} \approx ${texSci(r.e)}`;
    if (step.cols.includes('shift')) {
        const c = step.c;
        return String.raw`p_1 = \frac{e^{z_1 ${c >= 0 ? '+' : '-'} ${f2(Math.abs(c))}}}{\sum_j e^{z_j ${c >= 0 ? '+' : '-'} ${f2(Math.abs(c))}}} = \frac{${texSci(r.e)}}{${texSci(step.sumE)}} = ${f3(r.p)}`;
    }
    if (step.cols.includes('exp')) return String.raw`p_1 = \frac{e^{z_1}}{\sum_{j=1}^{640} e^{z_j}} = \frac{${texSci(r.e)}}{${texSci(step.sumE)}} = ${f3(r.p)}`;
    return String.raw`p_i = \frac{e^{z_i/T}}{\sum_j e^{z_j/T}}, \quad T = ${fT(step.T)}: \quad p_1 = ${f3(r.p)}, \quad H = -\textstyle\sum_i p_i \log_2 p_i = ${f2(step.H)}\ \text{bits}`;
}

const quizQuestions = [
    {
        question: 'You add 5 to every one of the 640 logits before the softmax. What happens to the probabilities?',
        options: [
            'Each one grows by a factor of e⁵, and the largest is capped at 1',
            'Nothing: the factor e⁵ cancels between each term and the sum',
            'The top token gains probability and all the others lose some',
            'They no longer sum to 1',
        ],
        correct: 1,
        explanation: 'e^(z + c) = e^c · e^z, and the same e^c multiplies the sum. Only differences between logits matter, which is why implementations subtract the largest logit first to avoid overflow.',
    },
    {
        question: 'What does softmax approach as the temperature T goes to 0?',
        options: [
            'The uniform distribution, with 1/640 on each token',
            'The same distribution that it gives at T = 1',
            'Random noise, because the logits are divided by zero',
            'All of the probability on the largest logit',
        ],
        correct: 3,
        explanation: 'Dividing by a tiny T multiplies every gap, so the largest logit wins by an ever larger factor. As T grows instead, the gaps shrink and the distribution flattens toward uniform.',
    },
    {
        question: 'Lowering the temperature from 1 to 0.5 does what to the model’s top-1 accuracy?',
        options: [
            'Raises it: the model becomes more certain, so it is right more often',
            'Lowers it: the model becomes less creative and misses rare words',
            'It depends on the prompt: longer prompts gain and shorter ones lose',
            'Leaves it unchanged: the order of the logits stays the same',
        ],
        correct: 3,
        explanation: 'The argmax of z/T is the argmax of z for any positive T. Measured over 300 held-out stories, top-1 accuracy is 85.73% at every temperature from 0.25 to 3; only the confidence changes.',
    },
];

const codeExample = `import torch
import torch.nn.functional as F

logits = torch.tensor([11.59, 11.20, 8.98, 8.89])   # top four for "...went to the park. They"
for T in (0.5, 1.0, 2.0):
    p = F.softmax(logits / T, dim=-1)
    H = -(p * p.log2()).sum()                         # entropy in bits
    print(T, p.numpy().round(3), round(H.item(), 2))
# 0.5 [0.681 0.312 0.004 0.003] 0.96
# 1.0 [0.55  0.372 0.04  0.037] 1.37
# 2.0 [0.425 0.35  0.115 0.11 ] 1.76

print(F.softmax(logits + 5, dim=-1))                  # tensor([0.5501, 0.3725, 0.0405, 0.0370])

z = logits / 0.1                                      # T = 0.1: scores up to 115.9
naive = z.exp() / z.exp().sum()                       # e^115.9 overflows float32: inf / inf
print(naive)                                          # tensor([nan, nan, nan, nan])
print(F.softmax(z, dim=-1))                           # subtracts the max first: fine
# tensor([9.8016e-01, 1.9840e-02, 4.5311e-12, 1.8422e-12])`;

/* ── scenes ─────────────────────────────────────────────── */

function TokenLabel({ text }) {
    const lead = text.startsWith(' ');
    return <span className="font-mono whitespace-pre">{lead && <span className="opacity-40">·</span>}{(lead ? text.slice(1) : text).replace(/\n/g, '↵') || '␣'}</span>;
}

const COL_HEAD = {
    z: 'logit z',
    shift: (st) => `z ${st.c >= 0 ? '+' : '−'} ${f2(Math.abs(st.c))}`,
    scaled: (st) => `z / ${fT(st.T)}`,
    exp: (st) => (st.cols.includes('shift') ? 'e^(z + c)' : 'e^z'),
    p: 'probability',
};

function SoftmaxTable({ step, tok, hideP = false }) {
    const head = (c) => (typeof COL_HEAD[c] === 'function' ? COL_HEAD[c](step) : COL_HEAD[c]);
    const cell = (r, c) => {
        if (c === 'z') return f2(r.z);
        if (c === 'shift') return f2(r.z + step.c);
        if (c === 'scaled') return f2(r.s);
        if (c === 'exp') return sci(r.e);
        return null;
    };
    const maxP = Math.max(...step.rows.map(r => r.p));
    const cols = step.cols.filter(c => c !== 'p');
    const showP = step.cols.includes('p') && !hideP;
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
                <thead>
                    <tr className="text-left text-slate-500">
                        <th className="font-normal py-1 pr-3">token</th>
                        {cols.map(c => <th key={c} className="font-normal pr-3 text-right whitespace-nowrap">{head(c)}</th>)}
                        {step.cols.includes('p') && <th className="font-normal pl-2 w-[45%]">{head('p')}</th>}
                    </tr>
                </thead>
                <tbody>
                    {step.rows.map(r => (
                        <tr key={r.id} className="border-t border-slate-800 text-slate-200">
                            <td className="py-1.5 pr-3"><TokenLabel text={tok.decode([r.id])} /></td>
                            {cols.map(c => <td key={c} className="pr-3 text-right font-mono">{cell(r, c)}</td>)}
                            {step.cols.includes('p') && (
                                <td className="pl-2">
                                    {showP ? (
                                        <span className="flex items-center gap-2">
                                            <span className="flex-1 h-3 rounded bg-slate-800 overflow-hidden"><span className="block h-full rounded bg-cyan-500 transition-[width] duration-500" style={{ width: `${(100 * r.p) / Math.max(maxP, 1e-9)}%` }} /></span>
                                            <span className="font-mono w-12 text-right">{f3(r.p)}</span>
                                        </span>
                                    ) : <span className="text-slate-600">hidden</span>}
                                </td>
                            )}
                        </tr>
                    ))}
                    <tr className="border-t border-slate-800 text-slate-500">
                        <td className="py-1.5 pr-3">other {step.rest.count}</td>
                        {cols.map(c => <td key={c} className="pr-3 text-right font-mono">{c === 'exp' ? `Σ ${sci(step.rest.e)}` : '…'}</td>)}
                        {step.cols.includes('p') && <td className="pl-2 font-mono text-right">{showP ? `Σ ${f3(step.rest.p)}` : ''}</td>}
                    </tr>
                </tbody>
            </table>
        </div>
    );
}

function EntropyGauge({ H, eff, n = 640 }) {
    const max = Math.log2(n);
    return (
        <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-slate-400"><span>entropy H = {f2(H)} bits · 2^H ≈ {eff >= 100 ? Math.round(eff) : f2(eff)} choices</span><span>max {f2(max)}</span></div>
            <div className="h-2.5 rounded bg-slate-800 overflow-hidden"><div className="h-full rounded bg-gradient-to-r from-cyan-500 to-sky-400 transition-[width] duration-500" style={{ width: `${Math.max(0.5, (100 * H) / max)}%` }} /></div>
        </div>
    );
}

function Spread({ step, tok }) {
    const W = 640, H = 190, top = 14, bottom = 30;
    const lo = step.sorted[639], hi = step.sorted[0];
    const y = (v) => top + ((hi - v) / (hi - lo)) * (H - top - bottom);
    const x = (i) => 6 + i * ((W - 12) / 639);
    const pts = step.sorted.map((v, i) => `${x(i).toFixed(2)},${y(v).toFixed(2)}`).join(' ');
    return (
        <div className="space-y-2">
            <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="All 640 logits sorted from largest to smallest">
                <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="#475569" strokeDasharray="4 4" />
                <text x={W - 4} y={y(0) - 6} textAnchor="end" fontSize="15" fill="#64748b">z = 0</text>
                <polyline points={pts} fill="none" stroke="#22d3ee" strokeWidth="2.5" />
                {step.top.map((r, k) => {
                    const ly = top + 8 + k * 19;
                    return (
                        <g key={r.id}>
                            <line x1={x(k)} y1={y(r.z)} x2={150} y2={ly - 5} stroke="#64748b" strokeWidth="1" />
                            <circle cx={x(k)} cy={y(r.z)} r="4" fill="#facc15" />
                            <text x={156} y={ly} fontSize="15" fill="#e2e8f0">{JSON.stringify(tok.decode([r.id]))} {f2(r.z)}</text>
                        </g>
                    );
                })}
                <text x={W - 4} y={H - 8} textAnchor="end" fontSize="15" fill="#94a3b8">lowest {f2(lo)}</text>
                <text x={6} y={H - 8} fontSize="15" fill="#94a3b8">640 tokens, largest first</text>
            </svg>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">logits <ShapeTag names={['V']} shape={[640]} /> · sorted, largest on the left</div>
        </div>
    );
}

function VisualizationPanel({ step, tok }) {
    if (step.kind === 'recap') {
        return (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {step.facts.map(([title, body]) => (
                    <div key={title} className="rounded-lg border border-slate-700/60 bg-slate-800/50 p-3">
                        <div className="text-sm font-semibold text-cyan-300 mb-1">{title}</div>
                        <p className="text-xs text-slate-300 leading-relaxed">{body}</p>
                    </div>
                ))}
            </div>
        );
    }
    return (
        <div className="space-y-3 w-full">
            <TokenStrip tokens={step.tokens} size="sm" />
            {step.kind === 'spread' ? <Spread step={step} tok={tok} /> : (
                <>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        logits <ShapeTag names={['V']} shape={[640]} /> → top {step.rows.length} shown
                        {step.T !== 1 && <span className="rounded-md border border-cyan-700/60 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-cyan-200">T = {fT(step.T)}</span>}
                        {step.kind === 'ratio' && <span className="rounded-md border border-slate-700 px-1.5 py-0.5 font-mono text-slate-200">Δ = {f2(step.gap)}</span>}
                    </div>
                    <SoftmaxTable step={step} tok={tok} hideP={step.kind === 'ratio' && !step.reveal} />
                    {step.kind === 'ratio' && step.reveal && (
                        <div className="text-sm font-mono text-slate-200">p₁ / p₂ = e^{f2(step.x)} ≈ <span className="text-amber-300">{sci(Math.exp(step.x))}</span></div>
                    )}
                    {step.showH && <EntropyGauge H={step.H} eff={step.eff} />}
                </>
            )}
        </div>
    );
}

/* ── explore ────────────────────────────────────────────── */

const OWN_LABELS = ['A', 'B', 'C', 'D'];

function Explore({ model }) {
    const tok = model.tokenizer;
    const [source, setSource] = useState('model');
    const [text, setText] = useState(PREFIXES[0].text);
    const [own, setOwn] = useState([3, 2, 1, -1]);
    const [sT, setST] = useState(0);
    const [c, setC] = useState(0);
    const [naive, setNaive] = useState(false);
    const T = 10 ** (sT / 100);
    const modelZ = useMemo(() => logitsFor(model, text), [model, text]);
    const z = source === 'model' ? modelZ : own;
    const k = source === 'model' ? 6 : 4;
    const t = tableOf(z, { T, c, k });
    const naiveP = naive ? naiveSoftmax32(z, T, c) : null;
    const rows = t.rows.map(r => ({ ...r, shown: naive ? naiveP[r.id] : r.p }));
    const overflow = t.rows[0].s > F32_LOG_MAX;
    const broken = naive && rows.some(r => Number.isNaN(r.shown));
    const label = (r) => (source === 'model' ? <TokenLabel text={tok.decode([r.id])} /> : <span className="font-mono">{OWN_LABELS[r.id]}</span>);
    const maxP = Math.max(1e-9, ...rows.map(r => (Number.isFinite(r.shown) ? r.shown : 0)));
    const ratio = Math.exp(t.gap / T);

    const notes = [];
    if (naive && broken) notes.push(`Without subtracting the max, the top scaled score is ${f2(t.rows[0].s)}. e^${f2(t.rows[0].s)} is larger than float32 can hold (about 3.4 × 10³⁸ = e^${f2(F32_LOG_MAX)}), so it becomes ∞; ∞ / ∞ is not a number, and every probability is lost. The stable version gives ${f3(t.rows[0].p)}.`);
    else if (naive) notes.push(`Naive float32 softmax still works here: the largest scaled score is ${f2(t.rows[0].s)}, below ${f2(F32_LOG_MAX)}. Lower T or add a constant to push it over.`);

    return (
        <div className="space-y-4">
            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                    {[['model', 'Tiny GPT logits'], ['own', 'Your own four logits']].map(([id, name]) => (
                        <button key={id} onClick={() => setSource(id)} aria-pressed={source === id}
                            className={`text-xs px-3 py-1.5 rounded-lg border ${source === id ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>{name}</button>
                    ))}
                    {source === 'own' && <SourceChip kind="illustrative">numbers you choose</SourceChip>}
                </div>
                {source === 'model' ? (
                    <>
                        <textarea value={text} onChange={e => setText(e.target.value.slice(0, 300))} rows={2} aria-label="Story so far"
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-500" />
                        <div className="flex flex-wrap gap-1.5">
                            {PREFIXES.map(p => (
                                <button key={p.id} onClick={() => setText(p.text)} className={`text-xs px-2.5 py-1 rounded-lg border ${text === p.text ? 'border-cyan-500 text-cyan-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>{p.label}</button>
                            ))}
                        </div>
                    </>
                ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
                        {own.map((v, i) => (
                            <ParamSlider key={i} label={`logit ${OWN_LABELS[i]}`} value={v} min={-10} max={20} step={0.1} accent="cyan" format={f2}
                                onChange={(x) => setOwn(o => o.map((y, j) => (j === i ? x : y)))} />
                        ))}
                    </div>
                )}
            </div>

            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
                    <ParamSlider label="Temperature T" value={sT} min={T_MIN_EXP} max={T_MAX_EXP} step={1} accent="cyan" format={() => fT(T)}
                        onChange={setST} hint="Below 1 sharpens, above 1 flattens" />
                    <ParamSlider label="Add c to every logit" value={c} min={-20} max={30} step={1} accent="cyan" format={(v) => (v > 0 ? `+${v}` : String(v))}
                        onChange={setC} hint="Changes nothing — unless you break the softmax" />
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-xs tabular-nums">
                        <thead>
                            <tr className="text-left text-slate-500">
                                <th className="font-normal py-1 pr-3">token</th>
                                <th className="font-normal pr-3 text-right">z</th>
                                <th className="font-normal pr-3 text-right whitespace-nowrap">(z + c) / T</th>
                                <th className="font-normal pl-2 w-1/2">probability{naive ? ' (naive float32)' : ''}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(r => (
                                <tr key={r.id} className="border-t border-slate-800 text-slate-200">
                                    <td className="py-1.5 pr-3">{label(r)}</td>
                                    <td className="pr-3 text-right font-mono">{f2(r.z)}</td>
                                    <td className={`pr-3 text-right font-mono ${naive && r.s > F32_LOG_MAX ? 'text-red-300' : ''}`}>{f2(r.s)}</td>
                                    <td className="pl-2">
                                        {Number.isNaN(r.shown) ? <span className="font-mono text-red-300">NaN (∞ / ∞)</span> : (
                                            <span className="flex items-center gap-2">
                                                <span className="flex-1 h-3 rounded bg-slate-800 overflow-hidden"><span className="block h-full rounded bg-cyan-500 transition-[width] duration-300" style={{ width: `${(100 * r.shown) / maxP}%` }} /></span>
                                                <span className="font-mono w-12 text-right">{f3(r.shown)}</span>
                                            </span>
                                        )}
                                    </td>
                                </tr>
                            ))}
                            {source === 'model' && (
                                <tr className="border-t border-slate-800 text-slate-500">
                                    <td className="py-1.5 pr-3">other {t.rest.count}</td><td className="pr-3 text-right">…</td><td className="pr-3 text-right">…</td>
                                    <td className="pl-2 font-mono text-right">{broken ? '' : `Σ ${f3(t.rest.p)}`}</td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
                {!broken && <EntropyGauge H={t.H} eff={t.eff} n={z.length} />}
                <div className="text-xs text-slate-400">
                    Top token at every T &gt; 0: {label(t.rows[0])} · p₁ / p₂ = e^({f2(t.gap)} / {fT(T)}) ≈ {sci(ratio)}
                </div>
                <div className="bg-slate-950/60 rounded-lg p-3 text-slate-100 text-sm overflow-x-auto">
                    <Tex block>{String.raw`p_1 = \frac{e^{(z_1 + c)/T}}{\sum_j e^{(z_j + c)/T}} = \frac{e^{(z_1 - z_{\max})/T}}{\sum_j e^{(z_j - z_{\max})/T}} = \frac{1}{${texSci(1 / t.rows[0].p)}} = ${f3(t.rows[0].p)}`}</Tex>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-400 mr-1">Break it:</span>
                    <button onClick={() => { setNaive(true); setST(-100); }} className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">Naive float32 softmax at T = 0.1</button>
                    <button onClick={() => setNaive(n => !n)} aria-pressed={naive} className={`text-xs px-3 py-1.5 rounded-lg border ${naive ? 'border-red-500/60 text-red-300' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>Skip the max subtraction</button>
                    <button onClick={() => { setNaive(false); setST(0); setC(0); }}
                        className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-emerald-700/60 text-emerald-300 hover:border-emerald-500">
                        <Wrench className="h-3.5 w-3.5" />Repair
                    </button>
                </div>
                {notes.map(n => <BreakNote key={n}>{n}</BreakNote>)}
                {!naive && overflow && <p className="text-[11px] text-slate-500">The top scaled score, {f2(t.rows[0].s)}, would overflow float32 without the max subtraction; the stable version is unaffected.</p>}
            </div>
        </div>
    );
}

/* ── page ──────────────────────────────────────────────── */

export default function LogitsSoftmaxTemperaturePage() {
    const { data: model, error, retry } = useLoaded(loadTinyGpt);
    const [mode, setMode] = useState('guided');
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const stepHistory = useMemo(() => (model ? generateSteps(model) : []), [model]);
    const play = useStepPlayback(stepHistory, 1800);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="Language Models" sectionHref="/language-models" title="Logits, Softmax and Temperature"
                buildsOn={[['Next-Token Prediction', '/language-models/next-token-prediction'], ['Self-Attention', '/transformers/self-attention']]}>
                A model&apos;s last layer gives raw scores. Softmax turns them into probabilities, and temperature reshapes those probabilities — sharper or flatter — without changing which token is best.
            </PageHeader>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} />
                        <SourceChip kind="toy">Tiny GPT · real logits for story prefixes</SourceChip>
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

                    <InCode title="Softmax, temperature and the overflow" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">Three numbers to read</h2>
                        <ul className="space-y-2 text-sm text-slate-400">
                            <li><span className="text-slate-200">Logit gap Δ</span> — only differences matter: p₁ / p₂ = e^(Δ/T).</li>
                            <li><span className="text-slate-200">Temperature T</span> — divides every gap. T &lt; 1 sharpens, T &gt; 1 flattens.</li>
                            <li><span className="text-slate-200">Entropy H</span> — in bits; 2^H is the number of equally likely choices it matches.</li>
                        </ul>
                    </div>

                    <Misconception claim="Turning the temperature down makes the model more accurate.">
                        <p>Measured over 300 held-out stories (18,085 tokens): top-1 accuracy is 85.73% at every temperature from 0.25 to 3. Dividing by T never reorders the logits.</p>
                        <p>The average loss is lowest around T = 1, the temperature the model was trained at (0.353), and rises to 0.419 at T = 0.25 and 0.819 at T = 3. A low temperature makes the model sound surer, not know more.</p>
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
