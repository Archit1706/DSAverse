"use client";

import React, { useState, useMemo } from 'react';
import {
    Compass, MousePointer2, Target, Dices, TrendingDown, Scale, Mountain, MessageSquareText, ThumbsUp, ListChecks,
    Play, Pause, StepForward, RotateCcw, Wrench,
} from 'lucide-react';
import { loadTinyGpt, forward, nextToken, rankTokens, sampleToken, TINY_GPT_BASE } from '@/lib/ml/tinyGpt';
import { mat, transpose, softmax } from '@/lib/ml/tensor';
import { storyCorpus } from '@/lib/ml/stories';
import { createRng } from '@/lib/random';
import useLoaded from '@/lib/ml/useLoaded';
import { useTrainer } from '@/lib/ml/useTrainer';
import { rankedChoices } from '@/lib/ml/predictChoices';
import LossChart from '@/components/ml/LossChart';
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

/* ── what is real here ────────────────────────────────────
   The training curve and the checkpoint samples are the tiny GPT's own
   training log, recorded when it was trained for this site. Every loss on
   a story, the random-weights model, the unigram and bigram baselines and
   the bigram you can train in Explore are computed in your browser from the
   same 12,000 stories. Fine-tuning and preference tuning were never run on
   this model: those acts use its real probabilities to show what the two
   stages would change, and say so. */

const NEWLINE = 10;
const SAMPLE_PROMPT = 'One day,';                 // the training script sampled from this prompt
const ALPHA = 0.01;                               // add-α smoothing for the count baselines
const SFT_PROMPT = 'One day, Mia went to the park. She found a red ball under a tree. Q: Where was the ball? A:';
const SFT_ANSWER = ' under a tree.';
const PREF = {
    prompt: 'Last week, Sam and Ava went to the park. Sam was sad. Ava asked Sam, "Why are you sad?"',
    chosen: ' Sam said, "I lost my kite."',
    rejected: ' Sam said, "I do not know."',
};
const BETA = 0.1, SHIFT = 5;                      // the illustrative preference-tuning shift
/* Measured over all 599 held-out stories at the end of the corpus (the
   page's test suite reruns this). */
const FLOOR = { stories: 599, firstName: 2.78, cheapShare: 81.5, nameLossShare: 13.1, nameTokenShare: 1.7 };
/* What each recorded sample shows; the test checks the samples still say it. */
const CHECKPOINT_NOTES = {
    0: 'Random weights: stray bytes and word pieces, some not even valid text (shown as �).',
    50: 'Frequent pieces — " kite", " asked", " yellow" — in no useful order: it has learned which tokens are common, not how they combine.',
    150: 'Words, names and sentence shapes, but the grammar breaks: "Zoe are are you proud".',
    400: 'Grammatical sentences that follow one plot, but the cast drifts: Max is scared, then Ruby asks Kai why.',
    1000: 'The question now goes to the scared character and the pronoun matches ("gave him"), though Max wanders in from nowhere.',
    2500: 'The cast holds: Zoe and Omar go to the river and the whole story is about them.',
    6000: 'Nearly the same story as at step 2,500 — the last 3,500 steps bought very little.',
};
const PPL_SLOTS = [2, 0, 3, 1, 3, 1, 2];

const ACTS = [
    { id: 1, label: 'The objective', icon: Target },
    { id: 2, label: 'Step 0', icon: Dices },
    { id: 3, label: 'The curve', icon: TrendingDown },
    { id: 4, label: 'Train vs held out', icon: Scale },
    { id: 5, label: 'The floor', icon: Mountain },
    { id: 6, label: 'Fine-tuning', icon: MessageSquareText },
    { id: 7, label: 'Preferences', icon: ThumbsUp },
    { id: 8, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
/** A log-probability: two decimals, or two significant figures when it is near 0. */
const lpFmt = (x) => (Math.abs(x) < 0.1 ? x.toPrecision(2) : x.toFixed(2));
const num = (n) => Math.round(n).toLocaleString('en-US');
const pplFmt = (v) => (v >= 1000 ? num(v) : v >= 100 ? String(Math.round(v)) : v.toPrecision(3));
const q = (s) => JSON.stringify(s);
/** Control characters a random model emits, drawn as their Unicode control pictures. */
const visible = (s) => s.replace(/[\u0000-\u0009\u000b-\u001f]/g, c => String.fromCharCode(0x2400 + c.charCodeAt(0)));
const logSigmoid = (x) => (x >= 0 ? -Math.log1p(Math.exp(-x)) : x - Math.log1p(Math.exp(x)));
const dpoLoss = (dw, dl, beta = BETA) => -logSigmoid(beta * (dw - dl));

let logPending = null;
function loadTrainingLog() {
    if (!logPending) {
        logPending = fetch(`${TINY_GPT_BASE}/training-log.json`)
            .then(r => { if (!r.ok) throw new Error(`training-log.json: HTTP ${r.status}`); return r.json(); })
            .catch(err => { logPending = null; throw err; });
    }
    return logPending;
}
const loadAll = () => Promise.all([loadTinyGpt(), loadTrainingLog()]).then(([model, log]) => ({ model, log }));

/** The corpus the GPT was trained on, split exactly as the training script
    split it (the first 95% of tokens train, the rest validate), plus the
    unigram and bigram baselines: counted on the training tokens, scored on
    the validation tokens. */
function prepareCorpus(model) {
    const tok = model.tokenizer, V = model.config.vocab;
    const text = storyCorpus();
    const ids = Uint16Array.from(tok.encode(text));
    const split = model.training.trainTokens;
    const train = ids.subarray(0, split), val = ids.subarray(split);
    const counts = new Float64Array(V * V), uni = new Float64Array(V), rowTotal = new Float64Array(V);
    for (let i = 0; i + 1 < train.length; i++) { counts[train[i] * V + train[i + 1]]++; uni[train[i + 1]]++; rowTotal[train[i]]++; }
    let lu = 0, lb = 0;
    for (let i = 0; i + 1 < val.length; i++) {
        const a = val[i], b = val[i + 1];
        lu -= Math.log((uni[b] + ALPHA) / (train.length - 1 + ALPHA * V));
        lb -= Math.log((counts[a * V + b] + ALPHA) / (rowTotal[a] + ALPHA * V));
    }
    // Whole held-out stories: those that start after the split.
    const trainChars = tok.decode(Array.from(train)).length;
    const lines = text.split('\n');
    const held = [];
    let at = 0;
    for (const line of lines) { if (line && at >= trainChars) held.push(line); at += line.length + 1; }
    return { V, train, val, unigramLoss: lu / (val.length - 1), bigramLoss: lb / (val.length - 1), held };
}

/** −ln p for every next token of `ids` (the window's last token predicts nothing). */
function tokenLosses(model, ids) {
    const V = model.config.vocab;
    const inp = ids.slice(0, -1);
    const { logits } = forward(model, inp);
    return inp.map((_, i) => {
        const z = logits.data.subarray(i * V, (i + 1) * V);
        let mx = -Infinity;
        for (const v of z) mx = Math.max(mx, v);
        let s = 0;
        for (const v of z) s += Math.exp(v - mx);
        return mx + Math.log(s) - z[ids[i + 1]];
    });
}

/** A freshly initialised tiny GPT: the training script's scheme (weights
    N(0, 0.02²), output projections smaller, biases 0, layer-norm gains 1),
    drawn here from a seeded generator. */
function randomInit(model, seed) {
    const rng = createRng(seed), L = model.config.layers;
    const tensors = {};
    for (const [name, m] of Object.entries(model.tensors)) {
        if (name === 'wteT') continue;
        const base = name.split('.').pop();
        const out = mat(m.rows, m.cols);
        const fill = /_g$/.test(base) ? 1 : (/_b$/.test(base) || /^b/.test(base)) ? 0 : null;
        const std = base === 'wo' || base === 'w2' ? 0.02 / Math.sqrt(2 * L) : 0.02;
        for (let i = 0; i < out.data.length; i++) out.data[i] = fill ?? rng.normal(0, std);
        tensors[name] = out;
    }
    tensors.wteT = transpose(tensors.wte);
    return { ...model, tensors };
}

/** Sample as the training script did: temperature 0.8, seed 7, at most 40 tokens. */
function sampleText(model, prompt, seed = 7) {
    const rng = createRng(seed);
    const ids = model.tokenizer.encode(prompt);
    for (let k = 0; k < 40; k++) {
        const c = sampleToken(nextToken(model, ids, { temperature: 0.8 }).probs, rng);
        ids.push(c);
        if (c === NEWLINE) break;
    }
    return model.tokenizer.decode(ids).replace(/\n$/, '');
}

const sumLogProb = (model, prompt, cont) => {
    const pre = [NEWLINE, ...model.tokenizer.encode(prompt)];
    const ids = [...pre, ...model.tokenizer.encode(cont)];
    return -tokenLosses(model, ids).slice(pre.length - 1).reduce((a, b) => a + b, 0);
};

function generateSteps(model, log, corpus) {
    const steps = [];
    const s = (act, actName, data, explanation) => steps.push({ act, actName, ...data, explanation });
    const tok = model.tokenizer, V = model.config.vocab;
    const word = (id) => tok.decode([id]);
    const base = { unigram: corpus.unigramLoss, bigram: corpus.bigramLoss };

    // Act 1 — the objective, on a held-out story.
    const story = corpus.held[0];
    const ids = [NEWLINE, ...tok.encode(story), NEWLINE].slice(0, model.config.ctx + 1);
    const losses = tokenLosses(model, ids);
    const L = losses.reduce((a, b) => a + b, 0) / losses.length;
    const tokens = ids.slice(1).map(id => ({ id, text: word(id) }));
    const pick = losses.findIndex((_, i) => i > 3 && losses[i] < 0.05);
    s(1, 'The objective', { kind: 'story', tokens, losses, L, focus: pick },
        `Training has one goal: give the token that really comes next a high probability. Take a story the model never trained on. At token ${pick + 1}, after "${tok.decode(ids.slice(1, pick + 1)).slice(-28)}", it gave the real next token, ${q(word(ids[pick + 1]))}, p = ${f3(Math.exp(-losses[pick]))} — a loss of −ln p = ${f3(losses[pick])}. Every token gets a loss like this.`);
    s(1, 'The objective', { kind: 'story', tokens, losses, L },
        `Average the ${losses.length} losses: L = ${f3(L)}. Its exponential, the perplexity e^L = ${f3(Math.exp(L))}, reads as "on average as unsure as a fair choice among ${f2(Math.exp(L))} tokens". Training nudges all ${num(model.params)} weights, batch after batch, to make this average smaller on the training text.`);

    // Act 2 — step 0.
    const rnd = randomInit(model, 1706);
    const rLoss = tokenLosses(rnd, ids);
    const rL = rLoss.reduce((a, b) => a + b, 0) / rLoss.length;
    const rSample = sampleText(rnd, SAMPLE_PROMPT);
    s(2, 'Step 0', { kind: 'random', rL, rSample, logged: log.samples[0], uniform: Math.log(V), params: model.params, rmin: Math.min(...rLoss), rmax: Math.max(...rLoss) },
        `Before training, the weights are random. Here is a fresh random tiny GPT, drawn in your browser the way the training script drew its starting weights. On the same story its loss is ${f3(rL)} per token (every token between ${f2(Math.min(...rLoss))} and ${f2(Math.max(...rLoss))}).`);
    s(2, 'Step 0', { kind: 'random', rL, rSample, logged: log.samples[0], uniform: Math.log(V), params: model.params, showUniform: true },
        `That is almost exactly ln ${V} = ${f3(Math.log(V))}, the loss of a uniform guess over all ${V} tokens: small random weights give nearly equal logits. The real run's first validation loss was ${log.valLoss[0]}. Its sample, like this one, is noise.`);

    // Act 3 — the curve, checkpoint by checkpoint.
    log.samples.forEach((cp, k) => {
        const Lc = cp.valLoss, ppl = Math.exp(Lc);
        const slot = PPL_SLOTS[k % PPL_SLOTS.length];
        const choice = rankedChoices(ppl, [2 ** Lc, 10 ** Lc, Lc, Math.exp(2 * Lc)], { slot, step: Math.max(0.05, ppl * 0.15), fmt: pplFmt });
        const prev = k ? log.samples[k - 1] : null;
        const where = Lc > base.unigram ? `still above the unigram baseline (${f2(base.unigram)}): worse than just knowing how common each token is`
            : Lc > base.bigram ? `below the unigram (${f2(base.unigram)}) but above the bigram baseline (${f2(base.bigram)})`
                : `below the bigram baseline (${f2(base.bigram)}): it uses more than the previous token`;
        const data = { kind: 'checkpoint', k, cpStep: cp.step, L: Lc, ppl, sample: cp.text, note: CHECKPOINT_NOTES[cp.step] ?? '', choice, base };
        s(3, 'The curve', { ...data, reveal: false },
            `Step ${num(cp.step)}${prev ? ` (${num(cp.step - prev.step)} steps after the last checkpoint)` : ''}: validation loss ${Lc}. ${data.note}`);
        s(3, 'The curve', { ...data, reveal: true },
            `e^${Lc} = ${pplFmt(ppl)}${ppl >= 2 ? `: as unsure as a fair pick among about ${pplFmt(ppl)} tokens` : ': most tokens are close to certain'}. The loss is ${where}.${prev ? ` Down ${f2(prev.valLoss - Lc)} since step ${num(prev.step)}.` : ''}`);
    });

    // Act 4 — train against held-out.
    const tr = log.trainLoss[log.trainLoss.length - 1], va = log.valLoss[log.valLoss.length - 1];
    const seen = model.training.steps * model.training.batch * model.training.context;
    s(4, 'Train vs held out', { kind: 'trainval', tr, va, seen, base },
        `Training loss (averaged over recent batches) ends at ${tr}; validation loss, on ${num(model.training.valTokens)} tokens the model never trained on, at ${va}. The run read ${num(seen)} tokens — each of the ${num(model.training.trainTokens)} training tokens about ${(seen / model.training.trainTokens).toFixed(1)} times — and still the curves never separate. The model learned patterns that carry over to new stories, not these stories.`);

    // Act 5 — the floor.
    const cheap = losses.filter(x => x < 0.05).length;
    const dear = losses.map((x, i) => ({ i, x, t: word(ids[i + 1]) })).sort((a, b) => b.x - a.x).slice(0, 5);
    s(5, 'The floor', { kind: 'story', tokens, losses, L, dear: dear.map(d => d.i) },
        `Why not train until the loss is 0? Look where this story's loss sits: ${cheap} of ${losses.length} tokens cost under 0.05. The costly ones are ${dear.map(d => `${q(d.t)} (${f2(d.x)})`).join(', ')} — which name, which animal, which place. The grammar picks those at random.`);
    const opening = story.slice(0, story.indexOf(','));
    const firstProbs = nextToken(model, [NEWLINE, ...tok.encode(opening + ',')]).probs;
    const top = rankTokens(firstProbs).slice(0, 17);
    const names = top.slice(0, 16);
    const nameMass = names.reduce((a, id) => a + firstProbs[id], 0);
    s(5, 'The floor', { kind: 'names', items: top.map(id => ({ id, label: word(id), p: firstProbs[id] })), opening, nameMass },
        `After "${opening}," the next token is a name, drawn at random from 16. The model spreads ${f3(nameMass)} of its probability over exactly those 16, each between ${f3(firstProbs[names[15]])} and ${f3(firstProbs[names[0]])} — a fair draw would be 1/16 = 0.0625. No model can do better than ln 16 = ${f3(Math.log(16))} on such a token. Over ${FLOOR.stories} held-out stories, the tiny GPT pays ${FLOOR.firstName}.`);

    // Act 6 — supervised fine-tuning (illustrated with the base model's real losses).
    const sftPre = [NEWLINE, ...tok.encode(SFT_PROMPT)];
    const sftIds = [...sftPre, ...tok.encode(SFT_ANSWER)];
    const sftLoss = tokenLosses(model, sftIds);
    const storyEnd = [NEWLINE, ...tok.encode(SFT_PROMPT.slice(0, SFT_PROMPT.indexOf(' Q:')))].length - 1;
    const sftTokens = sftIds.slice(1).map(id => ({ id, text: word(id) }));
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const inStory = mean(sftLoss.slice(0, storyEnd)), inFormat = mean(sftLoss.slice(storyEnd, sftPre.length - 1));
    const answerLoss = mean(sftLoss.slice(sftPre.length - 1));
    const allLoss = mean(sftLoss);
    let g = [...sftPre];
    for (let k = 0; k < 12 && g.length < model.config.ctx; k++) { const c = rankTokens(nextToken(model, g).probs)[0]; g.push(c); if (c === NEWLINE) break; }
    const reply = tok.decode(g.slice(sftPre.length)).replace(/\n$/, '');
    const worstFmt = sftLoss.slice(storyEnd, sftPre.length - 1).reduce((m, x) => Math.max(m, x), 0);
    s(6, 'Fine-tuning', { kind: 'sft', tokens: sftTokens, losses: sftLoss, masked: false, promptLen: sftPre.length - 1, inStory, inFormat, reply },
        `A pretrained model only continues text. Give the tiny GPT a question in a Q/A format it never saw: the story part costs ${f2(inStory)} per token, but the format tokens cost ${f2(inFormat)} on average (up to ${f2(worstFmt)} — a probability near e^−${Math.round(worstFmt)}). Asked to continue after "A:", it writes ${q(reply)}. It has no idea what an answer is.`);
    s(6, 'Fine-tuning', { kind: 'sft', tokens: sftTokens, losses: sftLoss, masked: true, promptLen: sftPre.length - 1, answerLoss, allLoss },
        `Supervised fine-tuning trains on many such pairs, written by people, with the same next-token loss — counted only on the answer. Here that is ${f2(answerLoss)} per answer token, against ${f2(allLoss)} if the question counted too. Lowering it teaches the format and the habit of answering. This model was never fine-tuned; the numbers are its pretrained losses.`);

    // Act 7 — preference tuning (illustrated).
    const lw = sumLogProb(model, PREF.prompt, PREF.chosen), ll = sumLogProb(model, PREF.prompt, PREF.rejected);
    s(7, 'Preferences', { kind: 'pref', lw, ll, shift: false },
        `People compare two replies and pick one. Here the chosen reply actually answers; the rejected one is the grammar's usual "I do not know." The pretrained model gives the rejected reply a log-probability of ${lpFmt(ll)} and the chosen one ${lpFmt(lw)}: it prefers the unhelpful reply by a factor of e^${f2(ll - lw)}, because that is what its stories say.`);
    s(7, 'Preferences', { kind: 'pref', lw, ll, shift: true, start: dpoLoss(0, 0), after: dpoLoss(SHIFT, -SHIFT) },
        `Preference tuning (DPO here, one common recipe) scores how far the tuned model has moved each reply's log-probability from the original. Before any tuning both moves are 0 and the loss is ln 2 = ${f3(dpoLoss(0, 0))}. If tuning raised the chosen reply by ${SHIFT} and lowered the rejected one by ${SHIFT}, with β = ${BETA}, the loss would fall to ${f3(dpoLoss(SHIFT, -SHIFT))}. Illustrated, not run: this model was never preference-tuned.`);

    s(8, 'Recap', { kind: 'recap', facts: [
        ['One loss, all the way', `Pretraining minimises −ln p of the next token: ${f3(L)} on a held-out story, perplexity ${f2(Math.exp(L))}.`],
        ['From noise to stories', `Validation loss fell from ${log.valLoss[0]} (a uniform guess is ${f2(Math.log(V))}) to ${va} in ${num(model.training.steps)} steps; most of the drop came in the first 1,000.`],
        ['A floor, not zero', `Random choices in the data cannot be predicted: ${FLOOR.firstName} on a first name, against ln 16 = ${f2(Math.log(16))}.`],
        ['Then tuning', 'Fine-tuning teaches a format with the same loss on answers; preference tuning shifts probability toward replies people chose.'],
    ] }, 'A chat model is this pretrained next-token predictor, then fine-tuned on examples, then tuned on preferences.');
    return steps;
}

function predictFor(step, next) {
    if (!next || step.kind !== 'checkpoint' || step.reveal !== false || !next.reveal || next.k !== step.k) return null;
    return {
        question: `Validation loss at step ${num(step.cpStep)} is ${step.L}. Perplexity is e to the loss — what is it?`,
        options: step.choice.options,
        correct: step.choice.correct,
        because: `e^${step.L} = ${pplFmt(step.ppl)}. (2^L would be perplexity with the loss in bits; this loss is in nats.)`,
    };
}

function formulaFor(step) {
    switch (step.kind) {
        case 'story': return String.raw`L = -\tfrac{1}{${step.losses.length}} \sum_t \ln p(x_t \mid x_{<t}) = ${f3(step.L)}, \qquad \text{PPL} = e^{L} = ${f3(Math.exp(step.L))}`;
        case 'random': return step.showUniform ? String.raw`-\ln \tfrac{1}{640} = \ln 640 = ${f3(step.uniform)} \;\approx\; ${f3(step.rL)}` : String.raw`L_{\text{random}} = ${f3(step.rL)}`;
        case 'checkpoint': return step.reveal ? String.raw`\text{PPL} = e^{${step.L}} = ${pplFmt(step.ppl)}` : String.raw`\text{PPL} = e^{${step.L}} = \;?`;
        case 'trainval': return String.raw`L_{\text{train}} = ${step.tr}, \qquad L_{\text{val}} = ${step.va}, \qquad \text{gap} = ${f3(step.va - step.tr)}`;
        case 'names': return String.raw`-\ln \tfrac{1}{16} = \ln 16 = ${f3(Math.log(16))}`;
        case 'sft': return step.masked ? String.raw`L_{\text{SFT}} = -\tfrac{1}{|\text{answer}|} \sum_{t \in \text{answer}} \ln p(x_t \mid x_{<t}) = ${f3(step.answerLoss)}` : String.raw`\bar L_{\text{story}} = ${f2(step.inStory)}, \qquad \bar L_{\text{format}} = ${f2(step.inFormat)}`;
        case 'pref': return step.shift
            ? String.raw`L = -\ln \sigma\big(\beta\,[\Delta_w - \Delta_l]\big) = -\ln \sigma\big(${BETA} \times (${SHIFT} - (-${SHIFT}))\big) = ${f3(step.after)}`
            : String.raw`\ln p(y_w) = ${lpFmt(step.lw)}, \qquad \ln p(y_l) = ${lpFmt(step.ll)}`;
        default: return String.raw`\text{pretrain} \;\to\; \text{fine-tune} \;\to\; \text{preference-tune}`;
    }
}

/* ── the bigram you can train ────────────────────────────
   A 640 × 640 table of logits, row a scoring what follows token a, trained
   with Adam on the GPT's training tokens. All zeros at first: exactly the
   uniform guess. */

const VAL_N = 2000, VAL_EVERY = 50, LOG_EVERY = 10, TRAIN_STEPS = 3000;

function initBigram(V, seed) {
    return {
        V, W: new Float32Array(V * V), m: new Float32Array(V * V), v: new Float32Array(V * V), g: new Float32Array(V * V),
        t: new Int32Array(V), touched: new Uint8Array(V), p: new Float64Array(V), rng: createRng(seed), ema: null, val: null,
    };
}
function rowLoss(st, a, b) {
    const { W, p, V } = st;
    let mx = -Infinity;
    for (let j = 0; j < V; j++) mx = Math.max(mx, W[a * V + j]);
    let z = 0;
    for (let j = 0; j < V; j++) { p[j] = Math.exp(W[a * V + j] - mx); z += p[j]; }
    for (let j = 0; j < V; j++) p[j] /= z;
    return -Math.log(p[b]);
}
function bigramVal(st, val) {
    let L = 0;
    for (let i = 0; i < VAL_N; i++) L += rowLoss(st, val[i], val[i + 1]);
    return L / VAL_N;
}
function bigramStep(st, train, { lr, batch = 64 }) {
    const { V, W, g, touched } = st;
    const rows = [];
    let loss = 0;
    for (let k = 0; k < batch; k++) {
        const i = st.rng.int(0, train.length - 2), a = train[i], b = train[i + 1];
        loss += rowLoss(st, a, b);
        if (!touched[a]) { touched[a] = 1; rows.push(a); }
        for (let j = 0; j < V; j++) g[a * V + j] += st.p[j] / batch;
        g[a * V + b] -= 1 / batch;
    }
    for (const a of rows) {
        const t = ++st.t[a], c1 = 1 - 0.9 ** t, c2 = 1 - 0.999 ** t;
        for (let j = 0; j < V; j++) {
            const x = a * V + j, gr = g[x];
            st.m[x] = 0.9 * st.m[x] + 0.1 * gr;
            st.v[x] = 0.999 * st.v[x] + 0.001 * gr * gr;
            W[x] -= lr * (st.m[x] / c1) / (Math.sqrt(st.v[x] / c2) + 1e-8);
            g[x] = 0;
        }
        touched[a] = 0;
    }
    loss /= batch;
    st.ema = st.ema === null ? loss : 0.95 * st.ema + 0.05 * loss;
    return loss;
}
function bigramSample(st, tok, seed = 3, n = 30) {
    const rng = createRng(seed), out = [];
    let a = NEWLINE;
    for (let k = 0; k < n; k++) {
        rowLoss(st, a, 0);
        const b = sampleToken(Array.from(st.p), rng);
        if (b === NEWLINE) break;
        out.push(b);
        a = b;
    }
    return tok.decode(out);
}

const quizQuestions = [
    {
        question: 'A model\'s validation loss is 0.69 nats per token. What is its perplexity?',
        options: ['0.69', 'About 2.0', 'About 1.6', 'About 4.9'],
        correct: 1,
        explanation: 'Perplexity is e to the loss: e^0.69 ≈ 2.0, as unsure as a fair choice between two tokens.',
    },
    {
        question: 'Why can the tiny GPT\'s loss on its stories never reach 0?',
        options: [
            'It was not trained for long enough; more steps would reach 0',
            'The learning rate was too low to get out of a poor local minimum',
            'Its context window of 64 tokens is too short to see the whole story',
            'The stories contain random choices no model can predict',
        ],
        correct: 3,
        explanation: 'A fair 1-in-16 draw costs at least ln 16 ≈ 2.77 nats whatever the model. The tiny GPT pays 2.78 on first names — it is at the floor.',
    },
    {
        question: 'In supervised fine-tuning, which tokens usually count toward the loss?',
        options: ['Only the prompt', 'Every token equally', 'Only the last token', 'Only the answer'],
        correct: 3,
        explanation: 'The model should learn to produce answers, not questions, so the prompt tokens are masked out and only the answer\'s tokens are scored.',
    },
];

const codeExample = `import numpy as np

def loss(p):                      # p: the probability the model gave each true next token
    return -np.log(p).mean()

V = 640
print(np.log(V))                  # 6.4614...  untrained: a uniform guess over 640 tokens

p = np.array([0.98, 0.99, 1 / 16, 0.95, 0.97, 0.60])
L = loss(p)
print(L.round(3), np.exp(L).round(3))      # 0.566 1.761  loss and perplexity

# Supervised fine-tuning: the same loss, counted on the answer's tokens only.
mask = np.array([0, 0, 0, 1, 1, 1])
print(((-np.log(p) * mask).sum() / mask.sum()).round(3))   # 0.198

# Preference tuning (DPO): dw, dl = how far tuning moved the log-probability
# of the chosen and the rejected reply away from the original model.
def dpo_loss(dw, dl, beta=0.1):
    return np.log1p(np.exp(-beta * (dw - dl)))

print(dpo_loss(0, 0).round(3), dpo_loss(5, -5).round(3))   # 0.693 0.313`;

/* ── scenes ─────────────────────────────────────────────── */

const COLORS = { train: '#22d3ee', val: '#fbbf24', bigram: '#94a3b8', unigram: '#64748b', gpt: '#f472b6' };

function curveSeries(log, upto = Infinity, base) {
    const pts = (xs, ys) => xs.map((x, i) => ({ x, y: ys[i] })).filter(p => p.x <= upto);
    // The axis spans the run so far, so early checkpoints are not squeezed into a sliver.
    const end = Number.isFinite(upto) ? Math.max(200, upto) : log.valSteps[log.valSteps.length - 1];
    const flat = (y) => [{ x: 0, y }, { x: end, y }];
    return [
        { name: 'train', color: COLORS.train, points: pts(log.steps, log.trainLoss) },
        { name: 'validation', color: COLORS.val, points: pts(log.valSteps, log.valLoss) },
        { name: 'unigram baseline', color: COLORS.unigram, dashed: true, points: flat(base.unigram) },
        { name: 'bigram baseline', color: COLORS.bigram, dashed: true, points: flat(base.bigram) },
    ];
}

function SampleBox({ label, text, tone = 'text-slate-200' }) {
    return (
        <div className="rounded-lg border border-slate-700/60 bg-slate-950/60 p-3 min-w-0">
            <div className="text-[11px] text-slate-500 mb-1">{label}</div>
            <p className={`font-mono text-xs leading-relaxed break-words ${tone}`}>{visible(text)}</p>
        </div>
    );
}

function LossStrip({ tokens, losses, masked = null, ariaLabel }) {
    return (
        <div className="space-y-1">
            <TokenStrip tokens={tokens} showIds={false} size="sm" ariaLabel={ariaLabel}
                weights={losses.map((x, i) => (masked !== null && i < masked ? null : Math.min(1, x / 5)))} />
            <p className="text-[11px] text-slate-500">brighter = higher loss −ln p (capped at 5){masked !== null ? ' · faded: masked out, not scored' : ''}</p>
        </div>
    );
}

function VisualizationPanel({ step, log, model }) {
    switch (step.kind) {
        case 'story':
            return (
                <div className="space-y-3 w-full">
                    <LossStrip tokens={step.tokens} losses={step.losses} ariaLabel="Held-out story, coloured by loss" />
                    {step.focus !== undefined && (
                        <p className="text-xs text-slate-400">token {step.focus + 1}: <span className="font-mono text-slate-200">{q(step.tokens[step.focus].text)}</span> · p = <span className="font-mono text-cyan-200">{f3(Math.exp(-step.losses[step.focus]))}</span> · −ln p = <span className="font-mono text-cyan-200">{f3(step.losses[step.focus])}</span></p>
                    )}
                    {step.dear && (
                        <div className="flex flex-wrap gap-2 text-xs">
                            {step.dear.map(i => <span key={i} className="rounded bg-slate-800 px-2 py-1 font-mono text-slate-200">{q(step.tokens[i].text)} {f2(step.losses[i])}</span>)}
                        </div>
                    )}
                    <p className="text-xs text-slate-400">average loss <span className="font-mono text-slate-100">{f3(step.L)}</span> · perplexity <span className="font-mono text-slate-100">{f3(Math.exp(step.L))}</span></p>
                </div>
            );
        case 'random':
            return (
                <div className="space-y-3 w-full">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <SampleBox label="fresh random weights, sampled in your browser" text={step.rSample} tone="text-slate-400" />
                        <SampleBox label={`the real run at step 0 (validation loss ${step.logged.valLoss})`} text={step.logged.text} tone="text-slate-400" />
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="rounded-lg bg-slate-800/60 px-2 py-1.5"><div className="text-slate-500">random model, loss on the story</div><div className="font-mono text-slate-100">{f3(step.rL)}</div></div>
                        <div className="rounded-lg bg-slate-800/60 px-2 py-1.5"><div className="text-slate-500">uniform guess, ln 640</div><div className={`font-mono ${step.showUniform ? 'text-cyan-200' : 'text-slate-600'}`}>{step.showUniform ? f3(step.uniform) : '?'}</div></div>
                    </div>
                    <p className="text-[11px] text-slate-500">{num(step.params)} parameters, all drawn at random</p>
                </div>
            );
        case 'checkpoint':
            return (
                <div className="space-y-3 w-full">
                    <LossChart series={curveSeries(log, step.cpStep, step.base)} logY height={190} ariaLabel={`Training curve up to step ${step.cpStep}`} />
                    <p className="text-[11px] text-slate-500">the run so far, log scale · train is a running average over recent batches, so it lags behind validation early on</p>
                    <SampleBox label={`sample at step ${num(step.cpStep)} (from "One day,", temperature 0.8)`} text={step.sample} />
                </div>
            );
        case 'trainval':
            return (
                <div className="space-y-2 w-full">
                    <LossChart series={curveSeries(log, Infinity, step.base)} logY height={210} ariaLabel="Training and validation loss, whole run" />
                    <p className="text-xs text-slate-400">tokens read <span className="font-mono text-slate-100">{num(step.seen)}</span> = {model.training.steps.toLocaleString('en-US')} steps × batch {model.training.batch} × {model.training.context} tokens</p>
                </div>
            );
        case 'names':
            return (
                <div className="space-y-2 w-full">
                    <div className="text-xs text-slate-400">next token after <span className="font-mono text-slate-200">{q(step.opening + ',')}</span></div>
                    <ProbBars items={step.items} accent="#22d3ee" />
                    <p className="text-[11px] text-slate-500">a fair draw among 16 names: 0.0625 each</p>
                </div>
            );
        case 'sft':
            return (
                <div className="space-y-3 w-full">
                    <SourceChip kind="illustrative">Fine-tuning not run · losses are the pretrained model&apos;s</SourceChip>
                    <LossStrip tokens={step.tokens} losses={step.losses} masked={step.masked ? step.promptLen : null} ariaLabel="Question and answer, coloured by loss" />
                    {!step.masked && <p className="text-xs text-slate-400">greedy continuation after &quot;A:&quot; <span className="font-mono text-slate-200">{q(step.reply)}</span></p>}
                    {step.masked && <p className="text-xs text-slate-400">loss on the answer only <span className="font-mono text-cyan-200">{f3(step.answerLoss)}</span> · on every token <span className="font-mono text-slate-200">{f3(step.allLoss)}</span></p>}
                </div>
            );
        case 'pref':
            return (
                <div className="space-y-3 w-full">
                    <SourceChip kind="illustrative">Preference tuning not run · base log-probabilities are real</SourceChip>
                    <p className="text-xs text-slate-400 font-mono break-words">{PREF.prompt}</p>
                    {[['chosen', PREF.chosen, step.lw, 'text-emerald-300'], ['rejected', PREF.rejected, step.ll, 'text-rose-300']].map(([k, t, lp, tone]) => (
                        <div key={k} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-800/60 px-3 py-2 text-sm">
                            <span className={`${tone} text-xs font-semibold w-16`}>{k}</span>
                            <span className="font-mono text-slate-200 text-xs flex-1 min-w-0 break-words">{t.trim()}</span>
                            <span className="font-mono text-xs text-slate-300">ln p = {lpFmt(lp)}</span>
                        </div>
                    ))}
                    {step.shift && (
                        <div className="grid grid-cols-2 gap-2 text-xs">
                            <div className="rounded-lg bg-slate-800/60 px-2 py-1.5"><div className="text-slate-500">loss before tuning</div><div className="font-mono text-slate-100">{f3(step.start)}</div></div>
                            <div className="rounded-lg bg-slate-800/60 px-2 py-1.5"><div className="text-slate-500">after a +{SHIFT} / −{SHIFT} shift</div><div className="font-mono text-cyan-200">{f3(step.after)}</div></div>
                        </div>
                    )}
                </div>
            );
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

const LR_DEFAULT = -1;   // log10 of the learning rate: 0.1

function BigramTrainer({ model, corpus, log }) {
    const [lrExp, setLrExp] = useState(LR_DEFAULT);
    const lr = 10 ** lrExp;
    const tr = useTrainer({
        init: () => initBigram(corpus.V, 1),
        step: (st, i) => {
            bigramStep(st, corpus.train, { lr });
            if (i % VAL_EVERY === 0) st.val = bigramVal(st, corpus.val);
            return i % LOG_EVERY === 0 ? { loss: st.ema, val: st.val } : null;
        },
        deps: [corpus],
        maxSteps: TRAIN_STEPS,
        budgetMs: 6,
    });
    const h = tr.history;
    const xMax = Math.max(1, tr.steps);
    const flat = (y) => [{ x: 0, y }, { x: xMax, y }];
    const series = [
        { name: 'train', color: COLORS.train, points: h.map(p => ({ x: p.step, y: p.loss })) },
        { name: 'validation', color: COLORS.val, points: h.filter(p => p.val !== null).map(p => ({ x: p.step, y: p.val })) },
        { name: 'best bigram (counted)', color: COLORS.bigram, dashed: true, points: flat(corpus.bigramLoss) },
        { name: 'tiny GPT', color: COLORS.gpt, dashed: true, points: flat(log.valLoss[log.valLoss.length - 1]) },
    ];
    const sample = useMemo(() => (tr.steps ? bigramSample(tr.state, model.tokenizer) : ''), [tr.steps, tr.state, model]);
    const broken = lr >= 5;
    const repair = () => { setLrExp(LR_DEFAULT); tr.reset(); };
    return (
        <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Train a bigram model, live</h3>
                <SourceChip kind="live">Trained in your browser on the tiny GPT&apos;s training tokens</SourceChip>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
                A table of logits <ShapeTag names={['V', 'V']} shape={[corpus.V, corpus.V]} /> — row a scores every token that might follow token a. It starts at all zeros — the uniform guess — and Adam lowers the same next-token loss, 64 token pairs a step.
            </p>
            <div className="flex flex-wrap items-center gap-2">
                <button onClick={tr.toggle} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white">
                    {tr.running ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}{tr.running ? 'Pause' : 'Train'}
                </button>
                <button onClick={() => tr.stepOnce(50)} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500"><StepForward className="h-4 w-4" />50 steps</button>
                <button onClick={tr.reset} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500"><RotateCcw className="h-4 w-4" />Reset</button>
                <span className="text-xs text-slate-500 font-mono">step {num(tr.steps)} / {num(TRAIN_STEPS)}</span>
            </div>
            <ParamSlider label="Learning rate" value={lrExp} min={-3} max={1.5} step={0.05} accent="cyan" onChange={setLrExp}
                format={(x) => (10 ** x >= 1 ? (10 ** x).toFixed(1) : (10 ** x).toPrecision(2))} hint="log scale; the default is 0.1" />
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-400 mr-1">Break it:</span>
                <button onClick={() => setLrExp(Math.log10(20))} className={`text-xs px-3 py-1.5 rounded-lg border ${broken ? 'border-rose-500 text-rose-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>Learning rate 20</button>
                <button onClick={repair} className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-emerald-700/60 text-emerald-300 hover:border-emerald-500"><Wrench className="h-3.5 w-3.5" />Repair</button>
            </div>
            {broken && <BreakNote>Each step now moves logits by up to {lr.toFixed(0)}. The table overshoots, so the loss climbs above even the uniform guess ({f2(Math.log(corpus.V))}) and jumps around. Repair restores 0.1 and starts again.</BreakNote>}
            <LossChart series={series} logY height={180} ariaLabel="Bigram training loss" />
            <SampleBox label={tr.steps ? `the bigram writes (step ${num(tr.steps)}, seed 3)` : 'press Train'} text={sample || '—'} />
            <p className="text-[11px] text-slate-500">A bigram sees one token back, so it can never reach the GPT&apos;s line: architecture sets the floor, training only approaches it.</p>
        </div>
    );
}

function CheckpointBrowser({ log, corpus }) {
    const [k, setK] = useState(log.samples.length - 1);
    const cp = log.samples[k];
    return (
        <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">The real training log</h3>
                <SourceChip kind="toy">Recorded when the tiny GPT was trained</SourceChip>
            </div>
            <div className="flex flex-wrap gap-1.5">
                {log.samples.map((c, i) => (
                    <button key={c.step} onClick={() => setK(i)} className={`text-xs px-2.5 py-1 rounded-lg border font-mono ${i === k ? 'border-cyan-500 text-cyan-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`}>step {num(c.step)}</button>
                ))}
            </div>
            <LossChart series={curveSeries(log, cp.step, { unigram: corpus.unigramLoss, bigram: corpus.bigramLoss })} logY height={170} ariaLabel={`Training curve up to step ${cp.step}`} />
            <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg bg-slate-800/60 px-2 py-1.5"><div className="text-slate-500">validation loss</div><div className="font-mono text-slate-100">{cp.valLoss}</div></div>
                <div className="rounded-lg bg-slate-800/60 px-2 py-1.5"><div className="text-slate-500">perplexity</div><div className="font-mono text-slate-100">{pplFmt(Math.exp(cp.valLoss))}</div></div>
            </div>
            <SampleBox label={`sample at step ${num(cp.step)}`} text={cp.text} />
        </div>
    );
}

function PreferencePlayground() {
    const [dw, setDw] = useState(0), [dl, setDl] = useState(0), [beta, setBeta] = useState(BETA);
    const loss = dpoLoss(dw, dl, beta);
    return (
        <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">The preference loss</h3>
                <SourceChip kind="illustrative">The DPO formula, on shifts you choose</SourceChip>
            </div>
            <ParamSlider label="Chosen reply: change in ln p" value={dw} min={-10} max={10} step={0.5} accent="cyan" onChange={setDw} />
            <ParamSlider label="Rejected reply: change in ln p" value={dl} min={-10} max={10} step={0.5} accent="cyan" onChange={setDl} />
            <ParamSlider label="β" value={beta} min={0.01} max={1} step={0.01} accent="cyan" onChange={setBeta} format={(x) => x.toFixed(2)} />
            <div className="text-slate-100 text-sm overflow-x-auto">
                <Tex block>{String.raw`-\ln \sigma\big(${beta.toFixed(2)} \times (${dw} - (${dl}))\big) = ${f3(loss)}`}</Tex>
            </div>
            <p className="text-xs text-slate-400">Raising the chosen reply or lowering the rejected one both shrink the loss; only the difference counts, and β sets how hard each nat is pushed.</p>
        </div>
    );
}

/* ── page ──────────────────────────────────────────────── */

export default function HowLlmsAreTrainedPage() {
    const { data, error, retry } = useLoaded(loadAll);
    const model = data?.model, log = data?.log;
    const [mode, setMode] = useState('guided');
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const corpus = useMemo(() => (model ? prepareCorpus(model) : null), [model]);
    const stepHistory = useMemo(() => (model && log && corpus ? generateSteps(model, log, corpus) : []), [model, log, corpus]);
    const play = useStepPlayback(stepHistory, 1700);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="Language Models" sectionHref="/language-models" title="How LLMs Are Trained"
                buildsOn={[['Next-Token Prediction', '/language-models/next-token-prediction'], ['Optimizers', '/neural-networks/optimizers']]}>
                Pretraining is one objective repeated millions of times: make the real next token more likely. Follow the tiny GPT&apos;s own training log from random noise to stories, see why the loss stops where it does, then what fine-tuning and preference tuning add.
            </PageHeader>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} />
                        <SourceChip kind="toy">Tiny GPT · real training log · losses computed in your browser</SourceChip>
                    </div>

                    {error ? <LoadError what="The tiny GPT and its training log" error={error} onRetry={retry} /> : !model || !step ? (
                        <LoadingCard text="Loading the tiny GPT (390 KB), its training log and the 12,000 stories it learned from…" />
                    ) : mode === 'explore' ? (
                        <div className="space-y-4">
                            <CheckpointBrowser log={log} corpus={corpus} />
                            <BigramTrainer model={model} corpus={corpus} log={log} />
                            <PreferencePlayground />
                        </div>
                    ) : (
                        <>
                            <GuidedPlayer acts={ACTS} steps={stepHistory} play={play} predict={predict} accent="cyan">
                                <VisualizationPanel step={step} log={log} model={model} />
                            </GuidedPlayer>
                            {predict.prompt && <PredictPrompt predict={predict} accent="cyan" />}
                            <ExplanationBox text={step.explanation} predict={predict} accent="cyan" />
                            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 text-slate-100 text-sm sm:text-base overflow-x-auto">
                                <Tex block>{formulaFor(step)}</Tex>
                            </div>
                        </>
                    )}

                    <InCode title="Loss, perplexity, fine-tuning and preference losses" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">Three stages</h2>
                        <table className="w-full text-sm"><tbody>
                            {[['Pretraining', 'raw text', 'next-token loss on every token'], ['Fine-tuning', 'prompt + answer pairs', 'same loss, answer tokens only'], ['Preference tuning', 'a prompt, two replies, a choice', 'favour the chosen reply']].map(([a, b, c]) => (
                                <tr key={a} className="border-t border-slate-800 first:border-0 align-top">
                                    <td className="py-1.5 pr-2 text-cyan-300 font-medium">{a}</td>
                                    <td className="py-1.5 text-xs text-slate-400"><div>{b}</div><div className="text-slate-500">{c}</div></td>
                                </tr>
                            ))}
                        </tbody></table>
                    </div>

                    <Misconception claim="A well-trained model should drive its loss to zero.">
                        <p>Not when the data contains real randomness. The grammar picks a story&apos;s first name fairly from 16, so no model can do better than ln 16 = 2.77 nats on it. Over {FLOOR.stories} held-out stories, the tiny GPT pays {FLOOR.firstName}.</p>
                        <p>Meanwhile {FLOOR.cheapShare}% of tokens already cost under 0.05, and first names — {FLOOR.nameTokenShare}% of tokens — carry {FLOOR.nameLossShare}% of all the loss. What remains is the dice, not ignorance.</p>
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
