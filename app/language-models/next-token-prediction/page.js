"use client";

import React, { useState, useMemo } from 'react';
import {
    Compass, MousePointer2, HelpCircle, Hash, Eye, Brain, Target, BarChart3, ListChecks, Wrench, Plus,
} from 'lucide-react';
import { loadTinyGpt, forward, nextToken, rankTokens } from '@/lib/ml/tinyGpt';
import { row, softmax } from '@/lib/ml/tensor';
import { storyCorpus, generateStories } from '@/lib/ml/stories';
import useLoaded from '@/lib/ml/useLoaded';
import TokenStrip from '@/components/ml/TokenStrip';
import ShapeTag from '@/components/ml/ShapeTag';
import ProbBars from '@/components/ml/ProbBars';
import Heatmap from '@/components/ml/Heatmap';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import Tex from '@/components/math/Tex';
import Plane2D, { FunctionPlot, Point, Segment, Label } from '@/components/math/Plane2D';
import ParamSlider from '@/components/math/ParamSlider';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, LoadingCard, LoadError, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* ── two models, one task ─────────────────────────────────
   The bigram model is counted from the tiny GPT's own training text (12,000
   stories, re-generated and tokenized in the browser), so the two models
   saw exactly the same data and differ only in what they can look at. The
   held-out stories come from the same grammar with a different seed; none
   of them appears in the training set. */

const NEWLINE = 10;                 // stories are one per line; "\n" starts each one
const FOX = 'One day, Leo saw a fox in the forest. The fox was hungry. Leo gave the fox some';
const ASK = [
    'Last week, Mia and Sam went to the beach. Sam was sad. Mia asked',
    'Last week, Mia and Nina went to the beach. Nina was sad. Mia asked',
];
const HELD_OUT_SEED = 99;
const HELD_OUT_COUNT = 24;
const ALPHA = 0.01;                 // add-α smoothing, so an unseen pair is unlikely, not impossible
const LOSS_EDGES = [0.1, 0.7, 2.3];
const LOSS_BUCKETS = ['below 0.1', '0.1 to 0.7', '0.7 to 2.3', 'above 2.3'];
const EDGE_MARGIN = 0.05;
/* The loss bucket each scoring prompt draws from, two of each, so no fixed
   button wins; positions come from successive held-out stories. */
const SCORE_ORDER = [3, 0, 2, 1, 0, 3, 1, 2];

const ACTS = [
    { id: 1, label: 'The task', icon: HelpCircle },
    { id: 2, label: 'Counting', icon: Hash },
    { id: 3, label: 'Context', icon: Eye },
    { id: 4, label: 'Tiny GPT', icon: Brain },
    { id: 5, label: 'Scoring', icon: Target },
    { id: 6, label: 'How good', icon: BarChart3 },
    { id: 7, label: 'Recap', icon: ListChecks },
];

const f3 = (x) => x.toFixed(3);
const f2 = (x) => x.toFixed(2);
const num = (n) => n.toLocaleString('en-US');
const lossBucket = (L) => LOSS_EDGES.filter(e => L >= e).length;
const nearEdge = (L) => LOSS_EDGES.some(e => Math.abs(L - e) < EDGE_MARGIN);
const q = (s) => `"${s.replace(/\n/g, '\\n')}"`;

/** Pair counts over a token stream: counts[a·V + b] = how often b follows a. */
function buildBigram(ids, V) {
    const counts = new Float64Array(V * V), unigram = new Float64Array(V), rowTotal = new Float64Array(V);
    for (let i = 0; i + 1 < ids.length; i++) {
        counts[ids[i] * V + ids[i + 1]]++;
        unigram[ids[i + 1]]++;
        rowTotal[ids[i]]++;
    }
    return { V, counts, unigram, rowTotal, total: ids.length - 1 };
}
const bigramP = (bg, a, b) => (bg.counts[a * bg.V + b] + ALPHA) / (bg.rowTotal[a] + ALPHA * bg.V);
const unigramP = (bg, b) => (bg.unigram[b] + ALPHA) / (bg.total + ALPHA * bg.V);
const bigramRow = (bg, a) => Array.from({ length: bg.V }, (_, b) => bigramP(bg, a, b));
const topOf = (probs, k) => rankTokens(probs).slice(0, k).map(id => ({ id, p: probs[id] }));

const idsFor = (model, text) => [NEWLINE, ...model.tokenizer.encode(text)];

/** The GPT's next-token distribution after every position of ids (≤ the context window). */
function gptRows(model, ids) {
    const { logits } = forward(model, ids, { capture: true });
    return Array.from({ length: ids.length }, (_, i) => softmax(Array.from(row(logits, i))));
}

/** Score a held-out story token by token under all three models, including
    the newline that ends it (knowing when a story is over is part of the task). */
function scoreStory(model, bg, text) {
    const ids = [...idsFor(model, text), NEWLINE].slice(0, model.config.ctx + 1);
    const rows = gptRows(model, ids.slice(0, -1));
    const pos = rows.map((probs, i) => ({
        i: i + 1, next: ids[i + 1], p: probs[ids[i + 1]],
        bigram: bigramP(bg, ids[i], ids[i + 1]), unigram: unigramP(bg, ids[i + 1]),
        top: topOf(probs, 4),
    }));
    return { text, ids, pos };
}

function pickPositions(scored) {
    const picks = [];
    let cursor = 0;
    for (const b of SCORE_ORDER) {
        for (let k = cursor; k < scored.length; k++) {
            const hit = scored[k].pos.find(x => { const L = -Math.log(x.p); return lossBucket(L) === b && !nearEdge(L); });
            if (hit) { picks.push({ story: k, ...hit }); cursor = k + 1; break; }
        }
    }
    return picks;
}

function generateSteps(model, bg) {
    const steps = [];
    const s = (act, actName, data, explanation) => steps.push({ act, actName, ...data, explanation });
    const tok = model.tokenizer;
    const V = model.config.vocab;
    const strip = (ids) => ids.map(id => ({ id, text: tok.decode([id]) }));
    const word = (id) => tok.decode([id]);

    // Act 1 — the task.
    const fox = idsFor(model, FOX);
    s(1, 'What comes next?', { kind: 'prefix', tokens: strip(fox) },
        `The model reads ${q(FOX)} as ${fox.length} tokens (the first is the newline that starts every story) and must say what comes next. Not one answer: a probability for each of its ${V} tokens.`);
    s(1, 'What comes next?', { kind: 'shape', T: fox.length, V },
        `That makes next-token prediction a classification problem with ${V} classes. The network turns the ${fox.length} tokens into ${V} scores (logits), and softmax turns the scores into probabilities that add up to 1.`);

    // Act 2 — counting.
    const some = fox[fox.length - 1];
    const someRow = topOf(bigramRow(bg, some), 8).map(x => ({ ...x, count: bg.counts[some * V + x.id] })).filter(x => x.count > 0);
    s(2, 'Counting pairs', { kind: 'bigram-row', prev: some, rows: someRow, rowTotal: bg.rowTotal[some] },
        `The simplest language model counts. In the ${num(bg.total + 1)} tokens of the training stories, ${q(word(some))} is followed by ${q(word(someRow[0].id))} ${num(someRow[0].count)} times out of ${num(bg.rowTotal[some])}: P(${q(word(someRow[0].id))} | ${q(word(some))}) = ${f3(someRow[0].p)}.`);
    const frequent = rankTokens(Array.from(bg.unigram)).slice(0, 8);
    const grid = frequent.map(a => frequent.map(b => bigramP(bg, a, b)));
    let nonzero = 0;
    for (let i = 0; i < V * V; i++) if (bg.counts[i] > 0) nonzero++;
    s(2, 'Counting pairs', { kind: 'bigram-grid', grid, labels: frequent.map(word), nonzero, V },
        `Do that for every pair and you have a ${V} × ${V} table of ${num(V * V)} cells, here the corner for the 8 most common tokens. Only ${num(nonzero)} cells were ever seen; each row is a next-token distribution. (Unseen pairs get a tiny share, α = ${ALPHA}, so nothing is impossible.)`);
    const foxBigram = topOf(bigramRow(bg, some), 6);
    s(2, 'Counting pairs', { kind: 'bars', which: 'bigram', tokens: strip(fox), items: foxBigram },
        `For the fox story the bigram model looks only at ${q(word(some))} and bets on ${q(word(foxBigram[0].id))} (${f3(foxBigram[0].p)}) — from the stories where a friend brought some paint. The hungry fox is invisible to it.`);

    // Act 3 — context.
    const twins = ASK.map(text => {
        const ids = idsFor(model, text);
        const { probs } = nextToken(model, ids);
        return { ids, gpt: topOf(probs, 5), bigram: topOf(bigramRow(bg, ids[ids.length - 1]), 5), probs };
    });
    const sadName = (k) => tok.encode(` ${ASK[k].match(/and (\w+) went/)[1]}`)[0];
    s(3, 'Same last token', { kind: 'twins', which: 'bigram', twins: twins.map(t => ({ tokens: strip(t.ids), items: t.bigram })) },
        `Two stories that end in the same token, ${q(word(twins[0].ids[twins[0].ids.length - 1]))}. The bigram model gives both exactly the same distribution — ${twins[0].bigram.slice(0, 3).map(x => `${q(word(x.id))} ${f3(x.p)}`).join(', ')} — because the names earlier in the story are invisible to it.`);
    s(3, 'Same last token', { kind: 'twins', which: 'gpt', twins: twins.map(t => ({ tokens: strip(t.ids), items: t.gpt })) },
        `The tiny GPT reads every token. It puts ${f3(twins[0].probs[sadName(0)])} on ${q(word(sadName(0)))} in the first story and ${f3(twins[1].probs[sadName(1)])} on ${q(word(sadName(1)))} in the second: the friend who was sad is the one Mia asks. Attention lets it copy a name from anywhere in the window.`);

    // Act 4 — the GPT on the fox story.
    const foxGpt = nextToken(model, fox).probs;
    const foxTop = topOf(foxGpt, 8);
    const paint = foxBigram[0].id;
    s(4, 'All 640 at once', { kind: 'bars', which: 'gpt', tokens: strip(fox), items: foxTop, paint: { id: paint, p: foxGpt[paint] } },
        `Back to the fox. The tiny GPT spreads its probability over food: ${foxTop.slice(0, 5).map(x => `${q(word(x.id))} ${f3(x.p)}`).join(', ')}. Several are the first piece of a two-token word (" b" for bread or berries, " se" for seeds). ${q(word(paint))}, the bigram's favourite, gets ${foxGpt[paint].toExponential(1)}.`);

    // Act 5 — scoring with cross-entropy, one held-out token at a time.
    const held = generateStories(HELD_OUT_COUNT, HELD_OUT_SEED);
    const scored = held.map(text => scoreStory(model, bg, text));
    const picks = pickPositions(scored);
    picks.forEach((pk, n) => {
        const sc = scored[pk.story];
        const from = Math.max(0, pk.i - 14);
        const context = strip(sc.ids.slice(from, pk.i));
        const actual = pk.next;
        const items = pk.top.some(t => t.id === actual) ? pk.top : [...pk.top.slice(0, 3), { id: actual, p: pk.p }];
        const base = { kind: 'score', n, context, actual, p: pk.p, loss: -Math.log(pk.p), items, clipped: from > 0 };
        s(5, 'Scoring a prediction', { ...base, reveal: false },
            `Held-out story ${pk.story + 1}, token ${pk.i}. The model gave the token that really came next, ${q(word(actual))}, a probability of ${f3(pk.p)}. Training scores each prediction by its loss, −ln p.`);
        const L = -Math.log(pk.p);
        const verdict = [
            'Nearly certain and right: almost no loss. Most tokens in these simple stories are like this.',
            'Fairly confident and right: a small loss.',
            'The model hedged between a few options: a real loss, the kind training works to shrink.',
            'The model thought this token unlikely: a large loss. Choices it could not know — a new name, a random object — land here.',
        ][lossBucket(L)];
        s(5, 'Scoring a prediction', { ...base, reveal: true }, `−ln ${f3(pk.p)} = ${f2(L)}. ${verdict}`);
    });

    // Act 6 — average over held-out text.
    const all = scored.flatMap(x => x.pos);
    const mean = (f) => all.reduce((acc, x) => acc + -Math.log(f(x)), 0) / all.length;
    const losses = [
        { id: 'unigram', label: 'Unigram — how common each token is', loss: mean(x => x.unigram) },
        { id: 'bigram', label: 'Bigram — the last token only', loss: mean(x => x.bigram) },
        { id: 'gpt', label: 'Tiny GPT — up to 64 tokens of context', loss: mean(x => x.p) },
    ];
    s(6, 'Average loss', { kind: 'losses', losses, tokens: all.length, stories: held.length },
        `Average the loss over all ${num(all.length)} tokens of ${held.length} held-out stories: ${losses.map(l => `${l.id} ${f2(l.loss)}`).join(', ')}. Perplexity, e to the loss, reads as "as unsure as a fair choice among this many tokens": ${losses.map(l => Math.exp(l.loss).toFixed(1)).join(', ')}.`);

    s(7, 'Recap', { kind: 'recap', facts: [
        ['A classifier over tokens', `Every step outputs ${V} probabilities that sum to 1.`],
        ['Counting is not enough', `A bigram table sees one token back: after ${q(word(some))} it says ${q(word(paint))}, fox or no fox.`],
        ['Context is the point', `The GPT copies the right name from earlier in the story (${f3(twins[0].probs[sadName(0)])}).`],
        ['Loss is −ln p', `Averaged over held-out text: ${f2(losses[1].loss)} for the bigram, ${f2(losses[2].loss)} for the GPT.`],
    ] }, 'Predict, then score with −ln p, then nudge the weights to lower the loss: that loop, run millions of times, is how the model was trained. Next, how the scores become probabilities — and what temperature does to them.');
    return steps;
}

function predictFor(step, next) {
    if (!next || step.kind !== 'score' || step.reveal || next.kind !== 'score' || !next.reveal || next.n !== step.n) return null;
    const L = -Math.log(step.p);
    if (nearEdge(L)) return null;
    return {
        question: `p = ${f3(step.p)} for the token that came next. What is its loss, −ln p?`,
        options: LOSS_BUCKETS,
        correct: lossBucket(L),
        because: `−ln ${f3(step.p)} = ${f2(L)}. For reference, −ln 0.9 ≈ 0.1, −ln 0.5 ≈ 0.7, −ln 0.1 ≈ 2.3.`,
    };
}

function formulaFor(step) {
    if (step.kind === 'prefix') return String.raw`P(x_t \mid x_1, \dots, x_{t-1}) \quad \text{for every token } x_t \text{ in the vocabulary}`;
    if (step.kind === 'shape') return String.raw`\mathbf{z} \in \mathbb{R}^{${step.V}}, \qquad p_i = \frac{e^{z_i}}{\sum_j e^{z_j}}, \qquad \sum_i p_i = 1`;
    if (step.kind === 'bigram-row') return String.raw`P(b \mid a) = \frac{\text{count}(a, b)}{\text{count}(a)} = \frac{${step.rows[0].count}}{${step.rowTotal}} \approx ${f3(step.rows[0].p)}`;
    if (step.kind === 'bigram-grid') return String.raw`P(b \mid a) = \frac{\text{count}(a, b) + \alpha}{\text{count}(a) + \alpha V}, \quad \alpha = ${ALPHA},\ V = ${step.V}`;
    if (step.kind === 'bars' && step.which === 'bigram') return String.raw`P_{\text{bigram}}(x_t \mid x_{t-1})`;
    if (step.kind === 'bars' || (step.kind === 'twins' && step.which === 'gpt')) return String.raw`P_{\text{GPT}}(x_t \mid x_1, \dots, x_{t-1})`;
    if (step.kind === 'twins') return String.raw`P_{\text{bigram}}(x_t \mid \text{asked}) \text{ is the same in both stories}`;
    if (step.kind === 'score') return step.reveal ? String.raw`L = -\ln p = -\ln ${f3(step.p)} = ${f2(step.loss)}` : String.raw`L = -\ln p`;
    if (step.kind === 'losses') return String.raw`\bar{L} = -\frac{1}{N}\sum_{t} \ln p(x_t \mid x_{<t}), \qquad \text{PPL} = e^{\bar{L}}`;
    return String.raw`\text{train: } \min\; -\ln p(\text{actual next token})`;
}

const quizQuestions = [
    {
        question: 'What does a language model output at each step?',
        options: [
            'The single word that comes next',
            'A probability for every token in its vocabulary',
            'The sentence it has memorised that matches best',
            'A yes or no for whether the text is finished',
        ],
        correct: 1,
        explanation: 'Next-token prediction is classification over the vocabulary: the network produces one score per token and softmax turns the scores into probabilities that sum to 1. Picking one token is a separate decoding step.',
    },
    {
        question: 'Two stories both end in “Mia asked”. One mentioned Sam earlier, the other Nina. What does a bigram model predict next?',
        options: [
            'Sam in the first story, Nina in the second',
            'Whichever name appears most often in the story',
            'Exactly the same distribution for both — it only sees “ asked”',
            'Nothing, because the pair was never seen',
        ],
        correct: 2,
        explanation: 'A bigram model conditions on one previous token. Everything earlier is invisible to it, which is why it cannot copy a name from context; the tiny GPT puts nearly all its probability on the right name.',
    },
    {
        question: 'The model gave the token that actually came next a probability of 0.5. What is the cross-entropy loss for that prediction?',
        options: ['0.5', 'About 0.69 (−ln 0.5)', '2', '0, because the model was half right'],
        correct: 1,
        explanation: 'Loss = −ln p. It is 0 for a certain, correct prediction and grows without limit as p shrinks: −ln 0.9 ≈ 0.1, −ln 0.5 ≈ 0.69, −ln 0.1 ≈ 2.3.',
    },
];

const codeExample = `import torch
import torch.nn.functional as F
from collections import Counter

# A model's output: one score (logit) per token in the vocabulary.
logits = torch.tensor([2.0, 1.0, 0.1])          # 3 tokens here; the tiny GPT has 640
probs = F.softmax(logits, dim=-1)
print(probs)                                     # tensor([0.6590, 0.2424, 0.0986])

target = torch.tensor([1])                        # the token that actually came next
loss = F.cross_entropy(logits.unsqueeze(0), target)
print(loss, -torch.log(probs[1]))                # tensor(1.4170) tensor(1.4170)

# A bigram model is a table of counts.
tokens = "the cat sat on the mat and the cat ran".split()
pairs = Counter(zip(tokens, tokens[1:]))
after_the = {b: n for (a, b), n in pairs.items() if a == "the"}
print(after_the)                                 # {'cat': 2, 'mat': 1}`;

/* ── scenes ─────────────────────────────────────────────── */

function barsOf(tok, items) {
    return items.map(x => ({ label: tok.decode([x.id]), p: x.p }));
}

function LossCurve({ p, reveal }) {
    const y = (L) => Math.min(L, 4.2) / 4;
    return (
        <div className="max-w-[300px]">
            <Plane2D xRange={[-0.12, 1.08]} yRange={[-0.12, 1.1]} grid={0} axes={false} width={300} ariaLabel="Loss as a function of the probability given to the right token">
                <Segment from={[0, 0]} to={[1.04, 0]} color="#475569" width={1.5} />
                <Segment from={[0, 0]} to={[0, 1.08]} color="#475569" width={1.5} />
                {[1, 2, 3, 4].map(L => <Label key={L} at={[-0.1, y(L) - 0.015]} color="#64748b" size={10}>{String(L)}</Label>)}
                {[0.5, 1].map(v => <Label key={v} at={[v - 0.03, -0.08]} color="#64748b" size={10}>{String(v)}</Label>)}
                <Label at={[0.62, 0.95]} color="#94a3b8" size={11}>loss = −ln p</Label>
                <Label at={[0.93, 0.08]} color="#94a3b8" size={11}>p</Label>
                <FunctionPlot f={(x) => y(-Math.log(x))} domain={[0.015, 1]} color="#22d3ee" width={2.5} />
                <Point at={[p, reveal ? y(-Math.log(p)) : 0]} color={reveal ? '#facc15' : '#94a3b8'} r={5} />
            </Plane2D>
        </div>
    );
}

function VisualizationPanel({ step, tok }) {
    if (step.kind === 'prefix') {
        return (
            <div className="space-y-3">
                <TokenStrip tokens={[...step.tokens, { id: -1, text: ' ?' }]} size="sm" selected={step.tokens.length} />
                <div className="flex items-center gap-2 text-xs text-slate-400">input <ShapeTag names={['T']} shape={[step.tokens.length]} /></div>
            </div>
        );
    }
    if (step.kind === 'shape') {
        const box = 'rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-2 text-center text-xs text-slate-200';
        return (
            <div className="flex flex-wrap items-center justify-center gap-2 text-slate-500 text-sm">
                <div className={box}>token ids<div className="mt-1"><ShapeTag names={['T']} shape={[step.T]} /></div></div>→
                <div className={box}>tiny GPT<div className="text-[10px] text-slate-500 mt-1">3 layers · 195,136 weights</div></div>→
                <div className={box}>logits<div className="mt-1"><ShapeTag names={['V']} shape={[step.V]} /></div></div>→
                <div className={box}>softmax</div>→
                <div className={box}>probabilities<div className="mt-1"><ShapeTag names={['V']} shape={[step.V]} /></div></div>
            </div>
        );
    }
    if (step.kind === 'bigram-row') {
        return (
            <div className="space-y-3">
                <div className="text-sm text-slate-300">after <span className="font-mono text-cyan-200">{JSON.stringify(tok.decode([step.prev]))}</span> in the training stories · {step.rowTotal.toLocaleString('en-US')} times</div>
                <div className="overflow-x-auto">
                    <table className="text-xs font-mono tabular-nums w-full max-w-md">
                        <thead><tr className="text-left text-slate-500"><th className="font-normal py-1">next token</th><th className="font-normal">count</th><th className="font-normal">P</th></tr></thead>
                        <tbody>
                            {step.rows.map(r => (
                                <tr key={r.id} className="border-t border-slate-800 text-slate-200">
                                    <td className="py-1 whitespace-pre">{JSON.stringify(tok.decode([r.id]))}</td><td>{r.count.toLocaleString('en-US')}</td><td>{f3(r.p)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        );
    }
    if (step.kind === 'bigram-grid') {
        const labels = step.labels.map(l => JSON.stringify(l).slice(1, -1).replace(/^ /, '·'));
        return (
            <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">full table <ShapeTag names={['V', 'V']} shape={[step.V, step.V]} /> · shown: the 8 most common tokens · row = previous token</div>
                <Heatmap data={step.grid} rowLabels={labels} colLabels={labels} cellSize={40} format={(v) => v.toFixed(2)} ariaLabel="Bigram probabilities for the eight most common tokens" />
            </div>
        );
    }
    if (step.kind === 'bars') {
        return (
            <div className="space-y-3">
                <TokenStrip tokens={step.tokens.slice(-10)} size="sm" />
                <div className="text-xs text-slate-400">{step.which === 'gpt' ? 'tiny GPT, reading all the tokens' : 'bigram, reading only the last token'}</div>
                <ProbBars items={barsOf(tok, step.items)} accent={step.which === 'gpt' ? '#22d3ee' : '#94a3b8'} />
            </div>
        );
    }
    if (step.kind === 'twins') {
        return (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {step.twins.map((t, k) => (
                    <div key={k} className="space-y-2 min-w-0">
                        <TokenStrip tokens={t.tokens.slice(-12)} size="sm" />
                        <ProbBars items={barsOf(tok, t.items)} accent={step.which === 'gpt' ? '#22d3ee' : '#94a3b8'} />
                    </div>
                ))}
            </div>
        );
    }
    if (step.kind === 'score') {
        const chosen = step.items.findIndex(x => x.id === step.actual);
        return (
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-4 items-center">
                <div className="space-y-3 min-w-0">
                    <TokenStrip tokens={[...step.context, { id: step.actual, text: tok.decode([step.actual]) }]} size="sm" selected={step.context.length} />
                    <div className="text-xs text-slate-400">{step.clipped ? '… ' : ''}the highlighted token is what actually came next</div>
                    <ProbBars items={barsOf(tok, step.items)} chosen={chosen} accent="#22d3ee" />
                    <div className="text-sm font-mono text-slate-200">
                        loss = −ln {f3(step.p)} = {step.reveal ? <span className="text-amber-300">{f2(step.loss)}</span> : <span className="text-slate-500">?</span>}
                    </div>
                </div>
                <LossCurve p={step.p} reveal={step.reveal} />
            </div>
        );
    }
    if (step.kind === 'losses') {
        const m = Math.max(...step.losses.map(l => l.loss));
        return (
            <div className="space-y-3">
                {step.losses.map(l => (
                    <div key={l.id} className="grid grid-cols-1 sm:grid-cols-[15rem_1fr_9rem] items-center gap-x-3 gap-y-1 text-xs">
                        <span className="text-slate-200">{l.label}</span>
                        <span className="h-3.5 rounded bg-slate-800 overflow-hidden"><span className="block h-full rounded bg-cyan-500" style={{ width: `${(100 * l.loss) / m}%` }} /></span>
                        <span className="font-mono tabular-nums text-slate-300 sm:text-right">{f2(l.loss)} · PPL {Math.exp(l.loss).toFixed(1)}</span>
                    </div>
                ))}
                <p className="text-[11px] text-slate-500">mean −ln p over {step.tokens.toLocaleString('en-US')} tokens of {step.stories} held-out stories · lower is better</p>
            </div>
        );
    }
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

/* ── explore ────────────────────────────────────────────── */

const PRESETS = [
    { label: 'fox', text: FOX },
    { label: 'Mia asked (Sam)', text: ASK[0] },
    { label: 'Mia asked (Nina)', text: ASK[1] },
    { label: 'lost hat', text: 'One morning, Zoe lost her green hat. She was sad. She looked in the garden, but the' },
    { label: 'story start', text: '' },
];

function Explore({ model, bg }) {
    const tok = model.tokenizer;
    const [text, setText] = useState(ASK[0]);
    const [ctx, setCtx] = useState(model.config.ctx);
    const ids = useMemo(() => idsFor(model, text).slice(-model.config.ctx), [model, text]);
    const gpt = useMemo(() => nextToken(model, ids.slice(-ctx)).probs, [model, ids, ctx]);
    const full = useMemo(() => nextToken(model, ids).probs, [model, ids]);
    const bigram = useMemo(() => bigramRow(bg, ids[ids.length - 1]), [bg, ids]);
    // Bars below 0.0005 would print as 0.000; the bigram has only a few seen successors per token.
    const visible = (list) => list.filter((x, k) => k === 0 || x.p >= 0.0005);
    const gTop = visible(topOf(gpt, 8)), bTop = visible(topOf(bigram, 8)), fTop = topOf(full, 1)[0];
    const seen = Math.min(ctx, ids.length);
    const weights = ids.map((_, i) => (i >= ids.length - ctx ? 0.3 : null));
    const append = () => setText(t => (t + tok.decode([gTop[0].id])).slice(-400));

    const notes = [];
    if (ctx < ids.length) {
        const same = gTop[0].id === fTop.id;
        notes.push(`The GPT now sees only the last ${ctx} of ${ids.length} tokens. With everything in view it gives ${JSON.stringify(tok.decode([fTop.id]))} ${f3(fTop.p)}; with ${ctx} it gives that token ${f3(gpt[fTop.id])}${same ? ' — still its first choice, but now only a guess.' : ` and prefers ${JSON.stringify(tok.decode([gTop[0].id]))}.`}`);
    }

    return (
        <div className="space-y-4">
            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <h3 className="text-sm font-semibold text-white">Type the start of a story</h3>
                <textarea value={text} onChange={e => setText(e.target.value.slice(0, 400))} rows={2} aria-label="Story so far"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-500" />
                <div className="flex flex-wrap gap-1.5">
                    {PRESETS.map(p => (
                        <button key={p.label} onClick={() => setText(p.text)} className="text-xs px-2.5 py-1 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">{p.label}</button>
                    ))}
                    <button onClick={append} className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border border-cyan-700/60 text-cyan-200 hover:border-cyan-500"><Plus className="h-3.5 w-3.5" />Append the GPT&apos;s top token</button>
                </div>
                <TokenStrip tokens={ids.map(id => ({ id, text: tok.decode([id]) }))} weights={weights} size="sm" />
                <div className="flex items-center gap-2 text-xs text-slate-400">{ids.length} tokens <ShapeTag names={['T']} shape={[ids.length]} /> · tinted: what the GPT can see</div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 space-y-2 min-w-0">
                    <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold text-white">Tiny GPT</h3><span className="text-[11px] text-slate-500">sees {seen} {seen === 1 ? 'token' : 'tokens'}</span></div>
                    <ProbBars items={barsOf(tok, gTop)} accent="#22d3ee" />
                </div>
                <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 space-y-2 min-w-0">
                    <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold text-white">Bigram counts</h3><span className="text-[11px] text-slate-500">sees 1 token</span></div>
                    <ProbBars items={barsOf(tok, bTop)} accent="#94a3b8" />
                </div>
            </div>

            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <ParamSlider label="Tokens the GPT can see" value={Math.min(ctx, model.config.ctx)} onChange={setCtx} min={1} max={model.config.ctx} step={1} accent="cyan"
                    hint={ctx >= ids.length ? 'All of them' : `The last ${ctx}`} />
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-400 mr-1">Break it:</span>
                    <button onClick={() => setCtx(2)} className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">Let the GPT see only 2 tokens</button>
                    <button onClick={() => setCtx(model.config.ctx)}
                        className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-emerald-700/60 text-emerald-300 hover:border-emerald-500">
                        <Wrench className="h-3.5 w-3.5" />Repair
                    </button>
                </div>
                {notes.map(n => <BreakNote key={n}>{n}</BreakNote>)}
            </div>
        </div>
    );
}

/* ── page ──────────────────────────────────────────────── */

export default function NextTokenPredictionPage() {
    const { data: model, error, retry } = useLoaded(loadTinyGpt);
    const [mode, setMode] = useState('guided');
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    // The bigram table is counted from the same 12,000 stories the GPT trained on.
    const bg = useMemo(() => (model ? buildBigram(model.tokenizer.encode(storyCorpus()), model.config.vocab) : null), [model]);
    const stepHistory = useMemo(() => (model && bg ? generateSteps(model, bg) : []), [model, bg]);
    const play = useStepPlayback(stepHistory, 1800);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="Language Models" sectionHref="/language-models" title="Next-Token Prediction"
                buildsOn={[['Tokenization', '/language-models/tokenization'], ['Conditional Probability', '/probability-and-statistics/conditional-probability']]}>
                A language model does one thing: given the tokens so far, give every possible next token a probability. Compare a table of counts with a small GPT trained on the same stories.
            </PageHeader>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} />
                        <SourceChip kind="toy">Tiny GPT · 195K parameters · trained on 12,000 simple stories</SourceChip>
                    </div>

                    {error ? <LoadError what="The tiny GPT" error={error} onRetry={retry} /> : !model || !step ? (
                        <LoadingCard text="Loading the tiny GPT (390 KB) and counting 738,953 training tokens…" />
                    ) : mode === 'explore' ? <Explore model={model} bg={bg} /> : (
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

                    <InCode title="Softmax, cross-entropy and a bigram table" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">The two models</h2>
                        <ul className="space-y-2 text-sm text-slate-400">
                            <li><span className="text-slate-200">Bigram</span> — a 640 × 640 table of counts from the training stories. Sees one token back.</li>
                            <li><span className="text-slate-200">Tiny GPT</span> — 3 transformer layers, 195,136 weights, trained on the same stories. Sees up to 64 tokens back.</li>
                        </ul>
                        <p className="text-xs text-slate-500 mt-3">Both are scored on stories neither has seen, generated by the same grammar with a different seed.</p>
                    </div>

                    <Misconception claim="A language model just continues from the last word or two, like phone autocomplete.">
                        <p>Measured over 300 held-out stories: at the 1,596 places where the next token is a name mentioned earlier, the tiny GPT gives that name a mean probability of 0.97. A bigram model, which sees only the last token, gives it 0.04.</p>
                        <p>Its average loss is 0.35 per token against the bigram&apos;s 1.84 — the difference is everything further back than one token.</p>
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
