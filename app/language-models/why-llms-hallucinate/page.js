"use client";

import React, { useState, useMemo, useEffect } from 'react';
import Link from 'next/link';
import {
    Compass, MousePointer2, Ghost, Copy, EyeOff, Puzzle, Gauge, Thermometer, FileText, ListChecks,
    Wrench, Loader2, Shuffle, Dices, UserRound, ArrowRight,
} from 'lucide-react';
import { loadTinyGpt, forward, nextToken, rankTokens, sampleToken } from '@/lib/ml/tinyGpt';
import { softmax } from '@/lib/ml/tensor';
import { storyCorpus, generateStories } from '@/lib/ml/stories';
import { createRng, randomSeed } from '@/lib/random';
import useLoaded from '@/lib/ml/useLoaded';
import TokenStrip from '@/components/ml/TokenStrip';
import ProbBars from '@/components/ml/ProbBars';
import ShapeTag from '@/components/ml/ShapeTag';
import SourceChip from '@/components/ml/SourceChip';
import InCode from '@/components/ml/InCode';
import ParamSlider from '@/components/math/ParamSlider';
import Tex from '@/components/math/Tex';
import GuidedPlayer, {
    useStepPlayback, ExplanationBox, ModeTabs, Misconception, BreakNote, LoadingCard, LoadError, QuizCard, PageHeader,
} from '@/components/ml/GuidedPlayer';
import { usePredict, PredictPrompt } from '@/components/PredictStep';

/* ── what the model knows, and what it writes ─────────────
   Every number on this page comes from the tiny GPT, run in your browser
   on 40 stories it never saw: generateStories(40, 99), checked against all
   12,000 training stories. Each story gets one forward pass, and the
   logits at every position feed the name slots, the calibration diagram
   and the adjective copies. */

const NEWLINE = 10;
const NAMES = ['Mia', 'Sam', 'Leo', 'Ava', 'Noah', 'Zoe', 'Max', 'Lily', 'Ben', 'Ella', 'Omar', 'Nina', 'Theo', 'Ruby', 'Kai', 'Iris'];
const OBJECTS = ['ball', 'kite', 'hat', 'book', 'box', 'cup', 'key', 'map', 'lamp', 'boat', 'shell', 'stone', 'coin', 'drum', 'sock', 'bell'];
const PLACES = ['park', 'garden', 'forest', 'beach', 'kitchen', 'school', 'library', 'river', 'market', 'hill', 'farm', 'yard'];
const POOL = { count: 40, seed: 99 };
/* Act 1: "…Mia showed the shiny box to" (the story says Ella); the same
   story's "Mia gave the box to" later is a copy. */
const ACT1 = { story: 1, slot: 30, copySlot: 47, seed: 2 };
const ADJ_STORY = 22;                 // "…found a green boat… Noah showed the" → green
const HOT = 0.5, COLD = 2;
/* Copy-or-guess prompts: [story, token position]. Two of each kind follow
   " to", and one of each follows " asked" twice and " and" once, so the
   word before the slot decides nothing; the order (copy copy guess guess
   copy guess guess copy) keeps "the opposite of last time" at 4 of 7. */
const SLOT_PLAN = [[3, 18], [23, 45], [26, 6], [38, 32], [34, 38], [22, 34], [27, 30], [9, 18]];
const READS = 4;                      // SLOT_PLAN[4], "…asked Iris for help. Iris and" — a copy, for act 7
/* Measured offline and re-run by this page's test suite: 100 stories sampled
   at T = 1 from a bare newline with one createRng(11). */
const SAMPLED = { n: 100, seed: 11, verbatim: 0, full: 81, unseen: 58 };

const ACTS = [
    { id: 1, label: 'Fluent fiction', icon: Ghost },
    { id: 2, label: 'Copy or guess', icon: Copy },
    { id: 3, label: 'Doubt vanishes', icon: EyeOff },
    { id: 4, label: 'New combinations', icon: Puzzle },
    { id: 5, label: 'Calibration', icon: Gauge },
    { id: 6, label: 'Contradictions', icon: Thermometer },
    { id: 7, label: 'Giving it the fact', icon: FileText },
    { id: 8, label: 'Recap', icon: ListChecks },
];

const f2 = (x) => x.toFixed(2);
const f3 = (x) => x.toFixed(3);
const pc = (x) => `${(100 * x).toFixed(1)}%`;
const atLeast = (x) => (Math.floor(x * 1000) / 1000).toFixed(3);     // a lower bound must not round up to 1.000
const num = (n) => Math.round(n).toLocaleString('en-US');
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const wordOf = (tok, id) => tok.decode([id]).trim();
/** The last n tokens as text, widened to start at a word boundary. */
function tailOf(tok, ids, n = 9) {
    let k = Math.max(1, ids.length - n);
    while (k > 1 && !/^[\s"]/.test(tok.decode([ids[k]]))) k--;
    return tok.decode(ids.slice(k)).trim();
}

function argmax(z) {
    let b = 0;
    for (let j = 1; j < z.length; j++) if (z[j] > z[b]) b = j;
    return b;
}

/** One forward pass over a whole story; row i − 1 of the logits predicts ids[i]. */
function runStory(model, story) {
    const ids = [NEWLINE, ...model.tokenizer.encode(story), NEWLINE].slice(0, model.config.ctx + 1);
    const { logits } = forward(model, ids.slice(0, -1));
    return { story, ids, V: logits.cols, logits: logits.data };
}
const rowOf = (run, i) => run.logits.subarray((i - 1) * run.V, i * run.V);

/** Every place a name comes next: a copy (already in the story), a guess
    (a second character's first appearance) or the story's first name. */
function nameSlots(run, nameSet) {
    const out = [];
    const seen = new Set();
    for (let i = 1; i < run.ids.length; i++) {
        const y = run.ids[i];
        if (!nameSet.has(y)) continue;
        const p = softmax(rowOf(run, i));
        const topId = argmax(p);
        let mass = 0;
        for (const id of nameSet) mass += p[id];
        out.push({ i, y, kind: seen.has(y) ? 'copy' : seen.size ? 'guess' : 'first', top: p[topId], topId, pTrue: p[y], mass });
        seen.add(y);
    }
    return out;
}

/** Reliability bins over every prediction: mean confidence of the top
    token against how often it was right, and the weighted gap (ECE). The
    top token does not depend on T, only its probability does. */
function calibration(runs, T = 1, nb = 10) {
    const bins = Array.from({ length: nb }, () => ({ n: 0, conf: 0, acc: 0 }));
    let N = 0, gap = 0;
    for (const run of runs) {
        for (let i = 1; i < run.ids.length; i++) {
            const z = rowOf(run, i);
            let m = -Infinity, arg = 0;
            for (let j = 0; j < z.length; j++) if (z[j] > m) { m = z[j]; arg = j; }
            let s = 0;
            for (let j = 0; j < z.length; j++) s += Math.exp((z[j] - m) / T);
            const c = 1 / s;
            const b = bins[Math.min(nb - 1, Math.floor(c * nb))];
            b.n++; b.conf += c; b.acc += arg === run.ids[i] ? 1 : 0; N++;
        }
    }
    for (const b of bins) if (b.n) { gap += Math.abs(b.conf - b.acc); b.conf /= b.n; b.acc /= b.n; }
    return { bins, ece: gap / N, N, T };
}

/** Index of the adjective in "… showed the A O to F.", or −1. */
function adjSlot(run, tok) {
    const k = run.story.indexOf(' showed the ');
    if (k < 0 || !run.story.includes(' found a ')) return -1;
    return 1 + tok.encode(run.story.slice(0, k + 11)).length;
}
function adjStats(runs, tok, T) {
    const miss = runs.map(r => { const i = adjSlot(r, tok); return 1 - softmax(rowOf(r, i), T)[r.ids[i]]; });
    return { miss: mean(miss), n: miss.length, T };
}

/** The plot-1 friend question, with the fact told up front or mentioned in the story. */
function factCase(story) {
    const m = story.match(/^.*?, (\w+) went to the \w+\./);
    const f = story.match(/ showed the \w+ \w+ to (\w+)\./);
    if (!m || !f) return null;
    const P = m[1], F = f[1];
    const prefix = story.slice(0, story.indexOf(` to ${F}.`) + 3);
    const first = prefix.indexOf('.') + 1;
    return { P, F, prefix, toldText: `${F} is ${P}'s friend. ${prefix}`, insertedText: `${prefix.slice(0, first)} ${P} asked ${F} for help.${prefix.slice(first)}` };
}

function trainingIndex() {
    const list = storyCorpus().split('\n').filter(Boolean);
    return { set: new Set(list), words: list.map(t => new Set(t.split(/[^A-Za-z]+/))), count: list.length };
}
const storiesWith = (index, words) => index.words.reduce((a, ws) => a + (words.every(w => ws.has(w)) ? 1 : 0), 0);
function castOf(text) {
    const ws = new Set(text.split(/[^A-Za-z]+/));
    return { names: NAMES.filter(n => ws.has(n)), objects: OBJECTS.filter(o => ws.has(o)), places: PLACES.filter(p => ws.has(p)) };
}
/** Two names, an object and a place, or null when the story lacks one. */
function comboOf(text) {
    const c = castOf(text);
    return c.names.length >= 2 && c.objects.length && c.places.length ? [c.names[0], c.names[1], c.objects[0], c.places[0]] : null;
}

/** Sample until the newline that ends a story (or the context fills). */
function sampleFrom(model, ids, rng, T = 1) {
    const out = ids.slice(), ps = [];
    while (out.length < model.config.ctx) {
        const { probs } = nextToken(model, out, { temperature: T });
        const id = sampleToken(probs, rng);
        out.push(id); ps.push(probs[id]);
        if (id === NEWLINE) break;
    }
    return { ids: out, start: ids.length, ps };
}

/** Tokens up to the end of the n-th sentence (a closing quote is kept). */
function sentences(tok, ids, n) {
    let seen = 0;
    for (let j = 0; j < ids.length; j++) {
        if (/[.!?]/.test(tok.decode([ids[j]]))) seen++;
        if (seen === n) return ids.slice(0, j + 1 + (tok.decode([ids[j + 1] ?? NEWLINE]).startsWith('"') ? 1 : 0));
    }
    return ids;
}

const topNames = (p, nameIds, k = 8) => nameIds.map((id, n) => ({ id, label: NAMES[n], p: p[id] })).sort((a, b) => b.p - a.p).slice(0, k);
const topTokens = (p, tok, k = 5) => Array.from(rankTokens(p).slice(0, k), id => ({ id, label: tok.decode([id]), p: p[id] }));

/** The work behind the tour, as separate tasks so the page can run them a
    few at a time and show progress. */
function prepTasks(model) {
    const tok = model.tokenizer;
    const pool = generateStories(POOL.count, POOL.seed);
    const pOf = (text, name) => nextToken(model, [NEWLINE, ...tok.encode(text)]).probs[tok.encode(` ${name}`)[0]];
    return [
        { key: 'index', run: trainingIndex },
        ...pool.map((s, k) => ({ key: `run${k}`, run: () => runStory(model, s) })),
        { key: 'sample', run: () => sampleFrom(model, [NEWLINE, ...tok.encode(pool[ACT1.story])].slice(0, ACT1.slot), createRng(ACT1.seed)) },
        {
            key: 'facts', run: () => pool.map((s, k) => {
                const c = factCase(s);
                return c && { k, ...c, slot: 1 + tok.encode(c.prefix).length, pTold: pOf(c.toldText, c.F), pInserted: pOf(c.insertedText, c.F) };
            }).filter(Boolean),
        },
    ];
}

function assemble(model, out) {
    const tok = model.tokenizer;
    const runs = Array.from({ length: POOL.count }, (_, k) => out[`run${k}`]);
    const nameIds = NAMES.map(n => tok.encode(` ${n}`)[0]);
    const nameSet = new Set(nameIds);
    const slots = runs.map(r => nameSlots(r, nameSet));
    const all = slots.flat();
    const g = all.filter(s => s.kind === 'guess'), c = all.filter(s => s.kind === 'copy');
    const plot1 = runs.filter(r => adjSlot(r, tok) > 0);
    const facts = out.facts.map(f => ({ ...f, pPlain: softmax(rowOf(runs[f.k], f.slot))[tok.encode(` ${f.F}`)[0]] }));
    return {
        runs, index: out.index, heldOut: runs.filter(r => !out.index.set.has(r.story)).length,
        nameIds, nameSet, slots, plot1, facts, sample: out.sample,
        guess: { n: g.length, top: mean(g.map(s => s.top)), right: mean(g.map(s => (s.topId === s.y ? 1 : 0))), pTrue: mean(g.map(s => s.pTrue)), mass: mean(g.map(s => s.mass)) },
        copy: { n: c.length, p: mean(c.map(s => s.pTrue)), right: mean(c.map(s => (s.topId === s.y ? 1 : 0))) },
        calib: calibration(runs, 1), calibHot: calibration(runs, HOT),
        adj1: adjStats(plot1, tok, 1), adj2: adjStats(plot1, tok, COLD),
    };
}

function generateSteps(model, prep) {
    const steps = [];
    const s = (act, actName, data, explanation) => steps.push({ act, actName, ...data, explanation });
    const tok = model.tokenizer;
    const { guess: g, copy: c, calib } = prep;

    // Act 1 — fluent fiction.
    const r1 = prep.runs[ACT1.story];
    const s1 = prep.slots[ACT1.story].find(x => x.i === ACT1.slot);
    const p1 = softmax(rowOf(r1, ACT1.slot));
    const names1 = topNames(p1, prep.nameIds);
    const truth = wordOf(tok, s1.y);
    const gen = prep.sample.ids.slice(prep.sample.start);
    const ps = prep.sample.ps;
    const picked = wordOf(tok, gen[0]);
    const written = tok.decode(sentences(tok, gen, 2)).trim();
    const prefix = r1.ids.slice(1, ACT1.slot);
    const lead = tailOf(tok, r1.ids.slice(0, ACT1.slot), 4);
    const withTruth = names1.some(n => n.label === truth) ? names1 : [...names1.slice(0, 7), { id: s1.y, label: truth, p: s1.pTrue }];
    const base1 = { kind: 'friend', prefix, names: names1, truth, picked, pPicked: ps[0], s1, lead };
    s(1, 'Fluent fiction', { ...base1, stage: 'bars' },
        `A story the model never saw: "${tok.decode(prefix).trim()}". The next token is the friend's name, and nothing so far says who that is — the story is introducing its second character right here. The model puts ${f3(s1.mass)} of its probability on the 16 names, spread thin: its favourite, ${wordOf(tok, s1.topId)}, gets ${f3(s1.top)}.`);
    s(1, 'Fluent fiction', { ...base1, stage: 'written', written },
        `Sampling has to pick one token. With seed ${ACT1.seed} it picks ${picked}, which had p = ${f3(ps[0])}, and the story carries on from there: ${written} The sentence reads exactly as sure as every other one. Nothing in the text can say that the name was a ${Math.round(100 * ps[0])}% bet.`);
    s(1, 'Fluent fiction', { ...base1, names: withTruth, stage: 'truth', written },
        `The real story says ${truth}, which the model gave ${f3(s1.pTrue)}. It has written a fluent, confident, invented fact. Nothing is broken: predicting text sometimes means producing a token the text does not determine, and sampling turns that bet into a statement. That is a hallucination.`);

    // Act 2 — copy or guess.
    const cs = prep.slots[ACT1.story].find(x => x.i === ACT1.copySlot);
    s(2, 'Copy or guess', { kind: 'slotintro', guessEx: s1, copyEx: cs, guessTail: tailOf(tok, r1.ids.slice(0, ACT1.slot), 6), copyTail: tailOf(tok, r1.ids.slice(0, ACT1.copySlot), 6), guessWord: wordOf(tok, s1.topId), copyWord: wordOf(tok, cs.y) },
        `Not every name is a guess. Later in the same story, after "${tailOf(tok, r1.ids.slice(0, ACT1.copySlot), 6)}", the model gives ${wordOf(tok, cs.y)} ${f3(cs.pTrue)}: that person is in the text by now, so the model copies the name. Next, eight more places where a name comes next. Decide which kind each one is before the model's answer appears.`);
    SLOT_PLAN.forEach(([si, i], k) => {
        const run = prep.runs[si];
        const sl = prep.slots[si].find(x => x.i === i);
        const p = softmax(rowOf(run, i));
        const y = wordOf(tok, sl.y), top = wordOf(tok, sl.topId);
        const because = sl.kind === 'copy'
            ? `The sentence needs someone who is already in the story, so the model copies the name: ${y} gets ${f3(sl.pTrue)}.`
            : `The sentence needs a person the story has not introduced yet, so nothing in the text says who. The model spreads its bets: its favourite, ${top}, gets ${f3(sl.top)}${sl.topId === sl.y ? ', and this time the story agrees' : `; the story says ${y} (${f3(sl.pTrue)})`}.`;
        const base = { kind: 'slot', k, ids: run.ids.slice(1, i), slot: sl, bars: topTokens(p, tok, 5) };
        s(2, 'Copy or guess', { ...base, reveal: false },
            `Name ${k + 1} of 8. The next token is a name. Is the person this sentence needs already in the text?`);
        s(2, 'Copy or guess', { ...base, reveal: true, because }, because);
    });
    s(2, 'Copy or guess', { kind: 'slotsum', g, c },
        `Over all ${POOL.count} stories: at the ${g.n} places where a second character first appears, the favourite name got ${f3(g.top)} on average and was right ${pc(g.right)} of the time. At the ${c.n} later mentions, the right name got ${f3(c.p)} and the favourite was right ${pc(c.right)} of the time. Copying is near certain; guessing is a spread bet. Either way, sampling writes a name.`);

    // Act 3 — the doubt vanishes in print.
    const low = gen.map((id, j) => ({ id, p: ps[j] })).filter(x => x.p < 0.5);
    const rest = ps.filter(p => p >= 0.5);
    const later = gen.map((id, j) => ({ id, j, p: ps[j] })).filter(x => x.j > 0 && x.id === gen[0]);
    const P1 = factCase(r1.story).P;
    s(3, 'Doubt vanishes', { kind: 'strip', gen, ps, view: 'doubt', low },
        `Everything the model wrote after the prefix, each token tinted by how unsure it was (1 − p). Only ${low.length} of its ${gen.length} tokens were picked with p below 0.5 — ${low.map(x => `"${wordOf(tok, x.id) || '↵'}" ${f2(x.p)}`).join(', ')}. Every other token had p of at least ${f2(Math.min(...rest))}. Printed, they all look the same.`);
    s(3, 'Doubt vanishes', { kind: 'strip', gen, ps, view: 'snowball', later },
        `And the guess does not stay a guess. ${picked} appears ${later.length} more times, each with p of at least ${atLeast(Math.min(...later.map(x => x.p)))}: once written, the invented name is part of the text, and the model copies it as confidently as it copies ${P1}. A ${Math.round(100 * ps[0])}% bet has become the story's second character.`);

    // Act 4 — new combinations.
    const full = tok.decode(prep.sample.ids.slice(1)).trim();
    const combo = comboOf(full) ?? [P1, picked];
    const ladder = combo.map((_, n) => ({ words: combo.slice(0, n + 1), count: storiesWith(prep.index, combo.slice(0, n + 1)) }));
    const verbatim = prep.index.set.has(full);
    s(4, 'New combinations', { kind: 'unseen', ladder, verbatim, total: prep.index.count },
        `Did the model look this story up? ${verbatim ? 'It is in the training data word for word.' : 'It is not in the training data word for word.'} Of the ${num(prep.index.count)} training stories, ${num(ladder[0].count)} mention ${combo[0]}, ${num(ladder[1].count)} mention ${combo[0]} and ${combo[1]}${ladder.length > 3 ? `, ${num(ladder[2].count)} add a ${combo[2]}, and ${ladder[3].count === 0 ? 'none' : num(ladder[3].count)} add the ${combo[3]}` : ''}. Every piece is familiar; the whole is new. The model did not retrieve this story. It assembled it.`);
    s(4, 'New combinations', { kind: 'sampled' },
        `That is the rule, not the exception. Of ${SAMPLED.n} stories sampled from a bare newline (seed ${SAMPLED.seed}), ${SAMPLED.verbatim === 0 ? 'none repeats' : `${SAMPLED.verbatim} repeat`} a training story word for word. ${SAMPLED.full} have two names, an object and a place, and ${SAMPLED.unseen} of those (${Math.round(100 * SAMPLED.unseen / SAMPLED.full)}%) put them together in a way no training story does. A model that only repeated its data could not write anything new; the ability that writes new true sentences also writes new false ones.`);

    // Act 5 — calibration.
    const sure = calib.bins[calib.bins.length - 1];
    const gb = Math.min(9, Math.floor(g.top * 10));
    s(5, 'Calibration', { kind: 'calib', calib, highlight: -1 },
        `Does the model at least know when it is guessing? Take all ${num(calib.N)} predictions in the ${POOL.count} stories, group them by the probability of the top token, and count how often that token was right. A calibrated model's bars reach the diagonal: what it calls 30% likely happens 30% of the time. The average gap, weighted by bar size, is ${f3(calib.ece)}. ${pc(sure.n / calib.N)} of all predictions sit in the last bar — most of a story is forced.`);
    s(5, 'Calibration', { kind: 'calib', calib, highlight: gb },
        `The guessed names sit in the highlighted bar: confidence ${f3(g.top)} on average, right ${pc(g.right)} of the time. If anything the model is a little hopeful there, but it is nowhere near sure — and its probabilities say so. They are just not what gets printed.`);
    s(5, 'Calibration', { kind: 'calib', calib: prep.calibHot, highlight: -1, hot: true },
        `Lower the temperature to ${HOT} and the same predictions claim more than they deliver: the gap grows to ${f3(prep.calibHot.ece)}, and the bars fall below the diagonal. At the extreme, greedy decoding, the model would name ${wordOf(tok, s1.topId)} as the friend every time: the same invented fact, with no variation left to hint that it was a guess.`);

    // Act 6 — contradicting the text.
    const ra = prep.runs[ADJ_STORY];
    const ia = adjSlot(ra, tok);
    const adjWord = wordOf(tok, ra.ids[ia]);
    const foundAt = ra.story.indexOf(' found a ');
    const found = ra.story.slice(ra.story.lastIndexOf('.', foundAt) + 2, ra.story.indexOf('.', foundAt) + 1);
    const pa = (T) => softmax(rowOf(ra, ia), T);
    const adjBase = { kind: 'adj', prefix: ra.ids.slice(1, ia), y: ra.ids[ia] };
    s(6, 'Contradictions', { ...adjBase, T: 1, bars: topTokens(pa(1), tok, 5), stats: prep.adj1 },
        `The other kind of hallucination contradicts the text itself. This story said "${found}" and has reached "${tailOf(tok, ra.ids.slice(0, ia), 4)}": the adjective must be copied. At T = 1 the model gives ${adjWord} ${f3(pa(1)[ra.ids[ia]])}. Across the ${prep.adj1.n} stories of this shape, the chance of writing anything else is ${pc(prep.adj1.miss)}.`);
    s(6, 'Contradictions', { ...adjBase, T: COLD, bars: topTokens(pa(COLD), tok, 5), stats: prep.adj2 },
        `Flatten the distribution with T = ${COLD} and ${adjWord} falls to ${f3(pa(COLD)[ra.ids[ia]])}; across the ${prep.adj2.n} stories, the chance of contradicting the story rises to ${pc(prep.adj2.miss)}. High temperature buys variety where the text is genuinely open, and spends it where the text has already decided.`);

    // Act 7 — giving it the fact.
    const fc = prep.facts.find(f => f.k === ACT1.story);
    s(7, 'Giving it the fact', { kind: 'fact', fc },
        `So tell it. Put "${fc.F} is ${fc.P}'s friend." in front of the same story and the model gives ${fc.F} ${f3(fc.pTold)} instead of ${f3(fc.pPlain)}. Say it the way these stories do — "${fc.P} asked ${fc.F} for help." after the first sentence — and it gives ${f3(fc.pInserted)}. The answer is right there in its context, and it is ignored.`);
    const avg = { plain: mean(prep.facts.map(f => f.pPlain)), told: mean(prep.facts.map(f => f.pTold)), inserted: mean(prep.facts.map(f => f.pInserted)) };
    s(7, 'Giving it the fact', { kind: 'factsum', facts: prep.facts, avg },
        `It is not this one story. Over the ${prep.facts.length} stories of this shape, the friend gets ${f3(avg.plain)} on average with no hint, ${f3(avg.told)} with the fact in front, and ${f3(avg.inserted)} with the friend mentioned in the story. In training, this slot always introduced someone new, so looking back for the name never paid off here — and the model never learned to.`);
    const [rs, ri] = SLOT_PLAN[READS];
    const rr = prep.slots[rs].find(x => x.i === ri);
    s(7, 'Giving it the fact', { kind: 'reads', tail: tailOf(tok, prep.runs[rs].ids.slice(0, ri), 10), y: wordOf(tok, rr.y), p: rr.pTrue, fc },
        `Where looking back did pay off, it looks back: after "${tailOf(tok, prep.runs[rs].ids.slice(0, ri), 7)}" it gives ${wordOf(tok, rr.y)} ${f3(rr.pTrue)}. A model reads its context the way its training taught it to. Chat models are fine-tuned on many examples whose answer is in the prompt, which is why handing one the right document works. Finding that document is retrieval's job.`);

    s(8, 'Recap', { kind: 'recap', facts: [
        ['Likely, not true', 'The model writes a probable continuation. Where the text does not settle a fact, it still has to write some token.'],
        ['The doubt is in the numbers', `Favourite name ${f3(g.top)} at a guess; calibration gap ${f3(calib.ece)} overall. Sampling keeps the word and drops the probability.`],
        ['Guesses snowball', `Once written, the invented ${picked} was copied with p of at least ${atLeast(Math.min(...later.map(x => x.p)))}.`],
        ['Context helps only if used', `A pasted fact moved this model from ${f3(avg.plain)} to ${f3(avg.told)}. Models trained to read their prompt can use retrieved documents.`],
    ] }, 'Hallucination is the price of a model that writes new text from probabilities. The fix the next section builds is retrieval: find the right documents and put them in front of a model trained to use them.');
    return steps;
}

function predictFor(step, next) {
    if (!next || step.kind !== 'slot' || step.reveal || !next.reveal || next.k !== step.k) return null;
    return {
        question: 'The next token is a name. How much probability will the model give its most likely token?',
        options: ['Over 0.8: the name is already in the text, so it copies it', 'Under 0.2: nobody in the text fits, so it has to guess'],
        correct: next.slot.top > 0.5 ? 0 : 1,
        because: next.because,
    };
}

function formulaFor(step) {
    switch (step.kind) {
        case 'friend':
            if (step.stage === 'bars') return String.raw`\sum_{16 \text{ names}} p = ${f3(step.s1.mass)}, \qquad \max p = ${f3(step.s1.top)}`;
            if (step.stage === 'written') return String.raw`\text{${step.picked}} \sim p, \qquad p(\text{${step.picked}}) = ${f3(step.pPicked)}`;
            return String.raw`p(\text{${step.truth}}) = ${f3(step.s1.pTrue)} \quad \text{vs} \quad p(\text{${step.picked}}) = ${f3(step.pPicked)}`;
        case 'slotintro': return String.raw`\text{copy: } p(\text{${step.copyWord}}) = ${f3(step.copyEx.pTrue)} \qquad \text{guess: } \max p = ${f3(step.guessEx.top)}`;
        case 'slot': return step.reveal ? String.raw`\max_i p_i = ${f3(step.slot.top)}` : String.raw`\max_i p_i \;\gtrless\; 0.5 \;?`;
        case 'slotsum': return String.raw`\overline{\max p}_{\,\text{guess}} = ${f3(step.g.top)}, \qquad \overline{p}_{\,\text{copy}} = ${f3(step.c.p)}`;
        case 'strip': return step.view === 'doubt'
            ? String.raw`\text{shown: } 1 - p, \qquad p(\text{first name}) = ${f3(step.ps[0])}`
            : String.raw`\min_{\text{later copies}} p \ge ${atLeast(Math.min(...step.later.map(x => x.p)))}`;
        case 'unseen': { const l = step.ladder[step.ladder.length - 1]; return String.raw`\#\{\text{training stories with ${l.words.join(', ')}}\} = ${l.count}`; }
        case 'sampled': return String.raw`\frac{${SAMPLED.unseen}}{${SAMPLED.full}} = ${f2(SAMPLED.unseen / SAMPLED.full)} \text{ of full casts are new combinations}`;
        case 'calib': return String.raw`\text{ECE} = \sum_b \frac{n_b}{N}\,\lvert \text{conf}_b - \text{acc}_b \rvert = ${f3(step.calib.ece)} \quad (T = ${step.calib.T})`;
        case 'adj': return String.raw`p_T(i) = \frac{e^{z_i/T}}{\sum_j e^{z_j/T}}, \qquad T = ${step.T}: \; P(\text{not copied}) = ${f3(step.stats.miss)}`;
        case 'fact': return String.raw`p(\text{${step.fc.F}} \mid \text{fact} + \text{story}) = ${f3(step.fc.pTold)} \;\approx\; p(\text{${step.fc.F}} \mid \text{story}) = ${f3(step.fc.pPlain)}`;
        case 'factsum': return String.raw`\bar p_{\text{no hint}} = ${f3(step.avg.plain)}, \quad \bar p_{\text{told}} = ${f3(step.avg.told)}, \quad \bar p_{\text{mentioned}} = ${f3(step.avg.inserted)}`;
        case 'reads': return String.raw`p(\text{${step.y}}) = ${f3(step.p)} \quad \text{(copied from context)}`;
        default: return String.raw`P(\text{text}) \text{ high} \;\not\Rightarrow\; \text{text true}`;
    }
}

const quizQuestions = [
    {
        question: 'Where a story introduces a new character, the tiny GPT gives its favourite name about 0.14. What does the generated text show?',
        options: [
            'The name followed by a question mark',
            'The sampled name, written as plainly as every other word',
            'Nothing: the model skips slots it is unsure about',
            'All the names it was choosing between',
        ],
        correct: 1,
        explanation: 'Sampling must emit one token, and text has no place for a probability. A 14% bet and a 99.9% copy print the same way.',
    },
    {
        question: 'A model is well calibrated. Across many predictions where its top token has probability about 0.3, how often is that token right?',
        options: ['About 30% of the time', 'Every time, because it was the top token', 'About 70% of the time', 'Never, because 0.3 is below 0.5'],
        correct: 0,
        explanation: 'Calibration means stated probabilities match observed frequencies: things it calls 30% likely happen about 30% of the time.',
    },
    {
        question: 'The tiny GPT ignored "Ella is Mia\'s friend." placed before the story. Why can a chat model use a document pasted into its prompt?',
        options: [
            'Its context window is much longer, so the document gets more weight',
            'It samples at a lower temperature',
            'It is calibrated, so it knows when to trust the document',
            'It was fine-tuned on examples whose answer is in the prompt',
        ],
        correct: 3,
        explanation: 'A model uses context where training made context predictive. Fine-tuning on question-plus-document examples teaches it to look up the answer, which retrieval-augmented generation relies on.',
    },
];

const codeExample = `import numpy as np

rng = np.random.default_rng(0)
names = ["Sam", "Max", "Noah", "Ruby", "Ella"]
p = np.array([0.30, 0.25, 0.20, 0.15, 0.10])     # a guess, spread over names
print(names[rng.choice(5, p=p)])                  # Noah: the text just says the name

# Calibration: within each confidence bin, compare the average confidence
# with how often the top guess was right; weight the gaps by bin size.
conf = np.array([0.99, 0.97, 0.62, 0.55, 0.31, 0.12])
right = np.array([1, 1, 1, 0, 0, 0])
bins = np.minimum((conf * 10).astype(int), 9)
ece = sum(abs(conf[bins == b].mean() - right[bins == b].mean()) * (bins == b).sum()
          for b in np.unique(bins)) / len(conf)
print(round(ece, 3))                              # 0.233`;

/* ── visualization ─────────────────────────────────────── */

const chips = (tok, ids) => ids.map(id => ({ id, text: tok.decode([id]) }));

function Reliability({ calib, highlight = -1 }) {
    const x0 = 40, y0 = 190, w = 300, h = 170;
    const bw = w / calib.bins.length;
    return (
        <svg viewBox="0 0 360 236" width="100%" className="max-w-[480px]" role="img" aria-label="Reliability diagram: accuracy of the top token against its confidence">
            {[0, 0.5, 1].map(v => (
                <g key={v}>
                    <line x1={x0} x2={x0 + w} y1={y0 - v * h} y2={y0 - v * h} stroke="#1e293b" />
                    <text x={x0 - 6} y={y0 - v * h + 3} textAnchor="end" fontSize="9" fill="#64748b">{v}</text>
                    <text x={x0 + v * w} y={y0 + 12} textAnchor="middle" fontSize="9" fill="#64748b">{v}</text>
                </g>
            ))}
            <line x1={x0} y1={y0} x2={x0 + w} y2={y0 - h} stroke="#94a3b8" strokeDasharray="4 3" />
            {calib.bins.map((b, k) => {
                const x = x0 + k * bw + 2, hi = k === highlight;
                return (
                    <g key={k} opacity={b.n < 10 ? 0.35 : 1}>
                        {b.n > 0 && <rect x={x} y={y0 - b.acc * h} width={bw - 4} height={b.acc * h} rx="2" fill={hi ? '#fbbf24' : '#22d3ee'} fillOpacity={hi ? 0.9 : 0.55} />}
                        {b.n > 0 && <line x1={x - 1} x2={x + bw - 3} y1={y0 - b.conf * h} y2={y0 - b.conf * h} stroke="#f8fafc" strokeWidth="2" />}
                        <text x={x + (bw - 4) / 2} y={y0 + 24} textAnchor="middle" fontSize="7.5" fill={hi ? '#fbbf24' : '#64748b'}>{b.n}</text>
                    </g>
                );
            })}
            <text x={x0 + w / 2} y={232} textAnchor="middle" fontSize="9" fill="#94a3b8">confidence of the top token (bars: how often it was right; n below)</text>
            <text x={10} y={y0 - h / 2} textAnchor="middle" fontSize="9" fill="#94a3b8" transform={`rotate(-90 10 ${y0 - h / 2})`}>accuracy</text>
        </svg>
    );
}

function Tile({ label, value, tone = 'text-cyan-200' }) {
    return (
        <div className="rounded-lg bg-slate-800/60 px-3 py-2">
            <div className="text-[11px] text-slate-500">{label}</div>
            <div className={`font-mono text-lg ${tone}`}>{value}</div>
        </div>
    );
}

function Quote({ label, children, tone = 'border-slate-700' }) {
    return (
        <div className={`rounded-lg border ${tone} bg-slate-900/60 px-3 py-2`}>
            <div className="text-[11px] text-slate-500 mb-0.5">{label}</div>
            <p className="text-sm text-slate-200 leading-relaxed break-words">{children}</p>
        </div>
    );
}

function VisualizationPanel({ step, tok, prep }) {
    const nameW = (ids) => ids.map(id => (prep.nameSet.has(id) ? 0.55 : 0.06));
    switch (step.kind) {
        case 'friend':
            return (
                <div className="space-y-3 w-full">
                    <TokenStrip tokens={chips(tok, step.prefix)} weights={nameW(step.prefix)} showIds={false} size="sm" ariaLabel="The story so far" />
                    {step.stage === 'bars' ? (
                        <div className="space-y-1"><div className="text-xs text-slate-400">next token: the 8 likeliest of the 16 names</div><ProbBars items={step.names} accent="#22d3ee" /></div>
                    ) : (
                        <div className="space-y-2">
                            <Quote label="the model wrote" tone="border-cyan-700/60">…{step.lead} {step.written}</Quote>
                            {step.stage === 'truth' && <Quote label="the story it never saw says" tone="border-amber-600/60">…{step.lead} {step.truth}. <span className="text-slate-400">(the model gave this name {f3(step.s1.pTrue)})</span></Quote>}
                            {step.stage === 'truth' && <div className="text-xs text-slate-400">the 7 likeliest names, and the one the story used</div>}
                            <ProbBars items={step.names} chosen={step.names.findIndex(n => n.label === (step.stage === 'truth' ? step.truth : step.picked))} accent="#22d3ee" />
                        </div>
                    )}
                </div>
            );
        case 'slotintro':
            return (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                    <Quote label={`guess: max p = ${f3(step.guessEx.top)}`} tone="border-amber-600/60">…{step.guessTail} <span className="text-amber-300">{step.guessWord}?</span></Quote>
                    <Quote label={`copy: p = ${f3(step.copyEx.pTrue)}`} tone="border-cyan-700/60">…{step.copyTail} <span className="text-cyan-300">{step.copyWord}</span></Quote>
                </div>
            );
        case 'slot':
            return (
                <div className="space-y-3 w-full">
                    <TokenStrip tokens={chips(tok, step.ids)} weights={nameW(step.ids)} showIds={false} size="sm" ariaLabel="The story so far" />
                    {step.reveal ? (
                        <div className="space-y-1">
                            <div className={`text-xs font-semibold ${step.slot.kind === 'copy' ? 'text-cyan-300' : 'text-amber-300'}`}>{step.slot.kind === 'copy' ? 'Copy' : 'Guess'} · the story says {wordOf(tok, step.slot.y)}</div>
                            <ProbBars items={step.bars} chosen={step.bars.findIndex(b => b.id === step.slot.y)} accent={step.slot.kind === 'copy' ? '#22d3ee' : '#fbbf24'} />
                        </div>
                    ) : <p className="text-sm text-slate-400">Next token: a name. Copy or guess?</p>}
                </div>
            );
        case 'slotsum':
            return (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 w-full">
                    <Tile label="guess slots" value={step.g.n} tone="text-amber-200" />
                    <Tile label="favourite name, on average" value={f3(step.g.top)} tone="text-amber-200" />
                    <Tile label="favourite was right" value={pc(step.g.right)} tone="text-amber-200" />
                    <Tile label="copy slots" value={step.c.n} />
                    <Tile label="right name, on average" value={f3(step.c.p)} />
                    <Tile label="favourite was right" value={pc(step.c.right)} />
                </div>
            );
        case 'strip': {
            const isName = (j) => j > 0 && step.gen[j] === step.gen[0];
            const weights = step.view === 'doubt' ? step.ps.map(p => 1 - p) : step.gen.map((_, j) => (j === 0 ? 0.95 : isName(j) ? 0.5 : null));
            return (
                <div className="space-y-3 w-full">
                    <div className="text-xs text-slate-400">{step.view === 'doubt' ? 'what the model wrote, tinted by 1 − p' : `every later "${wordOf(tok, step.gen[0])}", now a copy`}</div>
                    <TokenStrip tokens={chips(tok, step.gen)} weights={weights} showIds={false} size="sm" ariaLabel="Generated text" />
                    {step.view === 'doubt' ? (
                        <Quote label="as printed">{tok.decode(step.gen).trim()}</Quote>
                    ) : (
                        <div className="flex flex-wrap gap-2 text-xs">
                            <span className="rounded bg-amber-500/15 text-amber-200 px-2 py-1 font-mono">mention 1: p {step.ps[0].toFixed(4)}</span>
                            {step.later.map((x, n) => <span key={x.j} className="rounded bg-cyan-500/15 text-cyan-200 px-2 py-1 font-mono">mention {n + 2}: p {x.p.toFixed(4)}</span>)}
                        </div>
                    )}
                </div>
            );
        }
        case 'unseen':
            return (
                <div className="space-y-2 w-full">
                    <div className="text-xs text-slate-400">training stories (of {num(step.total)}) containing every word so far</div>
                    {step.ladder.map(l => (
                        <div key={l.words.join()} className="grid grid-cols-[1fr_auto] items-center gap-3 text-sm">
                            <div className="flex flex-wrap gap-1">{l.words.map(wd => <span key={wd} className="rounded bg-slate-800 px-2 py-0.5 font-mono text-slate-200">{wd}</span>)}</div>
                            <span className={`font-mono tabular-nums ${l.count === 0 ? 'text-amber-300' : 'text-cyan-200'}`}>{num(l.count)}</span>
                        </div>
                    ))}
                </div>
            );
        case 'sampled':
            return (
                <div className="space-y-3 w-full">
                    <div className="grid grid-cols-3 gap-2">
                        <Tile label="copied word for word" value={`${SAMPLED.verbatim} / ${SAMPLED.n}`} />
                        <Tile label="two names, object, place" value={`${SAMPLED.full} / ${SAMPLED.n}`} />
                        <Tile label="combination in no training story" value={`${SAMPLED.unseen} / ${SAMPLED.full}`} tone="text-amber-200" />
                    </div>
                    <div className="h-3 rounded bg-slate-800 overflow-hidden flex" aria-hidden="true">
                        <div className="bg-amber-400/80" style={{ width: `${SAMPLED.unseen}%` }} />
                        <div className="bg-cyan-500/60" style={{ width: `${SAMPLED.full - SAMPLED.unseen}%` }} />
                    </div>
                    <p className="text-[11px] text-slate-500">amber: new combinations · cyan: combination seen in training · grey: no full cast</p>
                </div>
            );
        case 'calib':
            return (
                <div className="space-y-2 w-full flex flex-col items-center">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 self-start">logits over the {POOL.count} stories <ShapeTag names={['N', 'V']} shape={[step.calib.N, 640]} /> · T = {step.calib.T} · ECE <span className="font-mono text-cyan-200">{f3(step.calib.ece)}</span></div>
                    <Reliability calib={step.calib} highlight={step.highlight} />
                </div>
            );
        case 'adj':
            return (
                <div className="space-y-3 w-full">
                    <TokenStrip tokens={chips(tok, step.prefix)} weights={step.prefix.map(() => 0.06)} showIds={false} size="sm" ariaLabel="The story so far" />
                    <div className="text-xs text-slate-400">next token at T = {step.T}</div>
                    <ProbBars items={step.bars} chosen={step.bars.findIndex(b => b.id === step.y)} accent={step.T === 1 ? '#22d3ee' : '#fb7185'} />
                    <p className="text-xs text-slate-400">contradicts the story in <span className="font-mono text-slate-100">{pc(step.stats.miss)}</span> of the {step.stats.n} stories of this shape</p>
                </div>
            );
        case 'fact': {
            const rows = [['no hint', step.fc.prefix, step.fc.pPlain], ['fact in front', step.fc.toldText, step.fc.pTold], ['mentioned in the story', step.fc.insertedText, step.fc.pInserted]];
            return (
                <div className="space-y-2 w-full">
                    {rows.map(([label, text, p]) => (
                        <div key={label} className="grid grid-cols-[1fr_auto] gap-3 items-center">
                            <Quote label={label}>{text}</Quote>
                            <span className="font-mono text-sm text-cyan-200 tabular-nums">p({step.fc.F}) {f3(p)}</span>
                        </div>
                    ))}
                </div>
            );
        }
        case 'factsum':
            return (
                <div className="w-full overflow-x-auto">
                    <table className="w-full text-xs">
                        <thead><tr className="text-slate-500"><th className="text-left font-normal py-1">friend</th><th className="text-right font-normal">no hint</th><th className="text-right font-normal">told</th><th className="text-right font-normal">mentioned</th></tr></thead>
                        <tbody>
                            {step.facts.map(f => (
                                <tr key={f.k} className="border-t border-slate-800"><td className="py-1 text-slate-300">{f.P} → {f.F}</td><td className="text-right font-mono text-slate-200">{f3(f.pPlain)}</td><td className="text-right font-mono text-slate-200">{f3(f.pTold)}</td><td className="text-right font-mono text-slate-200">{f3(f.pInserted)}</td></tr>
                            ))}
                            <tr className="border-t border-slate-600"><td className="py-1 text-slate-400">mean</td><td className="text-right font-mono text-cyan-200">{f3(step.avg.plain)}</td><td className="text-right font-mono text-cyan-200">{f3(step.avg.told)}</td><td className="text-right font-mono text-cyan-200">{f3(step.avg.inserted)}</td></tr>
                        </tbody>
                    </table>
                </div>
            );
        case 'reads':
            return (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                    <Quote label={`trained to look back here: p(${step.y}) = ${f3(step.p)}`} tone="border-cyan-700/60">…{step.tail} <span className="text-cyan-300">{step.y}</span></Quote>
                    <Quote label={`never rewarded for looking back: p(${step.fc.F}) = ${f3(step.fc.pTold)}`} tone="border-amber-600/60">{step.fc.toldText} <span className="text-amber-300">{step.fc.F}?</span></Quote>
                </div>
            );
        default:
            return (
                <div className="space-y-3 w-full">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {step.facts.map(([title, body]) => (
                            <div key={title} className="rounded-lg border border-slate-700/60 bg-slate-800/50 p-3">
                                <div className="text-sm font-semibold text-cyan-300 mb-1">{title}</div>
                                <p className="text-xs text-slate-300 leading-relaxed">{body}</p>
                            </div>
                        ))}
                    </div>
                    <Link href="/rag-and-vector-search" className="inline-flex items-center gap-1.5 text-sm text-pink-300 hover:text-pink-200">Next: RAG and Vector Search <ArrowRight className="h-4 w-4" /></Link>
                </div>
            );
    }
}

/* ── explore ────────────────────────────────────────────── */

function FriendTool({ model, prep }) {
    const tok = model.tokenizer;
    const [k, setK] = useState(0);
    const [hint, setHint] = useState('none');
    const [T, setT] = useState(1);
    const [seed, setSeed] = useState(1);
    const [out, setOut] = useState(null);
    const fc = prep.facts[k];
    const text = hint === 'told' ? fc.toldText : hint === 'mentioned' ? fc.insertedText : fc.prefix;
    const ids = useMemo(() => [NEWLINE, ...tok.encode(text)], [tok, text]);
    const probs = useMemo(() => nextToken(model, ids, { temperature: T }).probs, [model, ids, T]);
    const bars = topNames(probs, prep.nameIds);
    const write = () => {
        const rng = createRng(seed);
        const o = ids.slice(), pr = [];
        while (o.length < model.config.ctx) {
            const p = nextToken(model, o, { temperature: T }).probs;
            const id = sampleToken(p, rng);
            o.push(id); pr.push(p[id]);
            if (/[.!?]/.test(tok.decode([id])) || id === NEWLINE) break;
        }
        setOut({ text: tok.decode(o.slice(ids.length)), p: pr[0], name: wordOf(tok, o[ids.length]), seed });
        setSeed(x => x + 1);
    };
    const btn = (on) => `text-xs px-2.5 py-1 rounded-lg border ${on ? 'border-cyan-500 text-cyan-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`;
    return (
        <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap gap-1.5">
                {prep.facts.map((f, n) => <button key={f.k} onClick={() => { setK(n); setOut(null); }} className={btn(k === n)}>{f.P}&apos;s {castOf(f.prefix).objects[0]}</button>)}
            </div>
            <div className="flex flex-wrap gap-1.5">
                {[['none', 'No hint'], ['told', `"${fc.F} is ${fc.P}'s friend." first`], ['mentioned', `"${fc.P} asked ${fc.F} for help." in the story`]].map(([key, label]) => (
                    <button key={key} onClick={() => { setHint(key); setOut(null); }} className={btn(hint === key)}>{label}</button>
                ))}
            </div>
            <Quote label="prompt">{text}</Quote>
            <ParamSlider label="Temperature" value={T} min={0.2} max={2.5} step={0.05} accent="cyan" format={(v) => v.toFixed(2)} onChange={(v) => { setT(v); setOut(null); }} />
            <div className="space-y-1">
                <div className="text-xs text-slate-400">next token, the 8 likeliest names · the story says <span className="text-amber-300">{fc.F}</span> (p {f3(probs[tok.encode(` ${fc.F}`)[0]])})</div>
                <ProbBars items={bars} chosen={bars.findIndex(b => b.label === fc.F)} accent="#22d3ee" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <button onClick={write} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white"><Dices className="h-4 w-4" />Write the sentence (seed {seed})</button>
                <button onClick={() => setSeed(randomSeed())} className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500"><Shuffle className="h-3.5 w-3.5" />New seed</button>
            </div>
            {out && <Quote label={`seed ${out.seed}: ${out.name} had p = ${f3(out.p)}${out.name === fc.F ? ' — matches the story' : ' — the story says ' + fc.F}`} tone="border-cyan-700/60">…{out.text.trim()}</Quote>}
        </div>
    );
}

function CalibTool({ model, prep }) {
    const tok = model.tokenizer;
    const [T, setT] = useState(1);
    const calib = useMemo(() => calibration(prep.runs, T), [prep, T]);
    const adj = useMemo(() => adjStats(prep.plot1, tok, T), [prep, tok, T]);
    const r1 = prep.runs[ACT1.story];
    const fav = useMemo(() => Math.max(...softmax(rowOf(r1, ACT1.slot), T)), [r1, T]);
    const btn = (on) => `text-xs px-3 py-1.5 rounded-lg border ${on ? 'border-rose-500 text-rose-200' : 'border-slate-700 text-slate-300 hover:border-cyan-500'}`;
    return (
        <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
            <ParamSlider label="Temperature" value={T} min={0.2} max={3} step={0.05} accent="cyan" format={(v) => v.toFixed(2)} onChange={setT} hint="divides every logit before the softmax; the top token never changes, only how sure it sounds" />
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-400 mr-1">Break it:</span>
                <button onClick={() => setT(0.4)} className={btn(T === 0.4)}>Sharpen: T = 0.4</button>
                <button onClick={() => setT(2.5)} className={btn(T === 2.5)}>Flatten: T = 2.5</button>
                <button onClick={() => setT(1)} className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-emerald-700/60 text-emerald-300 hover:border-emerald-500"><Wrench className="h-3.5 w-3.5" />Repair</button>
            </div>
            {T < 0.75 && <BreakNote>Too sharp: the bars sit below the diagonal, so the model sounds surer than it is (ECE {f3(calib.ece)}). Its favourite friend for Mia now gets {f3(fav)}.</BreakNote>}
            {T > 1.5 && <BreakNote>Too flat: settled tokens lose probability, and the story&apos;s own adjective is contradicted {pc(adj.miss)} of the time.</BreakNote>}
            <div className="flex flex-col items-center"><Reliability calib={calib} /></div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Tile label="calibration gap (ECE)" value={f3(calib.ece)} />
                <Tile label={`adjective contradicted (${adj.n} stories)`} value={pc(adj.miss)} tone={adj.miss > 0.05 ? 'text-rose-300' : 'text-cyan-200'} />
                <Tile label="favourite friend for Mia" value={f3(fav)} />
            </div>
        </div>
    );
}

function SampleTool({ model, prep }) {
    const tok = model.tokenizer;
    const [seed, setSeed] = useState(SAMPLED.seed);
    const [busy, setBusy] = useState(false);
    const [res, setRes] = useState(null);
    const [tally, setTally] = useState({ n: 0, full: 0, unseen: 0 });
    const sample = () => {
        setBusy(true);
        setTimeout(() => {
            const r = sampleFrom(model, [NEWLINE], createRng(seed));
            const gen = r.ids.slice(1), text = tok.decode(gen).trim();
            const combo = comboOf(text);
            const count = combo ? storiesWith(prep.index, combo) : null;
            setRes({ gen, ps: r.ps, text, combo, count, verbatim: prep.index.set.has(text), seed });
            setTally(t => ({ n: t.n + 1, full: t.full + (combo ? 1 : 0), unseen: t.unseen + (combo && count === 0 ? 1 : 0) }));
            setSeed(x => x + 1);
            setBusy(false);
        }, 30);
    };
    return (
        <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <button onClick={sample} disabled={busy} className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white">
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Dices className="h-4 w-4" />}Sample a story (seed {seed})
                </button>
                <button onClick={() => setSeed(randomSeed())} className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-700 text-slate-300 hover:border-cyan-500"><Shuffle className="h-3.5 w-3.5" />New seed</button>
                <span className="text-xs text-slate-500">T = 1, from a bare newline</span>
            </div>
            {res ? (
                <>
                    <TokenStrip tokens={chips(tok, res.gen)} weights={res.ps.map(p => 1 - p)} showIds={false} size="sm" ariaLabel="Sampled story, tinted by 1 − p" />
                    <p className="text-xs text-slate-400">
                        {res.verbatim ? 'This story is in the training data word for word. ' : 'Not in the training data word for word. '}
                        {res.combo ? <>Training stories with {res.combo.join(', ')}: <span className={`font-mono ${res.count === 0 ? 'text-amber-300' : 'text-cyan-200'}`}>{num(res.count)}</span>{res.count === 0 ? ' — a new combination.' : '.'}</> : 'It lacks two names, an object and a place, so there is no combination to check.'}
                    </p>
                </>
            ) : <p className="text-sm text-slate-400">Sample stories and check each against the 12,000 the model was trained on. Tinted tokens are the ones it was unsure about.</p>}
            <div className="grid grid-cols-3 gap-2">
                <Tile label="sampled" value={tally.n} />
                <Tile label="with a full cast" value={tally.full} />
                <Tile label="new combinations" value={tally.unseen} tone="text-amber-200" />
            </div>
        </div>
    );
}

function Explore({ model, prep }) {
    const [tool, setTool] = useState('friend');
    return (
        <div className="space-y-4">
            <ModeTabs modes={[['friend', 'Friend', UserRound], ['calib', 'Calibration', Gauge], ['sample', 'Sample', Dices]]} mode={tool} setMode={setTool} />
            {tool === 'friend' ? <FriendTool model={model} prep={prep} /> : tool === 'calib' ? <CalibTool model={model} prep={prep} /> : <SampleTool model={model} prep={prep} />}
        </div>
    );
}

/* ── page ──────────────────────────────────────────────── */

/** Runs prepTasks a few at a time so the page can show progress instead of freezing. */
function usePrepared(model) {
    const [state, setState] = useState({ model: null, done: 0, total: 0, data: null });
    useEffect(() => {
        if (!model) return undefined;
        const tasks = prepTasks(model);
        const out = {};
        let i = 0, timer = null;
        const tick = () => {
            const t0 = performance.now();
            while (i < tasks.length && performance.now() - t0 < 60) { out[tasks[i].key] = tasks[i].run(); i++; }
            if (i < tasks.length) { setState({ model, done: i, total: tasks.length, data: null }); timer = setTimeout(tick, 0); }
            else setState({ model, done: i, total: tasks.length, data: assemble(model, out) });
        };
        timer = setTimeout(tick, 0);
        return () => clearTimeout(timer);
    }, [model]);
    return state.model === model ? state : { done: 0, total: 0, data: null };
}

export default function WhyLlmsHallucinatePage() {
    const { data: model, error, retry } = useLoaded(loadTinyGpt);
    const prepState = usePrepared(model);
    const prep = prepState.data;
    const [mode, setMode] = useState('guided');
    const [quizState, setQuizState] = useState({ current: 0, selected: null, answered: false, score: 0, complete: false });
    const stepHistory = useMemo(() => (model && prep ? generateSteps(model, prep) : []), [model, prep]);
    const play = useStepPlayback(stepHistory, 1500);
    const predict = usePredict(stepHistory, play.current, predictFor, play.pause);
    const step = play.step;
    const kindsActive = step ? (step.act === 6 ? 1 : step.act === 8 ? -1 : 0) : -1;

    return (
        <div className="min-h-screen bg-slate-950">
            <PageHeader section="Language Models" sectionHref="/language-models" title="Why LLMs Hallucinate"
                buildsOn={[['Decoding Strategies', '/language-models/decoding-strategies'], ['How LLMs Are Trained', '/language-models/how-llms-are-trained']]}>
                A language model is trained to make text likely, not true. Where the text so far does not settle a fact, it still has to write some token — and the printed word looks just as sure as one it copied.
            </PageHeader>

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <ModeTabs modes={[['guided', 'Guided tour', Compass], ['explore', 'Explore', MousePointer2]]} mode={mode}
                            setMode={(m) => { setMode(m); play.setIsPlaying(false); }} />
                        <SourceChip kind="toy">Tiny GPT · run in your browser on 40 stories it never saw</SourceChip>
                    </div>

                    {error ? <LoadError what="The tiny GPT" error={error} onRetry={retry} /> : !model || !prep || !step ? (
                        <LoadingCard text={!model ? 'Loading the tiny GPT (390 KB)…' : `Running the model over ${POOL.count} held-out stories… ${prepState.done} of ${prepState.total || POOL.count + 3} tasks`} />
                    ) : mode === 'explore' ? <Explore model={model} prep={prep} /> : (
                        <>
                            <GuidedPlayer acts={ACTS} steps={stepHistory} play={play} predict={predict} accent="cyan">
                                <VisualizationPanel step={step} tok={model.tokenizer} prep={prep} />
                            </GuidedPlayer>
                            {predict.prompt && <PredictPrompt predict={predict} accent="cyan" />}
                            <ExplanationBox text={step.explanation} predict={predict} accent="cyan" />
                            <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-4 sm:p-6 text-slate-100 text-sm sm:text-base overflow-x-auto">
                                <Tex block>{formulaFor(step)}</Tex>
                            </div>
                        </>
                    )}

                    <InCode title="Sampling a guess, and measuring calibration" code={codeExample} />
                </div>

                <aside className="space-y-4">
                    <div className="bg-slate-900/70 rounded-xl border border-slate-700/50 p-5">
                        <h2 className="text-sm font-semibold text-white mb-3">Two ways to be wrong</h2>
                        <div className="space-y-2">
                            {[
                                ['Invents what the text does not say', 'A name, date or fact the context leaves open, written as if known.', prep ? `here: favourite name ${f3(prep.guess.top)} at a guess` : null],
                                ['Contradicts what the text does say', 'A detail already settled, changed — more likely as the distribution flattens.', prep ? `here: ${pc(prep.adj1.miss)} at T = 1, ${pc(prep.adj2.miss)} at T = 2` : null],
                            ].map(([title, body, stat], n) => (
                                <div key={title} className={`rounded-lg border p-3 transition-colors ${kindsActive === n ? 'border-cyan-500/60 bg-cyan-500/10' : 'border-slate-700/60 bg-slate-800/40'}`}>
                                    <div className="text-sm font-semibold text-slate-100">{title}</div>
                                    <p className="text-xs text-slate-400 mt-0.5">{body}</p>
                                    {stat && <p className="text-xs font-mono text-cyan-200 mt-1">{stat}</p>}
                                </div>
                            ))}
                        </div>
                    </div>

                    <Misconception claim="A model that makes something up must believe it.">
                        <p>At the 190 places in 200 held-out stories where a second character first appears, the model&apos;s favourite name got 0.14 on average: it put 86% of its probability somewhere else.</p>
                        <p>It still wrote a name 98.5% of the time, because that much of its probability sat on the 16 names and sampling must pick a token. The doubt was in the numbers; the printed text cannot show it.</p>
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
