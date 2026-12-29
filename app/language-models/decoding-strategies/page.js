"use client";

import React, { useState, useMemo } from 'react';
import {
    Compass, MousePointer2, Layers, ArrowBigRight, GitBranch, Dices, Scissors, Filter, Repeat, ListChecks, Wrench, Play,
} from 'lucide-react';
import { loadTinyGpt, nextToken, rankTokens, filterTopK, filterTopP, sampleToken } from '@/lib/ml/tinyGpt';
import { softmax } from '@/lib/ml/tensor';
import { createRng } from '@/lib/random';
import { rankedChoices } from '@/lib/ml/predictChoices';
import useLoaded from '@/lib/ml/useLoaded';
import TokenStrip from '@/components/ml/TokenStrip';
import ProbBars from '@/components/ml/ProbBars';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import Tex from '@/components/math/Tex';
import ParamSlider from '@/components/math/ParamSlider';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, LoadingCard, LoadError, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* ── one model, many ways to pick ─────────────────────────
   Every strategy below runs on the tiny GPT's real next-token
   distributions, through the same filterTopK / filterTopP / sampleToken the
   model's own generate() uses, with createRng seeds so a run replays
   exactly. Tour runs stop at the end of the first sentence to keep the
   number of forward passes small; Explore runs to the end of the story. */

const NEWLINE = 10;
const START = 'One day,';
const PREFIX = {
    start: 'One day,',
    park: 'On a sunny day, Ben and Ruby went to the park. They',
    mia: 'Last week, Mia and Sam went to the beach. Sam was sad. Mia asked',
    omar: 'That night, Omar could not sleep. He',
    ella: 'After lunch, Ella',
    fox: 'One day, Leo saw a fox in the forest. The fox was hungry. Leo gave the fox some',
    went: 'One morning, Zoe went to the',
    saw: 'Last week, Iris saw a',
};
const SEEDS = [1, 2, 3];
const HOT = { T: 1.5, seed: 1 };
const BEAM_WIDTH = 2;
const TOP_K = 5;
const TOP_P = 0.9;
const PENALTY = 2;
const MAX_SENTENCE = 16;
const MAX_STORY = 70;
/* Top-p prompts: [prefix, p, answer slot]. Each slot (the answer's rank
   among the four ascending options) is used twice, and no p sits within
   0.01 of a running total, so rounded probabilities still give the answer. */
const TOP_P_PLAN = [['park', 0.9, 2], ['start', 0.5, 1], ['omar', 0.9, 0], ['ella', 0.75, 3], ['saw', 0.9, 1], ['park', 0.5, 0], ['fox', 0.9, 2], ['went', 0.8, 3]];
const EDGE_MARGIN = 0.01;

const ACTS = [
    { id: 1, label: 'One distribution', icon: Layers },
    { id: 2, label: 'Greedy', icon: ArrowBigRight },
    { id: 3, label: 'Beam search', icon: GitBranch },
    { id: 4, label: 'Sampling', icon: Dices },
    { id: 5, label: 'Top-k', icon: Scissors },
    { id: 6, label: 'Top-p', icon: Filter },
    { id: 7, label: 'Repetition', icon: Repeat },
    { id: 8, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
const pct = (x) => `${(100 * x).toFixed(1)}%`;
function sci(x) {
    if (x >= 0.001) return f3(x);
    const k = Math.floor(Math.log10(x));
    return `${(x / 10 ** k).toFixed(1)} × 10${String(k).replace('-', '⁻').replace(/\d/g, d => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d])}`;
}
const idsFor = (tok, text) => [NEWLINE, ...tok.encode(text)];
const isSentenceEnd = (tok, id) => /[.!?\n]/.test(tok.decode([id]));
const isStoryEnd = (tok, id) => tok.decode([id]).includes('\n');

/** Memoised logits: greedy, beam search and sampling share most prefixes. */
function makeLogits(model) {
    const cache = new Map();
    return (ids) => {
        const key = ids.join(',');
        let z = cache.get(key);
        if (!z) { z = nextToken(model, ids).logits; cache.set(key, z); }
        return z;
    };
}

/** Shrink the logits of tokens already in the text: z / θ if positive, z · θ if not. */
function penalise(z, ids, theta) {
    if (theta === 1) return z;
    const seen = new Set(ids);
    return z.map((v, i) => (seen.has(i) ? (v > 0 ? v / theta : v * theta) : v));
}

/** The smallest set of most likely tokens whose total reaches p, with its running totals. */
function nucleus(probs, p) {
    const order = rankTokens(probs);
    const running = [];
    let total = 0;
    for (const id of order) {
        total += probs[id];
        running.push(total);
        if (total >= p) break;
    }
    return { order, running, kept: running.length };
}

/** Run one decoding policy from a prompt. Each step keeps what the scenes
    need: the top candidates with kept flags, the choice, its probability
    under the policy and under the plain model, and the plain argmax. */
function runPolicy(tok, logitsOf, prompt, policy, seed, { maxTokens = MAX_SENTENCE, stop = isSentenceEnd } = {}) {
    const { greedy = false, T = 1, topK = 0, topP = 1, penalty = 1 } = policy;
    const rng = createRng(seed);
    const ids = [...prompt];
    const steps = [];
    let lp = 0;
    for (let n = 0; n < maxTokens; n++) {
        const z = logitsOf(ids);
        const plain = softmax(z);
        const probs = softmax(penalise(z, ids, penalty), T);
        const filtered = filterTopP(filterTopK(probs, topK), topP);
        const chosen = greedy ? rankTokens(probs)[0] : sampleToken(filtered, rng);
        const top = rankTokens(probs).slice(0, 10).map(id => ({ id, p: probs[id], kept: filtered[id] > 0 }));
        if (!top.some(t => t.id === chosen)) top.push({ id: chosen, p: probs[chosen], kept: true });
        steps.push({ top, chosen, p: probs[chosen], pModel: plain[chosen], argmax: rankTokens(plain)[0] });
        lp += Math.log(plain[chosen]);
        ids.push(chosen);
        if (stop(tok, chosen)) break;
    }
    return { ids, steps, lp, prompt: prompt.length };
}

/** Beam search over total log-probability, recording every level for playback. */
function beamSearch(tok, logitsOf, prompt, B, maxDepth = MAX_SENTENCE) {
    let beams = [{ ids: prompt, lp: 0, done: false }];
    const levels = [];
    for (let d = 0; d < maxDepth && !beams.every(b => b.done); d++) {
        const cands = [];
        beams.forEach((b, from) => {
            if (b.done) { cands.push({ from, carry: true, ids: b.ids, lp: b.lp, done: true }); return; }
            const probs = softmax(logitsOf(b.ids));
            for (const id of rankTokens(probs).slice(0, B)) {
                cands.push({ from, id, p: probs[id], ids: [...b.ids, id], lp: b.lp + Math.log(probs[id]), done: isSentenceEnd(tok, id) });
            }
        });
        const order = cands.map((_, i) => i).sort((a, b) => cands[b].lp - cands[a].lp || a - b);
        const keep = new Set(order.slice(0, B));
        cands.forEach((c, i) => { c.kept = keep.has(i); });
        levels.push({ before: beams, cands });
        beams = order.slice(0, B).map(i => cands[i]);
    }
    return { levels, final: beams, best: beams[0], prompt: prompt.length };
}

function generateSteps(model) {
    const steps = [];
    const s = (act, actName, data, explanation) => steps.push({ act, actName, ...data, explanation });
    const tok = model.tokenizer;
    const logitsOf = makeLogits(model);
    const word = (id) => JSON.stringify(tok.decode([id]));
    const textOf = (ids, from) => tok.decode(ids.slice(from));
    const stripOf = (ids) => ids.slice(-14).map(id => ({ id, text: tok.decode([id]) }));
    const barsOf = (probs, n, filtered) => rankTokens(probs).slice(0, n).map(id => ({ id, p: probs[id], kept: filtered ? filtered[id] > 0 : true }));
    const sumOf = (list) => list.reduce((a, x) => a + x.p, 0);

    // Act 1 — the distribution.
    const start = idsFor(tok, START);
    const p0 = softmax(logitsOf(start));
    const names = barsOf(p0, 16);
    s(1, 'One distribution', { kind: 'dist', tokens: stripOf(start), bars: names },
        `After "One day," the tiny GPT spreads its bet over 16 names, from ${f3(names[15].p)} to ${f3(names[0].p)} each, ${f3(sumOf(names))} in total. The model's job ends there. A decoding strategy picks one token, the model runs again on the longer text, and the strategy picks again.`);

    // Act 2 — greedy.
    const g = runPolicy(tok, logitsOf, start, { greedy: true }, 1);
    const gText = textOf(g.ids, 1);
    s(2, 'Greedy', { kind: 'run', run: g, label: 'greedy' },
        `Greedy decoding takes the most likely token every time: ${word(g.steps[0].chosen)} at ${f3(g.steps[0].p)} over ${word(g.steps[0].top[1].id)} at ${f3(g.steps[0].top[1].p)}, and so on to "${gText}". Run it a hundred times and you get this sentence a hundred times.`);
    s(2, 'Greedy', { kind: 'run', run: g, label: 'greedy', showSum: true },
        `How likely is the whole sentence? Multiply its ${g.steps.length} probabilities, or add their logs: ln P = ${g.steps.map(x => f2(Math.log(x.pModel))).join(' + ')} = ${f2(g.lp)}. Greedy made each term as large as it could. That is not the same as making the sum as large as it could.`);

    // Act 3 — beam search.
    const beam = beamSearch(tok, logitsOf, start, BEAM_WIDTH);
    beam.levels.forEach((lv, d) => {
        const kept = lv.cands.filter(c => c.kept);
        const fresh = lv.cands.filter(c => !c.carry);
        const survivors = kept.map(c => `"${textOf(c.ids, 1)}" (${f2(c.lp)})`).join(' and ');
        s(3, 'Beam search', { kind: 'beam', depth: d, level: lv, B: BEAM_WIDTH, prompt: start.length },
            d === 0
                ? `Beam search keeps the ${BEAM_WIDTH} best partial sentences instead of 1. Step 1: the start proposes its top ${BEAM_WIDTH} tokens, ${fresh.map(c => `${word(c.id)} (ln p = ${f2(Math.log(c.p))})`).join(' and ')}. Both survive.`
                : `Step ${d + 1}: ${lv.before.filter(b => !b.done).length === BEAM_WIDTH ? `each beam proposes its top ${BEAM_WIDTH} next tokens` : 'the unfinished beam proposes its next tokens'}, scored by total log-probability: parent total + ln p. Keep the best ${BEAM_WIDTH}: ${survivors}.${lv.cands.some(c => c.carry) ? ' A finished sentence competes with the rest on its total.' : ''}`);
    });
    const best = beam.best;
    const gap = best.lp - g.lp;
    s(3, 'Beam search', { kind: 'beam-final', beam, greedy: g },
        `Beam search ends on "${textOf(best.ids, 1)}" with ln P = ${f2(best.lp)}, against greedy's ${f2(g.lp)}: the model rates it e^${f2(gap)} = ${f2(Math.exp(gap))} times as likely. Greedy committed to ${word(g.steps[0].chosen)} because it led by ${f3(g.steps[0].p - g.steps[0].top[1].p)} at the first token; the likelier sentence starts with the runner-up.`);

    // Act 4 — sampling.
    const u = createRng(SEEDS[0]).next();
    const drawn = sampleToken(p0, createRng(SEEDS[0]));
    s(4, 'Sampling', { kind: 'draw', probs: names, all: Array.from(p0), u, chosen: drawn },
        `Sampling draws instead. A seeded generator gives u = ${f3(u)}. Lay all 640 probabilities end to end in token-id order: u lands in ${word(drawn)}'s slice, so ${word(drawn)} it is — a name greedy would never pick unless it were the most likely.`);
    const runs = SEEDS.map(seed => runPolicy(tok, logitsOf, start, {}, seed));
    const replay = runPolicy(tok, logitsOf, start, {}, SEEDS[0]);
    const same = replay.ids.join() === runs[0].ids.join();
    s(4, 'Sampling', { kind: 'seeds', runs: runs.map((r, k) => ({ seed: SEEDS[k], text: textOf(r.ids, 1), lp: r.lp })), replay: textOf(replay.ids, 1), same },
        `Three seeds, three sentences, all at temperature 1. Replay seed ${SEEDS[0]} and you get "${textOf(replay.ids, 1)}" again, token for token: the seed fixes every u, so sampling is random but reproducible.`);
    const hot = runPolicy(tok, logitsOf, start, { T: HOT.T }, HOT.seed);
    const tail = hot.steps.find(x => x.pModel < 0.01);
    s(4, 'Sampling', { kind: 'hot', run: hot, tail },
        `Raise the temperature to ${HOT.T} and the tail gets a real chance. Seed ${HOT.seed} now gives "${textOf(hot.ids, 1)}". ${tail ? `${word(tail.chosen)} had ${sci(tail.pModel)} under the model at T = 1 (${sci(tail.p)} at T = ${HOT.T}), and once it is written, every later token has to follow it.` : ''} Over 40 seeded stories at T = 1.5, 13 contain at least one token the model gave less than 1%.`);

    // Act 5 — top-k.
    const kStart = filterTopK(p0, TOP_K);
    const park = idsFor(tok, PREFIX.park);
    const pPark = softmax(logitsOf(park));
    const kPark = filterTopK(pPark, TOP_K);
    const keptStart = names.filter(b => kStart[b.id] > 0);
    s(5, 'Top-k', { kind: 'cut', tokens: stripOf(start), bars: barsOf(p0, 16, kStart), rule: `k = ${TOP_K}` },
        `Top-k keeps the k most likely tokens, renormalises them and samples. With k = ${TOP_K} after "One day," it keeps ${TOP_K} of the 16 names — ${f3(sumOf(keptStart))} of the probability — and the other 11, just as good, can never start the story.`);
    const parkTop = barsOf(pPark, 8, kPark);
    s(5, 'Top-k', { kind: 'cut', tokens: stripOf(park), bars: parkTop, rule: `k = ${TOP_K}` },
        `The same k = ${TOP_K} after "…park. They" keeps ${word(parkTop[0].id)} and ${word(parkTop[1].id)} (${f3(parkTop[0].p + parkTop[1].p)} together) but also ${word(parkTop[4].id)} at ${f3(parkTop[4].p)}. k is fixed; the shape of the distribution is not.`);

    // Act 6 — top-p, then the prompts.
    const nStart = nucleus(p0, TOP_P);
    s(6, 'Top-p', { kind: 'cut', tokens: stripOf(start), bars: barsOf(p0, 16, filterTopP(p0, TOP_P)), rule: `p = ${TOP_P}` },
        `Top-p (nucleus sampling) keeps the smallest set of most likely tokens whose total reaches p. With p = ${TOP_P} after "One day," that is ${nStart.kept} of the 16 names, a running total of ${f3(nStart.running[nStart.kept - 1])}.`);
    const omar = idsFor(tok, PREFIX.omar);
    const pOmar = softmax(logitsOf(omar));
    const nOmar = nucleus(pOmar, TOP_P);
    s(6, 'Top-p', { kind: 'cut', tokens: stripOf(omar), bars: barsOf(pOmar, 8, filterTopP(pOmar, TOP_P)), rule: `p = ${TOP_P}` },
        `After "…could not sleep. He" one token, ${word(nOmar.order[0])} at ${f3(pOmar[nOmar.order[0]])}, already passes ${TOP_P}, so the nucleus is that token alone. Top-p adapts: wide when the model is unsure, narrow when it is sure.`);
    TOP_P_PLAN.forEach(([id, p, slot], n) => {
        const ids = idsFor(tok, PREFIX[id]);
        const probs = softmax(logitsOf(ids));
        const nu = nucleus(probs, p);
        const show = Math.min(16, Math.max(nu.kept + 3, 6));
        const rows = nu.order.slice(0, show).map((t, k) => ({ id: t, p: probs[t], running: k < nu.running.length ? nu.running[k] : null }));
        const base = { kind: 'nucleus', n, prefix: id, tokens: stripOf(ids), p, slot, kept: nu.kept, rows, running: nu.running };
        s(6, 'Top-p', { ...base, reveal: false },
            `"…${PREFIX[id].slice(-26)}": the most likely next tokens, in order. Top-p with p = ${p} keeps tokens from the top until their total reaches ${p}.`);
        s(6, 'Top-p', { ...base, reveal: true },
            `Running total: ${nu.running.map(f3).join(', ')}. It first reaches ${p} at token ${nu.kept}, so top-p keeps ${nu.kept} ${nu.kept === 1 ? 'token' : 'tokens'}.`);
    });

    // Act 7 — repetition penalty.
    const mia = idsFor(tok, PREFIX.mia);
    const zMia = logitsOf(mia);
    const before = softmax(zMia), after = softmax(penalise(zMia, mia, PENALTY));
    const sam = rankTokens(before)[0];
    s(7, 'Repetition penalty', { kind: 'penalty', tokens: stripOf(mia), before: barsOf(before, 5), after: barsOf(after, 5), z: zMia[sam], theta: PENALTY },
        `A repetition penalty shrinks the logit of every token already in the text: divided by θ if positive, multiplied if negative. It exists because large models can get stuck repeating a phrase under greedy decoding. The cost: after "…Sam was sad. Mia asked", θ = ${PENALTY} cuts ${word(sam)} from ${f3(before[sam])} to ${f3(after[sam])}, because Sam has been mentioned.`);
    const pen = runPolicy(tok, logitsOf, start, { greedy: true, penalty: PENALTY }, 1, { maxTokens: MAX_STORY, stop: isStoryEnd });
    const swapAt = pen.steps.findIndex(x => x.chosen !== x.argmax);
    let endAt = pen.steps.length;
    for (let k = swapAt + 1; k < pen.steps.length; k++) if (isSentenceEnd(tok, pen.steps[k].chosen)) { endAt = k + 1; break; }
    const shown = { ids: pen.ids.slice(0, pen.prompt + endAt), prompt: pen.prompt, swapAt, swaps: pen.steps.slice(0, endAt).map((x, k) => (x.chosen !== x.argmax ? k : -1)).filter(k => k >= 0) };
    const sw = pen.steps[swapAt];
    s(7, 'Repetition penalty', { kind: 'swap', shown, chosen: sw.chosen, argmax: sw.argmax, pPlain: softmax(logitsOf(pen.ids.slice(0, pen.prompt + swapAt)))[sw.argmax] },
        `Greedy with θ = ${PENALTY} from "One day," writes the same ${swapAt} tokens as plain greedy, then ${word(sw.chosen)} where plain greedy writes ${word(sw.argmax)}: the names it keeps reusing have been worn down. Over 100 held-out stories, θ = 2 cuts the probability of a correctly repeated name from 0.976 to 0.379 on average. This model does not loop — greedy stories from all 112 prompts of the misconception card end on their own, with no sentence repeated — so here the penalty only costs.`);

    s(8, 'Recap', { kind: 'recap', rows: [
        ['Greedy', 'Deterministic', `One story per prompt; "${gText}"`],
        ['Beam search', 'Deterministic', 'Likelier first sentence than greedy for 81 of 112 prompts (B = 3), never worse'],
        ['Sampling', 'Seeded', 'At T = 1.5, 13 of 40 stories contain a token the model gave under 1%'],
        ['Top-k', 'Seeded', `Fixed k: cuts good options when the model is unsure, keeps bad ones when it is sure`],
        ['Top-p', 'Seeded', 'At T = 1.5 with p = 0.9, none of the 40 stories has a token under 1%'],
        ['Repetition penalty', 'Modifier', 'θ = 2 drops a correctly repeated name from 0.976 to 0.379'],
    ] }, 'The model gives a distribution; the strategy decides what to do with it. Most chat models sample with a temperature below 1 and top-p, because pure greedy repeats itself and pure sampling wanders into the tail. Next: the whole predict–sample–append loop, token by token, until the stop token.');
    return steps;
}

function predictFor(step, next) {
    if (!next || step.kind !== 'nucleus' || step.reveal || next.kind !== 'nucleus' || !next.reveal || next.n !== step.n) return null;
    const { options, correct } = rankedChoices(step.kept, [step.kept - 1, step.kept + 1], { slot: step.slot, step: 1, fmt: String });
    return {
        question: `Top-p with p = ${step.p}: how many of these tokens are kept?`,
        options,
        correct,
        because: `Add probabilities from the top: ${step.running.map(f3).join(', ')}. The total first reaches ${step.p} at token ${step.kept}.`,
    };
}

function formulaFor(step) {
    switch (step.kind) {
        case 'dist': return String.raw`p(x_t \mid \text{One day,}) \;\longrightarrow\; \text{decoding strategy} \;\longrightarrow\; \text{one token}`;
        case 'run': return step.showSum
            ? String.raw`\ln P(\text{sentence}) = \sum_t \ln p(x_t \mid x_{<t}) = ${f2(step.run.lp)}`
            : String.raw`x_t = \arg\max_i \; p(i \mid x_{<t})`;
        case 'beam': return String.raw`\text{score}(x_{1..t}) = \sum_{s \le t} \ln p(x_s \mid x_{<s}), \qquad \text{keep the best } B = ${step.B}`;
        case 'beam-final': {
            const d = step.beam.best.lp - step.greedy.lp;
            return String.raw`${f2(step.beam.best.lp)} - (${f2(step.greedy.lp)}) = ${f2(d)}, \qquad e^{${f2(d)}} = ${f2(Math.exp(d))}`;
        }
        case 'draw': return String.raw`x = \min \{\, i : \textstyle\sum_{j \le i} p_j > u \,\}, \qquad u = ${f3(step.u)}`;
        case 'seeds': return String.raw`\text{same seed} \Rightarrow \text{same } u_1, u_2, \dots \Rightarrow \text{same text}`;
        case 'hot': return String.raw`p_i = \frac{e^{z_i / 1.5}}{\sum_j e^{z_j / 1.5}}`;
        case 'cut': return step.rule.startsWith('k')
            ? String.raw`\tilde p_i = \frac{p_i}{\sum_{j \in \text{top-}k} p_j} \ \text{ if } i \in \text{top-}k, \ \text{ else } 0 \qquad (${step.rule})`
            : String.raw`S = \text{smallest top set with } \textstyle\sum_{i \in S} p_i \ge p \qquad (${step.rule})`;
        case 'nucleus': return step.reveal
            ? String.raw`\textstyle\sum_{i=1}^{${step.kept}} p_i = ${f3(step.running[step.kept - 1])} \ge ${step.p} \;\Rightarrow\; |S| = ${step.kept}`
            : String.raw`|S| = \min \{\, k : p_1 + \dots + p_k \ge ${step.p} \,\}`;
        case 'penalty': return String.raw`z_i' = \begin{cases} z_i / \theta & z_i > 0 \\ z_i \cdot \theta & z_i \le 0 \end{cases} \qquad \theta = ${step.theta}: \ ${f2(step.z)} \to ${f2(step.z / step.theta)}`;
        case 'swap': return String.raw`\theta = ${PENALTY}: \ \text{every repeated name loses half its logit}`;
        default: return String.raw`\text{model} \to p(\cdot) \to \text{strategy} \to x_t \to \text{append} \to \text{repeat}`;
    }
}

const quizQuestions = [
    {
        question: 'Top-p sampling with p = 0.9 on next-token probabilities 0.5, 0.3, 0.15 and 0.05. How many tokens can be sampled?',
        options: ['1', '3', '2', '4'],
        correct: 1,
        explanation: 'Add from the top until the total reaches p: 0.5, then 0.8 (still short), then 0.95. The smallest set reaching 0.9 has three tokens, renormalised to 0.526, 0.316 and 0.158.',
    },
    {
        question: 'You run greedy decoding twice on the same prompt with the same model. What do you get?',
        options: [
            'The same text both times — greedy has no randomness',
            'Two different texts, because decoding is random',
            'The same text only if the seed matches',
            'Different texts if the temperature is above 1',
        ],
        correct: 0,
        explanation: 'Greedy always takes the argmax, which no seed or temperature changes. Sampling strategies need a seed to be reproducible; greedy and beam search are deterministic by construction.',
    },
    {
        question: 'Why can beam search find a sentence that greedy decoding misses?',
        options: [
            'It uses a bigger model for the first few tokens, where mistakes cost most',
            'It keeps several partial sentences and compares their totals',
            'It samples at a higher temperature, so it reaches rarer words',
            'It skips the softmax, so small differences between scores are kept',
        ],
        correct: 1,
        explanation: 'Greedy maximises each step. Beam search keeps the B best prefixes by total log-probability, so a prefix that starts behind can overtake. On the tiny GPT, B = 3 found a likelier first sentence than greedy for 81 of 112 prompts.',
    },
];

const codeExample = `import torch

probs = torch.tensor([0.5, 0.3, 0.15, 0.05])

# top-k: keep the k most likely, renormalise
vals, idx = probs.topk(2)
topk = torch.zeros_like(probs).scatter(0, idx, vals)
print(topk / topk.sum())            # tensor([0.6250, 0.3750, 0.0000, 0.0000])

# top-p: the smallest set whose total reaches p
p = 0.9
sorted_p, order = probs.sort(descending=True)
before = sorted_p.cumsum(0) - sorted_p             # mass ranked above each token
keep = before < p                                   # still short of p before this token
print(keep)                         # tensor([ True,  True,  True, False])
nucleus = torch.zeros_like(probs).scatter(0, order[keep], sorted_p[keep])
nucleus = nucleus / nucleus.sum()
print(nucleus)                      # tensor([0.5263, 0.3158, 0.1579, 0.0000])

# seeded sampling: the same seed replays the same draws
g = torch.Generator().manual_seed(1)
print(torch.multinomial(nucleus, 8, replacement=True, generator=g))
# tensor([0, 0, 0, 0, 1, 0, 0, 1])  -- and again with manual_seed(1)

# repetition penalty: shrink the logits of tokens already in the text
logits = torch.tensor([2.0, 1.0, -1.0])
seen = torch.tensor([0, 2])
theta = 2.0
logits[seen] = torch.where(logits[seen] > 0, logits[seen] / theta, logits[seen] * theta)
print(logits)                       # tensor([ 1.,  1., -2.])`;

/* ── scenes ─────────────────────────────────────────────── */

function TokenLabel({ text }) {
    const lead = text.startsWith(' ');
    return <span className="font-mono whitespace-pre">{lead && <span className="opacity-40">·</span>}{(lead ? text.slice(1) : text).replace(/\n/g, '↵') || '␣'}</span>;
}

function SentenceStrip({ tok, ids, prompt, marks = [] }) {
    const tokens = ids.map(id => ({ id, text: tok.decode([id]) }));
    const weights = ids.map((_, i) => (i < prompt ? null : marks.includes(i - prompt) ? 0.9 : 0.35));
    return <TokenStrip tokens={tokens} weights={weights} size="sm" />;
}

function bars(tok, list) { return list.map(x => ({ label: tok.decode([x.id]), p: x.p, kept: x.kept })); }

function RunTable({ tok, run, showSum }) {
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
                <thead><tr className="text-left text-slate-500"><th className="font-normal py-1 pr-3">#</th><th className="font-normal pr-3">chosen</th><th className="font-normal pr-3 text-right">p</th><th className="font-normal pr-3">runner-up</th><th className="font-normal pr-3 text-right">p</th>{showSum && <th className="font-normal text-right">ln p</th>}</tr></thead>
                <tbody>
                    {run.steps.map((st, k) => {
                        const other = st.top.find(t => t.id !== st.chosen);
                        return (
                            <tr key={k} className="border-t border-slate-800 text-slate-200">
                                <td className="py-1 pr-3 text-slate-500">{k + 1}</td>
                                <td className="pr-3"><TokenLabel text={tok.decode([st.chosen])} /></td>
                                <td className="pr-3 text-right font-mono">{f3(st.p)}</td>
                                <td className="pr-3 text-slate-400"><TokenLabel text={tok.decode([other.id])} /></td>
                                <td className="pr-3 text-right font-mono text-slate-400">{f3(other.p)}</td>
                                {showSum && <td className="text-right font-mono">{f2(Math.log(st.pModel))}</td>}
                            </tr>
                        );
                    })}
                    {showSum && <tr className="border-t border-slate-700 text-cyan-200"><td colSpan={5} className="py-1 pr-3 text-right">total ln P</td><td className="text-right font-mono">{f2(run.lp)}</td></tr>}
                </tbody>
            </table>
        </div>
    );
}

function BeamLevel({ tok, step }) {
    const { level, prompt } = step;
    return (
        <div className="space-y-3">
            <div className="space-y-1">
                <div className="text-[11px] uppercase tracking-wide text-slate-500">beams going in</div>
                {level.before.map((b, k) => (
                    <div key={k} className="flex items-center justify-between gap-3 text-xs rounded-md bg-slate-800/60 px-2 py-1">
                        <span className="font-mono text-slate-200 truncate">{k + 1}. {tok.decode(b.ids.slice(prompt)) || '(start)'}{b.done ? ' ✓' : ''}</span>
                        <span className="font-mono text-slate-400 shrink-0">{f2(b.lp)}</span>
                    </div>
                ))}
            </div>
            <div className="overflow-x-auto">
                <table className="w-full text-xs tabular-nums">
                    <thead><tr className="text-left text-slate-500"><th className="font-normal py-1 pr-2">from</th><th className="font-normal pr-2">+ token</th><th className="font-normal pr-2 text-right">ln p</th><th className="font-normal pr-2 text-right">total</th><th className="font-normal text-right">kept</th></tr></thead>
                    <tbody>
                        {level.cands.map((c, k) => (
                            <tr key={k} className={`border-t border-slate-800 ${c.kept ? 'text-slate-100' : 'text-slate-500'}`}>
                                <td className="py-1 pr-2">beam {c.from + 1}</td>
                                <td className="pr-2">{c.carry ? <span className="text-slate-400">finished</span> : <TokenLabel text={tok.decode([c.id])} />}</td>
                                <td className="pr-2 text-right font-mono">{c.carry ? '' : f2(Math.log(c.p))}</td>
                                <td className="pr-2 text-right font-mono">{f2(c.lp)}</td>
                                <td className={`text-right ${c.kept ? 'text-emerald-300' : 'text-slate-600'}`}>{c.kept ? 'kept' : 'pruned'}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

function DrawBar({ tok, step }) {
    // probabilities end to end in token-id order; slices under 0.5% merge into grey gaps
    const segs = [];
    let at = 0;
    step.all.forEach((p, id) => {
        if (p >= 0.005) segs.push({ id, from: at, p });
        at += p;
    });
    return (
        <div className="space-y-2">
            <div className="relative h-10 rounded bg-slate-800 overflow-hidden">
                {segs.map((sg, k) => (
                    <div key={sg.id} className={`absolute top-0 h-full border-r border-slate-950 ${sg.id === step.chosen ? 'bg-amber-400' : k % 2 ? 'bg-cyan-600' : 'bg-cyan-700'}`}
                        style={{ left: `${100 * sg.from}%`, width: `${100 * sg.p}%` }} title={tok.decode([sg.id])} />
                ))}
                <div className="absolute top-0 h-full w-0.5 bg-white" style={{ left: `${100 * step.u}%` }} />
            </div>
            <div className="flex justify-between text-[11px] text-slate-500 font-mono"><span>0</span><span>u = {f3(step.u)} → <TokenLabel text={tok.decode([step.chosen])} /></span><span>1</span></div>
            <p className="text-[11px] text-slate-500">Each coloured slice is one of the 16 names, in token-id order; its width is its probability.</p>
        </div>
    );
}

function VisualizationPanel({ step, tok }) {
    switch (step.kind) {
        case 'dist':
            return <div className="space-y-3 w-full"><TokenStrip tokens={step.tokens} size="sm" /><ProbBars items={bars(tok, step.bars)} accent="#22d3ee" /></div>;
        case 'run':
            return (
                <div className="space-y-3 w-full">
                    <SentenceStrip tok={tok} ids={step.run.ids} prompt={step.run.prompt} />
                    <RunTable tok={tok} run={step.run} showSum={step.showSum} />
                </div>
            );
        case 'beam':
            return <div className="w-full"><BeamLevel tok={tok} step={step} /></div>;
        case 'beam-final':
            return (
                <div className="space-y-2 w-full">
                    {[...step.beam.final.map((b, k) => ({ name: `beam ${k + 1}`, b })), { name: 'greedy', b: step.greedy }].map(({ name, b }) => (
                        <div key={name} className={`rounded-lg border p-3 ${name === 'beam 1' ? 'border-cyan-600 bg-cyan-500/10' : 'border-slate-700 bg-slate-800/40'}`}>
                            <div className="flex justify-between text-xs mb-1"><span className="text-slate-400">{name}</span><span className="font-mono text-slate-200">ln P = {f2(b.lp)}</span></div>
                            <div className="font-mono text-sm text-slate-100">{tok.decode(b.ids.slice(1))}</div>
                        </div>
                    ))}
                </div>
            );
        case 'draw':
            return <div className="w-full"><DrawBar tok={tok} step={step} /></div>;
        case 'seeds':
            return (
                <div className="space-y-2 w-full">
                    {step.runs.map(r => (
                        <div key={r.seed} className="rounded-lg border border-slate-700 bg-slate-800/40 p-3">
                            <div className="flex justify-between text-xs mb-1"><span className="text-slate-400">seed {r.seed}</span><span className="font-mono text-slate-400">ln P = {f2(r.lp)}</span></div>
                            <div className="font-mono text-sm text-slate-100">{r.text}</div>
                        </div>
                    ))}
                    <div className="rounded-lg border border-emerald-700/60 bg-emerald-500/10 p-3">
                        <div className="text-xs text-emerald-300 mb-1">seed {SEEDS[0]} again · {step.same ? 'identical' : 'different'}</div>
                        <div className="font-mono text-sm text-slate-100">{step.replay}</div>
                    </div>
                </div>
            );
        case 'hot': {
            const at = step.tail ? step.run.steps.indexOf(step.tail) : -1;
            return (
                <div className="space-y-3 w-full">
                    <SentenceStrip tok={tok} ids={step.run.ids} prompt={step.run.prompt} marks={at >= 0 ? [at] : []} />
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs tabular-nums">
                            <thead><tr className="text-left text-slate-500"><th className="font-normal py-1 pr-3">#</th><th className="font-normal pr-3">sampled</th><th className="font-normal pr-3 text-right">p at T = {HOT.T}</th><th className="font-normal text-right">p at T = 1</th></tr></thead>
                            <tbody>
                                {step.run.steps.map((st, k) => (
                                    <tr key={k} className={`border-t border-slate-800 ${k === at ? 'text-red-300' : 'text-slate-200'}`}>
                                        <td className="py-1 pr-3 text-slate-500">{k + 1}</td><td className="pr-3"><TokenLabel text={tok.decode([st.chosen])} /></td>
                                        <td className="pr-3 text-right font-mono">{sci(st.p)}</td><td className="text-right font-mono">{sci(st.pModel)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            );
        }
        case 'cut':
            return (
                <div className="space-y-3 w-full">
                    <TokenStrip tokens={step.tokens} size="sm" />
                    <div className="text-xs text-slate-400">{step.rule} · grey bars are cut</div>
                    <ProbBars items={bars(tok, step.bars)} accent="#22d3ee" />
                </div>
            );
        case 'nucleus':
            return (
                <div className="space-y-3 w-full">
                    <TokenStrip tokens={step.tokens} size="sm" />
                    <div className="text-xs text-slate-400">p = <span className="font-mono text-cyan-200">{step.p}</span> · most likely first</div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs tabular-nums">
                            <thead><tr className="text-left text-slate-500"><th className="font-normal py-1 pr-3">#</th><th className="font-normal pr-3">token</th><th className="font-normal pr-3 text-right">p</th><th className="font-normal pr-3 text-right">running total</th><th className="font-normal text-right">kept</th></tr></thead>
                            <tbody>
                                {step.rows.map((r, k) => {
                                    const kept = step.reveal && k < step.kept;
                                    return (
                                        <tr key={r.id} className={`border-t border-slate-800 ${kept ? 'text-cyan-100' : 'text-slate-300'}`}>
                                            <td className="py-1 pr-3 text-slate-500">{k + 1}</td><td className="pr-3"><TokenLabel text={tok.decode([r.id])} /></td>
                                            <td className="pr-3 text-right font-mono">{f3(r.p)}</td>
                                            <td className="pr-3 text-right font-mono">{step.reveal && r.running !== null ? f3(r.running) : ''}</td>
                                            <td className="text-right">{step.reveal ? (kept ? <span className="text-emerald-300">kept</span> : <span className="text-slate-600">cut</span>) : ''}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            );
        case 'penalty':
            return (
                <div className="space-y-3 w-full">
                    <TokenStrip tokens={step.tokens} size="sm" />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="min-w-0"><div className="text-xs text-slate-400 mb-1">no penalty</div><ProbBars items={bars(tok, step.before)} accent="#22d3ee" /></div>
                        <div className="min-w-0"><div className="text-xs text-slate-400 mb-1">θ = {step.theta}</div><ProbBars items={bars(tok, step.after)} accent="#f472b6" /></div>
                    </div>
                </div>
            );
        case 'swap':
            return (
                <div className="space-y-3 w-full">
                    <SentenceStrip tok={tok} ids={step.shown.ids} prompt={step.shown.prompt} marks={step.shown.swaps} />
                    <div className="text-xs text-slate-400">dark tokens: where θ = {PENALTY} chose differently · first change: <TokenLabel text={tok.decode([step.chosen])} /> instead of <TokenLabel text={tok.decode([step.argmax])} /> ({f3(step.pPlain)} without the penalty)</div>
                </div>
            );
        default:
            return (
                <div className="overflow-x-auto w-full">
                    <table className="w-full text-xs">
                        <thead><tr className="text-left text-slate-500"><th className="font-normal py-1 pr-3">strategy</th><th className="font-normal pr-3">randomness</th><th className="font-normal">measured on the tiny GPT</th></tr></thead>
                        <tbody>
                            {step.rows.map(([a, b, c]) => (
                                <tr key={a} className="border-t border-slate-800 text-slate-200 align-top"><td className="py-1.5 pr-3 text-cyan-300 whitespace-nowrap">{a}</td><td className="pr-3 text-slate-400">{b}</td><td className="text-slate-300">{c}</td></tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            );
    }
}

/* ── explore ────────────────────────────────────────────── */

const STRATEGIES = [['greedy', 'Greedy'], ['sample', 'Sample'], ['topk', 'Top-k'], ['topp', 'Top-p'], ['beam', 'Beam']];
const PRESETS = [['One day,', START], ['park', PREFIX.park], ['Mia asked', PREFIX.mia], ['found a little', 'Early one morning, Kai found a little']];

function Explore({ model }) {
    const tok = model.tokenizer;
    const logitsOf = useMemo(() => makeLogits(model), [model]);
    const [text, setText] = useState(START);
    const [cfg, setCfg] = useState({ strategy: 'topp', T: 1, k: 5, p: 0.9, penalty: 1, seed: 1, B: 3 });
    const [result, setResult] = useState(null);
    const [sel, setSel] = useState(0);
    const set = (patch) => setCfg(c => ({ ...c, ...patch }));

    const run = (over = {}, prompt = text) => {
        const c = { ...cfg, ...over };
        setCfg(c);
        const ids = idsFor(tok, prompt).slice(-48);
        if (c.strategy === 'beam') {
            const b = beamSearch(tok, logitsOf, ids, c.B);
            setResult({ beam: b, cfg: c, prompt: ids.length });
        } else {
            const policy = { greedy: c.strategy === 'greedy', T: c.T, topK: c.strategy === 'topk' ? c.k : 0, topP: c.strategy === 'topp' ? c.p : 1, penalty: c.penalty };
            const r = runPolicy(tok, logitsOf, ids, policy, c.seed, { maxTokens: MAX_STORY, stop: isStoryEnd });
            setResult({ run: r, cfg: c });
            setSel(0);
        }
    };
    const stale = result && JSON.stringify(result.cfg) !== JSON.stringify(cfg);
    const st = result?.run?.steps[sel];
    const notes = [];
    if (result?.run) {
        const r = result.run;
        const tails = r.steps.filter(x => x.pModel < 0.01).length;
        const swaps = r.steps.filter(x => x.chosen !== x.argmax).length;
        if (tails) notes.push(`${tails} of the ${r.steps.length} tokens had less than 1% probability under the model at T = 1: the tail at work. Turn on top-p, or lower T.`);
        if (result.cfg.penalty > 1 && result.cfg.strategy === 'greedy' && swaps) notes.push(`With θ = ${result.cfg.penalty}, greedy chose a different token from plain greedy at ${swaps} of ${r.steps.length} steps — mostly names it had already used.`);
    }

    return (
        <div className="space-y-4">
            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                <textarea value={text} onChange={e => setText(e.target.value.slice(0, 200))} rows={2} aria-label="Prompt"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-500" />
                <div className="flex flex-wrap gap-1.5">
                    {PRESETS.map(([label, t]) => (
                        <button key={label} onClick={() => setText(t)} className={`text-xs px-2.5 py-1 rounded-lg border ${text === t ? 'border-cyan-500 text-cyan-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>{label}</button>
                    ))}
                </div>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Strategy">
                    {STRATEGIES.map(([id, name]) => (
                        <button key={id} onClick={() => set({ strategy: id })} aria-pressed={cfg.strategy === id}
                            className={`text-xs px-3 py-1.5 rounded-lg border ${cfg.strategy === id ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>{name}</button>
                    ))}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
                    {cfg.strategy === 'beam' ? (
                        <ParamSlider label="Beam width B" value={cfg.B} min={1} max={5} step={1} accent="cyan" onChange={(v) => set({ B: v })} hint="B = 1 is greedy" />
                    ) : (
                        <>
                            {cfg.strategy !== 'greedy' && <ParamSlider label="Temperature T" value={cfg.T} min={0.1} max={2.5} step={0.05} accent="cyan" format={f2} onChange={(v) => set({ T: v })} />}
                            {cfg.strategy === 'topk' && <ParamSlider label="k" value={cfg.k} min={1} max={20} step={1} accent="cyan" onChange={(v) => set({ k: v })} />}
                            {cfg.strategy === 'topp' && <ParamSlider label="p" value={cfg.p} min={0.05} max={1} step={0.05} accent="cyan" format={f2} onChange={(v) => set({ p: v })} />}
                            {cfg.strategy !== 'greedy' && <ParamSlider label="Seed" value={cfg.seed} min={1} max={50} step={1} accent="cyan" onChange={(v) => set({ seed: v })} />}
                            <ParamSlider label="Repetition penalty θ" value={cfg.penalty} min={1} max={3} step={0.1} accent="cyan" format={f2} onChange={(v) => set({ penalty: v })} hint="1 = off" />
                        </>
                    )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button onClick={() => run()} className="flex items-center gap-1.5 text-sm px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white"><Play className="h-4 w-4" />Generate</button>
                    {stale && <span className="text-xs text-amber-300">Settings changed — press Generate</span>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-400 mr-1">Break it:</span>
                    <button onClick={() => run({ strategy: 'sample', T: 2, penalty: 1, seed: 1 })} className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">T = 2 with no truncation</button>
                    <button onClick={() => { setText(START); run({ strategy: 'greedy', penalty: PENALTY }, START); }} className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500">Repetition penalty θ = 2</button>
                    <button onClick={() => run({ strategy: 'topp', T: 1, p: 0.9, penalty: 1 })}
                        className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-emerald-700/60 text-emerald-300 hover:border-emerald-500">
                        <Wrench className="h-3.5 w-3.5" />Repair
                    </button>
                </div>
                {notes.map(n => <BreakNote key={n}>{n}</BreakNote>)}
            </div>

            {result?.run && (
                <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-white">Generated · click a token to see its step</h3>
                    <TokenStrip tokens={result.run.ids.slice(result.run.prompt).map(id => ({ id, text: tok.decode([id]) }))}
                        weights={result.run.steps.map(x => (x.pModel < 0.01 ? 0.95 : 0.3))} selected={sel} onSelect={setSel} size="sm" />
                    <p className="text-xs text-slate-400">ln P = {f2(result.run.lp)} over {result.run.steps.length} tokens · darker chips had under 1% under the model</p>
                    {st && (
                        <div className="space-y-2">
                            <div className="text-xs text-slate-400">step {sel + 1}: chose <TokenLabel text={tok.decode([st.chosen])} /> with p {sci(st.p)} under this strategy ({sci(st.pModel)} under the plain model)</div>
                            <ProbBars items={bars(tok, st.top)} chosen={st.top.findIndex(t => t.id === st.chosen)} accent="#22d3ee" />
                        </div>
                    )}
                </div>
            )}
            {result?.beam && (
                <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-2">
                    <h3 className="text-sm font-semibold text-white">Final beams (B = {result.cfg.B}) · first sentence</h3>
                    {result.beam.final.map((b, k) => (
                        <div key={k} className={`rounded-lg border p-3 ${k === 0 ? 'border-cyan-600 bg-cyan-500/10' : 'border-slate-700 bg-slate-800/40'}`}>
                            <div className="flex justify-between text-xs mb-1"><span className="text-slate-400">beam {k + 1}</span><span className="font-mono text-slate-200">ln P = {f2(b.lp)}</span></div>
                            <div className="font-mono text-sm text-slate-100">{tok.decode(b.ids.slice(result.prompt))}</div>
                        </div>
                    ))}
                    <p className="text-[11px] text-slate-500">{result.beam.levels.length} levels · {result.beam.levels.reduce((a, l) => a + l.before.filter(b => !b.done).length, 0)} forward passes</p>
                </div>
            )}
        </div>
    );
}

/* ── page ──────────────────────────────────────────────── */

export default function DecodingStrategiesPage() {
    const { data: model, error, retry } = useLoaded(loadTinyGpt);
    const [mode, setMode] = useState('guided');
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const stepHistory = useMemo(() => (model ? generateSteps(model) : []), [model]);
    const play = useStepPlayback(stepHistory, 1800);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="Language Models" sectionHref="/language-models" title="Decoding Strategies"
                buildsOn={[['Next-Token Prediction', '/language-models/next-token-prediction'], ['Logits, Softmax and Temperature', '/language-models/logits-softmax-and-temperature']]}>
                The model hands over a probability for every token. Greedy, beam search, sampling, top-k, top-p and a repetition penalty are different rules for what to do with it — run here on the same small GPT, with seeds you can replay.
            </PageHeader>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} />
                        <SourceChip kind="toy">Tiny GPT · every run computed in your browser</SourceChip>
                    </div>

                    {error ? <LoadError what="The tiny GPT" error={error} onRetry={retry} /> : !model || !step ? (
                        <LoadingCard text="Loading the tiny GPT (390 KB) and running the strategies…" />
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

                    <InCode title="Top-k, top-p, seeds and the repetition penalty" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">The strategies</h2>
                        <ul className="space-y-2 text-sm text-slate-400">
                            <li><span className="text-slate-200">Greedy</span> — the argmax, every step.</li>
                            <li><span className="text-slate-200">Beam search</span> — the B best prefixes by total log-probability.</li>
                            <li><span className="text-slate-200">Sampling</span> — draw from the distribution, with a seed.</li>
                            <li><span className="text-slate-200">Top-k / top-p</span> — cut the tail first, by count or by mass.</li>
                            <li><span className="text-slate-200">Repetition penalty</span> — shrink tokens already used.</li>
                        </ul>
                    </div>

                    <Misconception claim="Greedy decoding gives the model's most likely sentence.">
                        <p>Greedy maximises each token, not the sentence. Over 112 prompts (7 story openings × 16 names), beam search with B = 3 found a first sentence the tiny GPT rates as more likely in 81 of them, and was never worse.</p>
                        <p>When it won, it won by 0.73 in log-probability on average — about twice as likely.</p>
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
